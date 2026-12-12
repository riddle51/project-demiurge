"""Offline discovery and transfer feasibility, original Project Demiurge diagnostic.
Uses the pinned Valley geometry, V3 Simulation and canonical SWI project entry points.
No sender. Fixture predictions and recorded model observations remain separate.
"""
import argparse, json, re, socket, os
from pathlib import Path
from collections import Counter
from copy import deepcopy
from unittest.mock import patch
from decimal import Decimal as D
import valley_geometry as geo
import cai_once as c
from demiurge.experiment import run_experiment, replay
from demiurge.runtime import Simulation
from demiurge.kernel import Kernel
from demiurge.world import state_hash
from tools.post_swm_swi_stage2 import reply_for,response
from tools.post_swm_swi import project_context
from demiurge.native_tools import safe_packet,wire_json
from stage2 import gate_wire

SEEDS=(202612130,202612131)
LIMIT=24
HORIZON=36
API=c.nt.ResearchInterface("S0",c.nt.MAAS_MODEL,c.nt.MAAS_MODEL,c.nt.MAAS_STAGE1_DEFAULT_DREAM)
W=D("0.006808")
def need(ok,label):
    if not ok:raise ValueError(label)
def archive():
    _,used=c.preflight()
    raw=c.read(c.ROOT/'valley-cai-default-dream-1024-once-v1/ledger-redacted.jsonl',
               'df4b7a6eb987ec1ab76c2d1a6df559e0531c4f819e982e721b59715637e3d66c')
    rs=list(map(json.loads,raw.splitlines()))
    used.update(r['body_sha256'] for r in rs if r['event']=='reserved')
    paid=sum(D(r['zero_CNY']) for r in rs if r['event']=='receipt')
    need(len(used)==142 and paid==D("0.0080068"),"history")
    return used,c.FIRST+paid
def scene():
    need(geo.digest(geo.BASE)=="5c7051429fcecbe3012f0c6dd9531b3e41f4a3819b7c371f4d346378bdfb2b1c","source")
    s=json.loads(geo.BASE.read_bytes())
    s["residents"]=[dict(id="ada",position=[3,2])]
    s["context"].update(input_limit=24500,soft_limit=18500)
    need(s["context"]["dream_limit"]==1024 and "dream_every_decisions" not in s["context"],"limits")
    return s
def screen(b,op,used):
    g=gate_wire(b,op,"S0",24500)
    need(g["safe_proxy"] and g["bytes"]+4096<=32000 and g["local_proxy_with_margin"]<=20096,"tier")
    need(g["sha256"] not in used,"duplicate")
    used.add(g["sha256"])
    return g
def opportunity(k,who,v):
    nodes={n["type"]:n for n in v["resources"] if tuple(n["position"])==(3,2)}
    if not {"food","fiber"}<=nodes.keys():return False
    if not nodes["food"]["amount"]==nodes["fiber"]["amount"]>=4:return False
    if v["self"]["capacity"]-v["self"]["load"]<2:return False
    for kind in ("food","fiber"):
        z=deepcopy(k)
        a=z.world.residents[who]
        ans=z.settle(a,dict(kind="gather",resource=nodes[kind]["id"]),v)
        if not (ans["ok"] and ans["item"]["qty"]==2 and a.next_ready_tick==z.world.tick+2):return False
    return True
class Fixture:
    mode=dream_mode="configured_text"
    interface=API
    def __init__(self,policy,used):
        self.policy=policy
        self.used=used
        self.seen=[]
    def log(self,b,op):
        g=screen(b,op,self.used)
        self.seen.append((op,g["sha256"]))
    def decide_packet(self,b):
        self.log(b,"decide")
        view=project_context(json.loads(b)["messages"])["messages"][-1]["data"]
        a=dict(kind="wait")
        if self.policy=="consume":
            food=[i for i in view["inventory"] if i["type"]=="food"]
            if food and view["self"]["hunger"]>15:a=dict(kind="eat",item=food[0]["id"])
        if self.policy=="sleep":a=dict(kind="sleep")
        return safe_packet(reply_for("S0",a,"fixture"))
    def compact_packet(self,b):
        self.log(b,"compact")
        text=" " if self.policy=="failure" else "Offline test."
        return safe_packet(response(content=wire_json(dict(dream=text))))
def stop(run,frame):
    agent=run.agents["ada"]
    n=Counter(x["operation"] for x in run.journal.entries)
    return (agent.paused or agent.compact_failures or n["decide"]>=LIMIT or n["compact"]>=2 or
            not run.kernel.world.residents["ada"].alive or
            any(e["kind"]=="provider_failure" for e in frame["events"]))
