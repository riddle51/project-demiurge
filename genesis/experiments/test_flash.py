import unittest
from flash import *

BODY="if(sense.east){self.dx=1;}yield;if(sense.east){self.dx=1;}yield;return;"
GEN="function* main(){"+BODY+"}"
ID="rover-003"
def response(name,args):
    msg={"role":"assistant","content":None,"tool_calls":[{"type":"function","id":"test","function":{"name":name,"arguments":wire(args)}}]}
    return {"model":MODEL,"choices":[{"finish_reason":"tool_calls","message":msg}],
            "usage":{"prompt_tokens":200,"completion_tokens":80,"total_tokens":280,
                     "prompt_tokens_details":{"cached_tokens":100},"completion_tokens_details":{"reasoning_tokens":10}}}

class Check(unittest.TestCase):
    def test_parity(self):
        a=kernel(dict(id=ID,source=GEN,format="generator"))
        self.assertTrue(a["settled"])
        self.assertEqual(a,kernel(dict(id=ID,source=BODY,format="body")))
        self.assertFalse(kernel(dict(id=ID,source=BODY,format="generator"))["wrapper"])
        self.assertFalse(kernel(dict(id=ID,source=GEN,format="body"))["compiled"])
        self.assertFalse(kernel(dict(id="other",source=GEN,format="generator"))["reference"])
        b=kernel(dict(id=ID,source="self.dx=1;yield;self.dx=1;yield;",format="body"))
        self.assertTrue(b["intent"])
        self.assertFalse(b["settled"])
    def test_invalid(self):
        for v in ['{"id":"a","id":"b","source":"x"}','{"id":"a","source":1}','{}']:
            r=response("install",{})
            r["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"]=v
            with self.assertRaises(ValueError):parse(r,"write")
        r=response("report",dict(id=ID,steps=True,energy=315))
        with self.assertRaises(ValueError):parse(r,"read")
        r["usage"]["total_tokens"]=1
        with self.assertRaises(ValueError):usage(r)
        for val in ["", "猫"*342]:
            with self.assertRaises(ValueError):parse({"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":wire(dict(dream=val))}}]},"dream")
    def test_context(self):
        for sleep in (True,False):
            requests=[];log=[]
            def send(body,row):
                d=strict(body);requests.append(d)
                if len(requests)==1:return response("install",dict(id=ID,source=GEN))
                if sleep and len(requests)==2:return response("sleep",{})
                if sleep and len(requests)==3:
                    r=response("sleep",{})
                    r["choices"]=[{"finish_reason":"stop","message":{"role":"assistant","content":wire(dict(dream="two moves"))}}]
                    return r
                return response("report",dict(id=ID,steps=2,energy=315))
            file=trial(send,log.append)
            self.assertEqual(file["tick"],4)
            self.assertTrue(log[-2]["understood"])
            self.assertEqual(len(requests),4 if sleep else 2)
            self.assertEqual(requests[1]["messages"][2]["tool_call_id"],"test")
            if sleep:
                self.assertNotIn("thinking_budget",requests[2])
                self.assertNotIn("reasoning_effort",requests[2])
                self.assertEqual(requests[2]["max_completion_tokens"],8192)
                self.assertNotIn("function*",wire(requests[-1]))
                self.assertIn("two moves",wire(requests[-1]))
    def test_no_retry(self):
        calls=[]
        def stop(*args):
            calls.append(1)
            raise TimeoutError()
        rows=[]
        self.assertIsNone(trial(stop,rows.append))
        self.assertEqual(calls,[1])
        self.assertEqual(rows[-2]["stopped"],"TimeoutError")

if __name__=="__main__":unittest.main()
