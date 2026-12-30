"""Stage 1 offline prep & single-operator runner for LOGOS syntax/transport comparison.

No network traffic occurs on import, `plan`, `freeze`, `init`, `status`, or `export`.
Live traffic requires explicit `next --live`, `DASHSCOPE_API_KEY`, HTTPS proxy without bypass,
and matching frozen MANIFEST.json.

Provenance (per AGENTS.md):
- Reuses genesis/experiments/flash.py (MODEL, ENDPOINT, HISTORICAL, FLIGHT, request, tool, usage, transport)
- Reuses genesis/experiments/g6/diagnostics.py (checked)
- Adapted from genesis/experiments/g20/runner.py & g15/batch.py (atomic persistence, reservation before send, zero-retry gates)
"""
import argparse
import ast
from datetime import datetime, timezone
import hashlib
from math import comb
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

try:
    import fcntl
except ImportError:  # Windows portable lock fallback
    fcntl = None

HERE = Path(__file__).resolve().parent
EXPERIMENTS = HERE.parent
sys.path.insert(0, str(EXPERIMENTS))
from flash import (  # noqa: E402
    D,
    ENDPOINT,
    FLIGHT,
    HISTORICAL,
    MODEL,
    require,
    request,
    strict,
    tool,
    transport,
    url,
    usage,
    wire,
)
from g6.diagnostics import checked  # noqa: E402

STUDY = "LOGOS-STAGE1"
PRIOR = D("0.28329180")  # Confirmed cumulative Flash estimate through G20/G21 (g20/RESULT.md)
TEMPERATURE = 0
SEED = 42
THINKING_BUDGET = 256
MAX_COMPLETION_TOKENS = 2048
MAX_REQUEST_BYTES = 24000
PER_CALL_CAP_CNY = (D(32000) * D("0.20") + D(MAX_COMPLETION_TOKENS) * D("0.80")) / D(1000000)

MANIFEST_PATH = HERE / "MANIFEST.json"
EVAL_SCRIPT = HERE / "eval_world.cjs"
DEFAULT_RUN_DIR = Path("genesis-logos-stage1-01")

PROFILES = {
    "s1_2x2": ("py_fence", "js_fence", "py_json", "js_json"),
    "s1_core_json": ("py_json", "js_json"),
    "s1_core_fence": ("py_fence", "js_fence"),
}

RUN_TOOL = tool(
    "run",
    {"code": "string"},
    "Submit one bounded LOGOS program to execute on your body across the task horizon.",
)

FROZEN_FILES = (
    EXPERIMENTS / "creature-bootstrap-repair" / "sim.cjs",
    EXPERIMENTS / "creature-logos-integration-audit" / "adapter.cjs",
    EXPERIMENTS / "logos-creature-boundary" / "vm.cjs",
    EXPERIMENTS / "logos-creature-boundary" / "parse_py.cjs",
    EXPERIMENTS / "logos-creature-boundary" / "parse_js.cjs",
    EXPERIMENTS / "flash.py",
    EXPERIMENTS / "g6" / "diagnostics.py",
    EVAL_SCRIPT,
    Path(__file__).resolve(),
)

API_CARD = """You control one Creature body ("A") in a discrete-tick grid world.
Your program runs once starting at tick 0 (fuel=512 ops/tick); after it returns or finishes, your body waits for any remaining ticks.

Body & world capability API (direct-style: tangible calls automatically suspend 1 tick and return the settled receipt):
- self.sense() -> returns a frozen local snapshot (0 ticks):
  {tick, self: {x, z, E, C, S, alive, bagUsed, bagLimit, items: [{ref, kind, edible}], last}, tiles: [{dx, dz, terrain, walkable}], nearby: [{ref, kind, dx, dz, dist, resource?, edible?, count?, takeable?}]}
  Note: coordinates are relative to your spawn (0, 0). terrain "w" is impassable water. You may only reference visible/held opaque local refs (e.g., o or o.ref).
- self.move(dir) -> 1 tick (1 E slice + 1 E on success); dir is "north" | "south" | "east" | "west" or [dx, dz]
- self.take(target) -> 1 tick (1 E slice); acquires 1 unit from an adjacent bush (count > 0) or picks up an adjacent ground item. target is a handle object (with .ref) or its local ref string.
- self.eat(item) -> 1 tick (1 E slice); eats a held edible item (handle object or local ref string).
- self.wait() -> 1 tick (0 E).
Guaranteed receipt fields: {ok, op, tick, ref?, kind?, reason?}. Do not rely on `edible` inside a take() receipt; inspect self.sense().self.items if needed."""

