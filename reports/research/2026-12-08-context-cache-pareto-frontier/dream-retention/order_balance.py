"""Offline crossed-length audit only. No sender, no real run initialization."""
import secrets, socket, unicodedata
from collections import Counter,defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import order7 as o
from order7 import c,d,w,h,wire,need,strict_json
class Script(o.base.Script):
    def __init__(self,first,target):
        super().__init__(first)
        self.target=target
    def decide_packet(self,b):
        packet=super().decide_packet(b)
        if self.n-1==1-self.first:
            return d.safe_packet(d.reply_for("S0",dict(kind="move",position=list(self.target)),"fixture"))
        return packet
def make(i,first,start,target):
    cfg=w.scene(i)
    cfg['residents'][0]['position']=list(start)
    f=Script(first,target)
    states=[]
    def stop(run,frame):
        states.append(wire(run.kernel.world.snapshot()))
        return len(f.parts)==2
    t,_=d.run_experiment(cfg,w.WORLDS[i][0],24,resident_provider=f,stop_when=stop)
    d.replay(t)
    return f.parts,states

# Only initial location differs from each isolated Valley copy.
PAIRS=(((0,4),(0,5)),((5,11),(6,11)))
PINS=("ec142ec39450293e02583dec65fea57474278a580855514b65b5fd8b3fcaca44",
      "2e8c25c5c57fb2ed75b435d1cf72eab1fa8a29dec2063dd7f91e76d703e51878")
def size(s):return len(wire(s).encode())

def ids(x):
    if isinstance(x,list):
        for v in x:yield from ids(v)
    if isinstance(x,dict):
        for k,v in x.items():
            if k in ("id","item") and isinstance(v,str):yield v
            else:yield from ids(v)

def project(parts,first):
    early,tail=parts[first]
    obs=[x["data"] for x in early if x["kind"]=="observation"]
    act=[x["data"] for x in early if x["kind"]=="action"]
    need(act[first]["kind"]=="eat" and act[1-first]["kind"]=="move"
         and all(x["data"]["result"]["ok"] for x in early+tail if x["kind"]=="feedback"),"truth")
    return dict(B1=len(o.build(parts,"B1"+str(first))[0]),A=len(o.build(parts,"A"+str(first))[0]),
                rows=[len(early),len(tail)],row_types=[x["kind"] for x in early+tail],
                action_bag=sorted(x["kind"] for x in act),ticks=[x["tick"] for x in obs],
                id_bag=sorted(ids(early)),observation_lengths=[size(x) for x in obs],
                final=h(obs[-1]),suffix=h(tail),
                first_action=act[0]["kind"],first_row_bytes=size(early[1]),
                first_id=bool(list(ids(early[1]))),second_hunger=obs[1]["self"]["hunger"],
                event_offset=next(i for i,x in enumerate(act) if x["kind"]=="eat"))

def ceiling(values):
    # Retrospective best deterministic lookup, not out-of-sample accuracy.
    g=defaultdict(Counter)
    for j,v in enumerate(values):g[wire(v)][j%2]+=1
    return sum(max(c.values()) for c in g.values())

def freeze():
    c.read(Path(o.__file__),"f5abf9690fd27c953153f4d356efadd277f44bb6ec51d8f29eb0b5bcd402cd30")
    o.plan()
    need(o.status()["state"]=="uninitialized","Order7 scope changed")
    all_parts=[]
    features=[]
    used=o.history()
    for i,(start,target) in enumerate(PAIRS):
        runs=[make(i,k,start,target) for k in (0,1)]
        parts=[r[0] for r in runs]
        need(h(parts)==PINS[i] and runs[0][1][2:]==runs[1][1][2:] and len(runs[0][1])==16
             and wire(parts[0][1])==wire(parts[1][1]),"frozen")
        for s in o.SLOTS[:5]:
            body,gate=o.build(parts,s)
            need(gate["sha256"] not in used,"duplicate")
            used.add(gate["sha256"])
        features.extend(project(parts,k) for k in (0,1))
        all_parts.append(parts)
    need(len(used)==168 and features[0]["suffix"]!=features[2]["suffix"],"control count")
    caps={k:ceiling([f[k] for f in features]) for k in features[0]}
    for k in ("B1","A","rows","row_types","action_bag","ticks","id_bag","observation_lengths","final","suffix"):
        need(caps[k]==2,k)
    need([f["first_row_bytes"]>75 for f in features]==[True,False]*2,"length shortcut")
    need([f["second_hunger"]==1 for f in features]==[True,False]*2,"state shortcut")
    return all_parts,dict(A=[f["A"] for f in features],B1=[f["B1"] for f in features],
                          first_action_bytes=[f["first_row_bytes"] for f in features],lookup_hits=caps)

