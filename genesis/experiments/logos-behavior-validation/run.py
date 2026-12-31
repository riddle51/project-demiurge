"""One-shot paired entry experiment. Original design, internal reuse documented in README."""
import argparse
import os
from pathlib import Path
import stat
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "logos-language-stage1-prep"))
import stage1 as s
from flash import D, require, strict, wire

OBS = HERE.parent / "logos-language-stage1-diagnostics-prep/observe_program.cjs"
MANIFEST = HERE / "MANIFEST.json"
ROOT = HERE.parents[3] / "private-logos-behavior-20261231"
PAIRS = [("T1", "py_fence"), ("T1", "js_json"), ("T2", "py_fence"),
         ("T3", "py_json"), ("T1", "js_fence")]
CUE = "Execution starts at the top level. No function is called automatically. If using an entry function, invoke it from the top level."
FIELDS = "execClean preemptedCount faultError procStatus returnValue oracleOk oraclePass oracleDetail repairFingerprint fullStateDigest replayMatch eventsSummary".split()
KEYS = "exec_clean preempted_count fault_error proc_status return_value oracle_ok oracle_pass oracle_detail repair_fingerprint full_state_digest replay_match events_summary".split()
CLASSES = """entry_not_invoked_no_action computed_then_ended_no_action explicit_wait_only
non_wait_call_observed preempted_no_tangible_call execution_fault parse_error""".split()


def build():
    old = strict(s.MANIFEST_PATH.read_bytes())["primary"]
    seen = {r["sha256"] for r in old["schedule"]}
    require(len(seen) == 24, "old schedule")
    tasks = {t["id"]: t for t in s.node_cmd(["dump-tasks"])}
    rows, bodies = [], []
    for i, (task, arm) in enumerate(PAIRS):
        for cue in (bool(i % 2), not bool(i % 2)):
            req = strict(s.build_request_body(tasks[task], arm))
            msg = req["messages"][0]
            msg["content"] = ("Independent Creature trial. Submit a standalone program for this single episode.\n\n"
                              + msg["content"] + ("\n\n" + CUE if cue else ""))
            raw = wire(req).encode()
            h = s.sha256_bytes(raw)
            require(h not in seen and len(raw) <= 24000, "body")
            seen.add(h)
            rows.append(dict(slot=len(rows)+1, task=task, arm=arm, cue=cue, sha256=h, bytes=len(raw)))
            bodies.append(raw)
    prior = D("0.28792780") + s.HISTORICAL + s.FLIGHT + D("0.0080384")
    cap = len(rows) * s.PER_CALL_CAP_CNY
    require(len(rows) == 10 and prior == D("5.78340300") and cap < 5 and prior+cap <= 10, "budget")
    files = (*s.FROZEN_FILES, s.MANIFEST_PATH, OBS, HERE / "run.py")
    hashes = {str(p.relative_to(HERE.parent)): s.sha256_bytes(s.canonical_file_bytes(p)) for p in files}
    return dict(wake=old["wake_config"], files=hashes, schedule=rows, prior_risk_CNY=str(prior),
                cap_CNY=str(cap), risk_CNY=str(prior+cap)), bodies


