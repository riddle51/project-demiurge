import unittest
from batch import *
def fixture(i,name,args):
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="f"+str(i),function=dict(name=name,arguments=wire(args)))])
    return dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
           usage=dict(prompt_tokens=123,completion_tokens=40,total_tokens=163,
                      prompt_tokens_details=dict(cached_tokens=2),completion_tokens_details=dict(reasoning_tokens=12)))

ID="lamp-001"
SRC="function* main(){let prev=100;while(true){self.light=cell.energy>prev;prev=cell.energy;yield;}}"
SECRET="PRIVATE_MARKER"
def install(source=SRC):return fixture(1,"install",dict(id=ID,source=source))
def answer(matched=1):return fixture(2,"report",dict(id=ID,count=1,energy=5,matched=matched))
def simulate(sequence):
    rows,inputs,files=[],[],{}
    def send(body,row):
        inputs.append(strict(body))
        row.update(transport="response",http=200)
        return sequence[len(inputs)-1]
    ok=batch(send,rows.append,files.__setitem__)
    return ok,rows,inputs,files

class Checks(unittest.TestCase):
    def test_invalid(self):
        for code in ("choices","message_role","finish","mixed_content","call_count","call_type","call_id",
                     "function","unoffered_tool","argument_encoding","argument_json","argument_keys","argument_object","argument_types"):
            with self.subTest(code=code):
                r=install(SECRET)
                c=r["choices"][0]
                msg=c["message"]
                msg["reasoning_content"]=SECRET
                call=msg["tool_calls"][0]
                fn=call["function"]
                call["id"]=SECRET
                if code=="choices":r["choices"]=[]
                if code=="message_role":msg["role"]=SECRET
                if code=="finish":c["finish_reason"]=SECRET
                if code=="mixed_content":msg["content"]=SECRET
                if code=="call_count":msg["tool_calls"]*=2
                if code=="call_type":call["type"]=SECRET
                if code=="call_id":call["id"]=""
                if code=="function":call["function"]=SECRET
                if code=="unoffered_tool":fn["name"]=SECRET
                if code=="argument_encoding":fn["arguments"]={}
                if code=="argument_json":fn["arguments"]='{"id":1,"id":2}'
                if code=="argument_keys":fn["arguments"]=wire({SECRET:SECRET})
                if code=="argument_object":fn["arguments"]="[]"
                if code=="argument_types":fn["arguments"]=wire(dict(id=ID,source=True))
                ok,rows,inputs,files=simulate([r])
                self.assertFalse(ok)
                self.assertEqual(rows[1]["code"],code)
                self.assertFalse(rows[1]["protocol"])
                self.assertEqual(rows[-1]["batch_CNY"],rows[1]["CNY"])
                self.assertEqual(len(inputs),1)
                self.assertNotIn(SECRET,wire(rows))
                self.assertFalse(files)
    def test_rejections(self):
        for code,src in [("wrapper","function main(){}"),("compile","yield"),("write_access","cell.energy=4;"),
                         ("read_access","self.light=cell."+SECRET+";")]:
            ok,rows,inputs,files=simulate([install(src if code=="wrapper" else "function* main(){"+src+"}")])
            self.assertTrue(ok)
            self.assertEqual(rows[2]["score"]["code"],code)
            self.assertNotIn(SECRET,wire(rows))
            self.assertFalse(files)
        self.assertEqual(kernel(dict(op="install",id=SECRET,source=SRC))["code"],"target")
    def test_real_kernel(self):
        ok,rows,inputs,files=simulate([install(),answer(),answer()])
        self.assertTrue(ok)
        self.assertTrue(rows[2]["score"]["settled"])
        self.assertEqual([r["expected"]["count"] for r in rows if "arm" in r],[1,0])
        self.assertEqual([r["understood"] for r in rows if "correct" in r],[True,True])
        self.assertEqual(len(files),2)
        left,right=inputs[1:]
        self.assertNotEqual(left["messages"].pop(2),right["messages"].pop(2))
        self.assertEqual(left,right)
        for stmt,status in [("yield;","done"),("while(true){}","budget"),("self.light=1;yield;","fault"),
                            ("while(true){self.light=false;yield;}","yield")]:
            s=kernel(dict(op="install",id=ID,source="function* main(){"+stmt+"}"))
            self.assertTrue(s["compiled"])
            self.assertFalse(s["settled"])
            self.assertIn(status,s["actual"]["status"])
    def test_sleep(self):
        d=answer()
        d["choices"]=[dict(finish_reason="stop",message=dict(role="assistant",content=wire(dict(dream=SECRET))))]
        seq=[fixture(3,"sleep",{}),d,answer()]
        ok,rows,inputs,_=simulate([install()]+seq*2)
        self.assertTrue(ok)
        self.assertEqual(len(inputs),7)
        self.assertNotIn(SECRET,wire(rows))
        for i in (2,5):
            self.assertEqual(inputs[i]["max_completion_tokens"],8192)
            self.assertFalse({"thinking_budget","reasoning_effort","tools"}&inputs[i].keys())
            wake=inputs[i+1]["messages"]
            self.assertEqual(len(wake),1)
            self.assertEqual(set(strict(wake[0]["content"])),{"memory","observation"})
        self.assertNotIn(SECRET,wire(inputs[4]))
        d["choices"][0]["message"]["content"]=wire(dict(dream=SECRET*100))
        ok,rows,inputs,_=simulate([install()]+seq)
        self.assertFalse(ok)
        self.assertEqual(rows[-3]["code"],"dream_bytes")
        self.assertNotIn(SECRET,wire(rows))
    def test_stops(self):
        bad=answer()
        bad["usage"]["total_tokens"]=1
        ok,rows,inputs,_=simulate([bad])
        self.assertFalse(ok)
        self.assertIsNone(rows[1]["protocol"])
        self.assertEqual(rows[1]["stage"],"receipt")
        ok,rows,inputs,_=simulate([install(),answer(2)])
        self.assertFalse(ok)
        self.assertFalse(rows[-3]["domain"])
        self.assertEqual(len(inputs),2)
        self.assertLess(CAP,5)
        self.assertLess(RISK,10)
if __name__=="__main__":unittest.main()
