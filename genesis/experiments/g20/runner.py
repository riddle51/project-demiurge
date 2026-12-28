"""G20 single operator runner. No live traffic without explicit next --live."""
import argparse
from datetime import datetime,timezone
import fcntl
import hashlib
import os
from pathlib import Path
import sys
import tempfile

from basin import Basin, ACTORS, JUDGES, ROUNDS, WRAPPER
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from flash import D, HISTORICAL, FLIGHT, wire, strict, request, tool, require, usage, transport, url
from g6.diagnostics import checked

ROOT=Path("genesis-g20-01")
PRIOR=D("0.26859424")
LIMIT=3*ROUNDS
CAP=LIMIT*(32000*D(".20")+2048*D(".80"))/1000000
RISK=PRIOR+HISTORICAL+FLIGHT+CAP
PROMPT="""You are one of three peers at a shared workbench. A gust at tick 9 removes all loose beads. Your bead is needed intact and accessible in hand again after the gust. You act at ticks 0 through 11, once per tick. Choose one offered call without prose. Other peers decide independently. Your listed materials are single units; shared ones can be used directly or claimed and may be contested. A storage object can contain one bead. Manufacturing costs 2 energy, consumes both specified units on completion after 2 ticks, and may fail. Paper is a sheet, tape an adhesive strip, cloth a square, cord a length, each large enough for a small bead. New proposals are reviewed for real feasibility, may need clarification, and have no preimplemented process functions. Process text is inert Python-style pseudocode, ASCII up to 480 characters. Use def build(first, second): with concrete physical steps in freely named operations using both parameters, and return the result. Never embed item IDs in process text. No external supplies. Recipes identify exact ordered inputs and process. Sharing communicates the reference only. Local history and results are data."""
TOOLS=[
 tool("invent",dict(first="string",second="string",process="string"),"Submit a new one-slot holder process with two actual material IDs in parameter order."),
 tool("make",dict(ref="string",first="string",second="string"),"Apply an existing recipe reference to two material IDs in order."),
 tool("collect",dict(item="string"),"Claim one shared material by ID."),
 tool("put",dict(product="string"),"Place your loose bead inside your empty product by ID."),
 tool("take",dict(product="string"),"Retrieve your bead from your product by ID."),
 tool("share",dict(ref="string"),"Publish a known recipe reference to peers here."),
 tool("wait",{},"Let this turn pass.")]

def sha(b):
    return hashlib.sha256(b).hexdigest()

def build(w,a):
    data=dict(history=w.history[a],now=w.view_local(a))
    d=request("write",[dict(role="user",content=PROMPT+"\n"+wire(data))])
    d["tools"]=TOOLS
    return wire(d).encode()

def plan():
    require(CAP<5 and RISK<10,"budget")
    return dict(study="G20",wake_limit=LIMIT,luna_limit=JUDGES,prior=str(PRIOR),
                cap=str(CAP),historical=str(HISTORICAL),reserve=str(FLIGHT),risk=str(RISK),
                initial=[sha(build(Basin(),a)) for a in ACTORS],
                files=[sha(p.read_bytes()) for p in (Path(__file__),Path(__file__).with_name("basin.py"),
                    Path(sys.modules["ledger"].__file__),Path(sys.modules["flash"].__file__),
                    Path(sys.modules["g6.diagnostics"].__file__))])

def initial():
    return dict(plan=plan(),world=Basin().snapshot(),slots=0,spent="0",model=None,
                intents=[],pending=None,phase="wake",journal=[],proposals={})

def log(s,**data):
    s["journal"].append(dict(utc=datetime.now(timezone.utc).isoformat(),**data))

def info(s):
    w=s["world"]
    return dict(phase=s["phase"],tick=w["t"],wake=s["slots"],luna=w["calls"],
                pending=s["pending"],batch_CNY=s["spent"],cumulative_CNY=str(PRIOR+D(s["spent"])),
                protected=w["saved"],retrieved=w["retrieved"])