def prior_audit(pairs,priors):
    # Four exact unedited B1 strings in pair-major, then eat-first / move-first order.
    need(len(priors)==4 and all(c.valid(x) for x in priors),"unusable prior")
    features=[]
    used=o.history()
    for p in pairs:
        for s in o.SLOTS[:5]:
            code=o.build(p,s)[1]["sha256"]
            need(code not in used,"fixed repeat")
            used.add(code)
    seen={}
    collisions=[]
    for j,x in enumerate(priors):
        body,g=o.build(pairs[j//2],"B2"+str(j%2),x)
        code=g["sha256"]
        need(code not in used,"history or static duplicate")
        if code in seen:
            need(j%2==1 and seen[code]==j-1 and x==priors[j-1],"unexpected duplicate")
            collisions.append(j//2)
        seen[code]=j
        features.append(dict(chars=len(x),raw=len(x.encode()),encoded=size(x),body=len(body),
                             punctuation=sum(unicodedata.category(z)[0]=="P" for z in x),
                             spaces=sum(z.isspace() for z in x),digits=sum(z.isdigit() for z in x)))
    hits={k:ceiling([f[k] for f in features]) for k in features[0]}
    hits["joint"]=ceiling(features)
    return dict(hits=hits,collisions=collisions,distinct_dynamic=len(seen),
                pair_matched=[features[i]==features[i+1] for i in (0,2)])

def prepare(pairs,answers,out):
    priors=[answers[str(i)+"B1"+str(k)] for i in (0,1) for k in (0,1)]
    check=prior_audit(pairs,priors)
    slots={str(i)+s for i in (0,1) for s in o.SLOTS if not (s=="B21" and i in check["collisions"])}
    need(set(answers)==slots and all(c.valid(x) for x in answers.values()),"coverage")
    out.mkdir(mode=0o700)
    rows=[]
    def log(event,**data):
        r=dict(event=event,prev=h(rows[-1]) if rows else None,**data)
        w.save(out/f"e-{len(rows):04}.json",r)
        rows.append(r)
    log("manifest",pairs=PINS,answers=h(answers),diagnostic=check)
    for r in (1,2):
        key={secrets.token_hex(16):s for s in sorted(slots)}
        packet=[dict(id=k,summary=answers[s]) for k,s in key.items()]
        secrets.SystemRandom().shuffle(packet)
        w.save(out/f"review-{r}.json",packet)
        w.save(out/f"key-{r}.json",key)
        log("sealed",r=r,key=h(key),packet=h(packet))
    log("complete")
    return h(rows[-1])

def reveal(out,anchor,digests):
    rows=w.ledger(out)
    need(h(rows[-1])==anchor,"anchor")
    locked=[w.read(out/f"locked-{r}.json") for r in (1,2)]
    need(digests==[h(x) for x in locked] and all(x["anchor"]==anchor and x["r"]==r
         for r,x in enumerate(locked,1)),"independent locks")
    reports=[]
    decoded=[]
    for r,item in enumerate(locked,1):
        key=w.read(out/f"key-{r}.json")
        packet=w.read(out/f"review-{r}.json")
        seal=rows[r]
        need(h(packet)==seal["packet"] and h(key)==seal["key"] and
             h({key[x["id"]]:x["summary"] for x in packet})==rows[0]["answers"],"packet")
        x={key[k]:v["label"] for k,v in item["grades"].items()}
        decoded.append(x)
        reports.append([o.score({k[1:]:v for k,v in x.items() if k[0]==str(i)}) for i in (0,1)])
    result=dict(diagnostic=rows[0]["diagnostic"],raters=reports,labels=decoded,
                agreement=sum(decoded[0][k]==decoded[1][k] for k in decoded[0]),
                signals=[all(r[i]["signal"] for r in reports) for i in (0,1)])
    w.save(out/"joined.json",result)
    return result

def reject(fn):
    try:fn()
    except (ValueError,FileExistsError,FileNotFoundError):return
    raise AssertionError("guard")

def blind_fixture(pairs,out,collision=False):
    # Fabricated visible summaries for extraction tests only. Never submitted as model input.
    phrases=("Eat then move","Move then eat")
    answers={}
    for i in (0,1):
        for s in o.SLOTS:
            if collision and i==0 and s=="B21":continue
            answers[str(i)+s]="Unspecified" if s=="C" or (collision and i==0 and s.startswith("B1")) else phrases[int(s[-1])]
    anchor=prepare(pairs,answers,out)
    locks=[]
    for r in (1,2):
        packet=w.read(out/f"review-{r}.json")
        need(all(set(x)=={"id","summary"} for x in packet),"leak")
        grades={}
        for x in packet:
            t=x["summary"]
            grades[x["id"]]=dict(label=o.LABELS[phrases.index(t)] if t in phrases else "omitted",
                                 spans=[[0,len(t)]] if t in phrases else [])
        reject(lambda:o.lock(r,{},anchor,out))
        locks.append(o.lock(r,grades,anchor,out))
        reject(lambda:o.lock(r,grades,anchor,out))
        if r==1:reject(lambda:reveal(out,anchor,locks))
    reject(lambda:reveal(out,anchor,list(reversed(locks))))
    result=reveal(out,anchor,locks)
    need(result["signals"]==[not collision,True] and result["agreement"]==len(answers),"mock verdict")
    return len(answers)

def main():
    pairs,f=freeze()
    # Neutral stand-ins, never generated summaries. No request is sent.
    tests=[["pond","road","trail","river"],["pond","trail","river","road"],
           ["pond","trail","road","river"],["pond"]*4]
    a=[prior_audit(pairs,x) for x in tests]
    need([(v["hits"]["raw"],v["hits"]["body"],v["distinct_dynamic"]) for v in a]==
         [(2,2,4),(2,4,4),(4,4,4),(2,2,2)],"length controls")
    reject(lambda:prior_audit(pairs,["pond"]*3))
    reject(lambda:prior_audit(pairs,["pond"]*3+["x"*1023]))
    with TemporaryDirectory() as tmp:
        n=[blind_fixture(pairs,Path(tmp)/str(i),bool(i)) for i in (0,1)]
    print(wire(dict(frozen=f,diagnostics=a,mock_review_sizes=n,model_calls=0)))
if __name__=="__main__":
    with patch("socket.socket.connect",side_effect=AssertionError),patch("socket.create_connection",side_effect=AssertionError):
        main()
