"""G4. One coordinator-owned run. Reuses the bounded native protocol from G3."""
import sys
import argparse
from pathlib import Path
import os
import subprocess
import time
from datetime import datetime,timezone
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"g3"))
from run import run, D, CAP, HISTORICAL, FLIGHT, wire, strict, require, tool, transport, url

PRIOR=D("0.22453300")
CASES=("patrol","signal")
COST=CAP*len(CASES)
RISK=PRIOR+HISTORICAL+FLIGHT+COST
COMMON="""Install a single persistent JavaScript generator function* main() { ... } with no Markdown.
Use top-level let, integers, booleans, =, + - * %, strict comparison, && || !, if / else if / else and while with braced blocks, standalone local ++ -- += -= *= %= and semicolons. No calls, arrays or implicit conversions. Commit once per powered tick with yield; and keep running.
Loss of power pauses execution without resetting local variables. Count powered ticks starting at one. Installation returns four readings. History is before any same-tick intervention and current state includes it. Observe through T12 and report the count over all twelve history rows and current energy."""
DETAIL={
 "patrol":"Repeat two east steps then two west steps. Write only self.dx, east is 1 and west is -1. Read self.x, self.energy and sense.east or sense.west. One energy per active tick plus one per successful move. Count the end-of-tick readings where X is 16.",
 "signal":"Light the lamp on even powered ticks only if cell.energy at the start of that tick is at least 4. Keep it dark otherwise. Low-energy powered ticks still count. Write only Boolean self.light. Read cell.energy and self.light. Active ticks cost one energy. Count end-of-tick lit readings."
}
class Study:
    def __init__(self,case,prior):
        self.case=case
        self.prior=prior
        self.prompt=DETAIL[case]+"\n"+COMMON
        metric="readings at X=16" if case=="patrol" else "lit readings"
        self.report=tool("report",{"id":"string","count":"integer","energy":"integer"},
                         "At T12 report device id, total "+metric+" across T1 through T12, and remaining energy.")
    def kernel(self,q):
        p=subprocess.run(["node",str(Path(__file__).with_name("worlds.cjs"))],
            env={"PATH":os.environ["PATH"]},input=wire({**q,"case":self.case}),
            capture_output=True,text=True,timeout=15,check=True)
        return strict(p.stdout)

def batch(send,write,save):
    spent=D(0)
    model=None
    for case in CASES:
        require(PRIOR+spent+FLIGHT+HISTORICAL+CAP<10 and COST<5,"budget")
        stopped=False
        def log(row):
            nonlocal spent,stopped,model
            if "CNY" in row:spent+=D(row["CNY"])
            if "stopped" in row:stopped=True
            write({"case":case,**row})
            if "model" in row:
                require(model in (None,row["model"]),"model changed")
                model=row["model"]
        saved=run(send,log,study=Study(case,PRIOR+spent))
        if saved:save(case,saved)
        if stopped:break
    write({"batch_CNY":str(spent),"prior_plus_batch_CNY":str(PRIOR+spent),"stopped_early":stopped})
    return not stopped

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--live",action="store_true")
    parser.add_argument("--output",type=Path,default=Path("genesis-g4-01"))
    args=parser.parse_args()
    require(RISK<10 and COST<5,"budget")
    if not args.live:
        print(wire(dict(views=[Study(c,PRIOR).kernel({"op":"view"}) for c in CASES],
                        requests=16,cap_CNY=str(COST),risk_CNY=str(RISK))))
        return
    require(os.environ.get("DASHSCOPE_API_KEY"),"missing credential")
    args.output.mkdir(mode=0o700)
    start=time.monotonic()
    with (args.output/"journal.jsonl").open("x",encoding="utf-8") as f:
        def write(row):
            f.write(wire({**row,"utc":datetime.now(timezone.utc).isoformat(),
                          "elapsed_ms":round((time.monotonic()-start)*1000)})+"\n")
            f.flush()
            os.fsync(f.fileno())
        def save(case,data):
            (args.output/(case+".json")).write_text(wire(data),encoding="utf-8")
        write(dict(study="G4",proxy_selected=bool(url.getproxies().get("https")),
                   bypass=url.proxy_bypass("maas.qianwenaiapi.com")))
        if not batch(transport,write,save):raise SystemExit("Stopped; inspect reservations. No retry.")
if __name__=="__main__":main()