def sync(path):
    fd = os.open(path, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def keep(path, value):
    data = value if isinstance(value, bytes) else wire(value).encode()
    with path.open("xb") as f:
        f.write(data)
        f.flush()
        os.fsync(f)
    sync(path.parent)


def score(row, reply, folder):
    lang, mode = s.arm_parts(row["arm"])
    code, err = s.extract_code(reply, mode, {})
    if err is None:
        keep(folder / "source", code.encode())
    u = s.usage(reply)
    require(u["P"] <= 32000 and u["O"] <= 2048
            and D(u["CNY"]) <= s.PER_CALL_CAP_CNY, "usage")
    keep(folder / "usage", u)
    baseline = {}

    def evaluate(payload):
        baseline.update(s.node_cmd(["eval"], wire(payload)))
        keep(folder / "baseline", baseline)
        return baseline

    result = s.classify_response(row["task"], lang, mode, reply, {}, evaluate)
    keep(folder / "score", result)
    public = dict(slot=row["slot"], P=u["P"], H=u["H"], O=u["O"], R=u["R"],
                  envelope=err is None, outcome=result["outcome"])
    if err is None:
        proc = subprocess.run(["node", str(OBS), "--task", row["task"], "--lang", lang,
                               "--source-file", str(folder / "source")],
                              env=s.scrubbed_env(), capture_output=True, timeout=20, check=True)
        keep(folder / "observation", proc.stdout)
        obs = strict(proc.stdout)
        for k in ("logosParseOk", "parseError", "stdJsSyntaxOk", "stdJsSyntaxError"):
            require(obs[k] == baseline[k], "syntax parity")
        action = obs["diagnosis"]["action_class"]
        require(action in CLASSES, "diagnosis")
        public.update(parsed=baseline["logosParseOk"], action=action)
        e = obs["execution_evidence"]
        if baseline["logosParseOk"]:
            require(all(baseline[a] == e[b] for a, b in zip(FIELDS, KEYS)), "world parity")
            public.update(goal=baseline["oraclePass"], entries=len(e["function_entries"]),
                          static_calls=obs["source_evidence"]["static_tangible_call_count"],
                          non_wait=e["non_wait_intents"], explicit_wait=e["explicit_wait_intents"],
                          world_non_wait=e["non_wait_world_events"])
    require(err != "refusal" and result["outcome"] != "replay_anomaly", "halt")
    return public


OLD_RUNNER = "61e448a6d9915b2cacc2897d837e4e81259fde9b9ec64031ef356546edeaf7f0"
FIRST_RESERVATION = "06b1263d1cd6344641a024ab001c1f059936d27ea83923b28d2b9c2fc356a677"
LOCK = "slots-2-10.once"


def original(plan):
    files = plan["files"].copy()
    files["logos-behavior-validation/run.py"] = OLD_RUNNER
    return dict(plan, files=files)


def check_ledger(plan, fresh):
    first = ROOT / plan["schedule"][0]["sha256"]
    reserved = first / "reserved"
    for path, mode in [(ROOT, stat.S_IFDIR | 0o700), (first, stat.S_IFDIR | 0o700),
                       (ROOT / "plan", stat.S_IFREG | 0o600), (reserved, stat.S_IFREG | 0o600)]:
        st = path.lstat()
        require(st.st_uid == os.getuid() and st.st_mode == mode, "private")
    require((ROOT / "plan").read_bytes() == wire(original(plan)).encode(), "original plan")
    require(set(first.iterdir()) == {reserved}, "first slot changed")
    require(s.sha256_bytes(reserved.read_bytes()) == FIRST_RESERVATION, "reservation")
    if fresh:
        require(set(ROOT.iterdir()) == {first, ROOT / "plan"}, "already attempted")
    require(s.PER_CALL_CAP_CNY * 10 == D(plan["cap_CNY"]) == D("0.0803840"), "cap")


def run(plan, bodies):
    check_ledger(plan, True)
    key = os.environ.get("DASHSCOPE_API_KEY", "").strip()
    require(key and not any(c.isspace() for c in key), "credential")
    require(s.url.getproxies().get("https") and not s.url.proxy_bypass("maas.qianwenaiapi.com"), "proxy")
    keep(ROOT / LOCK, dict(time=s.utc_now(), inherited_slot=1, reserved_CNY="0.0080384",
                           remaining_cap_CNY="0.0723456", manifest=s.sha256_bytes(s.canonical_file_bytes(MANIFEST))))
    model = None
    for row, body in zip(plan["schedule"][1:], bodies[1:], strict=True):
        require(2 <= row["slot"] <= 10, "slot")
        require(s.sha256_bytes(body) == row["sha256"], "request")
        folder = ROOT / row["sha256"]
        folder.mkdir(mode=0o700)
        sync(ROOT)
        keep(folder / "reserved", dict(time=s.utc_now(), cap=str(s.PER_CALL_CAP_CNY)))
        stage = {}
        try:
            reply = s.transport(body, stage)
            require(key not in wire(reply), "credential reflection")
            keep(folder / "reply", reply)
        finally:
            keep(folder / "stage", stage)
        require(stage.get("http") == 200 and stage.get("transport") == "response", "http")
        require(model is None or model == reply["model"], "model")
        model = reply["model"]
        public = score(row, reply, folder)
        keep(folder / "summary", public)
        print(wire(public), flush=True)


def status(plan):
    check_ledger(plan, False)
    print(wire(dict(slot=1, incomplete=True, receipt=False, reserved_CNY="0.0080384",
                    gate_used=(ROOT / LOCK).exists())))
    for row in plan["schedule"][1:]:
        folder = ROOT / row["sha256"]
        if not folder.exists():
            break
        if not (folder / "summary").exists():
            print(wire(dict(slot=row["slot"], incomplete=True, receipt=(folder / "reply").exists())))
            break
        # Reconstruct only trusted scalar statistics. Never echo private JSON.
        summary = strict((folder / "summary").read_bytes())
        out = {k: summary[k] for k in "slot P H O R envelope parsed goal entries static_calls non_wait explicit_wait world_non_wait".split()
               if type(summary.get(k)) in (bool, int)}
        for k, options in [("action", CLASSES), ("outcome", "pass envelope_fail syntax_error subset_gap runtime_fault fuel_preempted logic_fail".split())]:
            if summary.get(k) in options:
                out[k] = summary[k]
        print(wire(out))


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["verify", "status", "continue-live"])
    args = parser.parse_args()
    plan, bodies = build()
    require(strict(MANIFEST.read_bytes()) == plan, "manifest")
    if args.command == "verify":
        check_ledger(plan, True)
        print(wire(dict(remaining=9, remaining_cap="0.0723456", cap=plan["cap_CNY"], risk=plan["risk_CNY"],
                        manifest=s.sha256_bytes(s.canonical_file_bytes(MANIFEST)))))
    elif args.command == "status":
        status(plan)
    else:
        run(plan, bodies)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Stopped. Check offline status. Never restart or resend.")
