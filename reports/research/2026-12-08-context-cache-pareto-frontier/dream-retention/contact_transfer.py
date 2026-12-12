"""Offline contact boundary audit. Only geometry, local replay and software responses."""
from copy import deepcopy
import cycles2 as a
from itertools import product
scene=a.d.scene()
seed=202612221
k=a.d.Kernel(scene,seed)
nodes=[tuple(z["position"]) for z in scene["resources"]]
def valid(p):return k.terrain_at(p) not in (None,"water")
def dist(p,q):return sum(abs(x-y) for x,y in zip(p,q))
axes=((0,1),(0,-1),(1,0),(-1,0))
def step(p,d,m=1):return tuple(x+y*m for x,y in zip(p,d))
def pairs(nodes):
    for j in range(4,8):
        for axis in axes:
            near,far=[step(nodes[j],axis,m) for m in [1,2]]
            if all(valid(p) and all(dist(p,q)>2 for i,q in enumerate(nodes) if i!=j) for p in (near,far)):
                yield j,near,far
def changes():
    for i,axis in product(range(4,8),axes):
        p=step(nodes[i],axis)
        if valid(p) and p not in nodes:
            v=nodes.copy()
            v[i]=p
            yield i,p,v
from collections import Counter
import json
from cycles2 import d,need,h,wire
from demiurge.scenario import validate

def inventory():
    # Wider than axial tests. Even allowing diagonal viewpoints, is there a
    # matched pair with identical other visible references and contact eligibility?
    n=Counter()
    for j in range(4,8):
        rows=[]
        for p in product(range(12),repeat=2):
            gap=dist(p,nodes[j])
            if not valid(p) or gap not in (1,2):continue
            visible=tuple((i,dist(p,z)<=1) for i,z in enumerate(nodes) if i!=j and dist(p,z)<=2)
            rows.append((gap,visible))
        for (u,x),(v,y) in product(rows,repeat=2):
            if (u,v)!=(1,2):continue
            n["candidate_pairs"]+=1
            n["same_others"]+=int([i for i,_ in x]==[i for i,_ in y])
            n["same_other_access"]+=int(x==y)
            n["isolated"]+=int(not x and not y)
    need(n["same_other_access"]==0 and not list(pairs(nodes)),"unexpected support")
    return dict(n)

def cfg():
    need(h(scene)==a.SCENE and len(scene["map"])==12 and all(len(r)==12 for r in scene["map"])
         and scene["visibility"]==2 and scene["contact"]==1,"version")
    config=deepcopy(scene)
    config["resources"][4]["position"]=[8,7]
    validate(config)
    need(d.geo.rows(config)==d.geo.rows(scene) and dict(config,resources=scene["resources"])==scene,"edit")
    loc=[tuple(r["position"]) for r in config["resources"]]
    edits=list(changes())
    feasible=[(i,p,v) for i,p,v in edits if {j for j,_,_ in pairs(v)}=={4,7}]
    need(any(v==loc for i,p,v in feasible),"coverage")
    z=d.Kernel(config,seed)
    pre=d.maps(k)
    post=d.maps(z)
    aliases={i for i in pre.keys() & post.keys() if pre[i]!=post[i]}
    need(len(aliases)==1 and len(pre.keys() & post.keys())==8,"alias")
    blocks={p for i in aliases for _,p in (pre[i],post[i])}|{loc[7]}
    for p in (nodes[4],loc[4],loc[7]):
        need(not admissible([{p}],blocks,True),"exposure veto")
    need(not admissible([],blocks,True) and not admissible([{(3,2)}],blocks,False),"unknown")
    need(admissible([{(3,2)}],blocks,True),"unexposed")
    # Matched local launch does not license later transfer.
    openers=[]
    for world in (scene,config):
        t,_=d.run_experiment(world,seed,1,resident_provider=d.Fixture("wait",set()))
        d.replay(t)
        openers.append(t["calls"][0]["wire"]["body"])
    need(openers[0]==openers[1],"spawn")
    print("edits",len(edits),"dual",len(feasible),"same opening",True,"aliases",len(aliases))
    return config,loc

def admissible(observed_tiles,blocked,reviewed):
    # Only a necessary geometric screen. Human checks for semantic/indirect clues still required.
    return bool(observed_tiles and reviewed is True and all(s and not s.intersection(blocked) for s in observed_tiles))

def pose(config,p):
    z=d.Kernel(config,seed)
    a0=z.world.residents["ada"]
    path=d.geo.route(z,a0.position,p)
    need(len(path)<=20,"route")
    for t in range(20):
        z.begin_tick()
        v=z.observation(a0)
        act=d.geo.move(path[t]) if t<len(path) else dict(kind="wait")
        need(z.settle(a0,act,v)["ok"],"setup")
        z.verify()
    z.begin_tick()
    v=z.observation(a0)
    need(a0.position==p and a0 in list(z.ready()) and len(v["tiles"])==13 and
         not v["items"] and not v["residents"] and len(v["resources"])==1,"opportunity")
    return z,v

def render(config,v,used):
    prefix=d.Simulation(config,seed).agents["ada"].prefix
    masked=[]
    rendered=[]
    for memory in ("","Fixture."):
        b=d.API.decision_body(dict(prefix=prefix,dream=memory,messages=[dict(kind="observation",data=v)]))
        a.gate("decide",b,memory,used)
        rendered.append(b)
        obj=json.loads(b)
        payload=a.payload(b)
        need(payload.pop("dream")==memory,"memory channel")
        obj["messages"][-1]["content"]=wire(payload)
        masked.append(wire(obj))
    need(masked[0]==masked[1],"arm drift")
    return rendered

