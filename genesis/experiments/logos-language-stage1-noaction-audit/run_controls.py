"""Offline no-action negative controls for LOGOS Stage 1 (zero network, zero model calls).

Original independent audit helper. It feeds small, deterministic, standard-syntax-legal
programs through the frozen evaluator CLI (eval_world.cjs eval) and the frozen Stage 1
classifier, then compares their world digests with the five wait-only logic_fail rows in
STAGE1_PARTIAL_AUDIT.json. No frozen file is modified and no generated source is recovered.
"""
import importlib.util
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
STAGE1_DIR = HERE.parent / "logos-language-stage1-prep"
AUDIT_PATH = STAGE1_DIR / "STAGE1_PARTIAL_AUDIT.json"


def load_stage1():
    spec = importlib.util.spec_from_file_location("stage1_frozen", STAGE1_DIR / "stage1.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def py(*lines):
    return "\n".join(lines)


def fixtures():
    return [
        {
            "id": "py_T1_entry_not_called",
            "mechanism": "entry_defined_but_not_called",
            "task_id": "T1",
            "lang": "py",
            "code": py(
                "def act():",
                "    self.move(\"east\")",
            ),
        },
        {
            "id": "js_T1_entry_not_called",
            "mechanism": "entry_defined_but_not_called",
            "task_id": "T1",
            "lang": "js",
            "code": py(
                "function act() {",
                "  self.move(\"east\");",
                "}",
            ),
        },
        {
            "id": "py_T1_early_return",
            "mechanism": "called_function_returns_before_action",
            "task_id": "T1",
            "lang": "py",
            "code": py(
                "def act():",
                "    return",
                "act()",
            ),
        },
        {
            "id": "js_T1_early_return",
            "mechanism": "called_function_returns_before_action",
            "task_id": "T1",
            "lang": "js",
            "code": py(
                "function act() {",
                "  return;",
                "}",
                "act();",
            ),
        },
        {
            "id": "py_T1_condition_false",
            "mechanism": "dynamic_condition_false_empty_view",
            "task_id": "T1",
            "lang": "py",
            "code": py(
                "v = self.sense()",
                "if len(v.nearby) > 0:",
                "    self.move(\"east\")",
            ),
        },
        {
            "id": "js_T1_condition_false",
            "mechanism": "dynamic_condition_false_empty_view",
            "task_id": "T1",
            "lang": "js",
            "code": py(
                "let v = self.sense();",
                "if (len(v.nearby) > 0) {",
                "  self.move(\"east\");",
                "}",
            ),
        },
        {
            "id": "py_T1_explicit_wait",
            "mechanism": "explicit_wait_every_tick",
            "task_id": "T1",
            "lang": "py",
            "code": py(
                "while True:",
                "    self.wait()",
            ),
        },
        {
            "id": "js_T1_explicit_wait",
            "mechanism": "explicit_wait_every_tick",
            "task_id": "T1",
            "lang": "js",
            "code": py(
                "while (true) {",
                "  self.wait();",
                "}",
            ),
        },
        {
            "id": "js_T1_top_level_return",
            "mechanism": "top_level_return_js_only",
            "task_id": "T1",
            "lang": "js",
            "code": "return;",
        },
        {
            "id": "py_T1_top_level_return",
            "mechanism": "top_level_return_frozen_ast_parse_accepts",
            "task_id": "T1",
            "lang": "py",
            "code": "return",
        },
        {
            "id": "py_T2_entry_not_called",
            "mechanism": "entry_defined_but_not_called",
            "task_id": "T2",
            "lang": "py",
            "code": py(
                "def act():",
                "    v = self.sense()",
                "    for o in v.nearby:",
                "        if o.kind == \"stick\":",
                "            return self.take(o)",
            ),
        },
        {
            "id": "py_T3_entry_not_called",
            "mechanism": "entry_defined_but_not_called",
            "task_id": "T3",
            "lang": "py",
            "code": py(
                "def act():",
                "    v = self.sense()",
                "    for o in v.nearby:",
                "        if o.kind == \"bush\" and o.takeable:",
                "            b = self.take(o)",
                "            if b.ok:",
                "                return self.eat(b)",
            ),
        },
    ]


def all_wait(events):
    return bool(events) and all(e.get("kind") == "wait" for e in events)


def main():
    stage1 = load_stage1()
    audit = json.loads(AUDIT_PATH.read_text(encoding="utf-8"))
    audit_failures = []
    for row in audit["export"]["results"]:
        if row.get("outcome") == "logic_fail":
            audit_failures.append({
                "slot": row["slot"],
                "task_id": row["task_id"],
                "arm": row["arm"],
                "lang": row["lang"],
                "repair_fingerprint": row["repair_fingerprint"],
                "full_state_digest": row["full_state_digest"],
                "events_summary": row["events_summary"],
                "events_all_wait": all_wait(row["events_summary"]),
            })

    controls = []
    for fx in fixtures():
        payload = {"taskId": fx["task_id"], "lang": fx["lang"], "code": fx["code"]}
        raw = stage1.node_cmd(["eval"], stage1.wire(payload))
        tag = "python" if fx["lang"] == "py" else "javascript"
        reply = {
            "choices": [{
                "finish_reason": "stop",
                "message": {
                    "role": "assistant",
                    "content": f"```{tag}\n{fx['code']}\n```",
                },
            }]
        }
        classified = stage1.classify_response(
            fx["task_id"], fx["lang"], "fence", reply, {},
            evaluator=lambda _payload, raw=raw: raw,
        )
        matches = []
        for fail in audit_failures:
            if fail["task_id"] == fx["task_id"] and (
                fail["repair_fingerprint"] == raw["repairFingerprint"]
                and fail["full_state_digest"] == raw["fullStateDigest"]
            ):
                matches.append(fail["slot"])
        controls.append({
            "id": fx["id"],
            "mechanism": fx["mechanism"],
            "task_id": fx["task_id"],
            "lang": fx["lang"],
            "input_code": fx["code"],
            "evaluator": {
                "logosParseOk": raw["logosParseOk"],
                "parseError": raw["parseError"],
                "stdJsSyntaxOk": raw["stdJsSyntaxOk"],
                "stdJsSyntaxError": raw["stdJsSyntaxError"],
                "execClean": raw["execClean"],
                "preemptedCount": raw["preemptedCount"],
                "faultError": raw["faultError"],
                "stdlibGap": raw["stdlibGap"],
                "procStatus": raw["procStatus"],
                "returnValue": raw["returnValue"],
                "oracleOk": raw["oracleOk"],
                "oraclePass": raw["oraclePass"],
                "oracleDetail": raw["oracleDetail"],
                "repairFingerprint": raw["repairFingerprint"],
                "fullStateDigest": raw["fullStateDigest"],
                "replayMatch": raw["replayMatch"],
                "eventsSummary": raw["eventsSummary"],
                "eventsAllWait": all_wait(raw["eventsSummary"]),
            },
            "stage1_classification": {
                "outcome": classified["outcome"],
                "reason": classified["reason"],
                "std_syntax_ok": classified["std_syntax_ok"],
                "std_syntax_error": classified["std_syntax_error"],
                "logos_parse_ok": classified["logos_parse_ok"],
                "exec_clean": classified["exec_clean"],
                "preempted_count": classified["preempted_count"],
                "oracle_ok": classified["oracle_ok"],
                "oracle_pass": classified["oracle_pass"],
                "replay_match": classified["replay_match"],
                "events_summary": classified["events_summary"],
            },
            "audit_failed_slots_with_identical_world_state": matches,
        })

    result = {
        "study": "LOGOS-STAGE1-NOACTION-OFFLINE",
        "network_calls": 0,
        "audit_failures": audit_failures,
        "controls": controls,
    }
    text = json.dumps(result, indent=2, ensure_ascii=False)
    if len(sys.argv) > 1:
        out_path = Path(sys.argv[1])
        out_path.write_text(text + "\n", encoding="utf-8")
        print(json.dumps({
            "written": str(out_path),
            "audit_failures": len(audit_failures),
            "controls": len(controls),
        }, ensure_ascii=False))
    else:
        print(text)


if __name__ == "__main__":
    main()
