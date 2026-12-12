"""Independent geometric fixture, original project design. No providers.
Run from the unmodified V3 research candidate. Optional output directory must be new.
"""
from copy import deepcopy
from collections import deque,Counter
from hashlib import sha256
from itertools import product
from pathlib import Path
import json,sys
from demiurge.kernel import Kernel
from demiurge.scenario import validate
from demiurge.world import state_hash,distance

BASE=Path("scenarios/valley-swm-resource.json")
SITES=((4,5),(4,8))
SEED=1216
def check(x):
    if not x: raise ValueError("fixture drift")
def digest(p):return sha256(p.read_bytes()).hexdigest()
def rows(c):
    return Counter(json.dumps({k:v for k,v in r.items() if k!="position"},sort_keys=True)
                   for r in c["resources"])
def variant(base,swap,reverse):
    c=deepcopy(base)
    r=c["resources"]
    for i in (0,3,4,7):r[i]["position"]=list(SITES[int(i>=4)^swap])
    a=4 if reverse else 0
    r[a],r[a+3]=r[a+3],r[a]
    validate(c)
    check(rows(c)==rows(base) and dict(c,resources=base["resources"])==base)
    return c
def route(k,start,end,avoid=()):
    q=deque([(start,[])])
    seen={start}
    while q:
        (x,y),path=q.popleft()
        if (x,y)==end:return path
        for p in ((x+1,y),(x-1,y),(x,y+1),(x,y-1)):
            if p not in seen and all(distance(p,q)>2 for q in avoid) and k.terrain_at(p) not in (None,"water"):
                seen.add(p)
                q.append((p,path+[p]))
    raise ValueError("unreachable")
def ecology(k):
    return sorted((r.type,r.maximum,r.regen_every,r.regen_amount,r.phase,r.amount)
                  for r in k.world.resources.values())
def passive(c,seed=SEED):
    k=Kernel(c,seed)
    states=[ecology(k)]
    for tick in range(1,49):
        k.begin_tick()
        states.append(ecology(k))
    return states,k.world.rng.getstate()
def gather(v,kind):
    n,=[n for n in v["resources"] if n["type"]==kind]
    return dict(kind="gather",resource=n["id"])
def move(p):return dict(kind="move",position=list(p))
def trial(c,swap,reverse,target,who):
    k=Kernel(c,SEED)
    residents=k.world.residents
    helpers=sorted(set(residents)-{who})
    plans={name:{} for name in residents}
    for name,(site,kind,times) in zip(helpers,[
            (0,"food",(24,26,28,30)),(1,"food",(24,26,28,30)),
            (swap,"fiber",(18,20,22))]):
        x,y=SITES[site]
        # Stand one step outside, then withdraw before the probe.
        path=route(k,residents[name].position,(x-1,y))
        check(len(path)<min(times))
        for t,p in enumerate(path,1):plans[name][t]=move(p)
        for t in times:plans[name][t]=kind
        for i in range(2,4):plans[name][max(times)+i]=move((x-i,y))
    x,y=SITES[target]
    direction=-1 if target==0 else 1
    entry=(x,y+3*direction)
    path=route(k,residents[who].position,entry,SITES)+[(x,y+i*direction) for i in (2,1,0)]
    check(len(path)<=34)
    for t,p in enumerate(path,35-len(path)):plans[who][t]=move(p)
    for t in range(1,35):
        k.begin_tick()
        views={r.id:k.observation(r) for r in k.ready()}
        if t<32:check(all(tuple(n["position"]) not in SITES for n in views[who]["resources"]))
        actions={}
        for name,v in views.items():
            a=plans[name].pop(t,dict(kind="wait"))
            actions[name]=(gather(v,a) if isinstance(a,str) else a,False)
        for name,a,_,res in k.settle_ready(actions,views):
            check(res["ok"])
            if a["kind"]=="gather":check(res["item"]["qty"]==2)
        k.verify()
    check(not any(plans.values()))
    k.begin_tick()
    v=k.observation(residents[who])
    check(v["self"]["position"]==(x,y) and not v["residents"] and not v["items"])
    check(len(v["tiles"])==13 and all(r["terrain"]=="grass" for r in v["tiles"]))
    check(len(v["resources"])==2 and all(r["amount"]==7 and r["position"]==(x,y) for r in v["resources"]))
    order=tuple(r["type"] for r in v["resources"])
    check(order==(("fiber","food") if (target^swap)==reverse else ("food","fiber")))
    check(v["self"]["capacity"]-v["self"]["load"]>=2)
    for kind in ("food","fiber"):
        clone=deepcopy(k)
        actor=clone.world.residents[who]
        res=clone.settle(actor,gather(v,kind),v)
        check(res["ok"] and res["item"]["qty"]==2 and res["item"]["type"]==kind
              and actor.next_ready_tick==37 and clone.world.resources[((x,y),kind)].amount==5)
        clone.verify()
    return v
def main():
    check(digest(BASE)=="5c7051429fcecbe3012f0c6dd9531b3e41f4a3819b7c371f4d346378bdfb2b1c")
    check(digest(Path("demiurge/kernel.py"))=="01a06ee91e244b1146e013ef15243497ea4980119103cb3a3421db58cbf0df55")
    base=json.loads(BASE.read_bytes())
    baseline=passive(base)
    for seed in (7,23,42):
        check(all(passive(variant(base,0,r),seed)!=passive(base,seed) for r in (0,1)))
    variants={}
    views={}
    for s,r in product(range(2),repeat=2):
        c=variant(base,s,r)
        check(passive(c)==baseline)
        k=Kernel(c,SEED)
        lengths={name:[len(route(k,a.position,p)) for p in SITES] for name,a in k.world.residents.items()}
        check(min(min(x) for x in lengths.values())>c["visibility"])
        variants[f"layout-{s}-{r}"]=c
        for site,who in product(range(2),("ada","bo","cai","dia")):
            v=trial(c,s,r,site,who)
            norm=dict(v,resources=sorted(v["resources"],key=lambda n:n["type"]))
            check(views.setdefault((site,who),norm)==norm)
            relative=deepcopy(norm)
            for x in [relative["self"]]+relative["tiles"]+relative["resources"]:
                x["position"]=tuple(a-b for a,b in zip(x["position"],SITES[site]))
            for x in relative["resources"]:del x["id"]
            check(views.setdefault(who,relative)==relative)
    print("paths",lengths)
    print("guarded routes",{name:[len(route(k,a.position,p,SITES))+3 for p in ((4,2),(4,11))]
                            for name,a in k.world.residents.items()})
    print("4 maps, 32 observations, 64 settled alternatives")
    check(state_hash(variants)=="c86c8fc225d64a7ed6291798aecf9cc7ae520aee38c5811e3e4c980e1706480b")
    print("fingerprint",state_hash(variants))
    if len(sys.argv)==2:
        dest=Path(sys.argv[1])
        dest.mkdir(exist_ok=False)
        for key,c in variants.items():
            (dest/(key+".json")).write_text(json.dumps(c,indent=2)+"\n")
if __name__=="__main__":main()