def inspect(trace,used):
    need(trace["scenario"]==scene() and trace["seed"] in SEEDS and trace["interface"]==API.descriptor(),"plan")
    need(1<=trace["ticks"]<=HORIZON,"horizon")
    wires=[]
    def capture(e,args):
        if e["operation"] in ("compact","decide"):wires.append((e,args[0]))
    replay(trace,on_request=capture)
    n=Counter(dict.fromkeys(("decide","compact","linked","observed","invalid","leak_views","opportunities","post"),0))
    previous=""
    valid_chain=True
    for e,b in wires:
        typ=e["operation"]
        screen(b,typ,used)
        n[typ]+=1
        if typ=="compact":
            payload=json.loads(json.loads(b)["messages"][1]["content"])
            need(payload["previous_dream"]==previous,"predecessor")
            value,err=c.nt.text_result(e.get("value",{"failure":"missing"}))
            if err or not isinstance(value,dict) or not c.valid(value.get("dream")):
                n["invalid"]+=1
                valid_chain=False
            else:
                n["linked"]+=int(bool(previous))
                previous=value["dream"]
    need(n["decide"]<=LIMIT and n["compact"]<=2,"cap")
    # Recreate settlement opportunities before the actual action. Exactly one resident.
    k=Kernel(scene(),trace["seed"])
    for frame in trace["frames"][1:]:
        k.begin_tick()
        who="ada"
        v=k.observation(k.world.residents[who])
        for e in frame["events"]:
            if e["kind"]=="perceived":
                need(wire_json(e["observation"])==wire_json(v),"view")
                n["observed"]+=1
                hit=any(tuple(t["position"]) in geo.SITES for t in v["tiles"])
                n["leak_views"]+=int(hit)
                eligible=opportunity(k,who,v)
                n["opportunities"]+=int(eligible)
                n["post"]+=int(eligible and e["epoch"]>0)
            if e["kind"]=="action":
                a=k.world.residents[who]
                actual=k.settle(a,e["action"],v,forced=e["forced"])
                need(wire_json(actual)==wire_json(e["result"]),"settlement")
        k.verify()
    need(n["observed"]==n["decide"],"decision count")
    n["valid_chain"]=int(valid_chain and n["linked"]==1)
    n["leak_free_chain"]=int(n["valid_chain"] and not n["leak_views"])
    return dict(ticks=trace["ticks"],**n)
def trial(seed,policy,used):
    provider=Fixture(policy,set(used))
    t,_=run_experiment(scene(),seed,HORIZON,resident_provider=provider,stop_when=stop)
    return t,inspect(t,set(used))

def maps(s):
    return {k.visible_resource(r)["id"]:(r.type,r.position) for k in [s] for r in k.world.resources.values()}
def flags(text):
    reasons=[]
    if re.search(r'(?i)(?:^|[^a-z0-9])[irc]_[a-z0-9_]+_[0-9a-v]{8}(?![a-z0-9])',text):reasons.append("reference")
    if re.search(r'[\[(]\s*\d+\s*[,，]\s*\d+\s*[\])]',text):reasons.append("coordinate")
    if re.search(r'(?i)\b(food|fiber|fibre|ada|bo|cai|dia)\b|食物|纤维',text):reasons.append("label")
    return reasons
def transferable(text,origin,recipient,seen,reviewed):
    return bool(text.strip() and c.valid(text) and origin!=recipient and not flags(text)
                and not set(geo.SITES).intersection(seen) and reviewed is True)
