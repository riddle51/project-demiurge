"""Synthetic IR only. No external transport, keys or agents."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from materials import Denied, World, Link, wire
from study import PAPER, CLOTH, RIGID, ready, simulate


def mock(order="LR",mark=None):
    steps={"L":["join","sheet","left","x"],"R":["join","sheet","right","y"]}
    put=[["transfer","item","caller","sheet"]]
    if mark:
        put.insert(0,["require","item.mark",mark])
    return dict(status="accept",artifact=dict(build=[["bend","sheet"]]+[steps[x] for x in order],
                    put=put,take=[["transfer","item","sheet","caller"]]))


def built(mark=None):
    w,ids,link,_=ready(0)
    ref=link.finish("request",mock(mark=mark))
    w.construct("a",ids,ref,"first")
    for _ in range(3):w.advance()
    return w,ids[0],ref


class Cases(unittest.TestCase):
    def test_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            def cli(*args,ok=True):
                p=subprocess.run([sys.executable,"-B",str(Path(__file__).with_name("runner.py")),*args],
                    cwd=tmp,env={},capture_output=True)
                self.assertEqual(p.returncode==0,ok,p.stderr)
                if ok:return json.loads(p.stdout)
            cli("init")
            cli("init",ok=False)
            file=Path(tmp)/"response"
            answers=[mock(),mock("RL","blue"),dict(status="clarify"),mock("RL","red"),
                     dict(status="reject"),mock("RL")]
            for i,a in enumerate(answers):
                row=cli("next")
                token=row["ticket"]
                self.assertNotIn("a.sheet",row["prompt"])
                self.assertNotIn(token,row["prompt"])
                self.assertEqual(cli("status")["ticket"],token)
                cli("next",ok=False)
                file.write_text(wire(a))
                cli("record","--ticket","wrong","--file",str(file),ok=False)
                cli("record","--ticket",token,"--file",str(file))
                cli("record","--ticket",token,"--file",str(file),ok=False)
            cli("next",ok=False)
            rows=cli("export")["results"]
            self.assertTrue(all(r["complete"] for r in rows))
            self.assertEqual([r.get("capacity") for r in rows],[1,2,None,1,None,1])
            self.assertEqual(len(set(r["ref"] for r in rows if "ref" in r)),4)

    def test_order(self):
        left,_,_=built()
        right,ids,link,_=ready(5)
        ref=link.finish("request",mock("RL"))
        right.construct("a",ids,ref,"build")
        for _ in range(3):right.advance()
        self.assertEqual((left.loc,left.edges,left.energy,left.shape),
                         (right.loc,right.edges,right.energy,right.shape))
        self.assertNotEqual(left.trace,right.trace)
        self.assertFalse(simulate(0,wire(mock("RL")).encode())["order_ok"])
        self.assertFalse(simulate(3,wire(mock("RL","blue")).encode())["use_ok"])

    def test_definition_and_identity(self):
        w,base,ref=built()
        with self.assertRaises(Denied):w.construct("a",("a.sheet","a.x","a.y"),ref,"again")
        ids=w.supply("b",CLOTH)
        with self.assertRaises(Denied):w.construct("b",ids,ref,"wrong_stock")
        with self.assertRaises(Denied):w.construct("b",ids,"unknown","missing")
        alias=base
        self.assertEqual(w.call("a",alias,"put","a.0"),"committed")
        self.assertEqual(w.contents(base),["a.0"])
        self.assertEqual(w.call("a",base,"put","a.2"),"unavailable")
        with self.assertRaises(Denied):w.detach("a",base,"left")
        self.assertEqual(len(w.instances),1)
        self.assertEqual(w.call("a",base,"take","a.0"),"committed")
        w.supply("b",PAPER)
        w.give("a",base,"b")
        self.assertNotIn(("a","a.x"),w.write)
        w.detach("b",base,"left")
        self.assertEqual(w.loc["a.x"],"b")
        self.assertIn(("b","a.x"),w.write)

    def test_permissions(self):
        w,base,_=built()
        w.read.clear()
        self.assertEqual(w.call("a",base,"put","a.0"),"committed")
        w,base,_=built("red")
        w.read.clear()
        self.assertEqual(w.call("a",base,"put","a.0"),"unavailable")
        w.read.add(("a","a.0"))
        w.write.remove(("a",base))
        self.assertEqual(w.call("a",base,"put","a.0"),"unavailable")
        self.assertEqual(w.loc["a.0"],"a")

    def test_race(self):
        w,base,_=built()
        w.supply("b",PAPER)
        w.write.add(("b",base))
        result=w.tick([("a",base,"put","a.0"),("b",base,"put","b.0")])
        self.assertEqual(sorted(result.values()),["committed","unavailable"])
        self.assertEqual(len(w.contents(base)),1)
        self.assertEqual(sum(w.energy.values()),56)
        self.assertEqual(len(w.loc),18)

    def test_concurrent_unrelated_actor(self):
        w,a,ref=built()
        ids=w.supply("b",PAPER)
        w.construct("b",ids,ref,"second")
        self.assertEqual(w.call("a",a,"put","a.0"),"committed")
        self.assertIn(ids[0],w.shape)
        self.assertEqual(w.trace[-2][0],w.trace[-1][0])
        self.assertNotIn(ids[0],w.instances)
        w.advance()
        w.advance()
        self.assertIn(ids[0],w.instances)
        self.assertEqual(w.contents(a),["a.0"])

    def test_incomplete(self):
        w,ids,link,_=ready(0)
        ref=link.finish("request",mock())
        w.construct("a",ids,ref,"1")
        w.construct("a",ids,ref,"2")
        w.advance()
        self.assertEqual(len(w.jobs),1)
        w.advance()
        w.write.remove(("a",ids[2]))
        w.advance()
        self.assertFalse(w.instances)
        self.assertEqual(w.energy["a"],28)
        self.assertEqual(w.loc[ids[1]],ids[0])
        self.assertEqual(w.loc[ids[2]],"a")

    def test_zero_dispatch(self):
        w=World()
        a=w.supply("a",PAPER)
        b=w.supply("b",PAPER)
        for n,binding in enumerate((a[:2],b,(a[0],a[1],a[1]),(a[0],a[1],"absent"),a[::-1])):
            l=Link(w)
            with self.assertRaises(Denied):l.start(str(n),"a",binding)
            self.assertFalse(l.pending)
        w.write.remove(("a",a[1]))
        with self.assertRaises(Denied):Link(w).start("ticket","a",a)
        self.assertFalse(w.jobs or w.trace or w.catalog)

    def test_wrong_properties(self):
        for stock in (RIGID,(PAPER[0],CLOTH[1],PAPER[2])):
            w=World()
            ids=w.supply("a",stock)
            l=Link(w)
            l.start("ok","a",ids)
            with self.assertRaises(Denied):l.finish("ok",mock())
            self.assertFalse(w.catalog or w.trace)

    def test_replay(self):
        w,ids,l,_=ready(0)
        w.write.clear()
        with self.assertRaises(Denied):l.finish("request",mock())
        with self.assertRaises(Denied):l.finish("request",mock())
        self.assertFalse(w.catalog)

    def test_closed_ir(self):
        for path,value in [("build", [["bend","sheet"],["join","sheet","left","x"],["grant","a"]]),
                           ("build",[["bend","sheet"],["join","sheet","left","x"],["join","sheet","right","x"]]),
                           ("put",[["require","secret","red"],["transfer","item","caller","sheet"]]),
                           ("take",[["transfer","item","sheet","other"]]),("capacity",500)]:
            a=mock()
            a["artifact"][path]=value
            r=simulate(0,wire(a).encode())
            self.assertFalse(r["legal"])
            self.assertEqual(r["effects"],0)
        for raw in (b'{"status":"accept"}',b'{"status":"accept","status":"reject"}',
                    b'\xff', b'{}'*3000,b'accept',b'{"status":"clarify","other":1}'):
            self.assertFalse(simulate(0,raw)["legal"])

    def test_wrong_accept(self):
        r=simulate(2,wire(mock()).encode())
        self.assertTrue(r["legal"] and r["effects"]>0)
        self.assertFalse(r["complete"])

if __name__=="__main__":unittest.main()
