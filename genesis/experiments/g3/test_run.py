import unittest
from run import *
SRC="function* main(){let i=0;while(true){self.light=i%3===0;i++;yield;}}"
def answer(i,name,args):
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="id"+str(i),function=dict(name=name,arguments=wire(args)))])
    r=dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
           usage=dict(prompt_tokens=110,completion_tokens=32,total_tokens=142,
                      prompt_tokens_details=dict(cached_tokens=0),completion_tokens_details=dict(reasoning_tokens=10)))
    if name=="dream":
        r["choices"]=[dict(finish_reason="stop",message=dict(role="assistant",content=wire(dict(dream="test memory"))))]
    return r

class Lifecycle(unittest.TestCase):
    def test_both_worlds(self):
        a=kernel(dict(op="install",id="lamp-001",source=SRC))
        self.assertTrue(a["settled"])
        self.assertEqual(a["actual"]["file"]["state"],"172b5f02")
        self.assertEqual(a["control"]["file"]["state"],"d48fc238")
        for arm,ticks in [("actual",[1,4,10]),("control",[1,4,7,10])]:
            self.assertEqual([x["tick"] for x in a[arm]["rows"] if x["light"]],ticks)
        self.assertEqual([r["yields"] for r in a["actual"]["rows"]],[1,2,3,4,5,5,5,5,6,7,8,9])
        self.assertTrue(all(r["stable"] for r in a["actual"]["rows"]))
    def test_negative_controls(self):
        for part in ["self.dx=1;","self.save=true;","cell.energy=100;","self.light=world.time;"]:
            a=kernel(dict(op="install",id="lamp-001",source="function* main(){"+part+"yield;}"))
            self.assertFalse(a["compiled"])
        a=kernel(dict(op="install",id="lamp-001",source=SRC.replace("i%3===0","cell.energy%3===2")))
        self.assertFalse(a["settled"])
    def test_choices(self):
        for actions in [["two","report"],["one","one","wrong"],["sleep","dream","one","sleep","dream","one","report"],["invalid"]]:
            inputs=[];rows=[]
            def send(body,row):
                inputs.append(strict(body))
                if len(inputs)==1:return answer(0,"install",dict(id="lamp-001",source=SRC))
                n=len(inputs)-2
                action=actions[n]
                if action in ["report","wrong"]:
                    return answer(n+1,"report",dict(id="lamp-001",lit=3 if action=="report" else 9,energy=4))
                if action in ["sleep","dream"]:return answer(n+1,action,{})
                return answer(n+1,"observe",dict(windows={"one":1,"two":2,"invalid":3}[action]))
            result=run(send,rows.append)
            self.assertEqual(len(inputs),len(actions)+1)
            if actions==["invalid"]:
                self.assertIsNone(result)
                self.assertEqual(rows[-2]["stopped"],"ValueError")
                continue
            self.assertEqual(result["state"],"172b5f02")
            self.assertEqual(rows[-2]["understood"],actions[-1]=="report")
            for i,req in enumerate(inputs):
                if "tools" not in req:
                    self.assertEqual(req["max_completion_tokens"],8192)
                    self.assertNotIn("thinking_budget",req)
                    self.assertNotIn("reasoning_effort",req)
                    after=wire(inputs[i+1]["messages"])
                    self.assertNotIn("function*",after)
                    self.assertNotIn("history",after)
                    self.assertIn("test memory",after)
    def test_stop_once(self):
        rows=[];calls=[]
        def fail(body,row):
            calls.append(1)
            raise TimeoutError()
        self.assertIsNone(run(fail,rows.append))
        self.assertEqual(calls,[1])
        self.assertEqual(rows[-2]["stopped"],"TimeoutError")
if __name__=="__main__":unittest.main()
