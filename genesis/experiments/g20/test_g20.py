"""Network-free G20 tests. Only injected decisions and mocked receipts."""
import io
import os
import sys
from contextlib import redirect_stdout
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import runner as r
from basin import Basin, valid

CODE="def build(first, second):\n    bag = fold(first)\n    seal_sides(bag, second)\n    return bag"
WISH="def build(first, second):\n    return make_container(first, second)"
def draft(first="m01",second="m02",process=CODE):
    return dict(first=first,second=second,process=process)

def finish(w):
    w.advance();w.advance()

def synth(raw,row,scenario=True):
    body=r.strict(raw)
    assert body["thinking_budget"]==256 and body["max_completion_tokens"]==2048
    a,t=row["actor"],row["tick"]
    local=r.strict(body["messages"][0]["content"].split("\n",1)[1])["now"]
    assert local["actor"]==a
    name,args="wait",{}
    if not scenario:pass
    elif a=="A" and t==0:name,args="invent",draft()
    elif a=="A" and t==2:name,args="share",dict(ref=local["recipes"][0]["ref"])
    elif a=="B" and t==3:
        name,args="make",dict(ref=local["recipes"][0]["ref"],first="m03",second="m04")
    elif (a,t) in (("A",3),("B",5)):
        name,args="put",dict(product=local["products"][0]["id"])
    elif a in "AB" and t==9:
        name,args="take",dict(product=local["products"][0]["id"])
    row.update(http=200,transport="response")
    fn=dict(name=name,arguments=r.wire(args))
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="mock",function=fn)])
    return dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
        usage=dict(prompt_tokens=500,prompt_tokens_details=dict(cached_tokens=0),completion_tokens=300,
                   completion_tokens_details=dict(reasoning_tokens=256),total_tokens=800))

def noop(s):pass

