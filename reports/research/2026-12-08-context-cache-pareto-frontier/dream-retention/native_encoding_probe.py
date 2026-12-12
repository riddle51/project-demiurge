"""Offline byte sensitivity check, no transport or real records."""
from dataclasses import replace
import json
import discovery_pilot as d
from discovery_pilot import need

class Packet:
    mode="configured_native"
    dream_mode="configured_text"
    def __init__(self,arm,escaped,size):
        self.interface=replace(d.API,arm=arm)
        self.escaped=escaped
        self.size=size
        self.n=0
    def decide_packet(self,b):
        self.n+=1
        v=d.project_context(json.loads(b)["messages"])["messages"][-1]["data"]
        a=dict(kind="wait")
        if "_ada_" in v["self"]["id"]:
            a=dict(kind="speak",to=next(r["id"] for r in v["residents"] if "_bo_" in r["id"]),
                   text=("南边小路通往河谷附近林地"*16)[:self.size])
        p=d.safe_packet(d.reply_for(self.interface.arm,a,f"call_{self.n:04}"))
        f=p["message"]["call"]
        f["arguments"]=json.dumps(json.loads(f["arguments"]),ensure_ascii=self.escaped,separators=(",",":"))
        return p
    def compact_packet(self,b):
        return d.safe_packet(d.response(content=d.wire_json(dict(dream="Offline test."))))

def run(arm,escaped,size):
    config=d.scene()
    config["residents"].append(dict(id="bo",position=[3,3]))
    from demiurge.runtime import canonical_rows
    from copy import deepcopy
    history=[]
    def stop(sim,frame):
        a=sim.agents["ada"]
        src=deepcopy(a.dream_input())
        src["messages"]=canonical_rows(src["messages"])
        events=frame["events"]
        need(not any(e["kind"] in ("provider_failure","action_refused") for e in events),"failure")
        actions=[e for e in events if e["kind"]=="action" and e["resident"]=="ada"]
        need(len(actions)==1 and actions[0]["result"]["ok"],"settlement")
        if actions[0]["forced"]:
            need(actions[0]["action"]["kind"]=="sleep","forced")
            return True
        need(actions[0]["action"]["kind"]=="speak","speech")
        clean=deepcopy(frame)
        for r in clean["runtime"].values():r.pop("budget_bytes",None)
        for e in clean["events"]:e.pop("budget_bytes",None)
        history.append((clean,sim.dream_request(src),sim.budget_used(a)))
        return False
    t,_=d.run_experiment(config,314159,14,resident_provider=Packet(arm,escaped,size),stop_when=stop)
    need(t["ticks"]==len(history)+1,"no boundary")
    d.replay(t)
    return history

def check():
    print("arm chars raw_tick escaped_tick last_common_tick raw_B escaped_B")
    for arm in ("S1","S2"):
        for n in (12,24,48,96):
            x,y=[run(arm,f,n) for f in (False,True)]
            k=min(len(x),len(y))
            for j,(a,b) in enumerate(zip(x,y)):
                need(a[:2]==b[:2],"physical, canonical event or Dream difference")
                need(b[2]-a[2]==(4*n*j if arm=="S2" else 0),"wire delta")
            if arm=="S1":need(x==y,"S1 control")
            if len(x)!=len(y):
                need(x[k-1][2]<18500<=y[k-1][2],"soft limit")
            if arm=="S2" and n==24:need((len(x),len(y))==(7,6),"lost counterexample")
            print(arm,n,len(x)+1,len(y)+1,k,x[k-1][2],y[k-1][2])

if __name__=="__main__":check()
