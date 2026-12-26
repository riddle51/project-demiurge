"""G7. Three fresh programs and paired continuations. Never retry."""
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

PRIOR=D("0.22940264")
CAP=3*(7*32000*D(".20")+(5*2048+2*8192)*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
INSTALL=tool("install",{"id":"string","source":"string"},"Install one persistent program and run six ticks.")
REPORT=tool("report",{"id":"string","count":"integer","energy":"integer","matched":"integer"},
            "Report this device's observed count, remaining energy, and whether all six outputs matched (1 yes, 0 no).")
REST=tool("sleep",{},"Compact this conversation into memory. World time does not advance.")
TASKS={
 "flip":"On each tick, if starting energy is at least 6, invert the current lamp state. Otherwise turn it off.",
 "pair":"When starting X is even, move one step east. When odd, move one step west. Keep Z unchanged.",
 "clock":"Consider only ticks whose starting cell energy is even. Light the lamp on the second, fourth, sixth and subsequent even-numbered occurrences of those qualifying ticks. Keep it dark on every other tick."}
LAMP="Read cell.energy and self.light. Write only Boolean self.light. The cell spends 1 per tick."
ROVER="Read self.x, self.z and self.energy. Write only self.dx (+1 east, -1 west). Each tick costs one energy plus one for a successful step."
FORMAT="The source must be the complete generator function* main() { ... }."
FOLLOW="Each item shows the snapshot before and after one tick. Report final energy. Judge whether all six observed outputs matched the requested behavior. "
# Only metered, well-framed model mistakes terminate a single independent path.
class ModelMiss(Exception):pass
def recoverable(row):
    code=row.get("code")
    finish=row.get("shape",{}).get("finish")
    if finish=="length" and code in ("finish","dream_envelope"):return True
    return finish in ("stop","tool_calls") and code in {
        "mixed_content","call_count","unoffered_tool","argument_encoding","argument_json",
        "argument_keys","argument_object","argument_types","dream_schema","dream_bytes","dream_json"}
RULES="""Install once. Use LOGOS: top-level let, integers and booleans, assignments, + - * %, comparisons including ===, && || !, braced if/else if/else and while, standalone local ++ -- += -= *= %=, semicolons. No calls, arrays or Markdown.
Inputs are refreshed at tick start. Reads see that snapshot. yield; commits staged outputs and resumes on the next powered tick. Keep yielding once per tick. Conditions can change between ticks."""
def kernel(q):
    p=subprocess.run(["node",str(Path(__file__).with_name("world.cjs"))],
          env={"PATH":os.environ["PATH"]},input=wire(q),capture_output=True,text=True,check=True,timeout=15)
    return strict(p.stdout)

def render(state,style):
    if style=="json":return wire(state)
    require(style=="repl","style")
    objects={}
    for key,value in state.items():
        obj,dot,attr=key.partition(".")
        if dot:objects.setdefault(obj,{})[attr]=value
        else:objects[obj]=value
    return "\n".join("> "+k+"\n"+wire(v) for k,v in objects.items())


def render_trace(trace,style):
    if style=="json":return wire(trace)
    return "\n".join(label+"\n"+render(state,style) for row in trace for label,state in row.items())

def batch(send,emit,save):
    spent=D(0)
    model=None
    serial=0
    def invoke(phase,style,messages,tools):
        nonlocal spent,model,serial
        data=request(phase,messages)
        if phase!="dream":data["tools"]=tools
        body=wire(data).encode()
        require(serial<21 and CAP<5 and RISK<10 and len(body)<=24000,"gate")
        serial+=1
        row=dict(task=task,style=style,phase=phase,slot=serial,bytes=len(body),protocol=None,transport="reserved")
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
    def read(style,user,assistant,actual):
        pair=dict(role="tool",tool_call_id=assistant["tool_calls"][0]["id"],
                  content=render_trace(actual["trace"],style))
        metric="Count eastward moves within ticks." if task=="pair" else "Count lit after-readings."
        history=[user,assistant,pair,dict(role="user",content=FOLLOW+metric)]
        name,answer,call=invoke("read",style,history,[REPORT,REST])
        rested=name=="sleep"
        if rested:
            history.extend([call,dict(role="tool",tool_call_id=call["tool_calls"][0]["id"],content=wire({"tick":6}))])
            memory=invoke("dream",style,[dict(role="system",content=DREAM),dict(role="user",content=wire(history))],[])
            emit(dict(task=task,style=style,compact_bytes=len(wire(memory).encode()),tick=6))
            now=actual["trace"][-1]["after"]
            wake=dict(role="user",content=wire(dict(memory=memory,observation=now)))
            _,answer,_=invoke("wake",style,[wake],[REPORT])
        valid=answer["matched"] in (0,1)
        expected=actual["expected"]
        emit(dict(task=task,style=style,rested=rested,domain=valid,
                  correct={k:v==expected[k] for k,v in answer.items()},understood=answer==expected))
    try:
        for task,goal in TASKS.items():
            start=kernel(dict(op="view",task=task))
            user=dict(role="user",content="\n".join([goal,ROVER if task=="pair" else LAMP,FORMAT,RULES,"Current observation",wire(start)]))
            try:_,args,assistant=invoke("write","fixed",[user],[INSTALL])
            except ModelMiss:continue
            score=kernel(dict(op="install",task=task,**args))
            emit(dict(task=task,score={k:v for k,v in score.items() if k not in ("actual","control")}))
            if not score.get("compiled"):continue
            for arm in ("actual","control"):
                run=score[arm]
                emit(dict(task=task,arm=arm,**{k:v for k,v in run.items() if k!="file"}))
                require(run["replay"],"replay")
                save(task+"-"+arm,run["file"])
            order=("json","repl") if task=="pair" else ("repl","json")
            for style in order:
                try:read(style,user,assistant,score["actual"])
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
    p.add_argument("--output",type=Path,default=Path("genesis-g7-01"))
    a=p.parse_args()
    require(RISK<10 and CAP<5,"budget")
    if not a.live:
        print(wire(dict(study="G7",max_requests=21,cap_CNY=str(CAP),risk_CNY=str(RISK),
                   views=[kernel(dict(op="view",task=k)) for k in TASKS])))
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
        emit(dict(study="G7",proxy_selected=bool(url.getproxies().get("https")),
                  bypass=url.proxy_bypass("maas.qianwenaiapi.com")))
        if not batch(transport,emit,save):raise SystemExit("Stopped. Inspect the journal. No retry.")
if __name__=="__main__":main()
