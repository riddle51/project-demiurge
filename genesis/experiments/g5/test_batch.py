import unittest
from batch import *
REF={"band":"while(true){self.light=cell.energy>=4&&cell.energy<=6;yield;}","home":"while(true){if(self.x<16){self.dx=1;}else if(self.x>16){self.dx=-1;}yield;}"}
def wrap(source,fmt):
    return "function* main(){"+source+"}" if fmt=="generator" else source
def decode(text):
    lines=text.splitlines()
    res={}
    for name,encoded in zip(lines[::2],lines[1::2]):
        assert name.startswith("> ")
        key=name[2:]
        val=strict(encoded)
        if type(val) is dict:res.update({key+"."+k:v for k,v in val.items()})
        else:res[key]=val
    return res
def fixture(i,name,args):
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="f"+str(i),function=dict(name=name,arguments=wire(args)))])
    return dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
           usage=dict(prompt_tokens=123,completion_tokens=40,total_tokens=163,
                      prompt_tokens_details=dict(cached_tokens=2),completion_tokens_details=dict(reasoning_tokens=12)))
class Checks(unittest.TestCase):
    def test_deck(self):
        self.assertEqual(len(set(DECK)),8)
        for task in GOAL:
            state=kernel(dict(op="view",task=task))
            self.assertEqual(decode(render(state,"repl")),strict(render(state,"json")))
            for style in ["json","repl"]:
                prompts=[trial_prompt(task,style,f,state).replace(FORMAT[f],"") for f in FORMAT]
                self.assertEqual(prompts[0],prompts[1])
                self.assertNotIn(REF[task],prompts[0])
            for fmt in FORMAT:
                q=dict(op="install",task=task,id=state["id"],source=wrap(REF[task],fmt),format=fmt)
                score=kernel(q)
                self.assertTrue(score["settled"])
                if fmt=="generator":prior=score
                else:self.assertEqual(score,prior)
                self.assertFalse(kernel({**q,"format":"body" if fmt=="generator" else "generator"})["wrapper"])
                for arm in ("actual","control"):
                    rows=score[arm]["trace"]
                    text=render_trace(rows,"repl")
                    expected=[d for row in rows for d in row.values()]
                    parts=text.replace("before\n","@").replace("after\n","@").split("@")[1:]
                    self.assertEqual([decode(part.strip()) for part in parts],expected)
                self.assertEqual(score["actual"]["expected"]["count"],4)
                self.assertEqual(score["actual"]["expected"]["energy"],5 if task=="band" else 310)
    def test_false_positive_guards(self):
        for task,body in REF.items():
            state=kernel(dict(op="view",task=task))
            q=dict(op="install",task=task,id=state["id"],format="body")
            shadow=body.replace("cell.energy","6").replace("self.x","14")
            for src in [shadow,"yield;"+body,"while(true){}"]:
                r=kernel({**q,"source":src})
                self.assertTrue(r["compiled"]);self.assertFalse(r["settled"])
            for src in ["self.x=16;","cell.energy=20;","self.save=true;","self.load=true;"]:
                self.assertFalse(kernel({**q,"source":src})["compiled"])
    def test_pairing(self):
        logs=[];saves={};requests=[]
        def send(body,row):
            data=strict(body)
            requests.append(data)
            task=row["task"];id="lamp-001" if task=="band" else "rover-003"
            if row["phase"]=="write":
                self.assertEqual(data["thinking_budget"],256)
                return fixture(row["slot"],"install",dict(id=id,source=wrap(REF[task],row["format"])))
            self.assertEqual(data["thinking_budget"],128)
            return fixture(row["slot"],"report",dict(id=id,count=4,energy=5 if task=="band" else 310,matched=1))
        self.assertTrue(batch(send,logs.append,saves.__setitem__))
        self.assertEqual(len(saves),16);self.assertEqual(len(requests),24)
        self.assertEqual(sum(bool(x.get("understood")) for x in logs),16)
        self.assertEqual(D(logs[-1]["batch_CNY"]),D("0.00005628")*24)
        first=[x for x in logs if x.get("phase")=="read" and x.get("transport")=="reserved" and x.get("protocol") is None][::2]
        for arm in ORDER:
            self.assertEqual(sorted(x["feedback"] for x in first if (x["style"],x["format"])==arm),["json","repl"])
        for i in range(0,24,3):
            a,b=requests[i+1:i+3]
            self.assertEqual(len(a["messages"]),4)
            self.assertEqual(a["messages"][0],requests[i]["messages"][0])
            self.assertNotEqual(a["messages"][2].pop("content"),b["messages"][2].pop("content"))
            self.assertEqual(a,b)
    def test_stops(self):
        for failure in ["timeout","duplicate","reject"]:
            rows=[];calls=[]
            def send(body,row):
                calls.append(1)
                if failure=="timeout":raise TimeoutError()
                r=fixture(row["slot"],"install",dict(id="absent",source=""))
                if failure=="duplicate":r["choices"][0]["message"]["tool_calls"]*=2
                return r
            self.assertEqual(batch(send,rows.append,lambda *_:self.fail()),failure=="reject")
            self.assertEqual(len(calls),8 if failure=="reject" else 1)
if __name__=="__main__":unittest.main()
