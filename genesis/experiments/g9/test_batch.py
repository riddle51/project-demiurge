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



def seq(task,windows=(2,1),sleep=False):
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
    def test_research_view(self):
        from audit import inspect_path
        pair=inspect_path("pair",[2,1])
        self.assertEqual(pair["event_ticks"],[25,28])
        self.assertEqual([x["x"] for x in pair["endpoints"]],[14,14,14])
        before=inspect_path("clock",[2])
        bad=inspect_path("clock",[2,2])
        self.assertEqual(bad,dict(tick=30,state=before["state"],error="beyond_horizon",allowed=[1]))
        self.assertEqual(inspect_path("clock",[2,1])["event_ticks"],[23,30,34])
    def test_segments(self):
        for task in METRIC:
            base,_=plan(task)
            initial=kernel(dict(task=task,file=seed(task),windows=0))["now"]
            for spans in [(1,1,1),(1,2),(2,1)]:
                file=seed(task)
                seen=[]
                for n in spans:
                    chunk=kernel(dict(task=task,file=file,windows=n))
                    seen+=chunk["trace"]
                    file=chunk["file"]
                self.assertEqual(file,base["file"])
                self.assertEqual(seen,base["trace"])
                self.assertEqual(evidence(task,initial,seen),[23,30,34] if task=="clock" else [25,28])
                with self.assertRaises(ValueError):evidence(task,initial,seen[1:])
        # Same T22 and T30 X despite two real between-tick relocations.
        self.assertEqual(initial["x"],seen[7]["after"]["x"])
    def test_contract(self):
        for tick in (22,26,30):
            plain=offer(tick,"plain")
            schema=offer(tick,"enum")
            values=schema["function"]["parameters"]["properties"]["windows"].pop("enum")
            self.assertEqual(values,[1] if tick==30 else [1,2])
            self.assertEqual(schema,plain)
            self.assertEqual(plain,WAIT)
            for n in range(-2,8):
                self.assertEqual(check_interval(tick,n)["accepted"],n in values)
        with self.assertRaises(ValueError):check_interval(22,True)
        self.assertIsNone(check_interval(22,1000000)["requested"])
    def test_rejections(self):
        bad=fixture(10,"observe",dict(windows=2))
        ok,rows,inputs,files=simulate([fixture(1,"observe",dict(windows=2)),bad,
            fixture(1,"observe",dict(windows=-1)),fixture(1,"observe",dict(windows=9)),
            fixture(1,"observe",dict(windows=0))])
        self.assertTrue(ok)
        self.assertEqual(len(inputs),5)
        self.assertEqual(list(files),["clock-plain-30"])
        self.assertEqual([r["interval"]["reason"] for r in rows if "interval" in r and not r["interval"]["accepted"]],
                         ["beyond_horizon","nonpositive","above_limit","nonpositive"])
    def test_clean(self):
        ok,rows,inputs,files=simulate(sum([seq(task) for task,_ in DECK],[]))
        self.assertTrue(ok)
        self.assertEqual(len(files),8)
        self.assertEqual([r["understood"] for r in rows if "correct" in r],[True]*4)
        for a,b in [(0,6),(9,3)]:
            for delta in range(3):
                plain,enum=inputs[a+delta],inputs[b+delta]
                if delta<2:
                    values=enum["tools"][0]["function"]["parameters"]["properties"]["windows"].pop("enum")
                    self.assertEqual(values,[1] if delta else [1,2])
                self.assertEqual(plain,enum)
        for r in inputs:
            self.assertNotIn("status",wire(r))
            self.assertNotIn("source",wire(r))
            self.assertNotIn("expected",wire(r))
    def test_maximum(self):
        ok,rows,inputs,files=simulate(sum([seq(task,(1,1,1),True) for task,_ in DECK],[]))
        self.assertTrue(ok)
        self.assertEqual(len(inputs),32)
        self.assertEqual(len(files),12)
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
