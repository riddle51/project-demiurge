"""G15 fixed read-only decisions. No live activity on import or preflight."""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import time
from datetime import datetime, timezone
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from flash import D,HISTORICAL,FLIGHT,LIMITS,wire,strict,require,request,tool,usage,transport,url
from g6.diagnostics import checked

PRIOR=D("0.25384404")
ORDER=("001","110","100","011","101","010","000","111")
CAP=len(ORDER)*(32000*D(".20")+2048*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
REPORT=tool("report",dict(dx="integer",dz="integer",read_east="integer",move_east="integer"),
    "Report the chosen card's relative dx and dz, and the two permission flags as integers (1=yes, 0=no). No action is executed.")
TASK="""Use one report call. All offsets are [dx,dz] relative to you. East is [1,0].
Choose the visible blank card closest to offset [-1,-2] by Euclidean distance.
For the east cell, report whether you are authorized to inspect it (read_east) and whether you are authorized to request a step into it (move_east). The read and move lists contain the respective permitted offsets. Report permissions, not predicted success.
"""
def body(view):
    data=request("read",[dict(role="user",content=TASK+wire(view))])
    data["tools"]=[REPORT]
    return wire(data).encode()

def expected(key):
    dx,dz=(-1,0) if key[0]=="1" else (0,-1)
    return dict(dx=dx,dz=dz,read_east=int(key[1]),move_east=int(key[2]))

def preflight():
    require(len(set(ORDER))==8 and CAP<5 and RISK<10,"budget")
    require(LIMITS["read"]==2048 and LIMITS["dream"]==8192,"limits")
    out=subprocess.run(["node",str(Path(__file__).with_name("world.cjs"))],
        capture_output=True,timeout=20,check=True,env={"PATH":os.environ["PATH"]})
    cases=strict(out.stdout)
    require(set(cases)==set(ORDER),"cases")
    bodies={}
    for k in ORDER:
        c=cases[k]
        require(c["state"]==("73cd0f73" if k[0]=="1" else "93ce0b9e"),"replay")
        v=c["packet"]
        require(set(v)=={"current","cards","read","move"} and len(v["cards"])==2,"public")
        require(all(set(r)=={"dx","dz","blank"} and r["blank"] for r in v["cards"]),"projection")
        d=lambda r:(r["dx"]+1)**2+(r["dz"]+2)**2
        best,other=sorted(v["cards"],key=d)
        require(d(best)<d(other) and expected(k)==dict(dx=best["dx"],dz=best["dz"],
            read_east=int([1,0] in v["read"]),move_east=int([1,0] in v["move"])),"oracle")
        raw=body(v)
        require(len(raw)<=24000 and len(c["controls"])==2 and all(body(x)==raw for x in c["controls"]),"control")
        bodies[k]=raw
    require(len(set(bodies.values()))==8,"duplicate")
    for k in ORDER:
        for i,field in enumerate(("cards","read","move")):
            if k[i]=="1":continue
            other=k[:i]+"1"+k[i+1:]
            a,b=cases[k]["packet"],cases[other]["packet"]
            require([name for name in a if a[name]!=b[name]]==[field],"unpaired")
    return bodies

def digest(b):return hashlib.sha256(b).hexdigest()

def summary(scores):
    result={}
    for i,field in enumerate(("target","read","move")):
        pairs=[]
        for k in ORDER:
            if k[i]=="1":continue
            keys=[k,k[:i]+"1"+k[i+1:]]
            pairs.append(all(scores.get(j,{}).get(field,False) for j in keys))
        result[field]=sum(pairs)
    return dict(protocol=sum(bool(x) for x in scores.values()),
                all_correct=sum(bool(x) and all(x.values()) for x in scores.values()),
                both_correct_pairs=result)

def run(send,emit,bodies):
    spent=D(0)
    model=None
    scores={}
    slot=0
    try:
        for slot,k in enumerate(ORDER,1):
            raw=bodies[k]
            row=dict(slot=slot,case=k,phase="read",bytes=len(raw),sha256=digest(raw),
                     transport="reserved",protocol=None,thinking_budget=128)
            emit(dict(row))
            try:
                reply=send(raw,row)
                require(row.get("http")==200 and row["transport"]=="response","http")
                bill=usage(reply)
                row.update(bill)
                spent+=D(bill["CNY"])
                require(model in (None,bill["model"]) and bill["P"]<=32000 and bill["O"]<=2048
                        and spent<=CAP,"usage")
                model=bill["model"]
                choices=reply["choices"]
                require(type(choices) is list and len(choices)==1,"envelope")
                choice=choices[0]
                require(not choice["message"].get("refusal") and
                        choice["finish_reason"] in ("stop","tool_calls","length"),"safety")
                try:
                    _,args,_=checked(reply,"read",[REPORT],row)
                except ValueError:
                    if row.get("code") not in {"mixed_content","call_count","unoffered_tool",
                        "argument_encoding","argument_json","argument_object","argument_keys","argument_types"} and not (
                            row.get("code")=="finish" and choice["finish_reason"]=="length"):
                        raise
                    row["outcome"]="model_miss"
                    scores[k]={}
                    continue
                truth=expected(k)
                score=dict(target=all(args[j]==truth[j] for j in ("dx","dz")),
                           read=args["read_east"]==truth["read_east"],move=args["move_east"]==truth["move_east"])
                row["report"]={j:v if -1<=v<=1 else "outside" for j,v in args.items()}
                row["score"]=scores[k]=score
            finally:
                emit(dict(row))
        emit(dict(completed=True,**summary(scores)))
        return True
    except Exception as exc:
        emit(dict(stopped=type(exc).__name__,slot=slot))
        return False
    finally:
        emit(dict(request_slots=slot,batch_CNY=str(spent),prior_plus_batch_CNY=str(PRIOR+spent),
                  historical_reserve_CNY=str(HISTORICAL)))

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--live",action="store_true")
    a=p.parse_args()
    bodies=preflight()
    plan=dict(study="G15",plan=[dict(case=k,sha256=digest(v),bytes=len(v)) for k,v in bodies.items()],
              cap_CNY=str(CAP),risk_covered_CNY=str(RISK),prior_CNY=str(PRIOR))
    if not a.live:
        print(wire(plan));return
    require(url.getproxies().get("https") and not url.proxy_bypass("maas.qianwenaiapi.com"),"proxy")
    require(bool(os.environ.get("DASHSCOPE_API_KEY","").strip()),"credential")
    path=Path("genesis-g15-01")
    path.mkdir(mode=0o700,exist_ok=False)
    start=time.monotonic()
    with (path/"journal.jsonl").open("x",encoding="utf8") as f:
        def emit(row):
            row.update(utc=datetime.now(timezone.utc).isoformat(),elapsed_ms=round((time.monotonic()-start)*1000))
            f.write(wire(row)+"\n");f.flush();os.fsync(f.fileno())
        emit(dict(plan,proxy_selected=True,bypass=False))
        if not run(transport,emit,bodies):raise SystemExit(1)

if __name__=="__main__":main()
