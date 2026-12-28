"""G18 local semantic compilation. No live activity on import or preflight."""
import argparse
import hashlib
import os
from pathlib import Path
import sys
import time
from datetime import datetime, timezone
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from flash import D,HISTORICAL,FLIGHT,LIMITS,wire,strict,require,request,tool,usage,transport,url
from g6.diagnostics import checked

from pairs import METHODS, method, syntax
sys.path.insert(0,str(Path(__file__).resolve().parents[1] / "g17"))
from gate import submit
from ledger import World
from observer import status
PRIOR=D("0.26456484")
LIMIT=12
CAP=LIMIT*(32000*D(".20")+2048*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
LABELS = ("accept","clarify","reject","accept","clarify","reject")
ORDER = tuple((i,arm) for i in range(6) for arm in (
    ("prose","python") if i in (0,4,5) else ("python","prose")))


def encode(data,arm):
    # Identical prompt and interface. No label, material ID, or arm name.
    data = dict(data, rules=data["rules"]+" The result must retain its shape without being held by hand. A goal or named operation alone does not describe how it is done. Do not assume missing work.")
    d=request("write",[dict(role="user",content=wire(data))])
    d["tools"]=[
        tool("accept", {}, "Concrete feasible method."),
        tool("reject", {}, "Impossible method or product."),
        tool("clarify", {}, "Plausible but needs specific steps.")]
    return wire(d).encode(), d["tools"]


def route(w,i,arm,judge):
    actor=METHODS[i][0]
    items=[dict(r,units=1) for r in w.view(actor,"local")]
    return submit(w,"work",actor,items,method(i,arm),"decision",
                  lambda data,_: judge(data,arm))


def preflight():
    require(CAP<5 and RISK<10 and LIMITS["write"]==2048 and len(ORDER)==LIMIT,"gate")
    bodies=[]
    def capture(data,arm):
        bodies.append(encode(data,arm)[0])
        return "clarify",{}
    for i,arm in ORDER:
        require(route(World(),i,arm,capture).get("verdict")=="clarify","declaration")
    require(len(set(bodies))==LIMIT and all(len(x)<=24000 for x in bodies),"body")
    for n in range(0,LIMIT,2):
        left,right=map(strict,bodies[n:n+2])
        for d in (left,right):
            msg=d["messages"][0]
            data=strict(msg["content"])
            process=data.pop("process")
            idx,variant=ORDER[n + int(d is right)]
            require(process==method(idx,variant) and (variant=="prose" or syntax(process)),"process")
            msg["content"]=wire(data)
        require(left==right,"pair")
    return [hashlib.sha256(x).hexdigest() for x in bodies]


def run(send,emit):
    known=preflight()
    spent=D(0)
    slot=0
    model=None
    def ask(data,arm):
        nonlocal slot,model,spent
        raw,tools=encode(data,arm)
        require(slot<LIMIT and ORDER[slot]==(i,arm) and hashlib.sha256(raw).hexdigest()==known[slot],"freeze")
        require(slot<LIMIT and len(raw)<=24000 and CAP<5 and RISK<10,"gate")
        slot+=1
        row=dict(slot=slot,case=i+1,arm=arm,phase="write",bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest(),
                 transport="reserved",protocol=None,thinking_budget=256)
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
                name,args,_=checked(reply,"write",tools,row)
            except ValueError:
                if row.get("code") not in {"mixed_content","call_count","unoffered_tool",
                    "argument_encoding","argument_json","argument_object","argument_keys","argument_types"} and not (
                        row.get("code")=="finish" and choice["finish_reason"]=="length"):
                    raise
                row["outcome"]="model_miss"
                return 'miss',{}
            return name,args
        finally:
            emit(dict(row))

    try:
        for i,arm in ORDER:
            world=World()
            event=route(world,i,arm,ask)
            require(event["stage"] in ("pending","schedule_denied","semantic","protocol"),"stage")
            if "comparison" in event:
                event["parameter_source"]="contract"
            emit(dict(case=i+1,arm=arm,slot=slot,expected=LABELS[i],syntax_ok=syntax(method(i,arm)) if arm=="python" else None,
                      correct=event.get("verdict")==LABELS[i],**event))
            if event["stage"]=="pending":
                world.step();world.step()
                result=status(world,"work")
                emit(dict(slot=slot,case=i+1,arm=arm,settlement=result,tick=world.t,
                          consumed=len(world.used),registered=len(world.catalog)))
                require(result=="committed","settlement")
                actor=METHODS[i][0]
                world.store(actor,"work",True)
                require(world.products["work"][3]==[actor] and actor not in world.tokens,"put")
                world.store(actor,"work",False)
                require(world.tokens[actor]==actor and not world.products["work"][3],"take")
                before=slot
                ref=world.done["work"]["ref"]
                ids=[r["id"] for r in world.view(actor,"copy")]
                world.schedule("copy",actor,ids,reference=ref)
                world.step();world.step()
                require(status(world,"copy")=="committed" and world.done["copy"]["reused"]
                        and world.done["copy"]["ref"]==ref and slot==before,"reuse")
                world.store(actor,"copy",True);world.store(actor,"copy",False)
                require(world.tokens[actor]==actor and not world.products["copy"][3]
                        and len(world.used)==4 and len(world.catalog)==1,"copy use")
                emit(dict(slot=slot,case=i+1,arm=arm,roundtrip=True,energy=world.power[actor],
                          ref=ref,repeat_roundtrip=True,repeat_compiler_calls=slot-before,
                          total_consumed=len(world.used),final_tick=world.t))
            else:
                require(not (world.jobs or world.used or world.products or world.catalog)
                        and world.t==0 and set(world.power.values())=={12},"mutation")
                emit(dict(slot=slot,case=i+1,arm=arm,settlement="none",tick=0,consumed=0,registered=0))
        require(slot==LIMIT,"slots")
        emit(dict(completed=True))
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
    known=preflight()
    plan=dict(study="G18",fixed_sha256=known,labels=LABELS,order=[(i+1,a) for i,a in ORDER],limit=LIMIT,
              cap_CNY=str(CAP),risk_covered_CNY=str(RISK),prior_CNY=str(PRIOR))
    if not a.live:
        print(wire(plan));return
    require(url.getproxies().get("https") and not url.proxy_bypass("maas.qianwenaiapi.com"),"proxy")
    require(bool(os.environ.get("DASHSCOPE_API_KEY","").strip()),"credential")
    path=Path("genesis-g18-01")
    path.mkdir(mode=0o700,exist_ok=False)
    start=time.monotonic()
    with (path/"journal.jsonl").open("x",encoding="utf8") as f:
        def emit(row):
            row.update(utc=datetime.now(timezone.utc).isoformat(),elapsed_ms=round((time.monotonic()-start)*1000))
            f.write(wire(row)+"\n");f.flush();os.fsync(f.fileno())
        emit(dict(plan,proxy_selected=True,bypass=False))
        if not run(transport,emit):raise SystemExit(1)

if __name__=="__main__":main()
