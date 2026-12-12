"""Read-only Wake48 boundary audit and independent scripted order controls.
No sender. Print aggregate results only. Run inside the original pinned environment.
"""
import socket
from unittest.mock import patch
import wake48 as w
from wake48 import d,c,h,wire,strict_json,need
ANCHOR="fa2c46702314ac07fc54c1ed0b86a7a4d42645ab962395befb949fd46bd48817"

def boundaries():
    report=w.audit()
    need(report["anchor"]==ANCHOR and not report["screen_pass"] and not report["simulation"],"anchor")
    result=[]
    for i in (0,1):
        t=w.read(w.OUT/f"trace-{i}.json")
        call=[r for r in t["calls"] if r["operation"]=="decide"][-1]
        frame,=[f for f in t["frames"] if f["tick"]==call["tick"]]
        a,=[e for e in frame["events"] if e["kind"]=="action"]
        z,=[e for e in t["frames"][-1]["events"] if e["kind"]=="dream"]
        cfg=t["scenario"]
        need(w.action(call["value"])==a["action"] and a["result"]["ok"]
             and not a["forced"] and not z["forced"],"origin")
        need(any(e["kind"]=="sleep_recovered" for e in t["frames"][-1]["events"]) and
             any(e["kind"]=="feedback_deferred" for e in frame["events"]) and
             z["before_bytes"]==call["wire"]["bytes"]<cfg["context"]["soft_limit"]
             and t["ticks"]-frame["tick"]==cfg["durations"]["sleep"],"timing")
        s=w.evidence(t)
        n=sum(r["kind"]=="observation" for r in s)
        need(len(s)==3*n-2 and s[-1]["kind"]=="observation","cut")
        result.append(dict(trigger_tick=frame["tick"],boundary_tick=t["ticks"],forced=z["forced"],
                           wake_bytes=z["before_bytes"],boundary_bytes=z["input_bytes"],rows=len(s)))
    return result

class Script:
    mode=dream_mode="configured_text"
    interface=d.API
    def __init__(self,first):
        self.first=first
        self.n=0
        self.parts=[]
        self.prior="Offline placeholder."
    def decide_packet(self,b):
        view=strict_json(strict_json(b)["messages"][-1]["content"])["messages"][-1]["data"]
        k=self.n
        self.n+=1
        a=dict(kind="wait")
        if k in (self.first,2):
            food,=[r for r in view["inventory"] if r["type"]=="food"]
            a=dict(kind="eat",item=food["id"])
        elif k==1-self.first:a=dict(kind="move",position=[1,0])
        elif k in (3,6):a=dict(kind="sleep")
        return d.safe_packet(d.reply_for("S0",a,"fixture"))
    def compact_packet(self,b):
        obj=strict_json(strict_json(b)["messages"][-1]["content"])
        need(obj["previous_dream"]==(self.prior if self.parts else ""),"prior")
        self.parts.append(obj["epoch_messages"])
        return d.safe_packet(d.response(content=wire(dict(dream=self.prior))))

def synthetic(prior):
    parts=[]
    for first in (0,1):
        f=Script(first)
        f.prior=prior
        t,_=d.run_experiment(w.scene(0),w.WORLDS[0][0],24,resident_provider=f,
                             stop_when=lambda run,frame:len(f.parts)==2)
        d.replay(t)
        early,late=f.parts
        need(all(e["data"]["result"]["ok"] for e in early+late if e["kind"]=="feedback"),"settlement")
        actions=[r["data"]["kind"] for r in early if r["kind"]=="action"]
        need(actions.index("eat")==first and actions.index("move")==1-first,"order")
        need(early[-1]["kind"]=="observation" and late[0]["kind"]=="action" and
             late[1]["kind"]=="feedback" and late[2]["kind"]=="observation","deferred")
        parts.append((early,late))
    (a,x),(b,y)=parts
    need(wire(a)!=wire(b) and wire(x)==wire(y),"common evidence")
    used,_=d.archive()
    used.update(r["gate"]["sha256"] for r in w.ledger(w.OUT) if r["event"]=="reserved")
    need(len(used)==158,"known history")
    def build(s,prior=""):
        return d.API.dream_body(dict(dream=prior,messages=s),1024,c.ta.DREAM_INSTRUCTION)
    fixed=[build(s) for s in (a+x,b+y,a,b,x)]
    gates=[d.screen(body,"compact",used) for body in fixed]
    stress=d.screen(build(x,chr(92)*511),"compact",set(used))
    need(build(x,f.prior)==build(y,f.prior),"same predecessor")
    return h(parts),dict(synthetic_pairs=1,early_rows=[len(a),len(b)],late_rows=len(x),equal_tail=True,
                fixed_bodies=len(gates),max_bytes=max(g["bytes"] for g in gates),
                stress_bytes=stress["bytes"],identical_prior_collision=True)

if __name__=="__main__":
    with patch("socket.socket.connect",side_effect=AssertionError),patch("socket.create_connection",side_effect=AssertionError):
        audit=boundaries()
        pin,result=synthetic("Offline placeholder.")
        need(synthetic(chr(92)*511)==(pin,result),"capacity-dependent evidence")
        print(wire(dict(real=audit,control=result,new_requests=0)))
