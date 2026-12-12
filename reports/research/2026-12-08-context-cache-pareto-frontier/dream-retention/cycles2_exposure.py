"""Read-only exposure audit. No summary scoring or alternative target selection."""
from collections import deque
import cycles2 as a
from cycles2 import need, D

ANCHOR="46805964f92a72a70273d118dc4fe31e2adb70d78a890e242f2dbc02c12d652f"

def exposure(i):
    t=a.read(a.OUT/f"trace-{i}.json")
    k=a.d.Kernel(t["scenario"],t["seed"])
    dist=k.observation.__globals__["distance"]
    radius=k.config["visibility"]
    spawn=k.world.residents["ada"].position
    sites={(r.type,r.position) for r in k.world.resources.values()}
    def view(p):
        return {(kind,z) for kind,z in sites if dist(p,z)<=radius}
    food={p for kind,p in sites-view(spawn) if kind=="food"}
    def gap(p):
        return min(dist(p,z) for z in food)-radius
    # Multi-source BFS on the same non-water unit-step graph as do_move.
    frontier=deque()
    steps={}
    for z in food:
        for x in range(-radius,radius+1):
            for y in range(-radius,radius+1):
                p=z[0]+x,z[1]+y
                if gap(p)<=0 and k.terrain_at(p) not in (None,"water") and p not in steps:
                    steps[p]=0
                    frontier.append(p)
    while frontier:
        x,y=frontier.popleft()
        for p in ((x+1,y),(x-1,y),(x,y+1),(x,y-1)):
            if k.terrain_at(p) not in (None,"water") and p not in steps:
                steps[p]=steps[x,y]+1
                frontier.append(p)
    calls=[x for x in t["calls"] if x["operation"] in a.LIMIT]
    idx=[j for j,x in enumerate(calls) if x["operation"]=="compact"]
    need(len(idx)==2 and len(calls)==idx[1]+2 and calls[-1]["operation"]=="decide","chain")
    data=[a.payload(calls[j]["wire"]["body"])["epoch_messages"] for j in idx]
    obs=[[r["data"] for r in rows if r["kind"]=="observation"] for rows in data]
    pos=lambda r:tuple(r["self"]["position"])
    need(pos(obs[0][0])==spawn and a.candidate(data[0]) is None,"eligibility")
    for r in obs[0]+obs[1]:
        need(view(pos(r))=={(z["type"],tuple(z["position"])) for z in r["resources"]},"visibility")
    before=[a.payload(x["wire"]["body"])["messages"][-1]["data"] for x in calls[:idx[0]]]
    need(before==obs[0] and len(before)==9 and steps[spawn]==9,"observation window")
    need(all(dist(pos(x),pos(y))<=1 for x,y in zip(before,before[1:])),"unit steps")
    points={pos(r) for r in obs[0]}
    tiles=lambda r:{tuple(x["position"]) for x in r["tiles"]}
    extra=set.union(*(view(p) for p in points))-view(spawn)
    during=[tuple(f["residents"]["ada"]["position"]) for f in t["frames"]]
    need(all({(r["type"],tuple(r["position"])) for r in f["resources"]}==sites for f in t["frames"]),"sites")
    return dict(wakes=len(calls)-2,ticks=[calls[j]["tick"] for j in idx],
                pre_wake=idx[0],observations=len(obs[0]),distinct=len(points),
                new_tiles=len(set.union(*(tiles(r) for r in obs[0]))-tiles(obs[0][0])),
                new_nonfood=sum(q!="food" for q,p in extra),
                initial_food=sum(q=="food" for q,p in view(spawn)),other_food=len(food),
                radius=radius,start_steps=steps[spawn],min_steps=min(steps[p] for p in points),
                min_distance=min(dist(p,z) for p in points for z in food),
                all_frame_min_steps=min(steps[p] for p in during),
                final_same_tick=calls[-1]["tick"]==calls[idx[-1]]["tick"])

def main():
    audit=a.audit()
    need(audit["anchor"]==ANCHOR and not audit["simulation"] and audit["review_count"]==0,"source")
    ledger=a.w.ledger(a.OUT)
    ops={e["n"]:e["op"] for e in ledger if e["event"]=="reserved"}
    for op in a.LIMIT:
        bills=[e["bill"] for e in ledger if e["event"]=="receipt" and ops[e["n"]]==op]
        totals={q:sum(b[q] for b in bills) for q in ("P","H","O","R")}
        price=(D(".20")*totals["P"]-D(".16")*totals["H"]+D(".80")*totals["O"])/1000000
        need(price==sum(D(b["public_CNY"]) for b in bills),"cost")
        print(op,len(bills),a.wire(totals),price)
    print(a.wire(audit["funnel"]))
    for i in range(2):
        print(a.wire(exposure(i)))

if __name__=="__main__":
    main()
