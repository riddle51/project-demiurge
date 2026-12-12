"""Original offline feasibility test. Candidate V3 only. No transport."""
import json,socket
from unittest.mock import patch
from pathlib import Path
from collections import Counter,defaultdict
from demiurge.runtime import Simulation
from demiurge.world import load_scenario
from demiurge.providers import ScriptedResidentProvider
from demiurge.native_tools import ResearchInterface,MAAS_MODEL,MAAS_STAGE1_DEFAULT_DREAM,safe_packet,wire_json
from tools.post_swm_swi_stage2 import reply_for,response,project_context

class Mock:
    dream_mode="configured_text"
    def __init__(self,arm):
        self.mode="configured_text" if arm=="S0" else "configured_native"
        self.interface=ResearchInterface(arm,MAAS_MODEL,MAAS_MODEL,MAAS_STAGE1_DEFAULT_DREAM)
        self.policy=ScriptedResidentProvider({})
        self.n=0
        self.sources=[]
        self.wakes=[]
    def decide_packet(self,b):
        self.n+=1
        self.wakes.append(b)
        ctx=project_context(json.loads(b)["messages"])
        a=self.policy.decide(ctx,{"world_model_version":3})
        return safe_packet(reply_for(self.interface.arm,a,"m"+str(self.n)))
    def compact_packet(self,b):
        data=json.loads(json.loads(b)["messages"][1]["content"])
        self.sources.append(data)
        dream=self.policy.compact(dict(messages=data["epoch_messages"],dream=data["previous_dream"]),1024)
        return safe_packet(response(content=wire_json({"dream":dream})))

def audit(arm,collocated):
    cfg=load_scenario(Path("scenarios/valley-swm-resource.json"))
    cfg["context"].update(input_limit=24500,soft_limit=18500)
    for r in cfg["residents"]:
        r.pop("role",None)
        if collocated: r["position"]=[2,2]
    mock=Mock(arm)
    run=Simulation(cfg,42,resident_provider=mock)
    counts=Counter()
    epochs=[]
    shared=stock=0
    for _ in range(120):
        views=[]
        for e in run.step():
            assert e["kind"] not in ("provider_failure","resident_paused")
            if e["kind"]=="perceived":
                counts[e["resident"]]+=1
                v=json.loads(json.dumps(e["observation"]))
                for p in [v["self"]]+v["inventory"]+v["residents"]:
                    p.pop("id",None)
                views.append(wire_json(v))
            if e["kind"]=="dream":
                assert e["ok"]
                epochs.append(counts.pop(e["resident"],0))
        if len(views)==4 and len(set(views))==1:
            shared+=1
            me=v["self"]
            stock+=int(me["capacity"]-me["load"]>=2 and any(
                r["type"]=="food" and r["amount"]>=8 and
                sum(abs(a-b) for a,b in zip(me["position"],r["position"]))<=1
                for r in v["resources"]))
    assert mock.n==sum(epochs)+sum(counts.values())
    assert len(epochs)==len(mock.sources)
    by=defaultdict(list)
    fits=Counter()
    split=Counter()
    sizes=[]
    upper=[]
    for j in run.journal.entries:
        assert "error" not in j
        if j["operation"]=="compact":
            d=mock.sources[sum(map(len,by.values()))]
            chain=by[j["resident"]]
            chain.append(d)
            assert run.dream_input_used(dict(dream=d["previous_dream"],messages=d["epoch_messages"]))+1024<=24500
            rows=d["epoch_messages"]
            cuts=[i for i,m in enumerate(rows) if m["kind"]=="observation"]
            mid=cuts[len(cuts)//2]
            assert rows[mid-1]["kind"]=="feedback"
            a=dict(dream=d["previous_dream"],messages=rows[:mid])
            b=dict(dream=mock.policy.compact(a,1024),messages=rows[mid:])
            assert a["messages"]+b["messages"]==rows
            split[max(run.dream_input_used(a),run.dream_input_used(b))+1024<=24500]+=1
            upper.append(run.dream_input_used(dict(b,dream="\\"*511))+1024)
            one=mock.policy.compact(dict(dream=a["dream"],messages=rows),1024)
            two=mock.policy.compact(b,1024)
            sizes.append(one!=two)
            if len(chain)>1:
                prev=chain[-2]
                size=run.dream_input_used(dict(dream=prev["previous_dream"],
                      messages=prev["epoch_messages"]+d["epoch_messages"]))+1024
                fits[size<=24500]+=1
    pending={}
    probe=Counter()
    decisions=iter(mock.wakes)
    for j in run.journal.entries:
        who=j['resident']
        if j['operation']=='compact':
            pending[who]=True
        elif j['operation']=='decide':
            raw=next(decisions)
            if not pending.pop(who,False): continue
            packet=json.loads(raw)
            msg=packet['messages'][1]
            data=json.loads(msg['content'])
            own=data['dream']
            assert own and msg['role']=='user'
            data['dream']=''
            msg['content']=wire_json(data)
            empty=wire_json(packet)
            assert empty!=raw and len(empty.encode())<len(raw.encode())
            assert project_context(json.loads(empty)["messages"])["dream"]==""
            assert project_context(json.loads(raw)["messages"])["dream"]==own
            def choice(body):
                ctx=project_context(json.loads(body)['messages'])
                return mock.policy.decide(ctx,{'world_model_version':3})
            probe[choice(raw)!=choice(empty)]+=1
            data['dream']=own
            msg['content']=wire_json(data)
            assert wire_json(packet)==raw
    print(arm,collocated,mock.n,len(epochs),sorted(Counter(epochs).items()),shared,stock,dict(fits),dict(split),sum(sizes),dict(probe),max(upper))

with patch("socket.socket.connect",side_effect=RuntimeError),patch("socket.create_connection",side_effect=RuntimeError):
    for arm in ("S0","S1","S2"):
        for together in (False,True):
            audit(arm,together)
