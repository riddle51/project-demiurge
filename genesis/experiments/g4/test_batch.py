import unittest
from batch import *
PROGRAMS={"patrol":'function* main(){let i=0;while(true){if(i%4<2){self.dx=1;}else{self.dx=-1;}i+=1;yield;}}',"signal":'function* main(){let i=0;while(true){i++;if(cell.energy<4){self.light=false;}else if(i%2===0){self.light=true;}else{self.light=false;}yield;}}'}
def fixture(i,name,args):
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="f"+str(i),function=dict(name=name,arguments=wire(args)))])
    r=dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
           usage=dict(prompt_tokens=123,completion_tokens=40,total_tokens=163,
                      prompt_tokens_details=dict(cached_tokens=2),completion_tokens_details=dict(reasoning_tokens=12)))
    if name=="dream":
        r["choices"]=[dict(finish_reason="stop",message=dict(role="assistant",content=wire(dict(dream="compact"))))]
    return r
class Tests(unittest.TestCase):
    def test_controls(self):
        for case,fp,full,counts in [("patrol","c04e3152","0c69116b",[2,3]),("signal","e095aacd","136b11f0",[3,6])]:
            study=Study(case,PRIOR)
            key=study.kernel(dict(op="view"))["id"]
            q=dict(op="install",id=key,source=PROGRAMS[case])
            result=study.kernel(q)
            self.assertTrue(result["settled"])
            self.assertFalse(result["legacy"])
            self.assertEqual([result[k]["file"]["state"] for k in ("actual","control")],[fp,full])
            self.assertEqual([result[k]["expected"]["count"] for k in ("actual","control")],counts)
            long=PROGRAMS[case].replace("i+=1;","i=i+1;").replace("else if","else { if").replace("false;}yield;","false;}}yield;")
            prior=study.kernel({**q,"source":long})
            self.assertTrue(prior["legacy"])
            for k in ("actual","control"):self.assertEqual(prior[k]["rows"],result[k]["rows"])
            bad=study.kernel({**q,"source":PROGRAMS[case].replace("i%4<2","i%4<1").replace("energy<4","energy<5")})
            self.assertFalse(bad["settled"])
    def test_maximum_and_short(self):
        for actions in [["sleep","dream","one","sleep","dream","one","report"],["two","report"]]:
            rows=[];saved={};calls=[]
            def send(body,row):
                req=strict(body);calls.append(req)
                case=rows[-1]["case"];id="rover-003" if case=="patrol" else "lamp-001"
                i=row["slot"]
                if i==1:
                    self.assertEqual(len(req["messages"]),1)
                    return fixture(i,"install",dict(id=id,source=PROGRAMS[case]))
                act=actions[i-2]
                if act=="report":return fixture(i,act,dict(id=id,count=2 if case=="patrol" else 3,energy=4 if case=="patrol" else 8))
                if act in ["one","two"]:return fixture(i,"observe",dict(windows=1 if act=="one" else 2))
                if act=="dream":self.assertNotIn("thinking_budget",req)
                return fixture(i,act,{})
            self.assertTrue(batch(send,rows.append,saved.__setitem__))
            self.assertEqual(len(calls),2*(1+len(actions)))
            self.assertEqual(len(saved),2)
            self.assertEqual(sum(bool(x.get("understood")) for x in rows),2)
            self.assertEqual(D(rows[-1]["batch_CNY"]),D("0.00005628")*len(calls))
    def test_closed_failure(self):
        for mode in ["timeout","duplicate","reject"]:
            calls=[];rows=[]
            def send(body,row):
                calls.append(row["phase"])
                if mode=="timeout":raise TimeoutError()
                r=fixture(1,"install",dict(id="rover-003",source="function* main(){self.x=42;}"))
                if mode=="duplicate":r["choices"][0]["message"]["tool_calls"]*=2
                return r
            ok=batch(send,rows.append,lambda *args:self.fail())
            self.assertEqual(ok,mode=="reject")
            self.assertEqual(len(calls),2 if mode=="reject" else 1)
if __name__=="__main__":unittest.main()
