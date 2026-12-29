"""One operator, no network. Dispatch only the prompt to a fresh Luna High."""
import argparse
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import secrets
import tempfile

from materials import sha, wire, strict, need, Denied
from study import CASES, ORACLE, ready, simulate

ROOT=Path("genesis-g21-01")


def fingerprint(b):
    return hashlib.sha256(b).hexdigest()


def plan():
    return dict(study="G21",limit=len(CASES),model="gpt-6-luna",effort="high",
                files={k:fingerprint(Path(__file__).with_name(k).read_bytes())
                       for k in ("materials.py","study.py","runner.py")},
                requests=[fingerprint(ready(i)[3].encode()) for i in range(len(CASES))],
                oracle=sha(ORACLE))


def persist(state):
    with tempfile.NamedTemporaryFile("wb",dir=ROOT,delete=False) as f:
        f.write(wire(state).encode())
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name,ROOT/"state.json")
    fd=os.open(ROOT,os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def status(s):
    return dict(phase=s["phase"],completed=len(s["results"]),ticket=s["ticket"])


def command(cmd,ticket=None,path=None):
    if cmd=="plan":
        return plan()
    if cmd=="init":
        ROOT.mkdir(mode=0o700,exist_ok=False)
        s=dict(plan=plan(),phase="ready",ticket=None,results=[],ledger=[])
        persist(s)
        return status(s)
    with (ROOT/"lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        s=json.loads((ROOT/"state.json").read_text())
        need(s["plan"]==plan(),"version")
        i=len(s["results"])
        if cmd=="next":
            need(s["phase"]=="ready" and i<len(CASES),"not_ready")
            prompt=ready(i)[3]
            s.update(phase="reserved",ticket=secrets.token_hex(16))
            s["ledger"].append(dict(slot=i+1,ticket=s["ticket"],reserved_utc=datetime.now(timezone.utc).isoformat(),reserved=s["plan"]["requests"][i]))
            persist(s)
            return dict(status(s),prompt=prompt)
        if cmd=="record":
            need(s["phase"]=="reserved" and ticket==s["ticket"] and path,"ticket")
            # Record the first final answer before attempting any parsing or scoring.
            with Path(path).open("rb") as f:
                raw=f.read(4097)
            s["phase"]="received"
            s["ledger"][-1].update(received_utc=datetime.now(timezone.utc).isoformat(),bytes_capped=len(raw),prefix_sha256=fingerprint(raw))
            persist(s)
            row=simulate(i,raw)
            if row["legal"]:
                row["answer"]=strict(raw)
            s["results"].append(row)
            s.update(ticket=None,phase="done" if i+1==len(CASES) else "ready")
            persist(s)
        if cmd=="export":
            need(s["phase"]=="done","incomplete")
            return s
        return status(s)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("cmd",choices=("plan","init","next","record","status","export"))
    parser.add_argument("--ticket")
    parser.add_argument("--file")
    args=parser.parse_args()
    print(wire(command(args.cmd,args.ticket,args.file)))
