import unittest
from batch import *
def fixture(i,name,args):
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="f"+str(i),function=dict(name=name,arguments=wire(args)))])
    return dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
           usage=dict(prompt_tokens=123,completion_tokens=40,total_tokens=163,
                      prompt_tokens_details=dict(cached_tokens=2),completion_tokens_details=dict(reasoning_tokens=12)))

ID="lamp-001"
REF={"flip":"while(true){self.light=cell.energy>=6&&!self.light;yield;}","pair":"while(true){if(self.x%2===0){self.dx=1;}else{self.dx=-1;}yield;}","clock":"let n=0;while(true){if(cell.energy%2===0){n++;self.light=n%2===0;}else{self.light=false;}yield;}"}
SECRET="PRIVATE_MARKER"
def program(task,body=None):
    return dict(id="rover-003" if task=="pair" else ID,source="function* main(){"+(body if body is not None else REF[task])+"}")
def write(task,body=None):return fixture(1,"install",program(task,body))
def answer(task,matched=1):
    return fixture(2,"report",dict(id=program(task)["id"],count={"flip":3,"pair":4,"clock":1}[task],
                    energy=308 if task=="pair" else 5,matched=matched))
def simulate(sequence):
    rows,inputs,files=[],[],{}
    def send(body,row):
        inputs.append(strict(body))
        row.update(transport="response",http=200)
        return sequence[len(inputs)-1]
    ok=batch(send,rows.append,files.__setitem__)
    return ok,rows,inputs,files


class Checks(unittest.TestCase):
    def test_diagnostics(self):
        for body,stage,token in [
            ("\n"+SECRET+";","binding","identifier"),
            ("\nself."+SECRET+"=1;","port","member"),
            ("\nself.light=cell."+SECRET+";","port","member"),
            ("\nlet x = 1 / 2;","lexer","operator"),
            ("\nlet x = 1 yield;","parser","keyword"),
            ("\nif(true){let a=2;}","binding","keyword"),
            ("\nlet x = 1","parser","end"),
            ("\nself.light=1000001;","parser","integer"),
            ("\nwhile(true) yield;","parser","keyword")]:
            with self.subTest(stage=stage,token=token):
                s=kernel(dict(op="install",task="flip",**program("flip",body)))
                self.assertFalse(s["compiled"])
                d=s["diagnostic"]
                self.assertEqual((d["stage"],d["token"],d["line"]),(stage,token,2))
                self.assertNotIn(SECRET,wire(s))
        self.assertEqual(kernel(dict(op="install",task="flip",**program("flip","yield;"*200)))["diagnostic"]["stage"],"limit")
    def test_pairing(self):
        ok,rows,inputs,files=simulate([r for task in TASKS for r in (write(task),answer(task),answer(task))])
        self.assertTrue(ok)
        self.assertEqual(len(files),6)
        self.assertEqual([r["score"]["settled"] for r in rows if "score" in r],[True]*3)
        self.assertEqual([r["understood"] for r in rows if "correct" in r],[True]*6)
        for i in (1,4,7):
            a,b=inputs[i:i+2]
            self.assertNotEqual(a["messages"].pop(2),b["messages"].pop(2))
            self.assertEqual(a,b)
        arms=[r for r in rows if "arm" in r]
        self.assertEqual([r["expected"]["count"] for r in arms],[3,1,4,3,1,1])
        for index,tick in [(4,3),(5,4)]:
            self.assertEqual([r["after"]["tick"] for r in arms[index]["trace"] if r["after"]["self.light"]],[tick])
    def test_counterexamples(self):
        for task,src in [("flip","while(true){self.light=!self.light;yield;}"),
                         ("pair","let d=1;while(true){self.dx=d;d=-d;yield;}"),
                         ("clock","while(true){self.light=cell.energy%2===0;yield;}")]:
            s=kernel(dict(task=task,op="install",**program(task,src)))
            self.assertTrue(s["compiled"])
            self.assertFalse(s["settled"])
        ok,rows,inputs,_=simulate([write("flip","yield;"),answer("flip",2),answer("flip"),
                                  write("pair","let x=;"),write("clock","break;")])
        self.assertTrue(ok)
        self.assertEqual(len(inputs),5)
        self.assertFalse(next(r for r in rows if "domain" in r)["domain"])
    def test_misses(self):
        bad=fixture(1,SECRET,dict(value=SECRET))
        ok,rows,inputs,files=simulate([bad,write("pair","let "+SECRET+"=;"),write("clock"),bad,answer("clock")])
        self.assertTrue(ok)
        self.assertEqual([r["code"] for r in rows if "code" in r],["unoffered_tool"]*2)
        self.assertEqual(len(files),2)
        self.assertNotIn(SECRET,wire(rows))
        self.assertEqual(D(rows[-1]["batch_CNY"]),5*D(rows[1]["CNY"]))
    def test_stops(self):
        for key in ("usage","choices","policy","refusal"):
            bad=write("flip")
            if key=="usage":bad["usage"]["total_tokens"]=0
            if key=="choices":bad["choices"]=[]
            if key=="refusal":bad["choices"][0]["message"]["refusal"]=SECRET
            if key=="policy":bad["choices"][0]["finish_reason"]="content_filter"
            ok,rows,inputs,_=simulate([bad])
            self.assertFalse(ok)
            self.assertEqual(len(inputs),1)
        rows=[]
        def fail(body,row):
            row.update(transport="possibly_sent")
            raise OSError(SECRET)
        self.assertFalse(batch(fail,rows.append,None))
        self.assertEqual(rows[-1]["request_slots"],1)
        self.assertNotIn(SECRET,wire(rows))
    def test_all_sleep(self):
        seq=[]
        for task in TASKS:
            d=answer(task)
            d["choices"]=[dict(finish_reason="stop",message=dict(role="assistant",content=wire(dict(dream=SECRET))))]
            seq+=[write(task)]+[fixture(3,"sleep",{}),d,answer(task)]*2
        ok,rows,inputs,_=simulate(seq)
        self.assertTrue(ok)
        self.assertEqual(len(inputs),21)
        self.assertNotIn(SECRET,wire(rows))
        self.assertEqual(sum("compact_bytes" in r for r in rows),6)
        for request in inputs:
            if "tools" not in request:
                self.assertFalse({"thinking_budget","reasoning_effort"}&request.keys())
            elif SECRET in wire(request):
                self.assertEqual(len(request["messages"]),1)
                self.assertEqual(set(strict(request["messages"][0]["content"])),{"memory","observation"})
        self.assertLess(CAP,5)
        self.assertLess(RISK,10)
if __name__=="__main__":unittest.main()