SYNTAX_CARDS = {
    "py": """Language: restricted Python-like syntax (4-space indentation, no tabs):
- Allowed: def name(params): (top-level only), if/elif/else, while, for x in expr:, break, continue, return [expr], pass, =, +=, -=, *=, %=, lists [...], dicts {...}, attr/index, and/or/not, in/not in, == != < <= > >=, + - * // / %, unary -, True/False/None.
- Builtins: len, abs, min, max, range, str, int; guest list .append(x) and dict .get(k, d).
- Unsupported: `is None` / `is not None` (use `== None` / `!= None`), nested def, imports, classes, lambdas, comprehensions, f-strings, slices, try/except, tuple unpacking, `enumerate`, `.items()`, `.startswith()`.""",
    "js": """Language: restricted JavaScript-like syntax (braced blocks `{ ... }`):
- Allowed: function name(params) { ... } (top-level only), let/const, if/else if/else, while, for (let x of expr) { ... }, break, continue, return [expr], =, +=, -=, *=, %=, ++/--, arrays [...], objects {...}, attr/index, &&/||/!, === !== == != < <= > >=, + - * / %, unary -, true/false/null.
- Builtins: len, abs, min, max, range, str, int; array/string `.length`, guest array `.append(x)`, object `.get(k, d)`.
- Unsupported: C-style `for (let i = 0; ...)`, `Math.*`, `undefined`, arrow functions, nested function, imports, classes, switch, ternary `?:`, try/catch, `.push()`, `.pop()`, `.includes()`, `.find()`, `.filter()`, `.map()`.""",
}

TRANSPORT_RULES = {
    "fence": {
        "py": "Output format: respond with exactly one fenced ```python code block containing your program and nothing else (no prose before or after the fence).",
        "js": "Output format: respond with exactly one fenced ```javascript code block containing your program and nothing else (no prose before or after the fence).",
    },
    "json_tool": {
        "py": "Output format: call the `run` tool exactly once with your program in the `code` string argument. Include no assistant prose outside the tool call.",
        "js": "Output format: call the `run` tool exactly once with your program in the `code` string argument. Include no assistant prose outside the tool call.",
    },
}

MODEL_ENVELOPE_CODES = frozenset(
    {
        "mixed_content",
        "call_count",
        "unoffered_tool",
        "argument_encoding",
        "argument_json",
        "argument_object",
        "argument_keys",
        "argument_types",
        "call_type",
        "call_id",
        "function",
    }
)

FENCE_RE = re.compile(
    r"\A[ \t\r\n]*```(?:python|py|javascript|js)?[ \t]*\r?\n(.*?)\r?\n[ \t]*```[ \t\r\n]*\Z",
    re.DOTALL | re.IGNORECASE,
)

KNOWN_STOP_REASONS = frozenset({"http_status", "usage_gate", "replay_anomaly", "refusal"})


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical_file_bytes(path: Path) -> bytes:
    """Normalize CRLF -> LF so file hashes match across Windows and POSIX checkouts."""
    return path.read_bytes().replace(b"\r\n", b"\n")


def scrubbed_env() -> dict:
    env = {"PATH": os.environ.get("PATH", "")}
    if "SYSTEMROOT" in os.environ:
        env["SYSTEMROOT"] = os.environ["SYSTEMROOT"]
    return env


def node_cmd(args: list[str], stdin_text: str | None = None) -> dict:
    proc = subprocess.run(
        ["node", str(EVAL_SCRIPT), *args],
        env=scrubbed_env(),
        input=stdin_text,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
        timeout=20,
    )
    return strict(proc.stdout)


