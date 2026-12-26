"""One coordinator-owned G3 run. See README for scope, tariff and stop rules."""
import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import subprocess
import sys
import time
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from flash import D, HISTORICAL, FLIGHT, LIMITS, DREAM, INSTALL, tool, wire, strict, require, request, parse, usage, transport, url

PRIOR=D("0.22411320")
CAP=(8*32000*D(".20")+(6*2048+2*8192)*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
WAIT=tool("observe",{"windows":"integer"},"Advance by one or two remaining four-tick windows and observe the local readings. Never advance beyond T12.")
REPORT=tool("report",{"id":"string","lit":"integer","energy":"integer"},"At T12, report the lamp id, total lit ticks in the twelve-tick history, and current cell energy.")
REST=tool("sleep",{},"Compact this conversation into memory. World time does not advance.")
TASK="""Install one persistent lamp program. Repeat ON, OFF, OFF forever, starting ON. Count only powered execution ticks, continuing from the same phase when power returns. The lamp spends 1 energy per active tick and goes dark at zero. Use the device observations to report at T12.
Use function* main() { ... } with top-level integer or Boolean let, assignments, if/else and while with braces, integer % and ===, standalone local increment, and semicolons. Write only self.light as a Boolean. Read cell.energy, cell.capacity and self.light. Use yield; once per active tick. No calls, arrays or compound assignments.
Installation returns four readings. History entries are end-of-tick readings before any researcher edit. The current observation includes edits. Observe through T12, then report the total number of lit ticks in the actual history and remaining energy."""
def kernel(q):
    p=subprocess.run(["node",str(Path(__file__).with_name("lamp.cjs"))],
                     env={"PATH":os.environ["PATH"]},input=wire(q),capture_output=True,
                     text=True,check=True,timeout=15)
    return strict(p.stdout)

def run(send,emit):
    spent=D(0)
    counts={"write":0,"read":0,"dream":0}
    model=None
    ids=set()
    def ask(phase,messages,tools=None):
        nonlocal spent,model
        counts[phase]+=1
        require(counts[phase]<={"write":1,"read":5,"dream":2}[phase],"slot limit")
        d=request(phase,messages)
        if tools is not None:d["tools"]=tools
        body=wire(d).encode()
        require(len(body)<=24000 and CAP<5 and RISK<10,"budget")
        row=dict(phase=phase,slot=sum(counts.values()),bytes=len(body),transport="reserved",protocol=None)
        emit(dict(row))
        try:
            reply=send(body,row)
            bill=usage(reply)
            row.update(bill)
            spent+=D(bill["CNY"])
            require(model in (None,bill["model"]) and bill["P"]<=32000 and bill["O"]<=LIMITS[phase] and spent<=CAP,"receipt")
            model=bill["model"]
            row["protocol"]=False
            row["finish"]=reply["choices"][0]["finish_reason"]
            result=parse(reply,phase,tools)
            if phase!="dream":
                uid=result[2]["tool_calls"][0]["id"]
                require(uid not in ids,"duplicate call")
                ids.add(uid)
                row["decision"]=result[0]
            row["protocol"]=True
            return result
        finally:
            emit(dict(row))
    def pair(call,result):
        history.extend([call,{"role":"tool","tool_call_id":call["tool_calls"][0]["id"],"content":wire(result)}])
    try:
        history=[{"role":"user","content":TASK+"\n"+wire(kernel({"op":"view"}))}]
        _,args,call=ask("write",history,[INSTALL])
        score=kernel({"op":"install",**args})
        emit({"source":args["source"] if len(args["source"])<=2200 else None,
              "authoring":{k:v for k,v in score.items() if k not in ("first","actual","control")}})
        require(score.get("compiled"),"compile")
        for arm in ("actual","control"):
            emit({"offline_arm":arm,**score[arm]})
        chunk=score["first"]
        obs=chunk["observation"]
        pair(call,obs)
        rested=False
        while True:
            require(chunk["replay"],"replay")
            emit({"observed":obs,"state":chunk["file"]["state"]})
            available=[REPORT] if obs["tick"]==12 else [WAIT]
            if not rested and counts["dream"]<2:available.append(REST)
            name,args,call=ask("read",history,available)
            if name=="report":
                require(chunk["file"]==score["actual"]["file"],"resumption")
                expected={"id":obs["id"],"lit":sum(r["light"] for r in score["actual"]["rows"]),"energy":obs["cell.energy"]}
                emit({"report":args,"reference":args["id"]==obs["id"],"expected":expected,"understood":args==expected})
                return chunk["file"]
            if name=="sleep":
                pair(call,{"tick":obs["tick"]})
                memory=ask("dream",[{"role":"system","content":DREAM},{"role":"user","content":wire(history)}])
                emit({"compact":memory,"encoded_bytes":len(wire(memory).encode()),"tick":obs["tick"]})
                now={k:v for k,v in obs.items() if k!="history"}
                history=[{"role":"user","content":wire({"memory":memory,"observation":now})}]
                rested=True
                continue
            n=args["windows"]
            emit({"windows":n,"from_tick":obs["tick"]})
            require(1<=n<=2 and obs["tick"]+4*n<=12,"invalid interval")
            readings=[]
            for _ in range(n):
                chunk=kernel({"op":"wait","file":chunk["file"]})
                require(chunk["replay"],"replay")
                readings.extend(chunk["observation"]["history"])
            obs={**chunk["observation"],"history":readings}
            pair(call,obs)
            rested=False
    except Exception as e:
        emit({"stopped":type(e).__name__})
        return None
    finally:
        emit({"counts":counts,"confirmed_CNY":str(spent),"known_total_CNY":str(PRIOR+spent),
              "historical_reserve_CNY":str(HISTORICAL)})

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--live",action="store_true")
    p.add_argument("--output",type=Path,default=Path("genesis-g3-01"))
    a=p.parse_args()
    if not a.live:
        print(wire(dict(study="G3",view=kernel({"op":"view"}),max_requests=8,cap_CNY=str(CAP),risk_CNY=str(RISK))))
        return
    require(os.environ.get("DASHSCOPE_API_KEY") and RISK<10 and CAP<5,"preflight")
    a.output.mkdir(mode=0o700)
    start=time.monotonic()
    with (a.output/"journal.jsonl").open("x",encoding="utf-8") as journal:
        def emit(row):
            journal.write(wire({**row,"utc":datetime.now(timezone.utc).isoformat(),
                "elapsed_ms":round((time.monotonic()-start)*1000)})+"\n")
            journal.flush()
            os.fsync(journal.fileno())
        emit(dict(study="G3",proxy_selected=bool(url.getproxies().get("https")),
                  bypass=url.proxy_bypass("maas.qianwenaiapi.com")))
        saved=run(transport,emit)
        if not saved:raise SystemExit("Stopped. Inspect the journal. Do not retry.")
        (a.output/"world.json").write_text(wire(saved),encoding="utf-8")
if __name__=="__main__":main()
