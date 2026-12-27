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



from context import evaluate
from outcomes import observed,adjacent
EXPR={"dark":"before.energy > after.energy && !after.light","rise":"previous.energy < before.energy",
      "east":"after.x > before.x","shift":"previous.x !== before.x"}

def sequence(n=2,sleep=False,use=True):
    seq=[]
    def rest(i):
        d=fixture(i,"unused",{})
        d["choices"]=[dict(finish_reason="stop",message=dict(role="assistant",content=wire(dict(dream=SECRET))))]
        seq.extend([fixture(i,"sleep",{}),d])
    for task in TASKS:
        if sleep:rest(8)
        seq.append(fixture(1,"observe",dict(windows=n)))
        for index,(metric,_) in enumerate(TASKS[task]):
            for access in ([False,True] if index==int(task=="pair") else [True,False]):
                if access and use:seq.append(fixture(2,"query",dict(expression=EXPR[metric])))
                if sleep:rest(3)
                answer=dict(id="lamp-001" if task=="clock" else "rover-003",
                            energy=(5 if n==1 else 1) if task=="clock" else 317,
                            count=len([t for t in EXPECTED[metric] if t<=(30 if task=="clock" else 34)+4*n]))
                seq.append(fixture(4,"report",answer))
    return seq

class Checks(unittest.TestCase):
    def setUp(self):
        self.v=kernel(dict(task="pair",file=seed("pair"),windows=2))["visible"]
        self.call=fixture(1,"observe",dict(windows=2))["choices"][0]["message"]
    def ctx(self,enabled=True):
        return Context([],self.call,self.v,"question",enabled)
    def test_local_grant(self):
        c=self.ctx()
        self.assertEqual(c.run(EXPR["shift"])["result"],{"from":35,"through":42,"count":3,"hits":[36,38,41]})
        with self.assertRaises(ValueError):c.run("true")
        with self.assertRaises(ValueError):self.ctx(False).run("true")
        for op in ("erase","replace","compact"):
            c=self.ctx()
            if op=="erase":c.messages.pop(1)
            if op=="replace":c.messages[1]=dict(role="user",content=wire(self.v))
            if op=="compact":c.compact(wire(self.v),self.v["initial"])
            with self.assertRaises(ValueError):c.run("true")
    def test_permissions(self):
        for expr in ("after.status","before.light","previous.secret","history.x","after.x=5","while(true){}",
                     "console.log(1)","this","after.constructor","after.x","after.x % 0 > 1",
                     "after.x === 14 || before.status","true".ljust(257),"好"*86):
            c=self.ctx()
            result=c.run(expr)
            self.assertFalse(result["ok"],expr)
            self.assertFalse(c.available())
            self.assertNotIn("result",result)
        self.assertTrue(self.ctx().run("true".ljust(256))["ok"])
        for case in ("hidden","gap","oversized","empty","id"):
            v=strict(wire(self.v))
            if case=="hidden":v["trace"][0]["before"]["status"]="done"
            if case=="gap":v["trace"][1]["before"]["tick"]+=1
            if case=="oversized":v["trace"].append(v["trace"][0])
            if case=="empty":v["trace"]=[]
            if case=="id":v["id"]="other"
            with self.assertRaises(subprocess.CalledProcessError):evaluate(dict(visible=v,expression="true"))
    def test_pairs(self):
        for n in (1,2):
            ok,rows,inputs,files=simulate(sequence(n))
            self.assertTrue(ok)
            self.assertEqual(len(inputs),14)
            self.assertEqual(len(files),2)
            self.assertEqual([r["exact_hits"] for r in rows if "query_ok" in r],[True]*4)
            self.assertEqual([r["understood"] for r in rows if "correct" in r],[True]*8)
            for direct,access in [(1,2),(6,4),(10,8),(11,12)]:
                a,b=inputs[direct],strict(wire(inputs[access]))
                self.assertEqual(b["tools"].pop(),QUERY)
                self.assertEqual(a,b)
                self.assertNotIn("status",wire(strict(a["messages"][-2]["content"])["stdout"]))
                self.assertNotIn("source",wire(a))
                self.assertNotIn("expected",wire(a))
    def test_optional(self):
        ok,rows,inputs,_=simulate(sequence(use=False))
        self.assertTrue(ok)
        self.assertEqual(len(inputs),10)
        self.assertFalse(any("query_ok" in r for r in rows))
    def test_maximum(self):
        series=sequence(sleep=True)
        for i in (17,0):series.insert(i,fixture(99,"observe",dict(windows=3)))
        ok,rows,inputs,files=simulate(series)
        self.assertTrue(ok)
        self.assertEqual(len(inputs),36)
        self.assertEqual(len(files),2)
        self.assertLess(CAP,5)
        self.assertLess(RISK,10)
        self.assertNotIn(SECRET,wire(rows))
        for req in inputs:
            if "tools" not in req:
                self.assertFalse({"thinking_budget","reasoning_effort"}&req.keys())
                self.assertEqual(req["max_completion_tokens"],8192)
            elif len(req["messages"])==1 and SECRET in wire(req):
                self.assertNotIn(QUERY,req["tools"])
                self.assertEqual(set(strict(req["messages"][0]["content"])),{"memory","observation"})
    def test_sleep_before_query(self):
        seq=sequence(use=False)
        d=sequence(sleep=True)[1]
        seq[2:2]=[fixture(7,"sleep",{}),d]
        ok,rows,inputs,_=simulate(seq)
        self.assertTrue(ok)
        self.assertIn(QUERY,inputs[2]["tools"])
        self.assertEqual(inputs[4]["tools"],[REPORT])
        self.assertNotIn("trace",wire(inputs[4]))
    def test_no_repair(self):
        seq=sequence()
        seq[2]=fixture(2,"query",dict(expression="world."+SECRET))
        ok,rows,inputs,_=simulate(seq)
        self.assertTrue(ok)
        self.assertEqual(len(inputs),14)
        self.assertFalse(next(r for r in rows if "query_ok" in r)["query_ok"])
        self.assertNotIn(SECRET,wire(rows))
        self.assertEqual(sum("correct" in r for r in rows),8)
        self.assertNotIn(QUERY,inputs[3]["tools"])
        self.assertEqual(strict(inputs[3]["messages"][-1]["content"]),reject(38,"reading unavailable"))
        self.assertNotIn(SECRET,wire(inputs[4:]))
        ok,rows,inputs,files=simulate([fixture(1,"observe",dict(windows=3)),fixture(7,"observe",dict(windows=0))]*2)
        self.assertTrue(ok)
        self.assertEqual(len(inputs),4)
        self.assertFalse(files)
    def test_same_count_wrong_ticks(self):
        seq=sequence(n=1)
        # T31..33 are dark. This predicate selects T32..34 instead.
        seq[2]=fixture(2,"query",dict(expression="after.tick > 31"))
        ok,rows,inputs,_=simulate(seq)
        self.assertTrue(ok)
        result=next(r for r in rows if "query_ok" in r)
        self.assertEqual(result["hits"],[32,33,34])
        self.assertFalse(result["exact_hits"])
        self.assertTrue(next(r for r in rows if "understood" in r)["understood"])
    def test_sibling_and_repeated_calls(self):
        # The native schema cannot supply a fact set. Direct and spent grants
        # reject an attempted query at the protocol layer.
        for index,extra in [(1,{}),(2,{"visible":self.v}),(3,{})]:
            seq=sequence()
            seq[index]=fixture(9,"query",dict(expression="true",**extra))
            if index==2:seq.pop(3)
            ok,rows,inputs,files=simulate(seq)
            self.assertTrue(ok)
            self.assertEqual(len(files),2)
            self.assertEqual([r.get("code") for r in rows if r.get("protocol") is False],
                             ["argument_keys" if extra else "unoffered_tool"])
            self.assertEqual(sum("correct" in r for r in rows),7)
    def test_fresh_decision(self):
        seq=[fixture(99,"observe",dict(windows=3))]+sequence(n=1)
        ok,rows,inputs,files=simulate(seq)
        self.assertTrue(ok)
        self.assertEqual(len(inputs),15)
        self.assertEqual(strict(inputs[1]["messages"][-1]["content"]),reject(30,"interval out of range"))
        self.assertEqual(inputs[1]["messages"][-1]["tool_call_id"],"f99")
        self.assertEqual([r["tick"] for r in rows if r.get("transport")=="response"][:2],[30,30])
        self.assertEqual([r["after_rejection"] for r in rows if "visible" in r],[True,False])
        self.assertEqual(files["clock-34"]["tick"],34)
        self.assertEqual(D(rows[-1]["batch_CNY"]),15*D(rows[1]["CNY"]))
    def test_partial(self):
        ports={"sense.east":False,"secret":SECRET}
        short=adjacent(34,ports,"east",5)
        self.assertEqual(short,dict(status="partial",tick=34,stdout={"sense.east":False},stderr="sensor range"))
        self.assertEqual(adjacent(34,ports,"east",1)["status"],"ok")
        self.assertEqual(adjacent(34,ports,"west",3)["stdout"],None)
        self.assertEqual(adjacent(34,ports,"east",True)["stderr"],"invalid type")
        self.assertEqual(adjacent(34,ports,"east",-1)["status"],"rejected")
        with self.assertRaises(ValueError):observed(self.v,12)
        with self.assertRaises(ValueError):observed(self.v,12,public_physical_end=43)
        partial=observed(self.v,12,public_physical_end=42)
        self.assertEqual((partial["status"],partial["tick"],partial["stderr"]),("partial",42,"time boundary"))
        self.assertEqual(partial["stdout"],self.v)
        with self.assertRaises(ValueError):reject(42,"unknown delivery")
    def test_stops(self):
        for case in ("policy","usage","duplicate"):
            seq=sequence()
            if case=="policy":seq[0]["choices"][0]["finish_reason"]="content_filter"
            if case=="usage":seq[0]["usage"]["total_tokens"]=0
            if case=="duplicate":seq[1]["choices"][0]["message"]["tool_calls"][0]["id"]="f1"
            ok,rows,inputs,_=simulate(seq)
            self.assertFalse(ok)
            self.assertEqual(len(inputs),2 if case=="duplicate" else 1)
if __name__=="__main__":unittest.main()
