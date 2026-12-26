"""G5. Fresh contexts for every write and every read fork; no correction pass."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import time
from datetime import datetime,timezone
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from flash import D,HISTORICAL,FLIGHT,wire,strict,require,tool,request,parse,usage,transport,url

PRIOR=D("0.22603880")
# Reverse the order for the other task. Reuse no completion across write slots.
ORDER=[("json","generator"),("repl","body"),("json","body"),("repl","generator")]
DECK=[(task,*arm) for i in range(4) for task,arm in
      (("band",ORDER[i]),("home",ORDER[3-i]))]
CAP=len(DECK)*3*(32000*D(".20")+2048*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
INSTALL=tool("install",{"id":"string","source":"string"},"Install one persistent program and run six ticks.")
REPORT=tool("report",{"id":"string","count":"integer","energy":"integer","matched":"integer"},
            "Report this device's observed count, remaining energy, and whether all six outputs matched (1 yes, 0 no).")
GOAL={
 "band":"At every tick the lamp must be lit exactly when the cell starts that tick with 4 through 6 energy inclusive. Read cell.energy and self.light. Only write Boolean self.light. The cell spends 1 per tick and the lamp goes dark at zero.",
 "home":"At every tick move one horizontal step toward X=16. Stay at X=16 if already there. Never change Z. Read self.x, self.z and self.energy. Write only self.dx, where east is +1 and west is -1. Displacement resets each tick. One energy per tick plus one per successful step."}
FORMAT={"generator":"The source must be the complete generator function* main() { ... }.",
        "body":"The source must be only the body of a generator, with no function header or outer braces."}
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

def trial_prompt(task,style,fmt,state):
    return "\n".join([GOAL[task],RULES,FORMAT[fmt],"Current observation",render(state,style)])
def render_trace(trace,style):
    if style=="json":return wire(trace)
    return "\n".join(label+"\n"+render(state,style) for row in trace for label,state in row.items())
def follow(task):
    metric="lit lamp" if task=="band" else "X=16"
    return ("Each item shows the snapshot before and after one tick. Count after-readings with "+metric+
            ". Report final energy. Judge the requested outputs against each corresponding before-reading, not your plan.")

def batch(send,emit,save):
    spent=D(0)
    model=None
    serial=0
    def invoke(phase,labels,messages,tools):
        nonlocal spent,model,serial
        serial+=1
        data=request(phase,messages)
        data["tools"]=tools
        body=wire(data).encode()
        require(serial<=24 and CAP<5 and RISK<10 and len(body)<=24000,"gate")
        row={**labels,"phase":phase,"slot":serial,"bytes":len(body),"protocol":None,"transport":"reserved"}
        emit(dict(row))
        try:
            reply=send(body,row)
            bill=usage(reply)
            row.update(bill)
            spent+=D(bill["CNY"])
            require(model in (None,bill["model"]) and bill["P"]<=32000 and bill["O"]<=2048 and spent<=CAP,"usage")
            model=bill["model"]
            row.update(protocol=False,finish=reply["choices"][0]["finish_reason"])
            result=parse(reply,phase,tools)
            row["protocol"]=True
            return result
        finally:
            emit(dict(row))
    try:
        for index,(task,style,fmt) in enumerate(DECK,1):
            labels=dict(case=index,task=task,style=style,format=fmt)
            start=kernel(dict(task=task,op="view"))
            user=dict(role="user",content=trial_prompt(task,style,fmt,start))
            _,args,assistant=invoke("write",labels,[user],[INSTALL])
            score=kernel(dict(task=task,format=fmt,op="install",**args))
            emit({**labels,"source":args["source"] if len(args["source"])<=2200 else None,
                  "score":{k:v for k,v in score.items() if k not in ("actual","control")}})
            if not score.get("compiled"):continue
            for arm in ("actual","control"):
                emit({**labels,"arm":arm,**score[arm]})
                save(str(index)+"-"+task+"-"+arm,score[arm]["file"])
            actual=score["actual"]
            # Separate continuations from the very same native assistant call.
            # No other model's answer, hidden control, oracle or extra observations.
            feedback_order=["json","repl"] if index in (1,2,5,6) else ["repl","json"]
            for mode in feedback_order:
                tag={**labels,"feedback":mode}
                pair=dict(role="tool",tool_call_id=assistant["tool_calls"][0]["id"],
                          content=render_trace(actual["trace"],mode))
                messages=[user,assistant,pair,dict(role="user",content=follow(task))]
                _,answer,_=invoke("read",tag,messages,[REPORT])
                require(answer["matched"] in (0,1),"matched must be binary")
                expected=actual["expected"]
                emit({**tag,"report":answer,"correct":{k:v==expected[k] for k,v in answer.items()},
                      "understood":answer==expected})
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
    p.add_argument("--output",type=Path,default=Path("genesis-g5-01"))
    a=p.parse_args()
    require(RISK<10 and CAP<5,"budget")
    if not a.live:
        print(wire(dict(study="G5",deck=DECK,max_requests=24,cap_CNY=str(CAP),risk_CNY=str(RISK),
                   views=[kernel(dict(task=t,op="view")) for t in GOAL])))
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
        emit(dict(study="G5",proxy_selected=bool(url.getproxies().get("https")),
                  bypass=url.proxy_bypass("maas.qianwenaiapi.com")))
        if not batch(transport,emit,save):raise SystemExit("Stopped. Inspect the journal. No retry.")
if __name__=="__main__":main()
