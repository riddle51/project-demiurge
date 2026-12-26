"""G8. Bounded continuations from two archived worlds, no program generation."""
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

PRIOR=D("0.23308904")
CAP=4*(9*32000*D(".20")+(7*2048+2*8192)*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
REST=tool("sleep",{},"Compact this conversation into memory. World time does not advance.")
REPORT=tool("report",{"id":"string","count":"integer","energy":"integer"},
            "At T22 report device id, observed count over T7 through T22 and current energy.")
WAIT=tool("observe",{"windows":"integer"},"Advance one or two four-tick windows and observe local readings. Do not go beyond T22.")
DECK=[("clock","rows"),("pair","columns"),("clock","columns"),("pair","rows")]
METRIC={"clock":"Count ticks with light true after the tick.",
        "pair":"Count eastward steps where X after the tick exceeds X before that same tick."}
PROMPT="""Observe this device through T22. Report across T7 through T22 only. A reading has a before and an after for each tick. Conditions may change between ticks. Use the readings, including any changes. """
STATES={"clock":("e0983357","68cb7684",3,4),"pair":("bb0e11bc","59badb7d",0,317)}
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
    path=Path(__file__).resolve().parents[1]/"g7"/(task+"-actual.json")
    return strict(path.read_text(encoding="utf-8"))

def render(trace,style):
    if style=="rows":return trace
    require(style=="columns","presentation")
    return {side:{key:[r[side][key] for r in trace] for key in trace[0][side]} for side in ("before","after")}

def plan(task):
    file=seed(task)
    start,end,count,energy=STATES[task]
    require(file["state"]==start and file["tick"]==6,"seed")
    baseline=kernel(dict(task=task,file=file,windows=4))
    trace=baseline["trace"]
    observed=sum(r["after"]["light"] if task=="clock" else r["after"]["x"]>r["before"]["x"] for r in trace)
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
        require(serial<36 and CAP<5 and RISK<10 and len(body)<=24000,"gate")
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
            offered=[REPORT] if tick==22 else [WAIT]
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
                require(tick==22 and file==baseline["file"],"resumption")
                emit(dict(task=task,style=style,tick=tick,sleeps=sleeps,
                          count=args["count"] if 0<=args["count"]<=16 else None,
                          correct={k:args[k]==v for k,v in expected.items()},understood=args==expected))
                return
            n=args["windows"]
            if n not in (1,2) or tick+4*n>22:
                emit(dict(task=task,style=style,tick=tick,outcome="invalid_interval"))
                return
            chunk=kernel(dict(task=task,file=file,windows=n))
            offset=tick-6
            require(chunk["trace"]==baseline["trace"][offset:offset+4*n] and
                    chunk["status"]==baseline["status"][offset:offset+4*n],"divergence")
            file,now=chunk["file"],chunk["now"]
            tick+=4*n
            require(now["tick"]==tick and file["tick"]==tick,"tick")
            if tick==22:require(file==baseline["file"],"terminal divergence")
            save(task+"-"+style+"-"+str(tick),file)
            emit(dict(task=task,style=style,tick=tick,windows=n,state=file["state"],
                      trace=chunk["trace"],status=chunk["status"]))
            append(call,dict(history=render(chunk["trace"],style),current=now))
            rested=False
    try:
        plans={k:plan(k) for k in METRIC}
        for task,style in DECK:
            tick=6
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
    p.add_argument("--output",type=Path,default=Path("genesis-g8-01"))
    a=p.parse_args()
    require(RISK<10 and CAP<5,"budget")
    if not a.live:
        print(wire(dict(study="G8",max_requests=36,cap_CNY=str(CAP),risk_CNY=str(RISK),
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
        emit(dict(study="G8",proxy_selected=bool(url.getproxies().get("https")),
                  bypass=url.proxy_bypass("maas.qianwenaiapi.com")))
        if not batch(transport,emit,save):raise SystemExit("Stopped. Inspect the journal. No retry.")
if __name__=="__main__":main()
