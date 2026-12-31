"""Paired resource opportunity. Internal adaptations and original design in README.md."""
import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request as url
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import offline
from flash import D, ENDPOINT, MODEL, NoRedirect, require, strict, usage, wire

ROOT = HERE.parents[3] / "private-genesis-resource-opportunity-20261231"
MANIFEST = HERE / "MANIFEST.json"
CAP = D("0.0080384")
TOTAL = CAP * 36
PRIOR = dict(known="0.30412216", historical="3.6582912", flight="1.8291456",
             stage1_slot11=str(CAP), behavior_slot1=str(CAP))
BASE = sum(map(D, PRIOR.values()))
OLD = [HERE.parent / d / "MANIFEST.json" for d in (
    "logos-language-stage1-prep", "logos-behavior-validation",
    "multicreature-transfer", "multicreature-short-program", "multicreature-one-action", "multicreature-continuous")]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def audit(arm, rounds):
    p = subprocess.run(["node", str(HERE / "audit.cjs")], input=wire(dict(arm=arm, rounds=rounds)).encode(),
                       env={"PATH": os.environ["PATH"]}, capture_output=True,
                       timeout=15, check=True)
    return strict(p.stdout)


def history():
    stage, *prior = [strict(path.read_bytes()) for path in OLD]
    matrices = [stage["primary"], *stage["fallbacks"].values(), *prior]
    seen = {row["sha256"] for plan in matrices for row in plan["schedule"] if "sha256" in row}
    require(len(seen) == 49, "old schedules")
    for plan in prior[-2:]:
        require(plan["task"] != offline.TASK, "closed dynamic history")
    return seen