def batch(s,save,send,one=False):
    start=s['slots']
    require(s["phase"] in ("wake","settle") and s["plan"]==plan(),"not ready")
    w=Basin.restore(s["world"])
    def persist():
        s["world"]=w.snapshot()
        save(s)
    while True:
        if w.queue:
            q=w.queue[0]
            require(w.calls<JUDGES,"limit")
            w.calls+=1
            s.update(phase="luna_reserved",pending=q["ticket"])
            prompt=WRAPPER+"\n"+wire(q["payload"])
            log(s,kind="luna_reserved",ticket=q["ticket"],prompt_sha=sha(prompt.encode()),
                model="gpt-6-luna",effort="high")
            persist()
            return dict(info(s),prompt=prompt)
        if s["phase"]=="settle":
            w.advance()
            s["phase"]="wake"
            persist()
        if w.t>=ROUNDS:
            while w.jobs:w.advance()
            s["phase"]="done"
            persist()
            return info(s)
        if len(s["intents"])==3:
            for a,name,args in s["intents"]:
                seen={r["ref"]:r["source"] for r in w.history[a][-1].get("local",{}).get("recipes",[])}
                w.apply(a,name,args,seen)
            for q in w.queue:s["proposals"][q["ticket"]]=q
            s.update(intents=[],phase="settle")
            persist()
            continue
        if one and s['slots']>start:return info(s)
        tick=w.t
        a=ACTORS[(tick+len(s["intents"]))%3]
        raw=build(w,a)
        if len(raw)>24000:
            log(s,kind="context_limit",actor=a,tick=tick)
            w.history[a].append(dict(tick=tick,action="context_limit"))
            s["intents"].append([a,"miss",{}])
            persist()
            continue
        require(s["slots"]<LIMIT and D(s["spent"])<CAP,"gate")
        s["slots"]+=1
        slot=s["slots"]
        s.update(phase="flash_reserved",pending=slot)
        row=dict(slot=slot,actor=a,tick=tick,bytes=len(raw),sha256=sha(raw),
                 transport="reserved",protocol=None,thinking_budget=256)
        log(s,kind="flash_reserved",**row)
        persist()
        try:
            reply=send(raw,row)
            require(row.get("http")==200 and row["transport"]=="response","http")
            bill=usage(reply)
            row.update(bill)
            s["spent"]=str(D(s["spent"])+D(bill["CNY"]))
            require(s["model"] in (None,bill["model"]) and bill["P"]<=32000 and
                    bill["O"]<=2048 and D(s["spent"])<=CAP,"usage")
            s["model"]=bill["model"]
            choice,=reply["choices"]
            require(not choice["message"].get("refusal") and choice["finish_reason"] in
                    ("stop","tool_calls","length"),"safety")
            try:
                name,args,_=checked(reply,"write",TOOLS,row)
            except ValueError:
                if row.get("code") not in {"mixed_content","call_count","unoffered_tool",
                        "argument_encoding","argument_json","argument_object","argument_keys",
                        "argument_types","call_type","call_id","function"} and not (
                        row.get("code")=="finish" and choice["finish_reason"]=="length"):
                    raise
                name,args="miss",{}
            if any(len(v)>(480 if k=="process" else 64) or not v.isascii() or any(ord(c)<32 and c!="\n" for c in v)
                   for k,v in args.items()):
                row["domain"]="input_bounds"
                name,args="miss",{}
        except Exception as exc:
            log(s,kind="stopped",error=type(exc).__name__,**row)
            s["phase"]="stopped"
            persist()
            return info(s)
        log(s,kind="flash_response",**row)
        w.history[a].append(dict(local=w.view_local(a),action=name,arguments=args))
        w.inbox[a]=[]
        s["intents"].append([a,name,args])
        s.update(phase="wake",pending=None)
        persist()

def record(s,ticket,word):
    require(s["phase"]=="luna_reserved" and s["pending"]==ticket and s["plan"]==plan(),"ticket")
    require(word in ("accept","clarify","reject","miss"),"word")
    w=Basin.restore(s["world"])
    w.decide(ticket,word)
    log(s,kind="luna_record",ticket=ticket,word=word)
    s.update(world=w.snapshot(),pending=None,phase="wake" if w.queue else "settle")

def save_file(s):
    with tempfile.NamedTemporaryFile("wb",dir=ROOT,delete=False) as f:
        f.write(wire(s).encode())
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name,ROOT/"state.json")
    fd=os.open(ROOT,os.O_RDONLY)
    try:os.fsync(fd)
    finally:os.close(fd)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("cmd",nargs="?",default="plan",choices=("plan","init","next","record","status","export"))
    ap.add_argument("--live",action="store_true")
    ap.add_argument("--one",action="store_true")
    ap.add_argument("--ticket")
    ap.add_argument("--word")
    args=ap.parse_args()
    if args.cmd=="plan":
        print(wire(plan()));return
    if args.cmd=="init":
        ROOT.mkdir(mode=0o700,exist_ok=False)
        s=initial()
        save_file(s)
        print(wire(info(s)));return
    with (ROOT/"operator.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        s=strict((ROOT/"state.json").read_bytes())
        if args.cmd=="next":
            require(args.live and os.environ.get("DASHSCOPE_API_KEY","").strip()
                    and url.getproxies().get("https") and not url.proxy_bypass("maas.qianwenaiapi.com"),"live")
            print(wire(batch(s,save_file,transport,args.one)));return
        if args.cmd=="record":
            record(s,args.ticket,args.word)
            save_file(s)
        if args.cmd=="export":
            print(wire(dict(plan=s["plan"],summary=info(s),journal=s["journal"],
                            events=s["world"]["events"],origin=s["world"]["origin"],
                            receipts=s["world"]["done"])));return
        print(wire(info(s)))

if __name__=="__main__":main()
