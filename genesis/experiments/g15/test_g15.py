"""Offline only; fixed model-shaped receipts, no credential or transport."""
import unittest
import batch as g

def reply(args):
    fn=dict(name="report",arguments=g.wire(args))
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="mock",function=fn)])
    return dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
        usage=dict(prompt_tokens=500,prompt_tokens_details=dict(cached_tokens=0),completion_tokens=200,
             completion_tokens_details=dict(reasoning_tokens=128),total_tokens=700))

class Offline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.plan=g.preflight()
    def simulate(self,mutate):
        rows=[]
        def send(raw,row):
            self.assertEqual(rows[-1]["transport"],"reserved")
            row.update(http=200,transport="response")
            data=reply(g.expected(row["case"]))
            if row["slot"]==1:mutate(data)
            return data
        ok=g.run(send,rows.append,self.plan)
        return ok,rows
    def test_design(self):
        self.assertEqual(len(self.plan),8)
        for body in self.plan.values():
            d=g.strict(body)
            self.assertEqual(d["thinking_budget"],128)
            self.assertEqual([x["function"]["name"] for x in d["tools"]],["report"])
            self.assertFalse(d["parallel_tool_calls"])
        self.assertEqual(g.CAP,g.D("0.0643072"))
    def test_perfect(self):
        ok,r=self.simulate(lambda _:None)
        self.assertTrue(ok);self.assertEqual(r[-2]["all_correct"],8)
        self.assertEqual(r[-2]["both_correct_pairs"],dict(target=4,read=4,move=4))
        self.assertEqual(g.D(r[-1]["batch_CNY"]),g.D(".00208"))
    def test_mixed(self):
        ok,r=self.simulate(lambda d:d["choices"][0]["message"].update(content="never-store"))
        self.assertTrue(ok);self.assertEqual(r[-2]["protocol"],7)
        self.assertEqual(r[1]["code"],"mixed_content")
        self.assertEqual(r[-2]["both_correct_pairs"],dict(target=3,read=3,move=3))
        self.assertNotIn("never-store",g.wire(r))
    def test_outside(self):
        def wrong(d):
            args=dict(g.expected(g.ORDER[0]),dx=999999)
            d.update(reply(args))
        ok,r=self.simulate(wrong)
        self.assertTrue(ok);self.assertEqual(r[1]["report"]["dx"],"outside")
        self.assertEqual(r[-2]["both_correct_pairs"],dict(target=3,read=4,move=4))
    def test_stop(self):
        for change in (lambda d:d.update(model="wrong"),lambda d:d["usage"].update(total_tokens=999),
                       lambda d:d["choices"][0]["message"].update(refusal="never-store"),
                       lambda d:d["choices"][0].update(finish_reason="content_filter")):
            ok,r=self.simulate(change)
            self.assertFalse(ok);self.assertEqual(r[-1]["request_slots"],1)
            self.assertNotIn("never-store",g.wire(r))
    def test_no_resend(self):
        def uncertain(raw,row):
            row["transport"]="possibly_sent"
            raise TimeoutError("never-store")
        r=[]
        self.assertFalse(g.run(uncertain,r.append,self.plan))
        self.assertEqual(r[-1]["request_slots"],1)
        self.assertEqual(r[1]["transport"],"possibly_sent")
        self.assertNotIn("never-store",g.wire(r))

if __name__=="__main__":unittest.main()
