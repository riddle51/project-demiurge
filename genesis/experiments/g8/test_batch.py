import unittest
from batch import *
def fixture(i,name,args):
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="f"+str(i),function=dict(name=name,arguments=wire(args)))])
    return dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
           usage=dict(prompt_tokens=123,completion_tokens=40,total_tokens=163,
                      prompt_tokens_details=dict(cached_tokens=2),completion_tokens_details=dict(reasoning_tokens=12)))

SECRET="PRIVATE_MARKER"
def simulate(sequence):
    rows,inputs,files=[],[],{}
    def send(body,row):
        inputs.append(strict(body))
        row.update(transport="response",http=200)
        return sequence[len(inputs)-1]
    ok=batch(send,rows.append,files.__setitem__)
    return ok,rows,inputs,files



def seq(task,windows=(2,2),sleep=False):
    replies=[]
    for j,n in enumerate(windows):
        if sleep and j<2:
            d=fixture(0,"unused",{})
            d["choices"]=[dict(finish_reason="stop",message=dict(role="assistant",content=wire(dict(dream=SECRET))))]
            replies.extend([fixture(10+j,"sleep",{}),d])
        replies.append(fixture(j,"observe",dict(windows=n)))
    replies.append(fixture(20,"report",dict(id="lamp-001" if task=="clock" else "rover-003",
                                            count=STATES[task][2],energy=STATES[task][3])))
    return replies

class Checks(unittest.TestCase):
    def test_continuations(self):
        for task in METRIC:
            base,_=plan(task)
            for spans in [(1,1,1,1),(1,1,2),(1,2,1),(2,1,1),(2,2)]:
                file=seed(task)
                seen=[]
                for n in spans:
                    chunk=kernel(dict(task=task,file=file,windows=n))
                    seen+=chunk["trace"]
                    file=chunk["file"]
                self.assertEqual(file,base["file"])
                self.assertEqual(seen,base["trace"])
            col=render(seen,"columns")
            restored=[{s:{k:v[j] for k,v in a.items()} for s,a in col.items()} for j in range(16)]
            self.assertEqual(restored,render(seen,"rows"))
            if task=="clock":
                self.assertEqual([r["after"]["tick"] for r in seen if r["after"]["light"]],[8,15,19])
                self.assertEqual(base["status"][4:8],["unpowered"]*4)
            else:
                self.assertEqual(base["status"],["done"]*16)
                self.assertEqual(seen[3]["before"]["x"],18)
    def test_clean(self):
        ok,rows,inputs,files=simulate(sum([seq(task) for task,_ in DECK],[]))
        self.assertTrue(ok)
        self.assertEqual(len(files),8)
        self.assertEqual([r["understood"] for r in rows if "correct" in r],[True]*4)
        self.assertEqual(inputs[0],inputs[6])
        self.assertEqual(inputs[3],inputs[9])
        for r in inputs:
            self.assertNotIn("status",wire(r))
            self.assertNotIn("source",wire(r))
            self.assertNotIn("expected",wire(r))
    def test_maximum(self):
        ok,rows,inputs,files=simulate(sum([seq(task,(1,1,1,1),True) for task,_ in DECK],[]))
        self.assertTrue(ok)
        self.assertEqual(len(inputs),36)
        self.assertEqual(len(files),16)
        self.assertNotIn(SECRET,wire(rows))
        self.assertEqual(sum("compact_bytes" in r for r in rows),8)
        for r in inputs:
            if "tools" not in r:
                self.assertFalse({"thinking_budget","reasoning_effort"}&r.keys())
                self.assertEqual(r["max_completion_tokens"],8192)
            elif SECRET in wire(r["messages"][0]):
                self.assertEqual(set(strict(r["messages"][0]["content"])),{"memory","observation"})
        self.assertLess(CAP,5)
        self.assertLess(RISK,10)
    def test_failures(self):
        bad=fixture(1,SECRET,{})
        ok,rows,inputs,_=simulate([bad,fixture(2,"observe",dict(windows=3))]+seq("clock")+seq("pair"))
        self.assertTrue(ok)
        self.assertEqual(len(inputs),8)
        self.assertNotIn(SECRET,wire(rows))
        self.assertTrue(any(r.get("outcome")=="invalid_interval" for r in rows))
        for key in ("usage","duplicate","policy"):
            calls=seq("clock")
            if key=="usage":calls[0]["usage"]["total_tokens"]=1
            if key=="duplicate":calls[1]=calls[0]
            if key=="policy":calls[0]["choices"][0]["finish_reason"]="content_filter"
            ok,rows,inputs,_=simulate(calls)
            self.assertFalse(ok)
            self.assertEqual(len(inputs),2 if key=="duplicate" else 1)
if __name__=="__main__":unittest.main()
