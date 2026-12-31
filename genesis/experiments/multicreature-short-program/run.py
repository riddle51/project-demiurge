"""One-shot joint trial. Internal reuse and original design documented in README."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "logos-language-stage1-prep"))
import stage1 as s
from flash import D, require, strict, wire

ROOT = HERE.parents[3] / "private-genesis-short-program-20261231"
MANIFEST = HERE / "MANIFEST.json"
CUE = "Execution starts at the top level. No function is called automatically. If using an entry function, invoke it from the top level."
LAYOUTS = ("radial", "turned")
CAP = D("0.0080384")


def node(**data):
    proc = subprocess.run(["node", "--max-old-space-size=128", str(HERE / "episode.cjs")],
                          input=wire(data).encode(), capture_output=True,
                          env=s.scrubbed_env(), timeout=20, check=True)
    return strict(proc.stdout)


def build():
    previous = HERE.parent / "logos-behavior-validation/MANIFEST.json"
    old = strict(previous.read_bytes())
    transfer = HERE.parent / "multicreature-transfer/MANIFEST.json"
    stage = strict(s.MANIFEST_PATH.read_bytes())
    matrices = (old, strict(transfer.read_bytes()), stage["primary"], *stage["fallbacks"].values())
    seen = {r["sha256"] for p in matrices for r in p["schedule"]}
    require(len(seen) >= 39, "prior schedules")
    rows, bodies = [], []
    for task in node(tasks=True):
        layout, actor = task["id"].split("-")
        req = strict(s.build_request_body(task, "py_fence"))
        msg = req["messages"][0]
        msg["content"] = msg["content"].replace('body ("A")', 'body ("'+actor+'")') + "\n\n" + CUE
        body = wire(req).encode()
        digest = s.sha256_bytes(body)
        require(digest not in seen and len(body) <= 24000, "request")
        seen.add(digest)
        rows.append(dict(slot=len(rows)+1, layout=layout, actor=actor,
                         bytes=len(body), sha256=digest))
        bodies.append(body)
    require([(r["layout"], r["actor"]) for r in rows] ==
            [("radial", a) for a in "ABC"], "schedule")
    prior = dict(known="0.29366112", historical=str(s.HISTORICAL), flight=str(s.FLIGHT),
                 stage1_slot11=str(CAP), behavior_slot1=str(CAP))
    cap = CAP * len(rows)
    risk = sum(map(D, prior.values())) + cap
    require(s.PER_CALL_CAP_CNY == CAP and cap == D("0.0241152") and risk < 10, "cap")
    files = (*s.FROZEN_FILES, previous, transfer, transfer.with_name("episode.cjs"), s.MANIFEST_PATH,
             HERE.parent / "logos-creature-boundary/world.cjs",
             HERE / "episode.cjs", HERE / "run.py")
    hashes = {str(p.relative_to(HERE.parent)): s.sha256_bytes(s.canonical_file_bytes(p)) for p in files}
    return dict(wake=old["wake"], arm="py_fence", horizon=13, active=5, paired=list(LAYOUTS), dream=0,
                schedule=rows, files=hashes, prior_CNY=prior, cap_CNY=str(cap),
                per_slot_CNY=str(CAP), risk_CNY=str(risk)), bodies


def sync(path):
    fd = os.open(path, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def keep(path, value):
    with path.open("xb") as f:
        f.write(wire(value).encode())
        f.flush()
        os.fsync(f)
    sync(path.parent)


def evaluate(layout, cohort):
    sources = [entry["code"] for entry in cohort]
    provenance = [entry["origin"] for entry in cohort]
    result = node(layout=layout, sources=sources)
    require(result["replay"] and [r["id"] for r in result["results"]] == list("ABC"), "replay")
    source = provenance[0]["layout"]
    name = source + "-on-" + layout
    keep(ROOT / (name + ".private"), dict(provenance=provenance, episode=result))
    scores = {r["id"]: r["metrics"] for r in result["results"]}
    require(all(type(v) in (int, bool) for m in scores.values() for v in m.values()), "metrics")
    public = dict(episode=name, summary=result["summary"], scores=scores, depleted=result["stats"]["harvestConflicts"],
                  replay=True, slots=[r["slot"] for r in provenance])
    keep(ROOT / name, public)
    print(wire(public), flush=True)


def preflight():
    proxy = urlsplit(s.url.getproxies().get("https", ""))
    require(proxy.scheme in ("http", "https") and proxy.hostname and proxy.port != 0
            and not proxy.query and not proxy.fragment and proxy.path in ("", "/")
            and not s.url.proxy_bypass("maas.qianwenaiapi.com"), "proxy")
    key = os.environ.get("DASHSCOPE_API_KEY", "").strip()
    require(key and key.isascii() and key.isprintable() and not any(c.isspace() for c in key), "credential")
    parent = ROOT.parent
    require(parent.is_dir() and parent.stat().st_uid == os.getuid()
            and not parent.stat().st_mode & 0o022 and os.access(parent, os.W_OK | os.X_OK), "workspace")


def run(plan, bodies):
    preflight()
    ROOT.mkdir(mode=0o700)  # Exclusive across checkouts in this workspace, even after interruption.
    sync(ROOT.parent)
    keep(ROOT / "plan", plan)
    spent = D(0)
    model = None
    cohort = []
    for row, body in zip(plan["schedule"], bodies, strict=True):
        require(s.sha256_bytes(body) == row["sha256"] and spent + CAP <= D(plan["cap_CNY"]), "gate")
        folder = ROOT / row["sha256"]
        folder.mkdir(mode=0o700)
        sync(ROOT)
        keep(folder / "reserved", dict(**row, time=s.utc_now(), cap_CNY=str(CAP)))
        stage = {}
        try:
            reply = s.transport(body, stage)
            keep(folder / "reply.private", reply)
        finally:
            keep(folder / "stage", stage)
        require(stage.get("http") == 200 and stage.get("transport") == "response", "http")
        bill = s.usage(reply)
        keep(folder / "bill", bill)
        spent += D(bill["CNY"])
        model = model or bill["model"]
        require(bill["model"] == model and bill["P"] <= 32000 and bill["O"] <= 2048
                and D(bill["CNY"]) <= CAP, "usage")
        code, err = s.extract_code(reply, "fence", {})
        parsed = err is None and node(check=True, source=code)["parsed"]
        receipt = dict(**row, **bill, http=200, envelope=err is None, parsed=parsed,
                       spent_CNY=str(spent), cap_CNY=str(CAP))
        keep(folder / "receipt", receipt)
        print(wire(receipt), flush=True)
        require(parsed, "no substituted program")
        origin = dict(**row, model=model, source_sha256=s.sha256_bytes(code.encode()))
        entry = dict(origin=origin, code=code)
        keep(folder / "program.private", entry)
        cohort.append(entry)
        if len(cohort) == 3:
            for target in LAYOUTS:
                evaluate(target, cohort)
            cohort.clear()
    keep(ROOT / "complete", dict(spent_CNY=str(spent)))


def status(plan):
    for row in plan["schedule"]:
        folder = ROOT / row["sha256"]
        out = dict(slot=row["slot"], reserved=(folder/"reserved").exists(),
                   reply=(folder/"reply.private").exists(), receipt=(folder/"receipt").exists())
        if (folder/"stage").exists():
            http = strict((folder/"stage").read_bytes()).get("http")
            if type(http) is int:
                out.update(http=http)
        if (folder/"bill").exists():
            bill = strict((folder/"bill").read_bytes())
            out.update({k:bill[k] for k in ("P","H","O","R") if type(bill[k]) is int})
            out.update(CNY=str(D(bill["CNY"])))
        if out["receipt"]:
            r = strict((folder/"receipt").read_bytes())
            out.update(parsed=r["parsed"] is True, envelope=r["envelope"] is True)
        print(wire(out))
    for target in LAYOUTS:
        path = ROOT / ("radial-on-" + target)
        if path.exists():
            print(wire(strict(path.read_bytes())))
    print(wire(dict(locked=ROOT.exists(), complete=(ROOT/"complete").exists())))


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["verify", "status", "preflight", "live-once"])
    args = parser.parse_args()
    plan, bodies = build()
    require(strict(MANIFEST.read_bytes()) == plan, "manifest")
    if args.command == "verify":
        print(wire(dict(slots=len(bodies), cap=plan["cap_CNY"], risk=plan["risk_CNY"],
                        locked=ROOT.exists(), manifest=s.sha256_bytes(MANIFEST.read_bytes()))))
    elif args.command == "preflight":
        preflight()
        require(not ROOT.exists(), "locked")
        print(wire(dict(configured=True, locked=False)))
    elif args.command == "status":
        status(plan)
    else:
        run(plan, bodies)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Stopped. Check status offline. Never restart or resend.")
