"""G9. Same local facts and execution, varying only the interval schema."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import time
from datetime import datetime,timezone
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from flash import D,HISTORICAL,FLIGHT,wire,strict,require,tool,request,parse,usage,transport,url

from flash import DREAM,LIMITS
from g6.diagnostics import checked

PRIOR=D("0.23565544")
CAP=4*(8*32000*D(".20")+(6*2048+2*8192)*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
REST=tool("sleep",{},"Compact this conversation into memory. World time does not advance.")
REPORT=tool("report",{"id":"string","count":"integer","energy":"integer"},
            "At T34 report device id, observed count over T23 through T34 and current energy.")
WAIT=tool("observe",{"windows":"integer"},"Advance one or two four-tick windows and observe local readings. Do not go beyond T34.")
DECK=[("clock","plain"),("pair","enum"),("clock","enum"),("pair","plain")]
METRIC={"clock":"Count ticks where the light changes from off before the tick to on after it.",
        "pair":"Count changes of X between the previous after-reading and the next before-reading, in either direction. Use T22 as the initial reading."}
PROMPT="""Observe this device through T34. Report across T23 through T34 only. Each tick has before and after readings in corresponding array positions. Conditions may change between ticks. """
STATES={"clock":("68cb7684","e629e496",3,3),"pair":("59badb7d","85787e00",2,317)}

def domain(tick):
    require(tick in (22,26,30),"observation point")
    return [n for n in (1,2) if tick+4*n<=34]

def offer(tick,style):
    require(style in ("plain","enum"),"arm")
    spec=strict(wire(WAIT))
    if style=="enum":spec["function"]["parameters"]["properties"]["windows"]["enum"]=domain(tick)
    return spec

def check_interval(tick,n):
    allowed=domain(tick)
    require(type(n) is int,"integer")
    if n in allowed:return dict(accepted=True,windows=n,allowed=allowed)
    reason="nonpositive" if n<=0 else "above_limit" if n>2 else "beyond_horizon"
    # Keep a bounded diagnostic for the researcher. No rejected value is executed.
    return dict(accepted=False,reason=reason,allowed=allowed,requested=n if -16<=n<=16 else None)

def evidence(task,initial,trace):
    last=initial
    events=[]
    for r in trace:
        a,b=r["before"],r["after"]
        require(a["tick"]==last["tick"] and b["tick"]==a["tick"]+1,"gap")
        hit=(not a["light"] and b["light"]) if task=="clock" else a["x"]!=last["x"]
        if hit:events.append(b["tick"])
        last=b
    return events

# Only metered, well-framed model mistakes terminate a single independent path.
class ModelMiss(Exception):pass
def recoverable(row):
    code=row.get("code")
    finish=row.get("shape",{}).get("finish")
    if finish=="length" and code in ("finish","dream_envelope"):return True
    return finish in ("stop","tool_calls") and code in {
        "mixed_content","call_count","unoffered_tool","argument_encoding","argument_json",
        "argument_keys","argument_object","argument_types","dream_schema","dream_bytes","dream_json"}

def kernel(q):
    p=subprocess.run(["node",str(Path(__file__).with_name("world.cjs"))],
          env={"PATH":os.environ["PATH"]},input=wire(q),capture_output=True,text=True,check=True,timeout=15)
    return strict(p.stdout)


def seed(task):
    path=Path(__file__).resolve().parents[1]/"g8"/(task+"-columns-22.json")
    return strict(path.read_text(encoding="utf-8"))

def render(trace):
    return {side:{key:[r[side][key] for r in trace] for key in trace[0][side]} for side in ("before","after")}

def plan(task):
    file=seed(task)
    start,end,count,energy=STATES[task]
    require(file["state"]==start and file["tick"]==22,"seed")
    baseline=kernel(dict(task=task,file=file,windows=3))
    trace=baseline["trace"]
    initial=kernel(dict(task=task,file=file,windows=0))["now"]
    observed=len(evidence(task,initial,trace))
    require(baseline["file"]["state"]==end and observed==count and baseline["now"]["energy"]==energy,"baseline")
    return baseline,dict(id=baseline["now"]["id"],count=count,energy=energy)

def batch(send,emit,save):
    spent=D(0)
    model=None
    serial=0
    def invoke(phase,style,messages,tools):
        nonlocal spent,model,serial
        data=request(phase,messages)
        if phase!="dream":data["tools"]=tools
        body=wire(data).encode()
        require(serial<32 and CAP<5 and RISK<10 and len(body)<=24000,"gate")
        serial+=1
        row=dict(tick=tick,task=task,style=style,phase=phase,slot=serial,bytes=len(body),protocol=None,transport="reserved")
        emit(dict(row))
        try:
            row["stage"]="transport"
            reply=send(body,row)
            row["stage"]="receipt"
            bill=usage(reply)
            row.update(bill)
            spent+=D(bill["CNY"])
            require(model in (None,bill["model"]) and bill["P"]<=32000 and bill["O"]<=LIMITS[phase] and spent<=CAP,"usage")
            model=bill["model"]
            row["stage"]="protocol"
            choices=reply.get("choices")
            if type(choices) is list and len(choices)==1 and type(choices[0]) is dict:
                message=choices[0].get("message")
                if type(message) is dict and message.get("refusal"):
                    row.update(stage="safety",code="refusal")
                    raise ValueError("refusal")
            try:return checked(reply,phase,tools,row)
            except ValueError:
                if recoverable(row):
                    row["outcome"]="model_miss"
                    raise ModelMiss from None
                raise
        finally:emit(dict(row))

    def investigate(task,style):
        nonlocal tick
        file=seed(task)
        baseline,expected=plans[task]
        now=kernel(dict(task=task,file=file,windows=0))["now"]
        history=[dict(role="user",content=PROMPT+METRIC[task]+"\n"+wire(now))]
        ids=set()
        rested=False
        sleeps=0
        def append(call,value):
            uid=call["tool_calls"][0]["id"]
            history.extend([call,dict(role="tool",tool_call_id=uid,content=wire(value))])
        while True:
            offered=[REPORT] if tick==34 else [offer(tick,style)]
            if not rested and sleeps<2:offered.append(REST)
            name,args,call=invoke("read",style,history,offered)
            uid=call["tool_calls"][0]["id"]
            require(uid not in ids,"duplicate id")
            ids.add(uid)
            if name=="sleep":
                append(call,dict(tick=tick))
                memory=invoke("dream",style,[dict(role="system",content=DREAM),dict(role="user",content=wire(history))],[])
                sleeps+=1
                rested=True
                history=[dict(role="user",content=wire(dict(memory=memory,observation=now)))]
                emit(dict(task=task,style=style,tick=tick,compact_bytes=len(wire(memory).encode())))
                continue
            if name=="report":
                require(tick==34 and file==baseline["file"],"resumption")
                emit(dict(task=task,style=style,tick=tick,sleeps=sleeps,
                          count=args["count"] if 0<=args["count"]<=12 else None,
                          correct={k:args[k]==v for k,v in expected.items()},understood=args==expected))
                return
            n=args["windows"]
            check=check_interval(tick,n)
            emit(dict(task=task,style=style,tick=tick,interval=check,
                      outcome="accepted" if check["accepted"] else "invalid_interval"))
            if not check["accepted"]:return
            chunk=kernel(dict(task=task,file=file,windows=n))
            offset=tick-22
            require(chunk["trace"]==baseline["trace"][offset:offset+4*n] and
                    chunk["status"]==baseline["status"][offset:offset+4*n],"divergence")
            file,now=chunk["file"],chunk["now"]
            tick+=4*n
            require(now["tick"]==tick and file["tick"]==tick,"tick")
            if tick==34:require(file==baseline["file"],"terminal divergence")
            save(task+"-"+style+"-"+str(tick),file)
            emit(dict(task=task,style=style,tick=tick,windows=n,state=file["state"],
                      trace=chunk["trace"],status=chunk["status"]))
            append(call,dict(history=render(chunk["trace"]),current=now))
            rested=False
    try:
        plans={k:plan(k) for k in METRIC}
        for task,style in DECK:
            tick=22
            try:investigate(task,style)
            except ModelMiss:continue
        return True
    except Exception as e:
        emit(dict(stopped=type(e).__name__,last_slot=serial))
        return False
    finally:
        emit(dict(request_slots=serial,batch_CNY=str(spent),prior_plus_batch_CNY=str(PRIOR+spent),
                  historical_reserve_CNY=str(HISTORICAL)))
def main():
    p=argparse.ArgumentParser()
    p.add_argument("--live",action="store_true")
    p.add_argument("--output",type=Path,default=Path("genesis-g9-01"))
    a=p.parse_args()
    require(RISK<10 and CAP<5,"budget")
    if not a.live:
        print(wire(dict(study="G9",max_requests=32,cap_CNY=str(CAP),risk_CNY=str(RISK),
                   baseline={k:plan(k)[1] for k in METRIC})))
        return
    require(os.environ.get("DASHSCOPE_API_KEY"),"missing credential")
    a.output.mkdir(mode=0o700)
    start=time.monotonic()
    with (a.output/"journal.jsonl").open("x",encoding="utf-8") as f:
        def emit(row):
            f.write(wire({**row,"utc":datetime.now(timezone.utc).isoformat(),
                          "elapsed_ms":round((time.monotonic()-start)*1000)})+"\n")
            f.flush()
            os.fsync(f.fileno())
        def save(name,record):
            (a.output/(name+".json")).write_text(wire(record),encoding="utf-8")
        emit(dict(study="G9",proxy_selected=bool(url.getproxies().get("https")),
                  bypass=url.proxy_bypass("maas.qianwenaiapi.com")))
        if not batch(transport,emit,save):raise SystemExit("Stopped. Inspect the journal. No retry.")
if __name__=="__main__":main()
