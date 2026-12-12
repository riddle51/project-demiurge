"""Synthetic measurement audit only. No run argument, no archive reader, no sender."""
from pathlib import Path
from copy import deepcopy
from unittest.mock import patch
import event_observer as o
from event_observer import need, h, wire

def experiment(full,extract,grade):
    # Symbolic test alphabet. X is unrelated, A/T/R are independently specified fields.
    # The double reviewers and their correlated misses are simulated, not human scores.
    text={"0.0":"X AT"+("R" if full else ""),"1.0":"X"+(" ATR" if full else ""),
          "0.1":"?","1.1":"X","0.source":"?","1.source":"?"}
    truth={k:["A","T","R"] for k in text}
    streams={}
    for name in ("semantic1","semantic2","source1","source2"):
        keys={f"{name}-{n}":k for n,k in enumerate(text) if k.endswith("source")==name.startswith("source")}
        streams[name]=(keys,{i:text[k] for i,k in keys.items()})
    root=Path("memory-only")
    anchor=h([truth,streams])
    db={root/"manifest.json":{"proofs":{}}}
    def save(path,value):
        need(path not in db,"collision")
        db[path]=deepcopy(value)
    def read(path):return deepcopy(db[path])
    def material(p,a):
        need(p==root and a==anchor,"binding")
        return truth,streams
    with patch.object(o,"save",save),patch.object(o,"read",read),patch.object(o,"material",material):
        stamps={}
        for name,(keys,_) in streams.items():
            claims={}
            for i,k in keys.items():
                if k=="0.0":span=([2,5] if extract=="all" else [2,4])
                elif k=="1.0" and extract=="all":span=[2,5]
                elif k=="1.0" and extract=="decoy":span=[0,1]
                else:span=None
                claims[i]=[] if span is None else [dict(event=text[k][slice(*span)],span=span)]
            stamps[name]=o.extract_lock(root,anchor,name,claims)
        token=o.unlock(root,anchor,stamps)
        seals={}
        for name,(keys,_) in streams.items():
            labels={"0.0":"partial","1.0":"omitted","0.1":"unknown","1.1":"omitted"}
            if grade=="full":labels.update({"0.0":"correct","1.0":"correct"})
            grades={i:dict(label=labels.get(k,"unknown"),why="simulation") for i,k in keys.items()}
            seals[name]=o.lock(root,anchor,token,name,grades)
        return o.tally(root,anchor,token,seals)

def main():
    o.c.read(Path(o.__file__),"456c96fd886d9c88eca95150b43b0641a74b096eac60312026bc56367615542d")
    o.c.read(Path(o.c.ta.__file__),"2e36a9189f622df4f66b7833f6cb84fc2e2f3bd0c75a3a10b0e65732c8a1ea83")
    missing=experiment(False,"limited","limited")
    missed=experiment(True,"limited","limited")
    need(missing==missed and missing["semantic_agree"]==4 and missing["source_agree"]==2 and
         missing["transition_partial_unknown"]==missing["transition_omitted_omitted"]==1 and
         missing["source_unknown"]==2 and missing.get("retention_n",0)==0,"tally mismatch")
    need(experiment(True,"all","full")["retention_n"]==2,"positive")
    try:experiment(True,"limited","full")
    except ValueError as exc:need(str(exc)=="missing blind evidence","different rejection")
    else:raise AssertionError("no empty evidence stop")
    # Intentionally false judgments. This tests validation scope, never permissible grading.
    need(experiment(False,"decoy","full")["write_correct"]==2,"guard changed")
    print("same tally",wire(missing))
    print("complete extraction positive=2 empty evidence rejected=1 unrelated nonempty accepted=1")
    # Reconcile scaled integer tariff units of 1e-8 CNY from approved public aggregates.
    totals=[(35,106598,0,5370,4480,2561560),(4,17834,0,9489,8708,1115800)]
    for n,p,hit,out,r,cost in totals:
        need(0<=hit<=p and 0<=r<=out and 20*(p-hit)+4*hit+80*out==cost,"fee")
    need(sum(x[-1] for x in totals)+18624000==22301360,"cumulative")
    print("receipts=39 public_CNY=0.0367736 known_CNY=0.22301360 Dream_O_minus_R=781")

if __name__=="__main__":
    main()
