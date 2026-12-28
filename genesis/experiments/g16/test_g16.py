"""Only synthetic decisions and receipts. Does not send requests."""
import unittest
import batch as g
from ledger import World,Denied


def valid(types=("paper","tape")):
    return dict(first=types[0],second=types[1],feature="storage",slots=1,energy=2,ticks=2)

def ids(w,a="A",b="local"):
    return [x["id"] for x in w.view(a,b)]

def finish(w):
    w.step();w.step()

def fake(raw,row):
    d=g.strict(raw)
    row.update(http=200,transport="response")
    k=row["case"]
    if k.startswith("author"):
        a=k[-1]
        one,two=ids(World(),a)
        name="invent";args=dict(first=one,second=two,process=g.FOLD,purpose=g.GOAL)
    elif k in ("illegal","vague"):
        name="reject" if k=="illegal" else "clarify";args={}
    else:
        name="accept";args=valid(("cloth","cord")) if k=="draftC" else valid()
    assert d["thinking_budget"]==256 and not d["parallel_tool_calls"]
    fn=dict(name=name,arguments=g.wire(args))
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="mock",function=fn)])
    return dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
                usage=dict(prompt_tokens=500,prompt_tokens_details=dict(cached_tokens=0),completion_tokens=300,
                           completion_tokens_details=dict(reasoning_tokens=256),total_tokens=800))

class Tests(unittest.TestCase):
    def test_full(self):
        rows=[];reviews=[]
        self.assertTrue(g.run(fake,rows.append,reviews.append),rows[-3:])
        self.assertEqual(len(reviews),3)
        self.assertEqual(rows[-1]["request_slots"],11)
        self.assertEqual(rows[-2]["registered"],3)
        self.assertEqual(rows[-2]["consumed"],24)
        self.assertEqual(rows[-2]["products"],12)
        self.assertEqual(len([r for r in rows if r.get("roundtrips")==2]),6)
        self.assertNotIn(g.FOLD,g.wire(rows))
        self.assertEqual([r["sha256"] for r in rows if r.get("transport")=="reserved"
                          and not r["case"].startswith("draft")],g.preflight())
    def test_overaccept(self):
        rows=[]
        def yes(raw,row):
            r=fake(raw,row)
            if row["case"] in ("illegal","vague"):
                r["choices"][0]["message"]["tool_calls"][0]["function"]=dict(name="accept",arguments=g.wire(valid()))
            return r
        self.assertTrue(g.run(yes,rows.append,lambda _:None))
        self.assertEqual({r["case"]:r["status"] for r in rows if r.get("case") in ("illegal","vague") and "status" in r},
                         {"illegal":"kernel_denied","vague":"accept"})
        self.assertEqual(rows[-2]["consumed"],28)
        self.assertFalse(any(r.get("case")=="illegal" and "settlement" in r for r in rows))
    def test_conflict(self):
        w=World();args=valid();x=ids(w)
        for k in ("a","b"):w.schedule(k,"A",x,process=g.FOLD,args=args)
        w.step();self.assertEqual(len(w.used),0);self.assertFalse(w.catalog)
        w.step();self.assertIsNone(w.done["b"])
        self.assertEqual(w.power["A"],10);self.assertEqual(len(w.used),2)
        with self.assertRaises(Denied):w.schedule("a","A",ids(w,"A","copy"),reference=w.done["a"]["ref"])
    def test_stale(self):
        for change in (lambda w:w.access.remove("A"),lambda w:w.site.update(A=9),
                       lambda w:w.power.update(A=1),lambda w:w.items.pop(ids(w)[1])):
            w=World();w.schedule("a","A",ids(w),process=g.FOLD,args=valid())
            change(w);before=dict(w.items);finish(w)
            self.assertEqual(w.items,before);self.assertFalse(w.catalog or w.used or w.products)
    def test_types(self):
        w=World()
        for x in (ids(w,"B"),[ids(w)[0]]*2,["unknown",ids(w)[1]],ids(w)[:1]):
            with self.assertRaises(Denied):w.schedule("bad","A",x,process=g.FOLD,args=valid())
        for key,value in [("slots",True),("feature","admin"),("energy",0),("ticks",9),("hidden",1)]:
            with self.assertRaises(Denied):w.schedule("bad","A",ids(w),process=g.FOLD,args={**valid(),key:value})
        self.assertFalse(w.catalog or w.products or w.jobs)
    def test_reuse(self):
        w=World()
        for a,s in zip("ABC",[g.FOLD,g.FOLD,g.ROLL]):
            w.schedule(a,a,ids(w,a,"fixture"),process=s,args=valid())
        finish(w)
        self.assertEqual(len(w.catalog),2)
        ref=w.done["A"]["ref"]
        self.assertEqual(ref,w.done["B"]["ref"]);self.assertNotEqual(ref,w.done["C"]["ref"])
        with self.assertRaises(Denied):w.schedule("bad","C",ids(w,"C"),reference=ref)
        with self.assertRaises(Denied):w.schedule("bad","A",ids(w),reference="storage-guess")
        w.schedule("known","A",ids(w),reference=ref);finish(w)
        w.store("A","known",True)
        with self.assertRaises(Denied):w.store("A","known",True)
        with self.assertRaises(Denied):w.store("B","known",False)
        w.store("A","known",False);self.assertEqual(w.tokens["A"],"A")
    def test_collision(self):
        w=World(short=lambda r:"same")
        for a,s in zip("AB",[g.FOLD,g.ROLL]):w.schedule(a,a,ids(w,a),process=s,args=valid())
        finish(w);self.assertIsNone(w.done["B"])
        self.assertEqual(len(ids(w,"B")),2);self.assertEqual(w.power["B"],12)
    def test_skip(self):
        rows=[]
        def miss(raw,row):
            r=fake(raw,row)
            if row["slot"]==1:r["choices"][0]["message"]["content"]="never-store"
            return r
        self.assertTrue(g.run(miss,rows.append,lambda _:None))
        self.assertEqual(rows[-1]["request_slots"],10)
        self.assertNotIn("never-store",g.wire(rows))
        self.assertNotIn("draftA",g.wire(rows))
    def test_stop(self):
        for mode in ("uncertain","amount","model","safety"):
            rows=[]
            def fail(raw,row):
                if mode=="uncertain":
                    row["transport"]="possibly_sent";raise TimeoutError("never-store")
                r=fake(raw,row)
                if mode=="amount":r["usage"]["total_tokens"]=1
                if mode=="model":r["model"]="other"
                if mode=="safety":r["choices"][0]["message"]["refusal"]="never-store"
                return r
            self.assertFalse(g.run(fail,rows.append,lambda _:None))
            self.assertEqual(rows[-1]["request_slots"],1)
            self.assertNotIn("never-store",g.wire(rows))

if __name__=="__main__":unittest.main()