def local_policy(body,policy):
    # No access to the snapshot or true target. Use only the current rendered observation.
    data=a.payload(body)
    v=data["messages"][-1]["data"]
    r,=v["resources"]
    p=v["self"]["position"]
    q=r["position"]
    if policy=="wait":return dict(kind="wait")
    if policy=="always" or (dist(p,q)==1 and policy!="walk"):return dict(kind="gather",resource=r["id"])
    axis=tuple((x>y)-(x<y) for x,y in zip(q,p))
    return d.geo.move(step(p,axis))

def classify_action(z,v,act):
    # One-step signature only. A simulated continuation never counts as observed behavior.
    b=deepcopy(z)
    who=b.world.residents["ada"]
    result=b.settle(who,act,v)
    if not result["ok"]:return "O"
    if act["kind"]=="gather":return "G"
    if act["kind"]=="move" and dist(who.position,v["resources"][0]["position"])==1:return "M"
    return "O"

def simulate(config,j,near,far,used):
    policies={name:["",""] for name in ("always","walk","wait","distance")}
    views=[]
    for gap,p in enumerate((near,far),1):
        z,v=pose(config,p)
        before=h(z.world.snapshot())
        target,=v["resources"]
        need(dist(p,target["position"])==gap and target["type"]==config["resources"][j]["type"],"target")
        ref=target["id"]
        gather=dict(kind="gather",resource=ref)
        clone=deepcopy(z)
        actor=clone.world.residents["ada"]
        r=clone.settle(actor,gather,v)
        clone.verify()
        if gap==1:
            need(r["ok"] and r["item"]["qty"]==2,"contact")
        else:
            need(not r["ok"] and r["reason"]=="inaccessible","visible only")
            # Verify unique legal one-step approach, then actual collection next tick.
            options=[]
            for direction in axes:
                branch=deepcopy(z)
                resident=branch.world.residents["ada"]
                out=branch.settle(resident,d.geo.move(step(p,direction)),v)
                if not out["ok"]:continue
                branch.begin_tick()
                nxt=branch.observation(resident)
                res=branch.settle(resident,gather,nxt)
                branch.verify()
                if res["ok"] and res["item"]["qty"]==2:options.append(resident.position)
            need(options==[near],"nonunique correction")
        for arm,body in enumerate(render(config,v,used)):
            for name,choices in policies.items():
                choices[arm]+=classify_action(z,v,local_policy(body,name))
        need(h(z.world.snapshot())==before,"branch mutation")
        other=deepcopy(v)
        del other["self"]["position"],other["tiles"]
        views.append(wire(other))
    need(views[0]==views[1],"state confound")
    return policies

def score(arms):
    # Each pair ordered near, far. O means any other action. Both empty and memory required.
    need(len(arms)==2 and all(len(x)==2 and all(len(p)==2 and set(p)<={"G","M","O"} for p in x)
                            for x in arms),"paired scope")
    return [sum(p=="GM" for p in arm) for arm in arms]

def main():
    print("unmodified",wire(inventory()))
    config,loc=cfg()
    used=set()
    selected=[p for p in pairs(loc) if p[1] in ((8,6),(7,9))]
    need(len(selected)==2,"sites")
    results=[simulate(config,j,near,far,used) for j,near,far in selected]
    need(len(used)==8,"distinct renders")
    for rule in results[0]:
        n=score([[case[rule][arm] for case in results] for arm in (0,1)])
        need(n[0]==n[1] and n[0]==2*int(rule=="distance"),"null")
        print(rule,n)
    need(score([["GG","GG"],["GM","GM"]])==[0,2],"injected")
    print("fixture",h(config),"targets",len(selected),"distinct wires",len(used))
    print("memory-free distance rule passes 2/2 in BOTH arms")

def archived_inputs():
    import event_retention as e
    from collections import Counter
    a=e.a
    meta=a.w.ledger(a.OUT)
    a.need(a.h(meta[-1])=="46805964f92a72a70273d118dc4fe31e2adb70d78a890e242f2dbc02c12d652f","anchor")
    def inputs(i):
        digest=next(x["gate"]["sha256"] for x in meta if x["event"]=="reserved"
                    and x["world"]==i and x["op"]=="compact")
        with (a.OUT/f"trace-{i}.json").open("rb") as f,e.mmap.mmap(f.fileno(),0,access=e.mmap.ACCESS_READ) as buf:
            return e.extract(buf,digest)["epoch_messages"]
    stats=Counter()
    for i in (0,1):
        rows=inputs(i)
        denied=set()
        recovered=False
        for j,r in enumerate(rows[:-1]):
            if r["kind"]=="observation":view=r["data"]
            if r["kind"]!="action" or r["forced"] or r["data"]["kind"]!="gather":continue
            nxt=rows[j+1]
            if nxt["kind"]!="feedback" or nxt["data"]["action"]!="gather":continue
            ref=r["data"]["resource"]
            target,=[x for x in view["resources"] if x["id"]==ref]
            distance=sum(abs(x-y) for x,y in zip(view["self"]["position"],target["position"]))
            res=nxt["data"]["result"]
            if res["ok"]:
                recovered|=ref in denied
                stats["success_at_"+str(distance)]+=1
            elif distance==2 and res["reason"]=="inaccessible":
                denied.add(ref)
                stats["visible_denied"]+=1
        stats["worlds_denied"]+=int(bool(denied))
        stats["worlds_later_same_success"]+=int(recovered)
    print(a.wire(dict(stats)))

if __name__=="__main__":
    import sys
    need(sys.argv[1:] in ([],["inputs"]),"mode")
    (archived_inputs if sys.argv[1:] else main)()
