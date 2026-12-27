"""G12. Frozen G10 transport and autonomy with paired field lists and terminal readings."""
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

sys.path.insert(1,str(Path(__file__).resolve().parents[1]/"g10"))
from local_context import Context,QUERY,pair
from outcomes import reject,result as outcome,interval

PRIOR=D("0.24485304")
# 2 choices + 2 fresh decisions + 8 reports + 8 queries + 10 optional Sleep + 10 Dream.
CAP=(40*32000*D(".20")+(30*2048+10*8192)*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
REST=tool("sleep",{},"Compact this conversation into memory. World time does not advance.")
REPORT=tool("report",{"id":"string","count":"integer","energy":"integer"},
            "Report device id, event count in the observed interval, and final energy.")
WAIT=tool("observe",{"windows":"integer"},"Choose one or two four-tick windows and observe local readings.")
PROMPT="Choose how long to observe this device once. A question about the readings follows.\n"
TASKS={
 "clock":"Count ticks that begin with even energy and end with the lamp dark.",
 "pair":"Count ticks that begin at an odd X at least two units above the preceding end's X."}
NOTE=" Use initial for the preceding end of the first tick. Report over the returned interval only."
EXPECTED={"clock":[39,43],"pair":[44,50]}
SEEDS={"clock":"clock-38.json","pair":"pair-42.json"}
END={"clock":["fd5bbf52","a597f59c"],"pair":["17b6fd4c","3cb3586b"]}
ORDER=("base","fields","both","current")
def query_tool(style,visible):
    require(style in ORDER,"query condition")
    spec=strict(wire(QUERY))
    if style in ("fields","both"):
        keys=sorted(visible["initial"])
        require(keys in (["energy","light","tick"],["energy","tick","x"]),"bindings")
        bindings=", ".join(root+"."+k for root in ("previous","before","after") for k in keys)
        f=spec["function"]
        old="Use dotted fields present in those readings."
        require(f["description"].count(old)==1,"description")
        f["description"]=f["description"].replace(old,"Available fields: "+bindings+".")
    return spec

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
    return strict((Path(__file__).resolve().parents[1]/"g11"/SEEDS[task]).read_text(encoding="utf-8"))

def oracle(metric,visible):
    prev=visible["initial"]
    hits=[]
    for row in visible["trace"]:
        a,b=row["before"],row["after"]
        if metric=="clock":hit=a["energy"]%2==0 and not b["light"]
        elif metric=="pair":hit=a["x"]%2==1 and a["x"]-prev["x"]>=2
        else:raise ValueError("metric")
        if hit:hits.append(b["tick"])
        prev=b
    return hits

def validate(task,n,chunk):
    v=chunk["visible"]
    require(chunk["file"]["state"]==END[task][n-1] and len(v["trace"])==4*n,"state")
    require(oracle(task,v)==[t for t in EXPECTED[task] if t<=chunk["file"]["tick"]],"oracle")
    return chunk

def preflight():
    return [validate(task,n,kernel(dict(task=task,file=seed(task),windows=n)))["file"]["state"]
            for task in TASKS for n in (1,2)]

def batch(send,emit,save):
    spent=D(0)
    model=None
    serial=0
    def invoke(phase,style,messages,tools):
        nonlocal spent,model,serial
        data=request(phase,messages)
        if phase!="dream":
            data["tools"]=tools
        body=wire(data).encode()
        require(serial<40 and CAP<5 and RISK<10 and len(body)<=24000,"gate")
        serial+=1
        row=dict(tick=tick,metric=metric,task=task,style=style,phase=phase,slot=serial,bytes=len(body),protocol=None,transport="reserved")
        if phase!="dream":row["thinking_budget"]=data["thinking_budget"]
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
                    if row["code"].startswith("argument") or row["code"]=="unoffered_tool":
                        reason={"argument_types":"invalid type","argument_json":"invalid syntax",
                                "unoffered_tool":"not permitted"}.get(row["code"],"invalid arguments")
                        row["local_result"]=reject(tick,reason)
                    raise ModelMiss from None
                raise
        finally:emit(dict(row))


    def ask(style,history,tools,ids):
        name,args,call=invoke("read",style,history,tools)
        uid=call["tool_calls"][0]["id"]
        require(uid not in ids,"duplicate id")
        ids.add(uid)
        return name,args,call

    def compact(style,history,call):
        history=history+pair(call,dict(tick=tick))
        memory=invoke("dream",style,[dict(role="system",content=DREAM),dict(role="user",content=wire(history))],[])
        emit(dict(task=task,metric=metric,style=style,tick=tick,compact_bytes=len(wire(memory).encode())))
        return memory

    def branch(style,question,ids):
        ctx=Context(prefix,observation,visible,question+NOTE,True,style in ("current","both"))
        expected=oracle(metric,visible)
        last=visible["trace"][-1]["after"]
        now=dict(id=visible["id"],**last)
        rested=used=False
        while True:
            tools=[REPORT]
            if not rested:tools.append(REST)
            if ctx.available():tools.append(query_tool(style,visible))
            name,args,call=ask(style,ctx.messages,tools,ids)
            if name=="sleep":
                ctx.revoke()
                ctx.compact(compact(style,ctx.messages,call),now)
                rested=True
                continue
            if name=="query":
                used=True
                expr=args["expression"]
                result=ctx.run(expr)
                diag=dict(task=task,metric=metric,style=style,tick=tick,query_ok=result["ok"],
                          expression_bytes=len(expr.encode("utf-8",errors="replace")),reserved_rows=len(visible["trace"]))
                diag["diagnostic"]=result.get("diagnostic",dict(stage="input_limit",flags=[]))
                if not result["ok"]:
                    code=result["code"]
                    reason={"size":"query limit","encoding":"invalid syntax","expression":"invalid expression",
                            "unavailable":"reading unavailable","boolean":"invalid type"}[code]
                    emit(dict(diag,code=code,outcome="rejected"))
                    ctx.messages.extend(pair(call,reject(tick,reason)))
                    continue
                answer=result["result"]
                emit(dict(diag,hits=answer["hits"],exact_hits=answer["hits"]==expected))
                ctx.messages.extend(pair(call,outcome(tick,answer)))
                continue
            target=dict(id=now["id"],count=len(expected),energy=now["energy"])
            emit(dict(task=task,metric=metric,style=style,tick=tick,used=used,rested=rested,
                      count=args["count"] if 0<=args["count"]<=8 else None,
                      energy=args["energy"] if 0<=args["energy"]<=320 else None,
                      correct={k:v==target[k] for k,v in args.items()},understood=args==target))
            return
    try:
        for task in TASKS:
            metric="window"
            file=seed(task)
            tick=file["tick"]
            initial=kernel(dict(task=task,file=file,windows=0))["visible"]
            now=dict(id=initial["id"],**initial["initial"])
            prefix=[dict(role="user",content=PROMPT+wire(now))]
            ids=set()
            rested=False
            denied=False
            n=None
            try:
                while True:
                    name,args,observation=ask("shared",prefix,[WAIT] if rested else [WAIT,REST],ids)
                    if name=="sleep":
                        memory=compact("shared",prefix,observation)
                        prefix=[dict(role="user",content=wire(dict(memory=memory,observation=now)))]
                        rested=True
                        continue
                    choice=args["windows"]
                    rejection=interval(tick,choice)
                    if rejection is None:
                        n=choice
                        break
                    emit(dict(task=task,tick=tick,outcome="invalid_interval",first=not denied,
                              requested=choice if -16<=choice<=16 else None))
                    if denied:break
                    denied=True
                    prefix.extend(pair(observation,rejection))
            except ModelMiss:continue
            if n is None:continue
            chunk=validate(task,n,kernel(dict(task=task,file=file,windows=n)))
            visible=chunk["visible"]
            tick=chunk["file"]["tick"]
            emit(dict(task=task,tick=tick,windows=n,after_rejection=denied,visible=visible,state=chunk["file"]["state"]))
            save(task+"-"+str(tick),chunk["file"])
            metric=task
            for style in (ORDER if task=="clock" else reversed(ORDER)):
                try:branch(style,TASKS[task],ids.copy())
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
    p.add_argument("--output",type=Path,default=Path("genesis-g12-01"))
    a=p.parse_args()
    require(RISK<10 and CAP<5,"budget")
    if not a.live:
        print(wire(dict(study="G12",max_requests=40,cap_CNY=str(CAP),risk_CNY=str(RISK),
                   states=preflight())))
        return
    require(os.environ.get("DASHSCOPE_API_KEY"),"missing credential")
    preflight()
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
        emit(dict(study="G12",proxy_selected=bool(url.getproxies().get("https")),
                  bypass=url.proxy_bypass("maas.qianwenaiapi.com")))
        if not batch(transport,emit,save):raise SystemExit("Stopped. Inspect the journal. No retry.")
if __name__=="__main__":main()
