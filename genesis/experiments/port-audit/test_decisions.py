"""Detached, scripted Qwen wire rehearsal. No live mode or credentials."""
import os
import unittest
import subprocess
from unittest.mock import patch
from test_wake import g, HERE, strict, wire, reply

def node(payload):
    return strict(subprocess.check_output(["node",str(HERE/"decision-fixtures.cjs")],
        input=wire(payload),text=True,env={"PATH":os.environ["PATH"]},timeout=10))

def scripted(name,uid,**kwargs):
    response=reply(name,**kwargs)
    response["choices"][0]["message"]["tool_calls"][0]["id"]=uid
    return response

def render(history,past):
    # Insert copies into a disposable view, never into a sealed history.
    messages=strict(wire(history))
    for offset,snapshot in reversed(past):
        if messages[offset]["role"]!="assistant":raise ValueError("alignment")
        messages.insert(offset,dict(role="user",content=wire(dict(past_sensor=snapshot))))
    return messages

TASK="On the first two ticks after installation take a round trip of one step out and one back. Start east for an initially ready card, west for an initially blank card. Then stay still. The card leaves after your first choice."
PROMPT="{task}\n"+g.PROMPT[g.PROMPT.index("LOGOS uses"):]

class Decisions(unittest.TestCase):
    def simulate(self,arm,mode,dx=1,expr=None,refresh=False):
        scene=node(dict(arm=arm,dx=dx,refresh=refresh))
        frames=scene["checkpoints"]
        seq=[scripted("observe","pre",windows=1),
             scripted("install","program",id="rover-003",source=scene["source"]),
             scripted("observe","first",windows=1)]
        if expr is not None:seq.append(scripted("query","lookup",expression=expr))
        seq.extend([scripted("sleep","rest"),reply(None),scripted("observe","second",windows=1),
                    scripted("report","end",id="rover-003",count=0,energy=12)])
        original=g.request
        index=-1
        committed=-1
        past=[]
        bodies=[]
        rows=[]
        grants=[]
        samples=[]
        class Tracker(g.Scope):
            def observe(scope,*args):
                history=super().observe(*args)
                grants.append(scope.ctx)
                return history
        def checkpoint(q):
            nonlocal index,committed
            index+=1
            committed+=1
            self.assertEqual((q["pre"],q["source"],q["windows"]),[
                (0,None,[]),(1,None,[]),(1,scene["source"],[]),
                (1,scene["source"],[1]),(1,scene["source"],[1,1])][index])
            if index==2:self.assertFalse(grants[0].available())
            return dict(actual=dict(frames[committed],score={},audit=[]))
        def build(phase,history):
            nonlocal committed
            before=wire(history)
            if phase=="dream":
                self.assertFalse(grants[-1].available())
                view=strict(before)
                view[-1]["content"]=wire(render(strict(view[-1]["content"]),past))
                past.clear()
            else:
                frame=frames[committed]
                # Each Wake replays the last committed checkpoint, even on the same tick.
                snap=node(dict(file=frame["file"]))
                self.assertEqual((snap["id"],snap["tick"]),("rover-003",frame["now"]["tick"]))
                samples.append(index)
                view=render(history,past)
                if mode!="base":
                    view.append(dict(role="user",content=wire(dict(sensor=snap))))
                if mode=="context":past.append((len(history),snap))
            self.assertEqual(before,wire(history))
            if grants and grants[-1].messages is history and grants[-1]._sealed is not None:
                self.assertTrue(grants[-1].available())
            return original(phase,view)
        def capture(body,row):
            self.assertEqual(row["bytes"],len(body))
            self.assertLessEqual(len(body),24000)
            nonlocal committed
            if row["phase"]=="dream" and refresh:committed+=1
            bodies.append(body)
            return seq.pop(0)
        with patch.object(g,"Scope",Tracker),patch.object(g,"request",build),\
             patch.object(g,"kernel",checkpoint),patch.object(g,"seed",return_value=None),\
             patch.object(g,"TASKS",{"blind":TASK}),\
             patch.object(g,"PROMPT",PROMPT),patch.object(g,"transport",side_effect=AssertionError):
            self.assertTrue(g.batch(capture,rows.append,lambda *_:None),rows[-2:])
        self.assertFalse(seq)
        self.assertEqual(samples,[0,1,2,3]+([3] if expr else [])+[3,4])
        self.assertTrue(all(not ctx.available() for ctx in grants))
        self.assertTrue(any(r.get("understood") for r in rows))
        return bodies,rows

    def test_every_decision(self):
        for arm in ("actual","control"):
            base,br=self.simulate(arm,"base")
            wake,wr=self.simulate(arm,"wake")
            context,cr=self.simulate(arm,"context")
            self.assertEqual(base[4],wake[4])
            self.assertNotIn(b"past_sensor",wake[4])
            dream=strict(context[4])
            self.assertFalse({"tools","thinking_budget","reasoning_effort"} & dream.keys())
            self.assertEqual(dream["max_completion_tokens"],8192)
            transcript=strict(dream["messages"][-1]["content"])
            self.assertEqual(sum("past_sensor" in m.get("content","") for m in transcript if m["role"]=="user"),4)
            self.assertEqual(wake[0],context[0])
            self.assertEqual(wake[5],context[5])
            snaps=[]
            for i,count in [(0,0),(1,1),(2,2),(3,3),(5,0),(6,1)]:
                left,right=strict(wake[i]),strict(context[i])
                a=left["messages"].pop()
                self.assertEqual(a,right["messages"].pop())
                snap=strict(a["content"])["sensor"]
                self.assertEqual(set(snap),{"id","tick","card","sense","self"})
                self.assertEqual(set(snap["card"]),{"blank","ready"})
                self.assertEqual(set(snap["sense"]),{"north","south","west","east"})
                self.assertEqual(set(snap["self"]),{"blocked","copyFailed"})
                self.assertEqual(wire(left).encode(),base[i])
                previous=[m for m in right["messages"] if m["role"]=="user" and "past_sensor" in m["content"]]
                self.assertEqual(len(previous),count)
                self.assertEqual([strict(m["content"])["past_sensor"] for m in previous],snaps[-count:] if count else [])
                right["messages"]=[m for m in right["messages"] if m not in previous]
                self.assertEqual(wire(right).encode(),base[i])
                snaps.append(snap)
                for key in (b"rover-058",b"card-057",b"checksum",b"revision",b"control",b"actual"):
                    self.assertNotIn(key,context[i])
            self.assertEqual([v["tick"] for v in snaps],[53,57,57,61,61,65])
            self.assertEqual(snaps[0]["card"],dict(ready=arm=="actual",blank=arm=="control"))
            self.assertTrue(all(x["card"]==dict(ready=False,blank=False) for x in snaps[1:]))
            self.assertTrue(all(snaps[1]["self"].values()))
            self.assertFalse(any(snaps[2]["self"].values()))
            self.assertEqual(snaps[3],snaps[4])
            self.assertIn(b"I remember a card.",wake[5])
            for i in (1,3,5,6):
                offered=[t["function"]["name"] for t in strict(wake[i])["tools"]]
                self.assertEqual("query" in offered,i in (1,3))
            self.assertNotIn("query",[t["function"]["name"] for t in strict(wake[2])["tools"]])

    def test_query_and_self_expression(self):
        for expr in ("after.x !== before.x","card.ready"):
            answers=[]
            for mode in ("base","wake","context"):
                bodies,rows=self.simulate("control",mode,-1,expr)
                row=next(r for r in rows if "query_ok" in r)
                self.assertEqual(row["hits"],[58,59] if expr.startswith("after") else None)
                answers.append([m["content"] for m in strict(bodies[4])["messages"] if m["role"]=="tool"][-1])
                self.assertIn(expr.encode(),bodies[5])
            self.assertEqual(answers,[answers[0]]*3)

    def test_world_label_is_blind(self):
        # Same decisions across worlds. After cue removal no other input should identify the arm.
        left,_=self.simulate("actual","base")
        right,_=self.simulate("control","base")
        self.assertEqual(left,right)
        left,_=self.simulate("actual","wake")
        right,_=self.simulate("control","wake")
        self.assertNotEqual(left[0],right[0])
        self.assertEqual(left[1:],right[1:])

    def test_changed_on_rewake_same_tick(self):
        for mode in ("wake","context"):
            bodies,_=self.simulate("actual",mode,refresh=True)
            before,after=[strict(strict(bodies[i])["messages"][-1]["content"])["sensor"] for i in (3,5)]
            self.assertEqual(before["tick"],after["tick"])
            self.assertEqual(before["tick"],61)
            self.assertFalse(before["card"]["blank"])
            self.assertTrue(after["card"]["blank"])
            self.assertNotIn(b"past_sensor",bodies[5])

    def test_blind_crossovers(self):
        for arm in ("actual","control"):
            for dx in (1,-1):
                scene=node(dict(arm=arm,dx=dx))
                f=scene["checkpoints"]
                cue=node(dict(file=f[0]["file"]))["card"]["ready"]
                xs=[r["after"]["x"] for r in f[3]["visible"]["trace"]]
                audit=scene["audit"]
                self.assertEqual([a["effects"] for a in audit],[["move"],["move"]]+[[]]*6)
                self.assertTrue(all(a["dz"]==0 and not a["blocked"] and a["status"] in ("yield","done") for a in audit))
                for mapping in (1,-1):
                    direction=mapping if cue else -mapping
                    self.assertEqual(xs==[18+direction,18,18,18],dx==direction)

if __name__=="__main__":unittest.main()
