"""CAL14. Synthetic fixtures and blinded judgments only. No natural data."""
import json, hashlib, sys
from pathlib import Path
from tempfile import TemporaryDirectory
import event_observer as o
from event_observer import read,save,h,wire,need

def digest(b):return hashlib.sha256(b).hexdigest()

def start(root,items,spans):
    o.create(root)
    truth={f"{n}.0":t[1] for n,t in enumerate(items)}
    save(root/"truth.json",truth)
    meta=dict(truth=h(truth),pins=o.pins(),streams={},proofs={})
    records={}
    for r,rows in enumerate(spans):
        stream=f"semantic{r+1}"
        need(len(rows)==len(items)==14,"coverage")
        mapping={str(n):f"{n}.0" for n in range(14)}
        batch=[dict(id=str(n),text=t[0]) for n,t in enumerate(items)]
        save(root/f"{stream}-key.json",mapping)
        save(root/f"{stream}-blind.json",batch)
        meta["streams"][stream]=dict(key=h(mapping),blind=h(batch))
        records[stream]={str(n):[dict(event=items[n][0][u:v],span=[u,v]) for u,v in intervals]
                         for n,intervals in enumerate(rows)}
    save(root/"manifest.json",meta)
    anchor=h(meta)
    receipts={s:o.extract_lock(root,anchor,s,rec) for s,rec in records.items()}
    return anchor,receipts

def prepared(root,items,spans):
    both={p:start(root/p,items,spans[p]) for p in ("A","B")}
    return {p:(m,o.unlock(root/p,m,locks)) for p,(m,locks) in both.items()}

def score(root,items,results):
    labels=dict(C="correct",P="partial",O="omitted",X="contradicted",U="unknown")
    for j,p in enumerate(("A","B")):
        m,token=results["release"][p]
        spans=results["spans"][p]
        votes=[]
        seals={}
        for r,answers in enumerate(results["verdicts"]):
            stream=f"semantic{r+1}"
            grades={str(i):dict(label=labels[pair[j]],why=why) for i,(pair,why) in enumerate(answers)}
            seals[stream]=o.lock(root/p,m,token,stream,grades)
            votes.append([x["label"] for x in grades.values()])
        # Both grade seals are committed before counting any matches.
        save(root/p/"receipts.json",seals)
        check=o.tally(root/p,m,token,seals)
        stats=dict(hit=[0,0],joint=0,false_positive=0,both_miss=0,agreement=0,
                   evidence_fail=[],matching_fail=[],repeat_ok=0)
        for i,(text,_,gold,terms) in enumerate(items):
            pair=[v[i] for v in votes]
            stats["agreement"]+=int(pair[0]==pair[1])
            for r,v in enumerate(pair):stats["hit"][r]+=int(v==gold)
            if 10<=i<=12:stats["repeat_ok"]+=int(pair==[gold,gold])
            if gold!="correct":
                stats["false_positive"]+=int("correct" in pair)
                continue
            stats["joint"]+=int(pair==[gold,gold])
            stats["both_miss"]+=int(gold not in pair)
            for r,v in enumerate(pair):
                bound=any(all(t in text[u:b] for t in terms) for u,b in spans[r][i])
                if not bound:stats["evidence_fail"].append([i+1,r+1])
                elif v!=gold:stats["matching_fail"].append([i+1,r+1])
        need(stats["agreement"]==check["semantic_agree"] and
             check.get("write_correct",0)==stats["joint"] and check["semantic_n"]==14,"cross-check")
        stats["passed"]=(stats["joint"]==6 and not stats["false_positive"] and
                         not stats["evidence_fail"] and stats["repeat_ok"]==3)
        print(p,wire(stats),h(seals))

def main(directory):
    o.c.read(Path(o.__file__),"456c96fd886d9c88eca95150b43b0641a74b096eac60312026bc56367615542d")
    blob=(directory/"CAL14_FIXTURES.json").read_bytes()
    items=json.loads(blob)
    need(digest(blob)=="0eeb23eeb049022bd8540710f0b23294fee7720fe0e46bacce02a46d696cedfe","fixture hash")
    results=read(directory/"CAL14_REPLAY.json")
    for p in ("A","B"):
        seal=read(directory/f"CAL14_{p}_SEALED.json")
        raw=json.dumps(results["spans"][p],separators=(",",":")).encode()
        need(digest(blob)==seal["fixtures_sha256"] and digest(raw)==seal["canonical_spans_sha256"],"blind seal")
    with TemporaryDirectory() as tmp:
        root=Path(tmp)
        release=prepared(root,items,results["spans"])
        need(wire(release)==wire(results["release"]),"release")
        score(root,items,results)

if __name__=="__main__":
    main(Path(__file__).parent)