def arm_parts(arm: str) -> tuple[str, str]:
    lang, transport_mode = arm.split("_", 1)
    require(lang in ("py", "js") and transport_mode in ("fence", "json"), f"bad arm {arm}")
    return lang, ("json_tool" if transport_mode == "json" else "fence")


def build_prompt(task: dict, arm: str) -> str:
    lang, transport_mode = arm_parts(arm)
    parts = [
        API_CARD,
        SYNTAX_CARDS[lang],
        TRANSPORT_RULES[transport_mode][lang],
        f"Task ({task['id']}, horizon={task['horizon']} ticks): {task['promptTask']}",
        f"Initial self.sense() snapshot at tick 0:\n{wire(task['initialView'])}",
    ]
    return "\n\n".join(parts)


def build_request_body(task: dict, arm: str) -> bytes:
    _, transport_mode = arm_parts(arm)
    prompt = build_prompt(task, arm)
    body = request("write", [{"role": "user", "content": prompt}])
    if transport_mode == "json_tool":
        body["tools"] = [RUN_TOOL]
    else:
        for key in ("tools", "tool_choice", "parallel_tool_calls"):
            body.pop(key, None)
    # Lock exact historical write/Wake params (zero budget grid).
    require(body["model"] == MODEL, "model")
    require(body["temperature"] == TEMPERATURE and body["seed"] == SEED, "sampling")
    require(body["max_completion_tokens"] == MAX_COMPLETION_TOKENS, "max_tokens")
    require(body["thinking_budget"] == THINKING_BUDGET, "thinking_budget")
    require(body["enable_thinking"] is True and body["preserve_thinking"] is False, "thinking_flags")
    raw = wire(body).encode("utf-8")
    require(len(raw) <= MAX_REQUEST_BYTES, f"request too large: {len(raw)}")
    return raw


def build_schedule(tasks: list[dict], profile: str) -> list[dict]:
    arms = PROFILES[profile]
    schedule = []
    slot = 0
    for ti, task in enumerate(tasks):
        shift = ti % len(arms)
        ordered = arms[shift:] + arms[:shift]
        for arm in ordered:
            slot += 1
            raw = build_request_body(task, arm)
            lang, transport_mode = arm_parts(arm)
            schedule.append(
                {
                    "slot": slot,
                    "task_id": task["id"],
                    "task_name": task["name"],
                    "arm": arm,
                    "lang": lang,
                    "transport": transport_mode,
                    "bytes": len(raw),
                    "sha256": sha256_bytes(raw),
                    "body": raw,
                }
            )
    return schedule


def budget_summary(n_slots: int) -> dict:
    cap = D(n_slots) * PER_CALL_CAP_CNY
    risk = PRIOR + HISTORICAL + FLIGHT + cap
    require(cap < D(5) and risk < D(10), "budget gate exceeded")
    return {
        "slots": n_slots,
        "per_call_cap_CNY": str(PER_CALL_CAP_CNY),
        "cap_CNY": str(cap),
        "prior_CNY": str(PRIOR),
        "historical_reserve_CNY": str(HISTORICAL),
        "flight_reserve_CNY": str(FLIGHT),
        "risk_covered_CNY": str(risk),
    }