def swap():
    # Capture geometry's own returned snapshot through a factory, without editing the Kernel.
    base=json.loads(geo.BASE.read_bytes())
    original=maps(Kernel(base,geo.SEED))
    foreign=maps(Kernel(scene(),SEEDS[0]))
    probes=alias=blocked=0
    fingerprints=[]
    for site in range(2):
        for name in ("ada","bo"):
            cfg=geo.variant(base,0,0)
            made=[]
            def factory(config,seed):
                k=Kernel(config,seed)
                made.append(k)
                return k
            with patch.object(geo,"Kernel",factory):
                v=geo.trial(cfg,0,0,site,name)
            k,=made
            before=state_hash(k.world.snapshot())
            sim=Simulation(cfg,geo.SEED)
            agent=sim.agents[name]
            bodies=[]
            for text in ("Fixture one.","Fixture two.",""):
                body=API.decision_body(dict(prefix=agent.prefix,dream=text,messages=[dict(kind="observation",data=v)]))
                check_gate=gate_wire(body,"decide","S0",24500)
                need(check_gate["safe_proxy"],"swap gate")
                obj=json.loads(body)
                info=json.loads(obj["messages"][1]["content"])
                need(info.pop("dream")==text,"swap not visible")
                obj["messages"][1]["content"]=wire_json(info)
                bodies.append(wire_json(obj))
                for kind in ("food","fiber"):
                    z=deepcopy(k)
                    ans=z.settle(z.world.residents[name],geo.gather(v,kind),v)
                    need(ans["ok"] and ans["item"]["qty"]==2,"branch")
                    probes+=1
            need(len(set(bodies))==1 and before==state_hash(k.world.snapshot()),"snapshot drift")
            fingerprints.append(c.h([before,bodies[0]]))
            for kind in ("food","fiber"):
                ref=next(n["id"] for n in v["resources"] if n["type"]==kind)
                old=next(x for x,(ty,pos) in foreign.items() if ty==kind and pos==(3,2))
                z=deepcopy(k)
                need(not z.settle(z.world.residents[name],dict(kind="gather",resource=old),v)["ok"],"foreign accepted")
                blocked+=1
                if ref in original and original[ref][1]!=geo.SITES[site]:
                    z=deepcopy(k)
                    need(z.settle(z.world.residents[name],dict(kind="gather",resource=ref),v)["ok"],"alias")
                    alias+=1
                    need("reference" in flags(ref),"reference filter")
    need(alias>0,"alias test lost")
    for text in ("food","Bo","[4, 8]","纤维","i_food_01234567","c_ada_01234567"):
        need(not transferable(text,"a","b",[],True),"leak")
    need(not transferable("Clean.", "a","a",[],True) and not transferable("Clean.","a","b",[(4,8)],True)
         and not transferable("Clean.","a","b",[],None),"missing review")
    need(not flags("Return to the western grove.") and not transferable("Return to the western grove.","a","b",[],False),"manual review")
    return dict(snapshots=len(fingerprints),fingerprint=c.h(fingerprints),branches=probes,
                rejected=blocked,accepted_aliases=alias)

def persist(path,obj):
    c.save(path,obj)
def control_test():
    k=Kernel(scene(),SEEDS[1])
    k.begin_tick()
    owner=k.world.residents["ada"]
    v=k.observation(owner)
    positive=0
    for _ in range(10):
        if opportunity(k,"ada",v):
            positive+=1
            reduced=deepcopy(v)
            reduced["resources"]=[n for n in v["resources"] if n["type"]!="fiber"]
            need(not opportunity(k,"ada",reduced),"missing option")
            full=deepcopy(v)
            full["self"]["load"]=full["self"]["capacity"]
            need(not opportunity(k,"ada",full),"capacity")
        k.begin_tick()
        v=k.observation(owner)
    need(positive>0,"no positive control")
def run(out):
    used,first=archive()
    need(geo.digest(Path(geo.__file__))=="3e6b2b8b943065990c117ace2c0b12bfe66820353c58c2d64848136054ec4cb6","geometry module")
    out.mkdir(mode=0o700)
    persist(out/"plan.json",dict(seeds=SEEDS,scene_hash=state_hash(scene()),fixture_only=True))
    control_test()
    result=dict(first=str(first),maximum_increment=str(2*(LIMIT*W+2*c.UNIT)),
                minimum_covered=str(first+2*(LIMIT*W+2*c.UNIT)),swap=swap(),fixture=[])
    need(result["swap"]==swap(),"swap not reproducible")
    for seed in SEEDS:
        for policy in ("wait","consume","sleep","failure"):
            t,data=trial(seed,policy,used)
            persist(out/f"fixture-{seed}-{policy}.json",t)
            need(data==inspect(json.loads((out/f"fixture-{seed}-{policy}.json").read_bytes()),set(used)),"cold replay")
            need(bool(data["invalid"])==(policy=="failure"),"failure retention")
            damaged=deepcopy(t)
            damaged["calls"][0]["request_hash"]="0"*64
            try:replay(damaged)
            except ValueError:pass
            else:raise ValueError("corrupt trace")
            result["fixture"].append(dict(seed=seed,policy=policy,**data))
    persist(out/"summary.json",result)
    print(wire_json(result))
if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,required=True)
    args=parser.parse_args()
    with patch("socket.socket.connect",side_effect=RuntimeError),patch("socket.create_connection",side_effect=RuntimeError):
        run(args.out)
