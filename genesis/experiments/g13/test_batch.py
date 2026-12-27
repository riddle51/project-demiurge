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
def install(task,source=None):
    dx="1" if task=="east" else "-1"
    code="while (true) { if (card.blank) { self.save = true; } else if (sense."+task+") { self.dx = "+dx+"; } yield; }"
    return fixture(2,"install",dict(id="rover-003",source=code if source is None else source))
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
        for task in TASKS:seq.extend([obs(9,3),obs(1),install(task),obs(3),query(),*rest(),obs(6),report(11)])
        ok,rows,inputs,files=simulate(seq)
        self.assertTrue(ok)
        self.assertEqual(len(inputs),18)
        self.assertEqual(len(files),14)
        self.assertEqual(sum(r.get("understood",False) for r in rows),2)
        self.assertEqual(sum(r.get("query_ok",False) for r in rows),2)
        self.assertEqual(sum(r.get("compact_bytes",0)>0 for r in rows),2)
        self.assertNotIn(SECRET,wire(rows)+wire(files))
        for offset in (0,9):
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
        self.assertEqual(rows[-1]["batch_CNY"],str(D(rows[1]["CNY"])*18))
    def test_grant(self):
        scope=Scope()
        def window(i):
            call=obs(i)["choices"][0]["message"]
            v=kernel(dict(task="east",file=seed("east"),pre=1,windows=[],source=None))["actual"]["visible"]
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
    def test_pair_replay(self):
        for task in TASKS:
            src=strict(install(task)["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"])["source"]
            def path(w):return kernel(dict(task=task,file=seed(task),pre=0,source=src,windows=w))
            a,b=path([1,1]),path([2])
            for k in a:
                self.assertEqual(a[k]["file"],b[k]["file"])
                self.assertEqual(a[k]["audit"],b[k]["audit"])
                self.assertEqual(a[k]["file"]["log"][-1]["command"]["source"],src)
            self.assertTrue(a["actual"]["score"]["success"])
            self.assertEqual(a["actual"]["score"]["loaded"],48)
            self.assertIsNone(a["control"]["score"]["save"])
            self.assertEqual(a["control"]["audit"][0]["donor"],0)
            self.assertEqual(a["actual"]["score"]["blockedOpportunities"],int(task=="east"))
    def test_optional_and_misses(self):
        ok,rows,inputs,files=simulate([report(),report()])
        self.assertTrue(ok and not files)
        self.assertEqual(len(inputs),2)
        ok,rows,inputs,files=simulate([install("east"),obs(3),query("before."+SECRET),query(),report()])
        self.assertTrue(ok)
        self.assertEqual(len(inputs),5)
        self.assertNotIn(SECRET,wire(rows)+wire(files))
        self.assertTrue(any(r.get("code")=="unoffered_tool" for r in rows))
        self.assertNotIn("query",offered(inputs[3]))
        self.assertNotIn(SECRET,wire(inputs[4]))
    def test_source(self):
        ok,rows,inputs,files=simulate([install("east","yield; // "+SECRET)])
        self.assertFalse(ok)
        self.assertNotIn(SECRET,wire(rows))
        self.assertFalse(files)
        ok,rows,inputs,files=simulate([install("east","function main() {}"),report()])
        self.assertTrue(ok)
        self.assertTrue(any(r.get("rejected")=="compile" for r in rows))
        self.assertFalse(files)
        ok,rows,inputs,files=simulate([install("east","self.save = true; yield;"),obs(3),report(),report()])
        result=next(r for r in rows if r.get("tag")=="post1" and r["arm"]=="actual")
        self.assertEqual(result["score"]["loaded"],48)
        self.assertFalse(result["score"]["success"])
    def test_latest_only(self):
        ok,rows,inputs,_=simulate([install("east"),obs(1),obs(3),query("true"),report(11),report()])
        self.assertTrue(ok)
        self.assertEqual(next(r["hits"] for r in rows if "hits" in r),[51,52,53,54])
        self.assertNotIn("diagnostic",wire(inputs))
        self.assertNotIn("control",wire(inputs))
        self.assertNotIn("receiverStatus",wire(inputs))
        self.assertNotIn("loaded",wire(inputs))
        self.assertNotIn("query",offered(inputs[4]))
    def test_stop_on_uncertainty(self):
        for failure in ("transport","disk"):
            rows=[]
            def send(body,row):
                if failure=="transport":raise TimeoutError(SECRET)
                return install("east")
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
