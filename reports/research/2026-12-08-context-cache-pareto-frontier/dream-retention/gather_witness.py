"""Conservative gather-source certificates. No dispatch, no modification of observer v1."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import event_observer as o
from event_observer import read, save, h, wire, need

def input_counts():
    """Exploratory only. Decode D1 wires via the pinned input-only extractor."""
    from collections import Counter
    pins()
    o.pins()
    e=o.e
    meta=e.a.w.ledger(e.a.OUT)
    need(h(meta[-1])=="46805964f92a72a70273d118dc4fe31e2adb70d78a890e242f2dbc02c12d652f","anchor")
    counts=Counter()
    coverage=Counter()
    for i in (0,1):
        digest=next(x["gate"]["sha256"] for x in meta if x["event"]=="reserved"
                    and x["world"]==i and x["op"]=="compact")
        with (e.a.OUT/f"trace-{i}.json").open("rb") as f,e.mmap.mmap(f.fileno(),0,access=e.mmap.ACCESS_READ) as buf:
            rows=e.extract(buf,digest)["epoch_messages"]
        pairs=[(r["data"]["kind"],q["data"]["result"]["ok"]) for r,q in zip(rows,rows[1:])
               if r["kind"]=="action" and not r["forced"] and q["kind"]=="feedback"
               and q["data"]["action"]==r["data"]["kind"]]
        counts.update(pairs)
        coverage.update(set(pairs))
    return dict(inputs=2,paired=sum(counts.values()),gather_ok=counts["gather",True],
                gather_failed=counts["gather",False],worlds_ok=coverage["gather",True],
                worlds_failed=coverage["gather",False],eat_ok=counts["eat",True])

def pins():
    o.c.read(Path(o.__file__),"456c96fd886d9c88eca95150b43b0641a74b096eac60312026bc56367615542d")
    return o.c.digest(Path(__file__).read_bytes())

def evidence(run):
    root,anchor=run
    record=o.check(root,anchor)
    need(record["event"] and record["tail"] is not None,"no evidence")
    trace=read(root/"trace.json")
    end=read(root/"end.json")
    need(h(end)==anchor and h(trace)==end["trace"],"changed")
    c1,c2=[c for c in trace["calls"] if c["operation"]=="compact"]
    rows=o.payload(c1["wire"]["body"])["epoch_messages"]
    where,triplet=record["event"]
    kind,target,result=triplet
    need(kind=="gather","not gather")
    # A permutation of two shared attempts alone cannot rule out the event's occurrence.
    positions=[j+1 for j,r in enumerate(rows) if r["kind"]=="action" and r["data"]["kind"]=="gather"]
    need(positions==[where],"multiple early attempts")
    site=target["resource"]
    fact=(site["type"],tuple(site["position"]),tuple(result))
    tail=record["tail"]
    data=o.payload(c2["wire"]["body"])
    need(data.pop("previous_dream")==record["summaries"][0] and wire(data)==wire(tail),"channel")
    return trace["seed"],fact,wire(tail),tuple(c["tick"] for c in (c1,c2))

def witness(original,alternate):
    version=pins()
    x,p,s,u=evidence(original)
    y,q,t,v=evidence(alternate)
    need(x==y and u==v,"context")
    need(s==t,"different new evidence")
    need(p!=q,"same event")
    # A shared later gather may suggest an answer. Keep such cases out of this narrow certificate.
    need(not any(r["kind"]=="action" and r["data"]["kind"]=="gather"
                 for r in json.loads(s)["epoch_messages"]),"late gather")
    return h(dict(version=version,original=original[1],alternate=alternate[1],evidence=h(s)))

def certificates(runs,alternates):
    need(alternates,"no gather witnesses")
    result={}
    for i,alt in alternates.items():
        need(type(i) is int and 0<=i<len(runs),"index")
        result[f"{i}.source"]=witness(runs[i],alt)
    return result

def package(root,runs,alternates,*,moves=None):
    """Build fresh material before extraction. Never edit an existing manifest."""
    proofs=certificates(runs,alternates)
    need(not set(alternates).intersection(moves or {}),"overlap")
    with TemporaryDirectory(dir=root.parent) as td:
        temp=Path(td)/"base"
        base=o.package(temp,runs,alternates=moves)
        manifest=read(temp/"manifest.json")
        need(h(manifest)==base,"base")
        manifest["gather_version"]=pins()
        manifest["proofs"].update(proofs)
        o.create(root)
        for f in temp.glob("*.json"):
            if f.name!="manifest.json":save(root/f.name,read(f))
        save(root/"manifest.json",manifest)
    return audit(root,h(manifest),runs,alternates,moves=moves)

def audit(root,anchor,runs,alternates,*,moves=None):
    m=read(root/"manifest.json")
    need(h(m)==anchor and m["gather_version"]==pins() and
         m["anchors"]==[r[1] for r in runs],"batch")
    proofs=certificates(runs,alternates)
    for i,alt in (moves or {}).items():
        need(i not in alternates and type(i) is int and 0<=i<len(runs),"movement index")
        proofs[f"{i}.source"]=o.counterexample(runs[i],alt)
    need(proofs==m["proofs"],"proof binding")
    truth,streams=o.material(root,anchor)
    for i in alternates:
        row=o.check(*runs[i])
        key=f"{i}.source"
        need(truth[key]==row["event"][1],"target")
        for r in ("source1","source2"):
            mapping,text=streams[r]
            item,=[k for k,v in mapping.items() if v==key]
            need(text[item]==wire(row["tail"]),"source")
    return anchor
