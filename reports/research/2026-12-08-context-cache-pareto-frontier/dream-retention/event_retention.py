"""First verified action in an empty-prior D1. No sender, output grader or live runner."""
import json, mmap, sys
from hashlib import sha256
import cycles2 as a
from cycles2 import d, need, wire

def resolve(rows, ref):
    matches=[z for z in rows if z.get("id")==ref]
    return matches[0] if len(matches)==1 else None

def verified(view, action, result):
    if not a.c.nt.valid_action(action,3) or type(result.get("ok")) is not bool:
        return None
    kind=action["kind"]
    if kind in ("wait","sleep","observe"):
        return None
    target={}
    for key,pool in (("resource",view["resources"]),("item",view["inventory"]+view["items"]),
                     ("to",view["residents"])):
        if key in action:
            z=resolve(pool,action[key])
            if not z:return None
            target[key]=z
    for key in ("position","target","goal"):
        if key in action:target[key]=action[key]
    if not target:return None
    if not result["ok"]:
        reason=result.get("reason")
        if not isinstance(reason,str) or not reason.strip():return None
        return (kind,target,("failed",reason))
    outcome=("succeeded",)
    if kind=="move" and result.get("position")!=action["position"]:return None
    if kind=="gather":
        item=result.get("item",{})
        qty=item.get("qty")
        if (result.get("resource")!=action["resource"] or item.get("type")!=target["resource"]["type"]
            or type(qty) is not int or qty<1):return None
        target["resource"]={k:target["resource"][k] for k in ("position","type")}
        outcome=("succeeded",qty)
    if kind=="eat" and type(result.get("hunger")) is not int:return None
    if kind in ("craft","invent"):
        if type(result.get("due")) is not int or result["due"]<=view["tick"]:return None
        outcome=("started",)
    if kind in ("take","drop","give","read","write","inspect"):
        item=result.get("item")
        if (item.get("id") if isinstance(item,dict) else item)!=action["item"]:return None
    if "to" in action and result.get("to")!=action["to"]:return None
    return (kind,target,outcome)

def choose(data):
    need(data["previous_dream"]=="" and data["budget_bytes"]==1024,"D1 only")
    rows=data["epoch_messages"]
    view=None
    for j,r in enumerate(rows):
        if r["kind"]=="observation":view=r["data"]
        if r["kind"]!="action":continue
        seen,view=view,None
        if seen is None or r.get("forced") is not False or j+1>=len(rows):continue
        f=rows[j+1]
        if f["kind"]!="feedback" or f["data"].get("action")!=r["data"].get("kind"):continue
        event=verified(seen,r["data"],f["data"].get("result",{}))
        if event is not None:return j+1,event
    return None

def extract(buf,expected):
    # Serialized calls contain response fields before wire. Locate delimiters only.
    # Slice and decode one JSON string, never deserialize the trace or a response.
    at=buf.find(b'{"operation":"compact",')
    need(at>=0,"first compact")
    marker=b'"wire":{"body":'
    start=buf.find(marker,at)
    need(start>at and buf.find(b'{"operation":',at+1,start)<0,"first wire")
    start+=len(marker)
    need(buf[start]==34,"quoted")
    end=start+1
    while buf[end]!=34:
        end+=2 if buf[end]==92 else 1
    body=json.loads(buf[start:end+1])
    need(sha256(body.encode()).hexdigest()==expected,"D1 request digest")
    data=a.payload(body)
    a.gate("compact",body,"",set())
    return data

def coverage():
    # Hash-only dispatch metadata, anchored to the previously audited run.
    meta=a.w.ledger(a.OUT)
    need(a.h(meta[-1])=="46805964f92a72a70273d118dc4fe31e2adb70d78a890e242f2dbc02c12d652f","anchor")
    count=0
    for i in (0,1):
        digest=next(x["gate"]["sha256"] for x in meta if x["event"]=="reserved"
                    and x["world"]==i and x["op"]=="compact")
        with (a.OUT/f"trace-{i}.json").open("rb") as f, mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as buf:
            count+=int(choose(extract(buf,digest)) is not None)
    print(wire(dict(inputs=2,eligible=count,missing=2-count)))

class Software(d.Fixture):
    def __init__(self,path,prior):
        super().__init__("fixture",set())
        self.actions=iter(path)
        self.parts=[]
        self.prior=prior
    def decide_packet(self,b):
        self.log(b,"decide")
        act=next(self.actions,dict(kind="wait"))
        return d.safe_packet(d.reply_for("S0",act,"fixture"))
    def compact_packet(self,b):
        self.log(b,"compact")
        self.parts.append(a.payload(b))
        return d.safe_packet(d.response(content=d.wire_json(dict(dream=self.prior))))

