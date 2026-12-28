import json
from pathlib import Path
import tempfile
import unittest

from link import World, Linker, Denied, AB, BA, ENTRY, HEADER, VAGUE, source, persist
from demo import DIRECT, Mock, invoke, run


def proposal(order="ab"):
    return {"status":"accept","body":[["mark",k,"ink"] for k in order]}


class Cases(unittest.TestCase):
    def setUp(self):
        self.w=World()
        self.binding=self.w.station("alice",0)
        self.l=Linker(self.w)
        self.m=Mock()

    def begin(self,nonce="n"):
        return self.l.request(nonce,"alice",self.binding,source(AB))

    def untouched(self):
        self.assertEqual(self.w.energy["alice"],4)
        self.assertEqual(self.w.things["alice.ink"]["state"],2)
        self.assertFalse(any(self.w.things["alice."+k]["state"] for k in "ab"))

    def test_pair(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=run(Path(tmp)/"artifacts")
            self.assertEqual(d["ab"]["states"],d["ba"]["states"])
            self.assertEqual(d["ab"]["energy"],d["ba"]["energy"])
            self.assertNotEqual(d["ab"]["ref"],d["ba"]["ref"])
            self.assertEqual(d["ab"]["ref"],d["known"]["ref"])
            for name,expected in (("ab","abab"),("ba","baba"),("known","abab")):
                r=d[name]
                self.assertEqual([x["tick"] for x in r["trace"]],[1,2,3,4])
                self.assertEqual("".join(x["target"] for x in r["trace"]),expected)
                self.assertEqual(r["mock_calls"],int(name!="known"))
                self.assertEqual(r["energy"],dict(one=2,two=2))
                self.assertEqual([r["states"][k+".ink"] for k in ("one","two")],[0,0])
            for name,state in (("vague","clarify"),("impossible","reject")):
                self.assertEqual(d[name]["status"],state)
                self.assertEqual(d[name]["trace"],[])
                self.assertEqual(d[name]["mock_calls"],1)
                self.assertNotIn("ref",d[name])

    def test_gate(self):
        self.w.things["alice.signal"]["state"]=False
        invoke(self.l,self.m,"x","alice",self.binding,DIRECT)
        self.w.advance()
        self.assertEqual(self.w.trace[-1]["status"],"skipped")
        self.untouched()
        invoke(self.l,self.m,"y","alice",self.binding,DIRECT.replace("if signal","if not signal"))
        self.w.advance()
        self.assertEqual(self.w.trace[-1]["status"],"committed")
        self.assertEqual(self.m.calls,0)

    def test_entire_body(self):
        for i,step in enumerate((["grant","b","ink"],["mark","bob.a","ink"],
                                 ["mark","a","ink"],["mark","b","unknown"],
                                 ["jump",0],["mark","b","ink","extra"])):
            q=self.begin(str(i))
            bad=proposal()
            bad["body"][1]=step
            with self.assertRaises(Denied):self.l.resolve(q["ticket"],bad)
        with self.assertRaises(Denied):self.l.resolve(self.begin("bad")["ticket"],{"status":"accept"})
        self.assertFalse(self.l.registry or self.w.running)
        self.w.advance()
        self.untouched()

    def test_no_authority(self):
        b=self.w.station("bob",1)
        result=invoke(self.l,self.m,"n","alice",self.binding,source(AB))
        for args in (self.binding,(1,self.binding[1]),(1,(b[1][0],b[1][1],b[1][1],b[1][3]))):
            with self.assertRaises(Denied):
                invoke(self.l,self.m,repr(args),"bob",args,ENTRY,result["ref"])
        self.assertEqual(self.m.calls,1)
        self.assertFalse(any(("alice","alice."+k) in self.w.read for k in "ab"))
        self.w.advance()
        self.assertEqual(self.w.trace[0]["actor"],"alice")
        self.assertEqual(self.w.energy["bob"],4)

    def test_preflight(self):
        self.w.read.clear()
        with self.assertRaises(Denied):invoke(self.l,self.m,"n","alice",self.binding,source(AB))
        self.w.read.add(("alice","alice.signal"))
        self.w.things["alice.ink"]["state"]=1
        with self.assertRaises(Denied):invoke(self.l,self.m,"m","alice",self.binding,source(BA))
        self.assertEqual(self.m.calls,0)

    def test_late(self):
        q=self.begin()
        self.assertEqual(set(q),{"status","ticket","description","parameters","target"})
        self.assertNotIn("alice",json.dumps(q))
        self.w.things["alice.a"]["generation"]+=1
        with self.assertRaises(Denied):self.l.resolve(q["ticket"],proposal())
        self.assertFalse(self.l.registry)
        self.untouched()

    def test_once(self):
        q=self.begin()
        with self.assertRaises(Denied):self.l.resolve("wrong",proposal())
        self.l.resolve(q["ticket"],proposal())
        with self.assertRaises(Denied):self.l.resolve(q["ticket"],proposal())
        self.w.advance()
        self.w.advance()
        with self.assertRaises(Denied):self.begin()
        with self.assertRaises(Denied):Linker(self.w).request("n","alice",self.binding,DIRECT)

    def test_revocation(self):
        self.l.request("start","alice",self.binding,DIRECT)
        self.w.advance()
        self.w.write.remove(("alice","alice.b"))
        self.w.advance()
        self.assertEqual([r["status"] for r in self.w.trace],["committed","unavailable"])
        self.assertEqual(self.w.things["alice.ink"]["state"],1)
        self.assertFalse(self.w.things["alice.b"]["state"])
        self.assertFalse(self.w.running)

    def test_competition(self):
        bob=self.w.station("bob",0)
        charlie=self.w.station("charlie",1)
        shared=(0,(bob[1][0],*self.binding[1][1:]))
        self.w.write.update(("bob",k) for k in shared[1][1:])
        for who,b in (("alice",self.binding),("bob",shared),("charlie",charlie)):
            self.l.request(who,who,b,DIRECT)
        self.w.advance()
        self.w.advance()
        self.assertEqual([r["status"] for r in self.w.trace[:3]],["committed","unavailable","committed"])
        self.assertEqual(self.w.energy,dict(alice=2,bob=4,charlie=2))
        self.assertEqual(self.w.things["alice.ink"]["state"],0)
        self.assertEqual(self.w.things["bob.ink"]["state"],2)

    def test_closed_source(self):
        for i,s in enumerate((DIRECT.replace("a.mark","grant"),DIRECT+"x = 1",
                              DIRECT.replace("signal.lit","signal.secret"),"bad(")):
            with self.assertRaises(Denied):invoke(self.l,self.m,str(i),"alice",self.binding,s)
        with self.assertRaises(Denied):invoke(self.l,self.m,"u","alice",self.binding,ENTRY,"unknown")
        self.assertEqual(self.m.calls,0)
        self.untouched()

    def test_artifact(self):
        obj=self.l.request("n","alice",self.binding,DIRECT)["artifact"]
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"saved"
            old=persist(path,obj)
            obj["program"][1][0]="grant"
            modified=persist(path,obj)
            for token in (old,modified):
                with self.assertRaises(Denied):Linker(self.w).restore(path,token)

    def test_legal_but_wrong(self):
        q=self.begin()
        self.l.resolve(q["ticket"],proposal("ba"))
        self.w.advance()
        self.w.advance()
        self.assertEqual([r["target"] for r in self.w.trace],["b","a"])


if __name__=="__main__":
    unittest.main()
