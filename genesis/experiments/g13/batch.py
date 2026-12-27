"""G13. Independent donor decisions with paired researcher-only energy controls."""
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
from grant import Context,QUERY,pair
from outcomes import reject,result as outcome,interval

PRIOR=D("0.24966464")
# Each direction: observe x3, invalid interval x1, install/query/report/sleep x1, Dream x1.
CAP=(18*32000*D(".20")+(16*2048+2*8192)*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
REST=tool("sleep",{},"Compact this conversation into memory. World time does not advance.")
REPORT=tool("report",{"id":"string","count":"integer","energy":"integer"},
    "Finish. Give your own id, number of ticks your X changed within the latest observation (zero if none), and your current energy.")
WAIT=tool("observe",{"windows":"integer"},"Advance one or two four-tick windows. Read your own local trace.")
INSTALL=tool("install",{"id":"string","source":"string"},
    "Install once on your own id. No time passes. Source is a JavaScript generator body only, with no wrapper, Markdown or comments.")
TASKS=("east","west")
PROMPT="""A blank program card lies between you and a rover. That rover checks for a ready card and chooses to load it. Leave it a persistent program to move one step {task} each tick when clear, otherwise wait. Only your own readings are available.
LOGOS uses let, integer and Boolean expressions, assignments, braced if/else and while, yield; and return;. Use semicolons. No calls. Each yield commits one slice and execution continues next tick. A finished body stays finished.
Read self.x, self.z, self.energy, self.blocked, sense.east, sense.west, card.blank, card.ready, self.copyFailed. Write self.dx (east 1, west -1), self.save or self.load (Boolean). One physical effect per tick. Saving writes the running source once. Loading starts that source afresh next tick under the reader's own ports. Each slice costs 1 energy plus 1 for a successful move or card transfer.
You can finish at any time. Up to one observation before installation and two after. Only observations advance time.\n"""
def query_tool(visible):
    spec=strict(wire(QUERY))
    f=spec["function"]
    bindings=", ".join(root+"."+k for root in ("previous","before","after") for k in sorted(visible["initial"]))
    f["description"]=f["description"].replace("Use dotted fields present in those readings.","Available fields: "+bindings+".")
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
    return strict((Path(__file__).resolve().parents[1]/"g12"/"pair-46.json").read_text(encoding="utf-8"))

def preflight():
    states=[]
    for task in TASKS:
        dx="1" if task=="east" else "-1"
        source="while (true) { if (card.blank) { self.save = true; } else if (sense."+task+") { self.dx = "+dx+"; } yield; }"
        result=kernel(dict(task=task,file=seed(task),pre=0,source=source,windows=[1,1]))
        require(result["actual"]["score"]["success"] and not result["control"]["score"]["success"],"calibration")
        states.extend(result[k]["file"]["state"] for k in ("actual","control"))
    require(states==["e0cb1b39","9fee0967","25d12e21","151c6d8f"],"fingerprints")
    return states

class Scope:
    def __init__(self):
        self.ctx=None
        self.used=self.rested=False
    def revoke(self):
        if self.ctx:self.ctx.revoke()
        self.ctx=None
    def observe(self,history,call,visible):
        self.revoke()
        self.ctx=Context(history,call,visible,not self.used and not self.rested)
        return self.ctx.messages
    def available(self):
        return self.ctx is not None and self.ctx.available()
    def query(self,expression):
        require(self.available(),"grant")
        self.used=True
        return self.ctx.run(expression)
    def sleep(self):
        self.revoke()
        self.rested=True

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
        require(serial<18 and CAP<5 and RISK<10 and len(body)<=24000,"gate")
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


    def path(task):
        nonlocal tick,metric
        scope=Scope()
        ids=set()
        scenario=dict(task=task,file=seed(task),pre=0,source=None,windows=[])
        now=kernel(scenario)["actual"]["now"]
        tick=now["tick"]
        history=[dict(role="user",content=PROMPT.format(task=task)+wire(now))]
        denied=False
        visible=None
        last_count=0
        prefixes={"actual":[],"control":[]}
        while True:
            installed=scenario["source"] is not None
            metric="follow" if installed else "author"
            tools=[REPORT]
            if not installed:tools.append(INSTALL)
            if (not installed and not scenario["pre"]) or (installed and len(scenario["windows"])<2):tools.append(WAIT)
            if scope.available():tools.append(query_tool(visible))
            if not scope.rested:tools.append(REST)
            name,args,call=invoke("read" if installed else "write","donor",history,tools)
            uid=call["tool_calls"][0]["id"]
            require(uid not in ids,"duplicate id")
            ids.add(uid)
            if name=="report":
                scope.revoke()
                expected=dict(id=now["id"],count=last_count,energy=now["energy"])
                emit(dict(task=task,tick=tick,installed=installed,post=len(scenario["windows"]),
                          correct={k:v==expected[k] for k,v in args.items()},understood=args==expected))
                return
            if name=="sleep":
                scope.sleep()
                past=history+pair(call,dict(tick=tick))
                memory=invoke("dream","donor",[dict(role="system",content=DREAM),dict(role="user",content=wire(past))],[])
                emit(dict(task=task,tick=tick,compact_bytes=len(wire(memory).encode())))
                history=[dict(role="user",content=wire(dict(memory=memory,observation=now)))]
                continue
            if name=="query":
                result=scope.query(args["expression"])
                emit(dict(task=task,tick=tick,query_ok=result["ok"],expression_bytes=len(args["expression"].encode("utf-8",errors="replace")),reserved_rows=len(visible["trace"]),
                          diagnostic=result.get("diagnostic"),code=result.get("code"),hits=result.get("result",{}).get("hits")))
                if result["ok"]:value=outcome(tick,result["result"])
                else:
                    reason={"size":"query limit","encoding":"invalid syntax","expression":"invalid expression",
                            "unavailable":"reading unavailable","boolean":"invalid type"}[result["code"]]
                    value=reject(tick,reason)
                history.extend(pair(call,value))
                continue
            scope.revoke()
            if name=="install":
                if args["id"]!=now["id"]:
                    emit(dict(task=task,tick=tick,reference=False))
                    return
                scenario["source"]=args["source"]
                tag="install"
            else:
                require(name=="observe","unexpected")
                n=args["windows"]
                error=interval(tick,n)
                if error:
                    emit(dict(task=task,tick=tick,invalid_interval=True,first=not denied,requested=n if -16<=n<=16 else None))
                    if denied:return
                    denied=True
                    history.extend(pair(call,error))
                    continue
                if installed:scenario["windows"].append(n)
                else:scenario["pre"]=n
                tag="post"+str(len(scenario["windows"])) if installed else "pre"
            result=kernel(scenario)
            if "rejected" in result:
                emit(dict(task=task,tick=tick,reference=True,rejected=result["rejected"],stage=result.get("stage")))
                require(result["rejected"]=="compile","archive hold")
                return
            a=result["actual"]
            now=a["now"]
            require(now["tick"]==tick+(4*n if name=="observe" else 0),"time")
            tick=now["tick"]
            for arm,record in result.items():
                if record is None:continue
                prefix=prefixes[arm]
                require(record["audit"][:len(prefix)]==prefix,"divergence")
                prefixes[arm]=record["audit"]
                filename=task+"-"+tag+"-"+arm
                save(filename,record["file"])
                emit(dict(task=task,tag=tag,arm=arm,tick=tick,state=record["file"]["state"],
                          score=record["score"],audit=record["audit"],file=filename))
            if name=="install":
                history.extend(pair(call,outcome(tick,dict(installed=True,id=now["id"]))))
            else:
                visible=a["visible"]
                last_count=sum(r["before"]["x"]!=r["after"]["x"] for r in visible["trace"])
                emit(dict(task=task,tick=tick,visible=visible))
                history=scope.observe(history,call,visible)
    metric="start"
    tick=46
    try:
        for task in TASKS:
            try:path(task)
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
    p.add_argument("--output",type=Path,default=Path("genesis-g13-01"))
    a=p.parse_args()
    require(RISK<10 and CAP<5,"budget")
    if not a.live:
        print(wire(dict(study="G13",max_requests=18,cap_CNY=str(CAP),risk_CNY=str(RISK),
                   states=preflight())))
        return
    require(os.environ.get("DASHSCOPE_API_KEY"),"missing credential")
    preflight()
    os.umask(0o077)
    a.output.mkdir(mode=0o700)
    start=time.monotonic()
    with (a.output/"journal.jsonl").open("x",encoding="utf-8") as f:
        def emit(row):
            f.write(wire({**row,"utc":datetime.now(timezone.utc).isoformat(),
                          "elapsed_ms":round((time.monotonic()-start)*1000)})+"\n")
            f.flush()
            os.fsync(f.fileno())
        def save(name,record):
            with (a.output/(name+".json")).open("x",encoding="utf-8") as out:
                out.write(wire(record))
                out.flush()
                os.fsync(out.fileno())
        emit(dict(study="G13",proxy_selected=bool(url.getproxies().get("https")),
                  bypass=url.proxy_bypass("maas.qianwenaiapi.com")))
        if not batch(transport,emit,save):raise SystemExit("Stopped. Inspect the journal. No retry.")
if __name__=="__main__":main()
