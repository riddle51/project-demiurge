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



def obs(i,n=1):return fixture(i,"observe",dict(windows=n))
A="if (card.blank) { self.save = true; }"
B="if (card.ready) { self.load = true; }"
CODE=dict(store=A+" yield;",adopt=B+" yield;",switch=A+" else "+B+" yield;")
def install(task,source=None):
    return fixture(2,"install",dict(id="rover-003",source=CODE[task] if source is None else source))
def report(energy=20):return fixture(8,"report",dict(id="rover-003",count=0,energy=energy))
def query(expr="before.energy > after.energy"):return fixture(4,"query",dict(expression=expr))
def rest():
    memory=fixture(0,"unused",{})
    memory["choices"]=[dict(finish_reason="stop",message=dict(role="assistant",content=wire(dict(dream=SECRET))))]
    return [fixture(5,"sleep",{}),memory]
def offered(body):return [t["function"]["name"] for t in body.get("tools",[])]

class Checks(unittest.TestCase):
    def test_ceiling_and_flow(self):
        seq=[]
        for task in TASKS:seq.extend([obs(9,3),obs(1),install(task),obs(3),query(),*rest(),obs(6),report(14 if task=='adopt' else 17)])
        ok,rows,inputs,files=simulate(seq)
        self.assertTrue(ok)
        self.assertEqual(len(inputs),27)
        self.assertEqual(len(files),24)
        self.assertEqual(sum(r.get("understood",False) for r in rows),3)
        self.assertEqual(sum(r.get("query_ok",False) for r in rows),3)
        self.assertEqual(sum(r.get("compact_bytes",0)>0 for r in rows),3)
        self.assertNotIn(SECRET,wire(rows)+wire(files))
        for offset in (0,9,18):
            a=inputs[offset:offset+9]
            self.assertEqual(a[0]["thinking_budget"],256)
            self.assertEqual(a[3]["thinking_budget"],128)
            self.assertNotIn("install",offered(a[3]))
            self.assertNotIn("query",offered(a[3]))
            self.assertIn("query",offered(a[4]))
            self.assertNotIn("query",offered(a[5]))
            self.assertFalse({"thinking_budget","reasoning_effort","tools"}&a[6].keys())
            self.assertEqual(len(a[7]["messages"]),1)
            self.assertNotIn("trace",wire(a[7]["messages"]))
            self.assertNotIn("query",offered(a[8]))
            self.assertEqual(offered(a[8]),["report"])
            self.assertNotIn("rover-058",wire(a))
            self.assertNotIn("audit",wire(a))
        self.assertLess(CAP,5)
        self.assertLess(RISK,10)
        self.assertEqual(rows[-1]["batch_CNY"],str(D(rows[1]["CNY"])*27))
    def test_grant(self):
        scope=Scope()
        def window(i):
            call=obs(i)["choices"][0]["message"]
            v=kernel(dict(task="store",file=seed("store"),pre=1,windows=[],source=None))["actual"]["visible"]
            scope.observe([],call,v)
            return scope.ctx
        old=window(1)
        current=window(2)
        with self.assertRaises(ValueError):old.run("true")
        self.assertFalse(scope.query("before.PRIVATE_MARKER")["ok"])
        self.assertFalse(window(3).available())
        scope=Scope()
        old=window(4)
        scope.sleep()
        with self.assertRaises(ValueError):old.run("true")
        self.assertFalse(window(5).available())
    def test_paired_history(self):
        for task in TASKS:
            def run(source,w):return kernel(dict(task=task,file=seed(task),pre=1,source=source,windows=w))
            pre=run(None,[])
            self.assertEqual(pre["actual"]["visible"],pre["control"]["visible"])
            one,two=run(CODE[task],[2]),run(CODE[task],[1,1])
            for arm in one:
                self.assertEqual(one[arm]["file"],two[arm]["file"])
                self.assertEqual(one[arm]["audit"],two[arm]["audit"])
                self.assertTrue(one[arm]["score"]["success"])
                self.assertEqual(one[arm]["file"]["log"][-1]["command"]["source"],CODE[task])
            self.assertNotEqual(one["actual"]["score"]["ready"],one["control"]["score"]["ready"])
    def test_controls(self):
        for task,source in [("store","self.save = true; yield;"),("adopt","self.load = true; yield;"),
                            ("switch",CODE["store"]),("store","if (card.blank === 1) { self.save = true; } yield;"),
                            ("store","while (true) { self.save = true; yield; }")]:
            result=kernel(dict(task=task,file=seed(task),pre=0,source=source,windows=[1]))
            self.assertFalse(all(r["score"]["success"] for r in result.values()))
        self.assertEqual(result["actual"]["score"]["effects"][1],"refused")
    def test_optional(self):
        ok,rows,inputs,files=simulate([report() for _ in TASKS])
        self.assertTrue(ok and not files)
        self.assertEqual(len(inputs),3)
        ok,rows,inputs,files=simulate([install("store"),obs(3),query("before."+SECRET),query(),report(),report()])
        self.assertTrue(ok)
        self.assertEqual(len(inputs),6)
        self.assertNotIn(SECRET,wire(rows)+wire(files))
        self.assertTrue(any(r.get("code")=="unoffered_tool" for r in rows))
        self.assertNotIn("query",offered(inputs[3]))
        self.assertNotIn(SECRET,wire(inputs[4:]))
    def test_source(self):
        ok,rows,inputs,files=simulate([install("store","yield; // "+SECRET)])
        self.assertFalse(ok)
        self.assertNotIn(SECRET,wire(rows))
        self.assertFalse(files)
        ok,rows,inputs,files=simulate([install("store","function main() {}"),report(),report()])
        self.assertTrue(ok)
        self.assertTrue(any(r.get("rejected")=="compile" for r in rows))
        self.assertFalse(files)
    def test_latest_only(self):
        ok,rows,inputs,_=simulate([install("store"),obs(1),obs(3),query("true"),report(17),report(),report()])
        self.assertTrue(ok)
        self.assertEqual(next(r["hits"] for r in rows if "hits" in r),[52,53,54,55])
        self.assertNotIn("diagnostic",wire(inputs))
        self.assertNotIn("control",wire(inputs))
        self.assertNotIn("receiverStatus",wire(inputs))
        self.assertNotIn("resumed",wire(inputs))
        self.assertNotIn("query",offered(inputs[4]))
    def test_stop_on_uncertainty(self):
        for failure in ("transport","disk"):
            rows=[]
            def send(body,row):
                if failure=="transport":raise TimeoutError(SECRET)
                return install("store")
            def save(name,record):raise OSError(SECRET)
            self.assertFalse(batch(send,rows.append,save))
            self.assertEqual(rows[-1]["request_slots"],1)
            self.assertNotIn(SECRET,wire(rows))
            self.assertEqual(rows[-2]["stopped"],"TimeoutError" if failure=="transport" else "OSError")
    def test_fatal(self):
        for error in ("usage","safety","duplicate"):
            seq=[obs(1),fixture(1,"report",dict(id="rover-003",count=0,energy=20))]
            if error=="usage":seq[0]["usage"]["total_tokens"]=0
            if error=="safety":seq[0]["choices"][0]["finish_reason"]="content_filter"
            ok,rows,inputs,_=simulate(seq)
            self.assertFalse(ok)
            self.assertEqual(len(inputs),2 if error=="duplicate" else 1)
if __name__=="__main__":unittest.main()
