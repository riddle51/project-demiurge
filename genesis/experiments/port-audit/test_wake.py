"""Offline only. Test the frozen G14 serializer, G13 grant and G12 evaluator."""
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/"g14"))
import batch as g
import grant
from flash import strict,wire

def call(name,**args):
    return dict(role="assistant",content=None,tool_calls=[dict(type="function",id="fixture-"+name,
                function=dict(name=name,arguments=wire(args)))])

def detached(history,snapshot):
    # A disposable wire view only. Do not copy it back into the grant.
    return strict(wire(history))+[dict(role="user",content=wire(dict(wake_only=snapshot)))]

def reply(name,**args):
    message=call(name,**args) if name else dict(role="assistant",content=wire(dict(dream="I remember a card.")))
    return dict(model="qwen3.7-flash",choices=[dict(finish_reason="tool_calls" if name else "stop",message=message)],
        usage=dict(prompt_tokens=123,completion_tokens=40,total_tokens=163,
          prompt_tokens_details=dict(cached_tokens=0),completion_tokens_details=dict(reasoning_tokens=12)))

class Checks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.arms=strict(subprocess.check_output(["node",str(HERE/"wake-fixtures.cjs")],text=True))
        journal=(HERE.parent/"g14"/"journal.jsonl").read_text(encoding="utf-8")
        cls.visible=next(r["visible"] for r in map(strict,journal.splitlines()) if "visible" in r)
        cls.now=dict(id=cls.visible["id"],**cls.visible["trace"][-1]["after"])

    def opened(self):
        scope=g.Scope()
        h=scope.observe([],call("observe",windows=1),self.visible)
        return scope,h

    def test_mutation_breaks_seal(self):
        scope,h=self.opened()
        payload=strict(h[-1]["content"])
        payload["ports"]=self.arms[0]["current"]
        h[-1]["content"]=wire(payload)
        self.assertFalse(scope.available())
        with self.assertRaises(ValueError):scope.query("true")

    def test_same_tick_refresh_and_grant(self):
        expr="before.x === after.x && after.energy === 20"
        expected=self.opened()[0].query(expr)
        self.assertEqual(expected["result"]["hits"],[48,49,50,51])
        for arm in self.arms:
            scope,h=self.opened()
            original=wire(h)
            bodies=[]
            for snap in [arm["current"],arm["updated"]]:
                self.assertEqual((snap["id"],snap["tick"]),(self.now["id"],51))
                data=g.request("write",detached(h,snap))
                data["tools"]=[g.REPORT,g.INSTALL,g.query_tool(self.visible),g.REST]
                bodies.append(wire(data).encode())
                messages=strict(bodies[-1])["messages"]
                self.assertEqual(strict(messages.pop()["content"]),dict(wake_only=snap))
                self.assertEqual(wire(messages),original)
                self.assertEqual(wire(h),original)
                self.assertTrue(scope.available())
            self.assertNotEqual(*bodies)
            self.assertEqual(scope.query(expr),expected)
            self.assertFalse(scope.available())
            with self.assertRaises(ValueError):scope.query("true")

    def capture(self,arm,mode,expression=None):
        # Exercise G14's own serialization, Sleep/Compact and report path.
        # Replay the archived observation only. All response bodies are fixtures.
        bodies=[]
        responses=[reply("observe",windows=1)]
        if expression:responses.append(reply("query",expression=expression))
        responses.extend([reply("sleep"),reply(None),reply("report",id=self.now["id"],count=0,energy=20)])
        original_request=g.request
        original_observed=grant.observed
        def build(phase,history):
            if mode=="wake" and phase!="dream" and bodies:
                history=detached(history,arm["current"])
            return original_request(phase,history)
        def observed(*args):
            value=original_observed(*args)
            if mode=="context":value["ports"]=arm["current"]
            return value
        def offline(body,row):
            bodies.append(body)
            return responses.pop(0)
        def fixture(q):
            if not q["pre"]:return dict(actual=dict(now=dict(id=self.now["id"],**self.visible["initial"])))
            return dict(actual=dict(now=self.now,visible=self.visible,file=dict(state="fixture"),score={},audit=[]))
        rows=[]
        with patch.object(g,"request",build),patch.object(grant,"observed",observed),\
             patch.object(g,"TASKS",{"adopt":g.TASKS["adopt"]}),patch.object(g,"seed",return_value=None),\
             patch.object(g,"kernel",fixture),patch.object(g,"transport",side_effect=AssertionError):
            self.assertTrue(g.batch(offline,rows.append,lambda *_:None))
        self.assertFalse(responses)
        self.assertTrue(any(r.get("understood") for r in rows))
        self.assertIn("query",[t["function"]["name"] for t in strict(bodies[1])["tools"]])
        self.assertNotIn("query",[t["function"]["name"] for t in strict(bodies[-1])["tools"]])
        return bodies,rows

    def test_dream_boundary_and_report(self):
        for arm in self.arms:
            base,_=self.capture(arm,"base")
            wake,_=self.capture(arm,"wake")
            context,_=self.capture(arm,"context")
            self.assertEqual(base[-2],wake[-2])
            self.assertNotEqual(base[-2],context[-2])
            self.assertNotIn(b"wake_only",wake[-2])
            past=strict(strict(context[-2])["messages"][-1]["content"])
            self.assertEqual(strict(past[2]["content"])["ports"],arm["current"])
            self.assertNotIn("ports",strict(past[2]["content"])["stdout"])
            for i in (1,-1):
                body=strict(wake[i])
                self.assertEqual(strict(body["messages"].pop()["content"]),dict(wake_only=arm["current"]))
                self.assertEqual(wire(body).encode(),base[i])
            self.assertEqual(base[-1],context[-1])
            self.assertNotIn(b"trace",wire(strict(wake[-1])["messages"]).encode())
            self.assertIn(b"I remember a card.",wake[-1])

    def test_same_query_answers_and_no_new_names(self):
        for arm in self.arms:
            for expr in ("after.x === 18","card.ready","after.ready","wake_only.ready","sense.east"):
                values=[]
                for mode in ("base","wake","context"):
                    bodies,rows=self.capture(arm,mode,expr)
                    row=next(r for r in rows if "query_ok" in r)
                    self.assertEqual(row["query_ok"],expr=="after.x === 18")
                    m=strict(bodies[2])["messages"]
                    values.append([msg["content"] for msg in m if msg["role"]=="tool"][-1])
                    # The model's own choice of expression survives. No filtering its words.
                    if expr=="card.ready":self.assertIn(b"card.ready",bodies[-2])
                self.assertEqual(values,[values[0]]*3)

    def test_compact_revokes_and_latest_only(self):
        for arm in self.arms:
            scope,h=self.opened()
            old=scope.ctx
            scope.sleep()
            old.compact("I remember a card.",self.now)
            with self.assertRaises(ValueError):old.run("true")
            scope.observe(old.messages,call("observe",windows=1),arm["next"])
            self.assertFalse(scope.available())
            formatter=grant.observed
            def with_ports(*args):
                snap=arm["current" if args[0]["initial"]["tick"]==47 else "last"]
                return dict(formatter(*args),ports=snap)
            with patch.object(grant,"observed",with_ports):
                scope,h=self.opened()
                old=scope.ctx
                second=call("observe",windows=1)
                second["tool_calls"][0]["id"]="second"
                h=scope.observe(h,second,arm["next"])
                self.assertFalse(old.available())
                self.assertEqual([strict(m["content"])["ports"] for m in h if m["role"]=="tool"],
                                 [arm["current"],arm["last"]])
                self.assertEqual(scope.query("true")["result"]["hits"],[52,53,54,55])

if __name__=="__main__":unittest.main()