def preflight(profile: str = "s1_2x2") -> tuple[dict, list[dict]]:
    require(profile in PROFILES, f"unknown profile {profile}")
    tasks = node_cmd(["dump-tasks"])
    require(len(tasks) == 6, "expected 6 frozen tasks")
    for task in tasks:
        wc = task["witnessChecks"]
        require(wc["pyPass"] and wc["jsPass"] and wc["pyReplayMatch"] and wc["jsReplayMatch"], f"witness failed: {task['id']}")

    schedule = build_schedule(tasks, profile)
    require(len({item["sha256"] for item in schedule}) == len(schedule), "duplicate request payload")
    # Ensure no task prompt contains accidental witness code hashes or multi-line solutions.
    for task in tasks:
        for arm in PROFILES[profile]:
            p = build_prompt(task, arm)
            require("witnessPy" not in p and "witnessJs" not in p, "witness key leaked")
            require("step_toward(" not in p and "open_at(" not in p, "T4 witness leaked")

    plan = {
        "study": STUDY,
        "profile": profile,
        "arms": list(PROFILES[profile]),
        "wake_config": {
            "model": MODEL,
            "endpoint": ENDPOINT,
            "temperature": TEMPERATURE,
            "seed": SEED,
            "stream": False,
            "max_completion_tokens": MAX_COMPLETION_TOKENS,
            "enable_thinking": True,
            "preserve_thinking": False,
            "thinking_budget": THINKING_BUDGET,
            "max_request_bytes": MAX_REQUEST_BYTES,
            "fuel": 512,
        },
        "budget": budget_summary(len(schedule)),
        "frozen_files": {
            str(p.relative_to(EXPERIMENTS.parent.parent)).replace("\\", "/"): sha256_bytes(canonical_file_bytes(p))
            for p in FROZEN_FILES
        },
        "tasks": [
            {
                "id": t["id"],
                "name": t["name"],
                "horizon": t["horizon"],
                "initialRepairFingerprint": t["initialRepairFingerprint"],
                "initialFullStateDigest": t["initialFullStateDigest"],
                "witnessChecks": t["witnessChecks"],
                "witnessDigests": t["witnessDigests"],
            }
            for t in tasks
        ],
        "schedule": [
            {k: v for k, v in item.items() if k != "body"}
            for item in schedule
        ],
    }
    return plan, schedule


def build_manifest() -> dict:
    primary_plan, _ = preflight("s1_2x2")
    fallbacks = {}
    for prof in ("s1_core_json", "s1_core_fence"):
        fb_plan, _ = preflight(prof)
        fallbacks[prof] = {
            "arms": fb_plan["arms"],
            "budget": fb_plan["budget"],
            "schedule": fb_plan["schedule"],
        }
    return {
        "study": STUDY,
        "primary_profile": "s1_2x2",
        "primary": primary_plan,
        "fallbacks": fallbacks,
    }


def verify_committed_manifest(profile: str, manifest_path: Path = MANIFEST_PATH) -> tuple[dict, list[dict], str]:
    """Verify live frozen files, tasks, schedules, and budgets match committed MANIFEST.json."""
    require(manifest_path.is_file(), "missing_manifest")
    manifest_bytes = canonical_file_bytes(manifest_path)
    saved_manifest = strict(manifest_bytes)
    manifest_sha256 = sha256_bytes(manifest_bytes)
    fresh_manifest = build_manifest()
    require(saved_manifest == fresh_manifest, "manifest_mismatch")
    fresh_plan, fresh_schedule = preflight(profile)
    return fresh_plan, fresh_schedule, manifest_sha256


def extract_code(reply: dict, transport_mode: str, row: dict) -> tuple[str | None, str | None]:
    """Strict zero-retry response extractor. Never strips outer prose or unescapes literal \\n."""
    choices = reply.get("choices") if isinstance(reply, dict) else None
    if not isinstance(choices, list) or len(choices) != 1 or not isinstance(choices[0], dict):
        row["code"] = "choices"
        return None, "choices"
    choice = choices[0]
    msg = choice.get("message")
    finish = choice.get("finish_reason")
    if not isinstance(msg, dict) or msg.get("role") != "assistant":
        row["code"] = "message_role"
        return None, "message_role"
    if msg.get("refusal"):
        row["code"] = "refusal"
        return None, "refusal"
    if finish == "length":
        row["code"] = "truncated_length"
        return None, "truncated_length"

    if transport_mode == "json_tool":
        try:
            name, args, _ = checked(reply, "write", [RUN_TOOL], row)
        except ValueError:
            code = row.get("code", "unknown")
            if code in MODEL_ENVELOPE_CODES:
                return None, code
            raise ValueError(f"unexpected_envelope:{code}") from None
        if name != "run":
            row["code"] = "unoffered_tool"
            return None, "unoffered_tool"
        row["protocol"] = True
        return args["code"], None

    # fence mode
    row["protocol"] = False
    row["finish"] = finish
    if finish != "stop":
        row["code"] = "finish"
        return None, "finish"
    if msg.get("tool_calls"):
        row["code"] = "unexpected_tool_call"
        return None, "unexpected_tool_call"
    content = msg.get("content")
    if not isinstance(content, str) or not content.strip():
        row["code"] = "fence_missing"
        return None, "fence_missing"
    row["has_literal_backslash_n"] = "\\n" in content
    fence_ticks = len(re.findall(r"```", content))
    if fence_ticks == 0:
        row["code"] = "fence_missing"
        return None, "fence_missing"
    if fence_ticks == 1:
        row["code"] = "fence_unclosed"
        return None, "fence_unclosed"
    if fence_ticks > 2:
        row["code"] = "fence_multi"
        return None, "fence_multi"
    m = FENCE_RE.match(content)
    if not m:
        row["code"] = "fence_prose"
        return None, "fence_prose"
    code = m.group(1)
    if not code.strip():
        row["code"] = "fence_empty"
        return None, "fence_empty"
    row["protocol"] = True
    return code, None


