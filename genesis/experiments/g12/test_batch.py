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



from local_context import evaluate

EXPR={"clock":"before.energy % 2 === 0 && !after.light",
      "pair":"before.x % 2 === 1 && before.x - previous.x >= 2"}

def deck(n=1,use=False,maximum=False):
    replies=[]
    def rest():
        memory=fixture(0,"unused",{})
        memory["choices"]=[dict(finish_reason="stop",message=dict(role="assistant",content=wire(dict(dream=SECRET))))]
        replies.extend([fixture(9,"sleep",{}),memory])
    for task in TASKS:
        if maximum:
            replies.append(fixture(7,"observe",dict(windows=3)))
            rest()
        replies.append(fixture(1,"observe",dict(windows=n)))
        for style in (ORDER if task=="clock" else reversed(ORDER)):
            if use:
                replies.append(fixture(2,"query",dict(expression=EXPR[task])))
            if maximum:
                d=fixture(10,"unused",{})
                d["choices"]=[dict(finish_reason="stop",message=dict(role="assistant",content=wire(dict(dream=SECRET))))]
                replies.extend([fixture(8,"sleep",{}),d])
            answer=dict(id="lamp-001" if task=="clock" else "rover-003",
                        energy=(8 if n==1 else 9) if task=="clock" else 317,
                        count=n)
            replies.append(fixture(3,"report",answer))
    return replies

class Checks(unittest.TestCase):
    def test_equal_prefixes(self):
        ok,rows,inputs,files=simulate(deck())
        self.assertTrue(ok)
        self.assertEqual(len(inputs),10)
        self.assertEqual(len(files),2)
        self.assertEqual(sum(r.get("understood",False) for r in rows),8)
        for indices in [(1,2,3,4),(9,8,7,6)]:
            base,fields,both,current=[strict(wire(inputs[i])) for i in indices]
            for candidate in (current,both):
                msg=candidate["messages"][-2]
                payload=strict(msg["content"])
                self.assertEqual(payload.pop("current"),payload["stdout"]["trace"][-1]["after"])
                msg["content"]=wire(payload)
            self.assertEqual(base,current)
            self.assertEqual(fields,both)
            a=base["tools"][-1]["function"].pop("description")
            b=fields["tools"][-1]["function"].pop("description")
            self.assertIn("previous.energy",b)
            self.assertNotIn("previous.energy",a)
            self.assertNotIn("expected",wire(base))
            self.assertEqual(base,fields)
    def test_compound_conditions(self):
        for task in TASKS:
            for n in (1,2):
                chunk=validate(task,n,kernel(dict(task=task,file=seed(task),windows=n)))
                v=chunk["visible"]
                target=oracle(task,v)
                self.assertEqual(evaluate(dict(visible=v,expression=EXPR[task]))["result"]["hits"],target)
                for part in EXPR[task].split(" && "):
                    self.assertNotEqual(evaluate(dict(visible=v,expression=part))["result"]["hits"],target)
    def test_query(self):
        for n in (1,2):
            ok,rows,inputs,files=simulate(deck(n,use=True))
            self.assertTrue(ok)
            self.assertEqual(len(inputs),18)
            self.assertEqual(sum(r.get("exact_hits",False) for r in rows),8)
            self.assertEqual(sum(r.get("understood",False) for r in rows),8)
            for body in inputs:
                if body["messages"][-1]["role"]=="tool":
                    self.assertNotIn("query",[t["function"]["name"] for t in body["tools"]])
    def test_caps(self):
        ok,rows,inputs,_=simulate(deck(2,True,True))
        self.assertTrue(ok)
        self.assertEqual(len(inputs),40)
        self.assertNotIn(SECRET,wire(rows))
        self.assertEqual(sum(r.get("thinking_budget")==256 for r in inputs),0)
        self.assertEqual(sum("tools" not in r for r in inputs),10)
        self.assertLess(CAP,5)
        self.assertLess(RISK,10)
        for body in inputs:
            if "tools" not in body:self.assertFalse({"thinking_budget","reasoning_effort"}&body.keys())
            elif len(body["messages"])==1 and SECRET in wire(body):
                self.assertNotIn("query",[t["function"]["name"] for t in body["tools"]])
    def test_rejection(self):
        seq=deck(use=True)
        seq[1]=fixture(2,"query",dict(expression="hidden."+SECRET))
        ok,rows,inputs,_=simulate(seq)
        self.assertTrue(ok)
        self.assertEqual(sum(r.get("query_ok",False) for r in rows),7)
        self.assertNotIn(SECRET,wire(rows))
        self.assertEqual(strict(inputs[2]["messages"][-1]["content"])["status"],"rejected")
        self.assertNotIn(SECRET,wire(inputs[3:]))
        self.assertNotIn("diagnostic",wire(inputs))
        self.assertEqual(next(r["diagnostic"]["stage"] for r in rows if "diagnostic" in r),"namespace")
    def test_fatal(self):
        for error in ("usage","policy","duplicate"):
            seq=deck()
            if error=="usage":seq[0]["usage"]["total_tokens"]=0
            if error=="policy":seq[0]["choices"][0]["finish_reason"]="content_filter"
            if error=="duplicate":seq[1]["choices"][0]["message"]["tool_calls"][0]["id"]="f1"
            ok,rows,inputs,_=simulate(seq)
            self.assertFalse(ok)
            self.assertEqual(len(inputs),2 if error=="duplicate" else 1)
if __name__=="__main__":unittest.main()