def fixture(path,prior):
    f=Software(path,prior)
    t,_=d.run_experiment(d.scene(),a.SEEDS[0],36,resident_provider=f,
                         stop_when=lambda run,frame:len(f.parts)==2)
    d.replay(t)
    need(len(f.parts)==2,"two fixture cycles")
    return f.parts

def tests():
    k=d.Kernel(d.scene(),a.SEEDS[0])
    home=k.world.residents["ada"].position
    x,y=home
    adjacent=[list(p) for p in [(x+1,y),(x-1,y),(x,y+1),(x,y-1)] if k.terrain_at(p) not in (None,"water")]
    move=lambda p:dict(kind="move",position=list(p))
    sleep=dict(kind="sleep")
    pairs=[fixture([move(p),move(home),sleep],f"Fixture {i}") for i,p in enumerate(adjacent[:2])]
    first,second=pairs
    for i,(one,two) in enumerate(pairs):
        need(choose(one)[1]==("move",dict(position=adjacent[i]),("succeeded",)),"target")
        need(two["previous_dream"]==f"Fixture {i}","parent")
        need(choose(dict(one,epoch_messages=one["epoch_messages"][:2])) is None,"no confirmation")
    def strip(two):return wire({k:v for k,v in two.items() if k!="previous_dream"})
    need(strip(first[1])==strip(second[1]) and choose(first[0])!=choose(second[0]),"ambiguous tail")
    view=k.observation(k.world.residents["ada"])
    node=next(r for r in view["resources"] if r["position"]==home)
    gather=dict(kind="gather",resource=node["id"])
    one,_=fixture([gather,sleep],"Fixture")
    need(choose(one)[1][0]=="gather" and choose(one)[1][-1][0]=="succeeded","gather")
    bad,_=fixture([move(home),sleep],"Fixture")
    need(choose(bad)[1][-1][0]=="failed","confirmed failure")
    failed_twice=fixture([move(home),move(home),sleep],"Fixture denied")
    need(choose(failed_twice[0])[1][-1][0]=="failed" and
         strip(first[1])==strip(failed_twice[1]),"different outcomes")
    empty,_=fixture([dict(kind="wait"),sleep],"Fixture")
    need(choose(empty) is None,"empty")
    rows=first[0]["epoch_messages"]
    for j,patch in [(1,dict(forced=True)),(2,dict(data=dict(action="eat",result=dict(ok=True))))]:
        altered=[dict(r,**patch) if n==j else r for n,r in enumerate(rows[:3])]
        need(choose(dict(first[0],epoch_messages=altered)) is None,"reject")
    # Explicit replay of the earlier confirmed record suffices without prior.
    replayed=rows[:3]+second[1]["epoch_messages"]
    need(choose(dict(first[0],epoch_messages=replayed))==choose(first[0]),"explicit restatement")
    # Closed single-step domain with public origin. Unique state only under those premises.
    outcomes={}
    for p in adjacent:
        kernel=d.Kernel(d.scene(),a.SEEDS[0])
        kernel.begin_tick()
        actor=kernel.world.residents["ada"]
        answer=kernel.settle(actor,move(p),kernel.observation(actor))
        need(answer["ok"],"reachable")
        outcomes.setdefault(actor.position,[]).append(p)
    need(len(outcomes)>=2 and all(len(v)==1 for v in outcomes.values()),"restricted inverse")
    # Verify isolation with a synthetic sentinel and corrupted (non-JSON) sibling fields.
    body=d.API.dream_body(dict(dream="",messages=rows),1024,a.c.ta.DREAM_INSTRUCTION)
    blob=(b'{"operation":"compact","value":INVALID,"wire":{"body":'+wire(body).encode()+b'}},INVALID')
    need(extract(blob,sha256(body.encode()).hexdigest())==first[0],"only body")
    try:extract(blob,"0"*64)
    except (ValueError,RuntimeError):pass
    else:raise AssertionError("missing hash check")
    print(wire(dict(equal_new_evidence=True,different_events=True,different_success=True,restricted_inverse=True,
                    direct_replay=True,empty=True,confirmed_failure=True)))

if __name__=="__main__":
    need(sys.argv[1:] in (["fixtures"],["coverage"]),"mode")
    (tests if sys.argv[1]=="fixtures" else coverage)()