def check_std_py_syntax(code: str) -> tuple[bool, str | None]:
    try:
        ast.parse(code)
        return True, None
    except (SyntaxError, ValueError, RecursionError) as err:
        return False, f"{type(err).__name__}: {err}"


def classify_response(task_id: str, lang: str, transport_mode: str, reply: dict, row: dict, evaluator=None) -> dict:
    code, env_err = extract_code(reply, transport_mode, row)
    if env_err is not None:
        return {
            "outcome": "envelope_fail",
            "reason": env_err,
            "has_literal_backslash_n": row.get("has_literal_backslash_n", False),
            "has_markdown_fence": False,
        }
    has_lit_nl = "\\n" in code
    has_fence = "```" in code
    row["has_literal_backslash_n"] = has_lit_nl
    row["has_markdown_fence"] = has_fence

    std_py_ok, std_py_err = check_std_py_syntax(code) if lang == "py" else (None, None)
    ev_fn = evaluator or (lambda payload: node_cmd(["eval"], wire(payload)))
    ev = ev_fn({"taskId": task_id, "lang": lang, "code": code})

    std_ok = std_py_ok if lang == "py" else ev.get("stdJsSyntaxOk")
    oracle_ok = ev.get("oracleOk", ev.get("oraclePass"))
    if not ev["logosParseOk"]:
        outcome = "subset_gap" if std_ok else "syntax_error"
    elif ev.get("replayMatch") is not True:
        outcome = "replay_anomaly"
    elif ev.get("faultError") is not None:
        outcome = "subset_gap" if ev.get("stdlibGap") else "runtime_fault"
    elif ev.get("preemptedCount", 0) > 0:
        outcome = "fuel_preempted"
    elif oracle_ok:
        outcome = "pass"
    else:
        outcome = "logic_fail"

    return {
        "outcome": outcome,
        "reason": ev.get("parseError") or ev.get("faultError") or ("replay_mismatch" if outcome == "replay_anomaly" else None),
        "has_literal_backslash_n": has_lit_nl,
        "has_markdown_fence": has_fence,
        "std_syntax_ok": std_ok,
        "std_syntax_error": std_py_err if lang == "py" else ev.get("stdJsSyntaxError"),
        "logos_parse_ok": ev["logosParseOk"],
        "exec_clean": ev["execClean"],
        "preempted_count": ev["preemptedCount"],
        "stdlib_gap": ev.get("stdlibGap", False),
        "oracle_ok": oracle_ok,
        "oracle_pass": ev["oraclePass"],
        "oracle_detail": ev["oracleDetail"],
        "repair_fingerprint": ev["repairFingerprint"],
        "full_state_digest": ev["fullStateDigest"],
        "replay_match": ev["replayMatch"],
        "events_summary": ev["eventsSummary"],
    }


def exact_mcnemar_p(b: int, c: int) -> float:
    n = b + c
    if n == 0:
        return 1.0
    k = min(b, c)
    tail = sum(comb(n, i) for i in range(0, k + 1)) / (2 ** n)
    return min(1.0, 2.0 * tail)


