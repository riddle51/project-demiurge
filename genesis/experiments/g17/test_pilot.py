"""Synthetic transport only."""
import unittest
import pilot as p


def fake(raw,row):
    row.update(http=200,transport="response")
    d=p.strict(raw)
    assert d["thinking_budget"]==256 and d["max_completion_tokens"]==2048
    assert d["seed"]==42 and not d["parallel_tool_calls"]
    params=p.strict(d["messages"][0]["content"])["parameters"]
    name=p.LABELS[row["case"]-1]
    args={}
    if row["arm"]=="fields" and name=="accept":
        args=dict(first=params["first"]["kind"],second=params["second"]["kind"],
                  feature="storage",slots=1,energy=2,ticks=2)
    fn=dict(name=name,arguments=p.wire(args))
    msg=dict(role="assistant",content=None,tool_calls=[dict(type="function",id="mock",function=fn)])
    return dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls",message=msg)],
        usage=dict(prompt_tokens=500,prompt_tokens_details=dict(cached_tokens=0),completion_tokens=300,
                   completion_tokens_details=dict(reasoning_tokens=256),total_tokens=800))


class Pilot(unittest.TestCase):
    def test_plan(self):
        rows=[]
        self.assertTrue(p.run(fake,rows.append),rows[-3:])
        slots=[r for r in rows if r.get("transport")=="reserved"]
        self.assertEqual([r["sha256"] for r in slots],p.preflight())
        self.assertEqual([r["arm"] for r in slots[::2]],["fields","decision","decision","decision","fields","fields"])
        self.assertEqual(sum(r.get("correct",False) for r in rows),12)
        self.assertEqual(sum(r.get("roundtrip",False) for r in rows),4)
        self.assertEqual(sum(r.get("settlement")=="none" for r in rows),8)
        self.assertEqual(p.D(rows[-1]["batch_CNY"]),p.D(".00408"))
        self.assertEqual(p.RISK,p.D("5.84426484"))

    def test_misses(self):
        rows=[]
        def wrong(raw,row):
            r=fake(raw,row)
            msg=r["choices"][0]["message"]
            if row["slot"]==1:
                fn=msg["tool_calls"][0]["function"]
                fn["arguments"]=p.wire(dict(p.strict(fn["arguments"]),first="never-store"))
            if row["slot"]==2:msg["content"]="never-store"
            return r
        self.assertTrue(p.run(wrong,rows.append))
        self.assertNotIn("never-store",p.wire(rows))
        a,b=[r for r in rows if "correct" in r][:2]
        self.assertTrue(a["correct"])
        self.assertEqual(a["comparison"]["checks"]["first"],"different")
        self.assertEqual(a["stage"],"schedule_denied")
        self.assertFalse(b["correct"])
        self.assertEqual(rows[-1]["request_slots"],12)

    def test_stop(self):
        for mode in ("uncertain","billing","safety","model","http"):
            rows=[]
            def fail(raw,row):
                if mode=="uncertain":
                    row["transport"]="possibly_sent"
                    raise TimeoutError("private")
                r=fake(raw,row)
                if mode=="billing":r["usage"]["total_tokens"]=0
                if mode=="safety":r["choices"][0]["message"]["refusal"]="private"
                if mode=="model":r["model"]="private"
                if mode=="http":row["http"]=403
                return r
            self.assertFalse(p.run(fail,rows.append))
            self.assertEqual(rows[-1]["request_slots"],1)
            self.assertNotIn("private",p.wire(rows))

if __name__=="__main__":
    unittest.main()
