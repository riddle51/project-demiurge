"""Coverage audit addendum. No natural behavior inferred.

The proposed food-site endpoint requires at least 9 successful moves before
observation 10. The shortest-path fixture sees it within 13 observations in
both fixed worlds. This only establishes reachability, not its natural yield.
Both copies share the same only non-spawn food site, so guessing from a fixed
map remains possible. Do not use these worlds to estimate location transfer
or to justify a causal claim. Run only for cycle yield if separately approved.
"""
import wake48 as w
from collections import deque
from wake48 import d,c,need,strict_json
def route(seed):
    cfg=d.scene()
    k=d.Kernel(cfg,seed)
    start=tuple(cfg["residents"][0]["position"])
    delta=lambda a,b:abs(a[0]-b[0])+abs(a[1]-b[1])
    food,=[tuple(x["position"]) for x in cfg["resources"] if x["type"]=="food" and delta(x["position"],start)>cfg["visibility"]]
    q=deque([(start,[])])
    seen=set()
    while q:
        p,path=q.popleft()
        if p in seen:continue
        seen.add(p)
        if delta(p,food)<=cfg["visibility"]:break
        x,y=p
        for z in ((x+1,y),(x,y+1),(x-1,y),(x,y-1)):
            if k.terrain_at(z) not in (None,"water"):q.append((z,path+[z]))
    else:raise ValueError("unreachable")
    class PathFixture(d.Fixture):
        def decide_packet(self,b):
            j=len(self.seen)
            self.log(b,"decide")
            a=dict(kind="move",position=list(path[j])) if j<len(path) else dict(kind="wait")
            return d.safe_packet(d.reply_for("S0",a,"fixture"))
        def compact_packet(self,b):
            self.s=strict_json(strict_json(b)["messages"][-1]["content"])["epoch_messages"]
            raise RuntimeError("boundary")
    f=PathFixture("path",set())
    t,_=d.run_experiment(cfg,seed,36,resident_provider=f,stop_when=d.stop)
    d.replay(t)
    obs=[v["data"] for v in f.s if v["kind"]=="observation"]
    need(all(v["data"]["result"]["ok"] for v in f.s if v["kind"]=="feedback"),"invalid path")
    return dict(shortest=len(path),observations=len(obs),candidate_visible=any(
        tuple(r["position"])==food and r["type"]=="food" for v in obs for r in v["resources"]))
if __name__=="__main__":print([route(s) for s in d.SEEDS])