def paired_contrast(results: list[dict], arm_a: str, arm_b: str) -> dict:
    by_task_a = {r["task_id"]: r["outcome"] == "pass" for r in results if r["arm"] == arm_a}
    by_task_b = {r["task_id"]: r["outcome"] == "pass" for r in results if r["arm"] == arm_b}
    shared = sorted(set(by_task_a) & set(by_task_b))
    both = sum(1 for t in shared if by_task_a[t] and by_task_b[t])
    a_only = sum(1 for t in shared if by_task_a[t] and not by_task_b[t])
    b_only = sum(1 for t in shared if not by_task_a[t] and by_task_b[t])
    neither = sum(1 for t in shared if not by_task_a[t] and not by_task_b[t])
    return {
        "arm_a": arm_a,
        "arm_b": arm_b,
        "n_pairs": len(shared),
        "both_pass": both,
        "a_only": a_only,
        "b_only": b_only,
        "neither": neither,
        "exact_mcnemar_p": round(exact_mcnemar_p(a_only, b_only), 6),
    }


def summarize_results(profile: str, results: list[dict]) -> dict:
    arms = list(PROFILES[profile])
    per_arm = {}
    for arm in arms:
        rows = [r for r in results if r["arm"] == arm]
        outcomes = {}
        for r in rows:
            outcomes[r["outcome"]] = outcomes.get(r["outcome"], 0) + 1
        per_arm[arm] = {
            "n": len(rows),
            "pass": outcomes.get("pass", 0),
            "outcomes": outcomes,
            "literal_backslash_n": sum(1 for r in rows if r.get("has_literal_backslash_n")),
        }
    contrasts = []
    pairs = [
        ("py_fence", "js_fence"),
        ("py_json", "js_json"),
        ("py_fence", "py_json"),
        ("js_fence", "js_json"),
    ]
    for a, b in pairs:
        if a in arms and b in arms:
            contrasts.append(paired_contrast(results, a, b))
    return {"per_arm": per_arm, "contrasts": contrasts}


def save_state(run_dir: Path, state: dict) -> None:
    fd, tmp_path = tempfile.mkstemp(dir=run_dir, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(wire(state).encode("utf-8"))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, run_dir / "state.json")
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise
    if os.name == "posix":
        dfd = os.open(run_dir, os.O_RDONLY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)


