"""Synthetic transport only."""
import unittest
import pilot as p


def fake(raw,row):
    row.update(http=200,transport="response")
    d=p.strict(raw)
    assert d["thinking_budget"]==256 and d["max_completion_tokens"]==2048
    assert d["seed"]==42 and not d["parallel_tool_calls"]
    name=p.LABELS[row["case"]-1]
    args={}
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
        self.assertEqual([r["arm"] for r in slots[::2]],["prose","python","python","python","prose","prose"])
        self.assertEqual(sum(r.get("correct",False) for r in rows),12)
        self.assertEqual(sum(r.get("roundtrip",False) for r in rows),4)
        self.assertEqual(sum(r.get("settlement")=="none" for r in rows),8)
        self.assertEqual(p.D(rows[-1]["batch_CNY"]),p.D(".00408"))
        self.assertEqual(p.RISK,p.D("5.84846244"))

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
        self.assertFalse(a["correct"])
        self.assertEqual(a["stage"],"protocol")
        self.assertFalse(b["correct"])
        self.assertEqual(rows[-1]["request_slots"],12)

    def test_templates(self):
        self.assertTrue(p.syntax("def build(first, second):\n    return make_container(first, second)"))
        self.assertFalse(p.syntax("def build(x:"))
        self.assertFalse(p.syntax("def build(x):\n    return x"))
        for group in ((0,2,4),(1,3,5)):
            base=p.METHODS[group[0]][1]
            for j in group[1:]:
                rows=p.METHODS[j][1]
                for col in (0,1):
                    self.assertEqual(sum(a[col]!=b[col] for a,b in zip(base,rows,strict=True)),1)
        for i in range(6):
            self.assertTrue(p.syntax(p.method(i,"python")))
            self.assertNotIn("m01",p.method(i,"python"))

    def test_no_call(self):
        for variant in ("prose","python"):
            w=p.World()
            w.items.pop(w.view("A","local")[0]["id"])
            e=p.route(w,0,variant,lambda *_:self.fail("compiler"))
            self.assertEqual(e["stage"],"kernel_declaration")

    def test_false_accept(self):
        rows=[]
        def yes(raw,row):
            reply=fake(raw,row)
            reply["choices"][0]["message"]["tool_calls"][0]["function"]["name"]="accept"
            return reply
        self.assertTrue(p.run(yes,rows.append))
        self.assertEqual(sum(r.get("correct",False) for r in rows),4)
        self.assertEqual(sum(r.get("syntax_ok") is True for r in rows),6)
        self.assertEqual(sum(r.get("repeat_roundtrip",False) for r in rows),12)
        self.assertEqual([r["repeat_compiler_calls"] for r in rows if "ref" in r],[0]*12)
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