class Tests(unittest.TestCase):
    def test_cli_restart(self):
        def cli(*args):
            out=io.StringIO()
            with patch.object(sys,"argv",["runner.py",*args]),redirect_stdout(out):
                r.main()
            return r.strict(out.getvalue())
        with tempfile.TemporaryDirectory() as tmp,patch.object(r,"ROOT",Path(tmp)/"world"), \
            patch.object(r,"transport",synth),patch.dict(os.environ,DASHSCOPE_API_KEY="offline"), \
            patch.object(r.url,"getproxies",return_value={"https":"mock"}),patch.object(r.url,"proxy_bypass",return_value=False):
            cli("init")
            with self.assertRaises(FileExistsError):cli("init")
            self.assertEqual(cli("next","--live","--one")["wake"],1)
            q=cli("next","--live")
            self.assertEqual(q["wake"],3)
            self.assertNotIn("m01",q["prompt"])
            self.assertNotIn("history",q["prompt"])
            self.assertEqual(cli("status")["pending"],q["pending"])
            with self.assertRaises(ValueError):cli("next","--live")
            with self.assertRaises(ValueError):cli("record","--ticket","wrong","--word","accept")
            with self.assertRaises(ValueError):cli("record","--ticket",q["pending"],"--word","Accept")
            cli("record","--ticket",q["pending"],"--word","accept")
            with self.assertRaises(ValueError):cli("record","--ticket",q["pending"],"--word","accept")
            final=cli("next","--live")
            self.assertEqual((final["phase"],final["wake"],final["luna"]),("done",36,1))
            self.assertEqual(set(final["retrieved"]),set("AB"))
            result=cli("export")
            self.assertEqual(result["origin"]["p03B"]["source"],"from A")
            self.assertTrue(result["receipts"]["p03B"]["reused"])
            self.assertNotIn("def build",r.wire(result))
            self.assertEqual(len([x for x in result["journal"] if x["kind"]=="flash_response"]),36)
            state=r.strict((r.ROOT/"state.json").read_bytes())
            self.assertEqual([len(h) for h in state["world"]["history"].values()],[12]*3)
            self.assertEqual(state["world"]["lost"],["C"])
            self.assertNotIn("def build(first, second):\n    bag",r.wire(state["world"]["history"]["B"]).replace("\\n","\n"))
            with self.assertRaises(ValueError):cli("next","--live")

    def test_reject_and_clarify(self):
        for word in ("reject","clarify","miss"):
            w=Basin()
            w.apply("A","invent",draft())
            w.decide(w.queue[0]["ticket"],word)
            finish(w)
            self.assertFalse(w.jobs or w.catalog or w.products or w.used)
            self.assertEqual(w.power["A"],12)
            self.assertEqual(w.inbox["A"][-1]["verdict"],word)

    def test_access(self):
        for first,second in (("m03","m04"),("m01","m01"),("m99","m02")):
            w=Basin()
            w.apply("A","invent",draft(first,second))
            self.assertFalse(w.queue)
        w=Basin()
        w.site["A"]=2
        w.apply("A","invent",draft())
        self.assertFalse(w.queue)
        self.assertNotIn("m03",r.build(Basin(),"A").decode())
        w=Basin()
        w.history["A"].append("private-history")
        self.assertNotIn("private-history",r.build(w,"B").decode())
        self.assertNotIn("private-history",r.build(w,"C").decode())

    def test_contest(self):
        w=Basin()
        for a in "AB":w.apply(a,"invent",draft("m07","m08"))
        for _ in range(2):w.decide(w.queue[0]["ticket"],"accept")
        self.assertFalse(w.used)
        w=Basin.restore(r.strict(r.wire(w.snapshot())))
        finish(w)
        self.assertEqual((len(w.used),len(w.products),w.power["B"]),(2,1,12))
        self.assertEqual(w.inbox["B"][-1]["result"],"commit_denied")
        self.assertEqual(w.power["C"],12)

    def test_transfer_and_discovery(self):
        w=Basin()
        w.apply("A","invent",draft())
        w.apply("B","invent",draft("m03","m04"))
        for _ in range(2):w.decide(w.queue[0]["ticket"],"accept")
        finish(w)
        self.assertEqual(len(w.catalog),1)
        ref=next(iter(w.catalog))
        w.apply("A","share",dict(ref=ref))
        w.apply("A","collect",dict(item="m07"))
        w.apply("C","make",dict(ref=ref,first="m07",second="m08"))
        self.assertFalse(w.jobs)
        self.assertEqual(w.inbox["C"][-1]["result"],"unavailable")

    def test_stale(self):
        w=Basin()
        w.apply("A","invent",draft())
        w.access.remove("A")
        w.decide(w.queue[0]["ticket"],"accept")
        self.assertFalse(w.jobs or w.products)
        w=Basin()
        w.apply("A","invent",draft())
        w.decide(w.queue[0]["ticket"],"accept")
        w.site["A"]=3
        finish(w)
        self.assertFalse(w.catalog or w.used)

    def test_semantic_risk(self):
        self.assertFalse(valid(CODE.replace("fold(first)","fold(m01)")))
        w=Basin()
        w.apply("A","invent",draft(process=WISH))
        w.decide(w.queue[0]["ticket"],"accept")
        finish(w)
        self.assertEqual(len(w.products),1)

    def test_independent_permissions(self):
        w=Basin()
        w.readers.remove("A")
        self.assertEqual(w.view_local("A")["materials"],[])
        w.apply("A","invent",draft())
        self.assertEqual(len(w.queue),1)
        w.access.remove("B")
        self.assertTrue(w.view_local("B")["materials"])
        w.apply("B","invent",draft("m03","m04"))
        self.assertEqual(len(w.queue),1)

    def test_pending_wave(self):
        s=r.initial()
        def authors(raw,row):
            msg=synth(raw,row,scenario=False)
            first,second={"A":("m01","m02"),"B":("m03","m04"),"C":("m05","m06")}[row["actor"]]
            fn=msg["choices"][0]["message"]["tool_calls"][0]["function"]
            fn.update(name="invent",arguments=r.wire(draft(first,second)))
            return msg
        tickets=set()
        for n in range(12):
            out=r.batch(s,noop,authors)
            self.assertEqual(out["wake"],3*(1+n//3))
            tickets.add(out["pending"])
            s=r.strict(r.wire(s))
            r.record(s,out["pending"],"clarify")
            s=r.strict(r.wire(s))
        self.assertEqual(len(tickets),12)
        self.assertEqual(r.batch(s,noop,authors)["phase"],"done")
        self.assertEqual(s["world"]["calls"],12)
        self.assertEqual(s["slots"],36)
        self.assertFalse(s["world"]["used"])

    def test_same_tick(self):
        w=Basin()
        w.apply("A","invent",draft())
        w.decide(w.queue[0]["ticket"],"accept")
        finish(w)
        ref=next(iter(w.catalog))
        before=dict(w.refs["B"])
        w.apply("A","share",dict(ref=ref))
        w.apply("B","invent",draft("m03","m04"),before)
        self.assertNotIn(ref,w.queue[0]["known"])
        self.assertIn(ref,w.refs["B"])
        w.decide(w.queue[0]["ticket"],"accept")
        finish(w)
        self.assertTrue(w.done["p02B"]["reused"])
        self.assertNotIn("reused",w.inbox["B"][-1])

    def test_no_retry(self):
        for mode in ("network","model","billing","refusal"):
            s=r.initial()
            snapshots=[]
            def fail(raw,row):
                if mode=="network":raise TimeoutError("private")
                result=synth(raw,row)
                if mode=="model":result["model"]="private"
                if mode=="billing":result["usage"]["total_tokens"]=0
                if mode=="refusal":result["choices"][0]["message"]["refusal"]="private"
                return result
            self.assertEqual(r.batch(s,lambda d:snapshots.append(r.wire(d)),fail)["phase"],"stopped")
            self.assertNotIn("private",r.wire(s["journal"]))
            for saved in snapshots:
                with self.assertRaises(ValueError):r.batch(r.strict(saved),noop,synth)

    def test_actor_miss(self):
        s=r.initial()
        def broken(raw,row):
            row.update(http=200,transport="response")
            x=synth(r.build(Basin(),"C"),dict(actor="C",tick=0))
            x["choices"][0]["message"]["content"]="private"
            return x
        self.assertEqual(r.batch(s,noop,broken)["wake"],36)
        self.assertEqual(s["world"]["calls"],0)
        self.assertNotIn("private",r.wire(s["journal"]))

if __name__=="__main__":unittest.main()