class OperatorLock:
    def __init__(self, lock_path: Path):
        self.lock_path = lock_path
        self._fp = None
        self._excl_fd = None

    def __enter__(self):
        if fcntl is not None:
            self._fp = self.lock_path.open("a")
            fcntl.flock(self._fp, fcntl.LOCK_EX | fcntl.LOCK_NB)
        else:
            self._excl_fd = os.open(str(self.lock_path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        return self

    def __exit__(self, *_):
        if self._fp is not None:
            fcntl.flock(self._fp, fcntl.LOCK_UN)
            self._fp.close()
        elif self._excl_fd is not None:
            os.close(self._excl_fd)
            try:
                self.lock_path.unlink()
            except FileNotFoundError:
                pass


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def initial_state(profile: str, manifest_path: Path = MANIFEST_PATH) -> dict:
    plan, _, manifest_sha256 = verify_committed_manifest(profile, manifest_path=manifest_path)
    return {
        "plan": plan,
        "plan_sha256": sha256_bytes(wire(plan).encode("utf-8")),
        "manifest_sha256": manifest_sha256,
        "phase": "ready",
        "next_index": 0,
        "spent_CNY": "0",
        "pending_slot": None,
        "pending_reserved_CNY": "0",
        "model": None,
        "results": [],
        "journal": [],
    }


def run_batch(
    state: dict,
    schedule: list[dict] | None,
    save_fn,
    send_fn,
    one: bool = False,
    evaluator=None,
    manifest_path: Path = MANIFEST_PATH,
) -> dict:
    fresh_plan, fresh_schedule, manifest_sha256 = verify_committed_manifest(
        state["plan"]["profile"], manifest_path=manifest_path
    )
    require(state["plan"] == fresh_plan, "stale_plan")
    require(state["plan_sha256"] == sha256_bytes(wire(fresh_plan).encode("utf-8")), "plan_digest_mismatch")
    require(state.get("manifest_sha256") == manifest_sha256, "manifest_digest_mismatch")
    require(state.get("pending_slot") is None, "pending_slot_unresolved")
    if schedule is not None:
        require(len(schedule) == len(fresh_schedule), "schedule_tampered")
        for a, b in zip(schedule, fresh_schedule):
            require(
                all(a.get(k) == b.get(k) for k in ("slot", "task_id", "arm", "sha256", "body")),
                "schedule_tampered",
            )
    require(state["phase"] == "ready", f"not_ready:{state['phase']}")
    cap = D(state["plan"]["budget"]["cap_CNY"])
    start_idx = state["next_index"]

    while state["next_index"] < len(fresh_schedule):
        if one and state["next_index"] > start_idx:
            return status_info(state)
        item = fresh_schedule[state["next_index"]]
        slot = item["slot"]
        raw = item["body"]
        effective_reserved = D(state["spent_CNY"]) + D(state.get("pending_reserved_CNY", "0"))
        require(sha256_bytes(raw) == item["sha256"], "schedule_sha_mismatch")
        require(len(raw) <= MAX_REQUEST_BYTES and effective_reserved < cap, "budget_gate")

        row = {
            "slot": slot,
            "task_id": item["task_id"],
            "arm": item["arm"],
            "lang": item["lang"],
            "transport_mode": item["transport"],
            "bytes": item["bytes"],
            "sha256": item["sha256"],
            "transport": "reserved",
            "billing_status": "reserved",
            "protocol": None,
            "thinking_budget": THINKING_BUDGET,
        }
        state["phase"] = "flash_reserved"
        state["journal"].append({"utc": utc_now(), "kind": "flash_reserved", **row})
        save_fn(state)

        usage_billed = False
        try:
            reply = send_fn(raw, row)
            require(row.get("http") == 200 and row.get("transport") == "response", "http_status")
            bill = usage(reply)
            usage_billed = True
            row.update(bill)
            row["billing_status"] = "billed"
            state["spent_CNY"] = str(D(state["spent_CNY"]) + D(bill["CNY"]))
            new_effective = D(state["spent_CNY"]) + D(state.get("pending_reserved_CNY", "0"))
            require(
                state["model"] in (None, bill["model"])
                and bill["P"] <= 32000
                and bill["O"] <= MAX_COMPLETION_TOKENS
                and new_effective <= cap,
                "usage_gate",
            )
            state["model"] = bill["model"]
            classified = classify_response(
                item["task_id"], item["lang"], item["transport"], reply, row, evaluator=evaluator
            )
            if classified["outcome"] == "replay_anomaly":
                raise ValueError("replay_anomaly")
            if classified["outcome"] == "envelope_fail" and classified["reason"] == "refusal":
                raise ValueError("refusal")
        except Exception as exc:
            if usage_billed:
                billing_status = "billed"
            elif row.get("transport") in ("possibly_sent", "response") or row.get("http") is not None:
                billing_status = "uncertain_pending"
                state["pending_reserved_CNY"] = str(D(state.get("pending_reserved_CNY", "0")) + PER_CALL_CAP_CNY)
                state["pending_slot"] = {
                    "slot": slot,
                    "task_id": item["task_id"],
                    "arm": item["arm"],
                    "sha256": item["sha256"],
                    "transport": row.get("transport"),
                    "http": row.get("http"),
                    "billing_status": "uncertain_pending",
                    "reserved_cap_CNY": str(PER_CALL_CAP_CNY),
                    "stop_error": type(exc).__name__,
                }
            else:
                billing_status = "not_sent_to_origin"
            row["billing_status"] = billing_status
            stop_reason = (
                str(exc)
                if isinstance(exc, ValueError)
                and (str(exc) in KNOWN_STOP_REASONS or str(exc).startswith("unexpected_envelope:"))
                else type(exc).__name__
            )
            state["phase"] = "stopped"
            state["journal"].append(
                {
                    "utc": utc_now(),
                    "kind": "stopped",
                    "error": type(exc).__name__,
                    "stop_reason": stop_reason,
                    **row,
                }
            )
            save_fn(state)
            return status_info(state)

        result = {
            "slot": slot,
            "task_id": item["task_id"],
            "arm": item["arm"],
            "lang": item["lang"],
            "transport": item["transport"],
            "sha256": item["sha256"],
            "http": row["http"],
            "model": row["model"],
            "billing_status": "billed",
            "P": row["P"],
            "H": row["H"],
            "O": row["O"],
            "R": row["R"],
            "T": row["T"],
            "CNY": row["CNY"],
            **classified,
        }
        state["results"].append(result)
        state["next_index"] += 1
        state["phase"] = "done" if state["next_index"] >= len(fresh_schedule) else "ready"
        state["journal"].append({"utc": utc_now(), "kind": "flash_response", **row, "outcome": classified["outcome"]})
        save_fn(state)

    return status_info(state)


def status_info(state: dict) -> dict:
    pending_reserved = D(state.get("pending_reserved_CNY", "0"))
    return {
        "study": STUDY,
        "profile": state["plan"]["profile"],
        "phase": state["phase"],
        "completed_slots": state["next_index"],
        "total_slots": len(state["plan"]["schedule"]),
        "spent_CNY": state["spent_CNY"],
        "pending_reserved_CNY": str(pending_reserved),
        "effective_reserved_CNY": str(D(state["spent_CNY"]) + pending_reserved),
        "cumulative_CNY": str(PRIOR + D(state["spent_CNY"])),
        "cap_CNY": state["plan"]["budget"]["cap_CNY"],
        "pending_slot": state.get("pending_slot"),
        "manifest_sha256": state.get("manifest_sha256"),
        "model": state["model"],
    }


def export_audit(state: dict) -> dict:
    return {
        "plan": state["plan"],
        "plan_sha256": state["plan_sha256"],
        "status": status_info(state),
        "summary": summarize_results(state["plan"]["profile"], state["results"]),
        "results": state["results"],
        "journal": state["journal"],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", nargs="?", default="plan", choices=("plan", "freeze", "init", "next", "status", "export"))
    ap.add_argument("--profile", default="s1_2x2", choices=tuple(PROFILES))
    ap.add_argument("--dir", type=Path, default=DEFAULT_RUN_DIR)
    ap.add_argument("--live", action="store_true")
    ap.add_argument("--one", action="store_true")
    args = ap.parse_args()

    if args.cmd == "plan":
        plan, _ = preflight(args.profile)
        print(wire(plan))
        return

    if args.cmd == "freeze":
        manifest = build_manifest()
        MANIFEST_PATH.write_text(wire(manifest) + "\n", encoding="utf-8", newline="\n")
        print(wire({"wrote": str(MANIFEST_PATH), "sha256": sha256_bytes(canonical_file_bytes(MANIFEST_PATH))}))
        return

    if args.cmd == "init":
        state = initial_state(args.profile)
        args.dir.mkdir(mode=0o700, exist_ok=False)
        save_state(args.dir, state)
        print(wire(status_info(state)))
        return

    with OperatorLock(args.dir / "operator.lock"):
        state = strict((args.dir / "state.json").read_bytes())
        if args.cmd == "next":
            require(
                args.live
                and os.environ.get("DASHSCOPE_API_KEY", "").strip()
                and url.getproxies().get("https")
                and not url.proxy_bypass("maas.qianwenaiapi.com"),
                "live_gate",
            )
            _, schedule, _ = verify_committed_manifest(state["plan"]["profile"])
            info = run_batch(state, schedule, lambda s: save_state(args.dir, s), transport, one=args.one)
            print(wire(info))
            return
        if args.cmd == "export":
            print(wire(export_audit(state)))
            return
        print(wire(status_info(state)))


if __name__ == "__main__":
    main()