def build():
    files = OLD + [HERE / f for f in ("README.md", "smoke.py", "reach.cjs", "../multicreature-continuous/replay.json", "run.py", "offline.py", "audit.cjs", "world.cjs",
        "../flash.py", "../creature-bootstrap-repair/sim.cjs",
        "../creature-logos-integration-audit/adapter.cjs",
        *("../logos-creature-boundary/"+n+".cjs" for n in ("vm","world","parse_js","parse_py")))]
    freeze = {str(p.resolve().relative_to(HERE.parent)): digest(p.read_bytes()) for p in files}
    start = {arm:audit(arm, []) for arm in "VH"}
    seen = history()
    rows = []
    for i, actor in enumerate("ABC"*12):
        arm = "VH"[i//18]
        j = i%18
        row = dict(slot=i+1, arm=arm, actor=actor, tick=j//3, previous=i-2 if j>=3 else None)
        if j < 3:
            data = offline.body(actor, [start[arm]["views"][0][j]], [])
            require(digest(data) not in seen, "duplicate")
            seen.add(digest(data))
            row.update(sha256=digest(data), bytes=len(data))
        rows.append(row)
    require(TOTAL == D("0.2893824") and BASE+TOTAL == D("6.09701816"), "risk")
    template = strict(data)
    del template["messages"]
    return dict(endpoint=ENDPOINT, files=freeze, template=template, task=offline.TASK, schedule=rows,
                prior_CNY=PRIOR, cap_CNY=str(TOTAL), slot_CNY=str(CAP),
                risk_CNY=str(BASE+TOTAL), limit_CNY="10", max_P=32000, max_bytes=24000,
                models=[MODEL, MODEL+"-2026-07-15"], active_ticks=6, horizon=13), start


def manifest_bytes(plan):
    return (json.dumps(plan, indent=2, ensure_ascii=False, allow_nan=False)+"\n").encode()


def verify():
    plan, start = build()
    require(MANIFEST.read_bytes() == manifest_bytes(plan), "manifest")
    subprocess.run(["node", str(HERE / "reach.cjs")], env={"PATH": os.environ["PATH"]},
                   capture_output=True, check=True, timeout=15)
    return plan, start


def sync(path):
    fd = os.open(path, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def keep(path, value):
    data = value if type(value) is bytes else wire(value).encode()
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(fd)
    sync(path.parent)
    require(path.read_bytes() == data, "readback")


def proxy_settings():
    proxies = {}
    for name in ("HTTPS_PROXY", "NO_PROXY", "https_proxy", "no_proxy"):
        if name in os.environ:
            proxies[name.lower()[:-6]] = os.environ[name].strip()
    proxy = urlsplit(proxies.get("https", ""))
    require(proxy.scheme in ("http", "https") and proxy.hostname and proxy.port != 0
            and not proxy.query and not proxy.fragment and proxy.path in ("", "/")
            and not url.proxy_bypass_environment("maas.qianwenaiapi.com", proxies), "proxy")
    return proxies


def credential():
    key = os.environ.get("DASHSCOPE_API_KEY", "")
    require(key and key.isascii() and key.isprintable() and not any(c.isspace() for c in key), "key")
    return key


def preflight(root, display=False):
    checks = dict(proxy=False, key_valid=False,
                  writable=False, locked=os.path.lexists(root))
    try:
        proxy_settings()
        require(not url.proxy_bypass("maas.qianwenaiapi.com"), "proxy")
        checks["proxy"] = True
        credential()
        checks["key_valid"] = True
    except ValueError:
        pass
    parent = root.parent
    try:
        require(parent.is_dir() and parent.stat().st_uid == os.getuid()
                and not parent.stat().st_mode & 0o022, "workspace")
        with tempfile.TemporaryDirectory(dir=parent, prefix=".opportunity-check-") as tmp:
            keep(Path(tmp) / "probe", b"ok")
        sync(parent)
        checks["writable"] = True
    except (OSError, ValueError):
        pass
    if display:
        print(wire(checks))
    require(checks["proxy"] and checks["key_valid"] and checks["writable"]
            and not checks["locked"], "preflight")


def transport(data, stage):
    require(not url.proxy_bypass("maas.qianwenaiapi.com"), "proxy")
    key = credential()
    req = url.Request(ENDPOINT, data=data, headers={"Content-Type":"application/json",
                                                  "Authorization":"Bearer "+key})
    opener = url.build_opener(url.ProxyHandler(proxy_settings()), NoRedirect())
    stage["attempt"] = True
    try:
        response = opener.open(req, timeout=100)
    except urllib.error.HTTPError as exc:
        response = exc
    with response:
        stage.update(http=response.code, response=True)
        raw = response.read(1000001)
        require(key.encode() not in raw, "reflection")
        return raw


def envelope(reply):
    require(reply.get("error") is None and type(reply["choices"]) is list, "reply")
    choice, = reply["choices"]
    require(not any(k in obj for obj in (reply,choice)
                    for k in ("text","content","tool_calls","function_call","refusal")), "mixed")
    m = choice["message"]
    require(choice["finish_reason"] == "tool_calls" and m["role"] == "assistant"
            and set(m) <= {"role","content","reasoning_content","refusal","tool_calls","function_call"}
            and m.get("content") in (None, "") and m.get("refusal") is None
            and m.get("function_call") is None and type(m["tool_calls"]) is list
            and (m.get("reasoning_content") is None or type(m["reasoning_content"]) is str),
            "message")
    call, = m["tool_calls"]
    require(set(call) in ({"id","type","function"}, {"id","type","function","index"})
            and type(call.get("index",0)) is int and call.get("index",0)==0
            and call["type"] == "function" and type(call["id"]) is str
            and 0 < len(call["id"]) <= 256 and call["id"].isprintable()
            and not any(c.isspace() for c in call["id"])
            and set(call["function"]) == {"name","arguments"}
            and type(call["function"]["arguments"]) is str, "call")


def receive(folder, data, send, spent, model):
    stage = dict(attempt=False, response=False, http=None)
    try:
        raw = send(data, stage)
        keep(folder / "raw.private", raw)
    finally:
        keep(folder / "stage", stage)
    require(len(raw)<=1000000, "size")
    reply = strict(raw.decode("utf8"))
    choices = reply.get("choices") if type(reply) is dict else None
    if type(choices) is list and len(choices)==1 and type(choices[0]) is dict:
        reason = choices[0].get("finish_reason")
        if reason in ("length","stop","tool_calls","content_filter"):
            keep(folder / "finish", reason)
    bill = usage(reply)
    keep(folder / "bill", bill)
    spent += D(bill["CNY"])
    require(stage["attempt"] and stage["response"] and stage["http"] == 200, "http")
    require(model in (None,bill["model"]) and 0 < bill["P"] <= 32000
            and 0 < bill["O"] <= 2048 and bill["R"] <= 256
            and D(bill["CNY"]) <= CAP and spent <= TOTAL, "usage")
    for field in ("reasoning_tokens","prompt_cache_hit_tokens","prompt_cache_miss_tokens"):
        require(type(reply["usage"].get(field,0)) is int, "usage type")
    keep(folder / "gates", True)
    envelope(reply)
    keep(folder / "envelope", True)
    action, msg = offline.decode(reply)
    wire(action).encode()
    keep(folder / "parsed.private", dict(action=action, history=msg))
    keep(folder / "legal", action["name"])
    return action, msg, spent, bill["model"]


def execute(plan, start, root, send):
    preflight(root)
    root.mkdir(mode=0o700)
    sync(root.parent)
    keep(root / "plan", plan)
    keep(root / "state0.private", start)
    seen = history()
    spent, model = D(0), None
    for index, arm in enumerate("VH"):
        offset = index*18
        rounds, messages = [], []
        state = start[arm]
        for tick in range(6):
            batch = []
            for j, row in enumerate(plan["schedule"][offset+3*tick:offset+3*tick+3]):
                data = offline.body(row["actor"], [v[j] for v in state["views"]], messages[j::3])
                chain = strict(data)["messages"]
                require(chain[0]["content"].split("\n",1)[0] ==
                        f"You are Creature {row['actor']}. {offline.TASK}", "namespace")
                if tick:
                    previous = root / str(row["previous"])
                    prior = (previous / "body.private").read_bytes()
                    require(digest(prior) == read(previous/"reserved")["sha256"] and
                            chain[:-2] == strict(prior)["messages"] and
                            chain[-2] == read(previous/"parsed.private")["history"] and
                            chain[-1]["tool_call_id"] == chain[-2]["tool_calls"][0]["id"], "history")
                sha = digest(data)
                require(sha not in seen and sha == row.get("sha256", sha), "request")
                seen.add(sha)
                batch.append((row, data, sha))
            cohort = []
            for row, data, sha in batch:
                require(spent+CAP <= TOTAL and BASE+spent+CAP < 10, "budget")
                folder = root / str(row["slot"])
                folder.mkdir(mode=0o700)
                sync(root)
                keep(folder / "body.private", data)
                keep(folder / "reserved", dict(slot=row["slot"], sha256=sha, bytes=len(data),
                     at=datetime.now(timezone.utc).isoformat(), cap_CNY=str(CAP), prior_CNY=str(spent)))
                action, msg, spent, model = receive(folder, data, send, spent, model)
                cohort.append(action)
                messages.append(msg)
            rounds.append(cohort)
            next_state = audit(arm, rounds)
            keep(root / f"{arm}-state{tick+1}.private", next_state)
            require(next_state["views"][:-1] == state["views"]
                    and next_state["frames"][:tick+1] == state["frames"], "prefix")
            state = next_state
            keep(root / f"{arm}-round{tick+1}", state["report"])
        checked = status(plan, root, "internal")
        require(checked["legal"] == offset+18 and D(checked["observed_CNY"]) == spent, "arm ledger")
    keep(root / "complete", True)


def read(path):
    return strict(path.read_bytes())


def status(plan, root, origin):
    if (root / "plan").exists():
        require(wire(read(root / "plan")) == wire(plan), "ledger plan")
    rows, spent, pending = [], D(0), D(0)
    seen, model = history(), None
    for spec in plan["schedule"]:
        folder = root / str(spec["slot"])
        row = {k:spec[k] for k in ("slot","arm","actor","tick","previous")}
        row["reserved"] = (folder / "reserved").exists()
        if row["reserved"]:
            data = (folder/"body.private").read_bytes()
            res = read(folder/"reserved")
            sha = digest(data)
            require(res["slot"] == spec["slot"] and res["bytes"] == len(data)
                    and res["prior_CNY"] == str(spent) and res["cap_CNY"] == str(CAP)
                    and res["sha256"] == sha == spec.get("sha256", sha)
                    and sha not in seen and pending == 0, "ledger reservation")
            seen.add(sha)
        if (folder / "stage").exists():
            row.update(read(folder / "stage"))
        if (folder / "finish").exists():
            row["finish"] = read(folder / "finish")
        if (folder / "bill").exists():
            bill = read(folder / "bill")
            row.update(bill)
            spent += D(bill["CNY"])
        elif row["reserved"]:
            pending += CAP
        for flag in ("gates","envelope","legal"):
            row[flag] = (folder / flag).exists() if row["reserved"] else None
        if row["legal"]:
            row["action"] = read(folder / "legal")
            reply = read(folder/"raw.private")
            envelope(reply)
            action, msg = offline.decode(reply)
            require(row["gates"] and row["envelope"] and row["http"] == 200 and row["attempt"]
                    and row["response"] and row["finish"] == "tool_calls"
                    and row["action"] == action["name"] and read(folder/"bill") == usage(reply)
                    and model in (None, row["model"])
                    and read(folder/"parsed.private") == dict(action=action,history=msg), "ledger receipt")
            model = row["model"]
        rows.append(row)
    worlds = {}
    for index, arm in enumerate("VH"):
        rounds = []
        for r in range(1,7):
            path = root / f"{arm}-round{r}"
            if not path.exists():
                break
            group = [root/str(index*18+3*(r-1)+j) for j in (1,2,3)]
            rounds.append([read(folder/"parsed.private")["action"] for folder in group])
            worlds[arm] = read(path)
        if rounds:
            rebuilt = audit(arm, rounds)
            messages = [[],[],[]]
            for k in range(3*len(rounds)):
                folder = root/str(index*18+k+1)
                j = k%3
                views = [v[j] for v in rebuilt["views"][:k//3+1]]
                require((folder/"body.private").read_bytes() == offline.body("ABC"[j],views,messages[j]),
                        "ledger history")
                messages[j].append(read(folder/"parsed.private")["history"])
            require(wire(rebuilt["report"]) == wire(worlds[arm]), "ledger replay")
            require(wire(rebuilt) == wire(read(root/f"{arm}-state{len(rounds)}.private")), "state replay")
    if (root/"complete").exists():
        require(all("end" in worlds[arm] for arm in "VH") and all(row["legal"] for row in rows),
                "incomplete ledger")
    n = sum(row["reserved"] for row in rows)
    legal = sum(row["legal"] is True for row in rows)
    attempts = sum(row.get("attempt") is True for row in rows)
    return dict(origin=origin, locked=os.path.lexists(root), complete=(root/"complete").exists(),
                slots=rows, legal=legal, recorded_attempts=attempts, reserved=n, legal_per_reserved=legal/n if n else None,
                prior_CNY=PRIOR, observed_CNY=str(spent), known_CNY=str(spent+D(PRIOR["known"])),
                unresolved_slot_caps_CNY=str(pending), worlds=worlds)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["verify","preflight","status","live-once"])
    command = parser.parse_args().command
    plan, start = verify()
    if command == "verify":
        print(wire(dict(manifest=digest(MANIFEST.read_bytes()), cap=plan["cap_CNY"],
                        risk=plan["risk_CNY"], locked=os.path.lexists(ROOT))))
    elif command == "preflight":
        preflight(ROOT, display=True)
    else:
        if command == "live-once":
            execute(plan, start, ROOT, transport)
        print(wire(status(plan, ROOT, "model" if ROOT.exists() else "unstarted")))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Check configuration and offline status. Never resend a reserved slot.")
