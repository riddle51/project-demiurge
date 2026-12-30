"""Offline unittest suite for Stage 1 prep harness (zero network/API calls)."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import stage1  # noqa: E402


def mock_usage(model="qwen3.7-flash", p=500, h=0, o=100, r=64):
    return {
        "prompt_tokens": p,
        "completion_tokens": o,
        "total_tokens": p + o,
        "prompt_tokens_details": {"cached_tokens": h},
        "completion_tokens_details": {"reasoning_tokens": r},
    }


def make_fence_reply(content, *, finish="stop", model="qwen3.7-flash", usage=None, refusal=None, tool_calls=None):
    msg = {"role": "assistant", "content": content}
    if refusal is not None:
        msg["refusal"] = refusal
    if tool_calls is not None:
        msg["tool_calls"] = tool_calls
    return {
        "model": model,
        "choices": [{"finish_reason": finish, "message": msg}],
        "usage": usage or mock_usage(),
    }


def make_tool_reply(name, args_raw, *, content=None, finish="tool_calls", model="qwen3.7-flash", usage=None, refusal=None):
    msg = {
        "role": "assistant",
        "content": content,
        "tool_calls": [
            {"id": "call_1", "type": "function", "function": {"name": name, "arguments": args_raw}}
        ],
    }
    if refusal is not None:
        msg["refusal"] = refusal
    return {
        "model": model,
        "choices": [{"finish_reason": finish, "message": msg}],
        "usage": usage or mock_usage(),
    }


class TestStage1Prep(unittest.TestCase):
    def test_manifest_reproducible_and_unleaked(self):
        manifest = stage1.build_manifest()
        saved = stage1.strict(stage1.MANIFEST_PATH.read_bytes())
        self.assertEqual(manifest, saved)
        self.assertEqual(manifest["primary"]["budget"]["slots"], 24)
        self.assertEqual(manifest["primary"]["budget"]["cap_CNY"], "0.1929216")
        self.assertEqual(manifest["primary"]["budget"]["risk_covered_CNY"], "5.96365020")
        self.assertEqual(manifest["fallbacks"]["s1_core_json"]["budget"]["slots"], 12)
        self.assertEqual(manifest["fallbacks"]["s1_core_fence"]["budget"]["slots"], 12)

        # Balanced slot positions across T1..T6 in s1_2x2.
        sched = manifest["primary"]["schedule"]
        self.assertEqual(len(sched), 24)
        self.assertEqual(len({s["sha256"] for s in sched}), 24)
        self.assertTrue(all(s["bytes"] <= stage1.MAX_REQUEST_BYTES for s in sched))
        first_arms = [s["arm"] for s in sched if (s["slot"] - 1) % 4 == 0]
        self.assertEqual(set(first_arms), set(stage1.PROFILES["s1_2x2"]))

        # Verify no witness code appears in any built prompt.
        tasks = stage1.node_cmd(["dump-tasks"])
        for t in tasks:
            for arm in stage1.PROFILES["s1_2x2"]:
                prompt = stage1.build_prompt(t, arm)
                self.assertNotIn("step_toward(", prompt)
                self.assertNotIn("open_at(", prompt)
                self.assertNotIn("witnessPy", prompt)
                self.assertNotIn("witnessJs", prompt)

    def test_exact_mcnemar_values(self):
        self.assertAlmostEqual(stage1.exact_mcnemar_p(6, 0), 0.03125, places=6)
        self.assertAlmostEqual(stage1.exact_mcnemar_p(0, 6), 0.03125, places=6)
        self.assertAlmostEqual(stage1.exact_mcnemar_p(5, 0), 0.0625, places=6)
        self.assertAlmostEqual(stage1.exact_mcnemar_p(4, 2), 0.6875, places=6)
        self.assertEqual(stage1.exact_mcnemar_p(0, 0), 1.0)

    def test_mock_pass_all_four_arms_and_counterbalanced_summary(self):
        state = stage1.initial_state("s1_2x2")
        _, schedule = stage1.preflight("s1_2x2")
        calls = []

        def fake_send(raw, row):
            calls.append(row["slot"])
            row.update(http=200, transport="response")
            if row["arm"] == "py_fence":
                return make_fence_reply('```python\nself.move("east")\n```')
            if row["arm"] == "js_fence":
                return make_fence_reply('```javascript\nself.move("east");\n```')
            if row["arm"] == "py_json":
                return make_tool_reply("run", json.dumps({"code": 'self.move("east")'}))
            return make_tool_reply("run", json.dumps({"code": 'self.move("east");'}))

        saved_snapshots = []
        info = stage1.run_batch(state, schedule, lambda s: saved_snapshots.append(s["next_index"]), fake_send)
        self.assertEqual(info["phase"], "done")
        self.assertEqual(len(calls), 24)
        self.assertEqual(info["completed_slots"], 24)
        # T1 passes across all 4 arms; T2-T6 fail logic cleanly (moving east doesn't solve them).
        t1_res = [r for r in state["results"] if r["task_id"] == "T1"]
        self.assertTrue(all(r["outcome"] == "pass" for r in t1_res))
        self.assertTrue(all(r["replay_match"] is True for r in state["results"]))
        self.assertTrue(all(r["transport_mode"] in ("fence", "json_tool") for r in state["journal"] if r["kind"] == "flash_response"))
        summary = stage1.summarize_results("s1_2x2", state["results"])
        self.assertEqual(len(summary["contrasts"]), 4)
        for arm in stage1.PROFILES["s1_2x2"]:
            self.assertEqual(summary["per_arm"][arm]["pass"], 1)

    def test_zero_retry_envelope_failures_and_literal_backslash_n(self):
        cases = [
            ("fence", make_fence_reply('self.move("east")'), "fence_missing"),
            ("fence", make_fence_reply('Here:\n```python\nself.move("east")\n```'), "fence_prose"),
            ("fence", make_fence_reply('```python\nx=1\n```\n```python\ny=2\n```'), "fence_multi"),
            ("fence", make_fence_reply('```python\nself.move("east")\n```', finish="length"), "truncated_length"),
            ("json_tool", make_tool_reply("run", '{"code":"x=1"}', content="sure!"), "mixed_content"),
            ("json_tool", make_tool_reply("other", '{"code":"x=1"}'), "unoffered_tool"),
            ("json_tool", make_tool_reply("run", "{bad json"), "argument_json"),
            ("json_tool", make_tool_reply("run", '{"source":"x=1"}'), "argument_keys"),
            ("json_tool", make_tool_reply("run", '{"code":"x=1"}', finish="length"), "truncated_length"),
        ]
        for mode, reply, expected_code in cases:
            row = {}
            out = stage1.classify_response("T1", "py", mode, reply, row)
            self.assertEqual(out["outcome"], "envelope_fail", expected_code)
            self.assertEqual(out["reason"], expected_code)

        # Literal \n inside py_json is NOT auto-repaired and is flagged explicitly.
        row = {}
        lit_reply = make_tool_reply("run", json.dumps({"code": 'v = 1\\nself.move("east")'}))
        out = stage1.classify_response("T1", "py", "json_tool", lit_reply, row)
        self.assertEqual(out["has_literal_backslash_n"], True)
        self.assertEqual(out["outcome"], "syntax_error")

    def test_subset_gap_vs_syntax_error_vs_stdlib_gap(self):
        # Valid standard Python using `is None` rejected by parse_py -> subset_gap.
        out_py_sub = stage1.classify_response(
            "T1", "py", "fence",
            make_fence_reply("```python\nx = None\nif x is None:\n    self.move('east')\n```"),
            {},
        )
        self.assertEqual(out_py_sub["outcome"], "subset_gap")
        self.assertEqual(out_py_sub["std_syntax_ok"], True)
        self.assertEqual(out_py_sub["logos_parse_ok"], False)

        # Genuine syntax error rejected by both ast.parse and parse_py -> syntax_error.
        out_py_syn = stage1.classify_response(
            "T1", "py", "fence",
            make_fence_reply("```python\ndef broken(\n    x = 1\n```"),
            {},
        )
        self.assertEqual(out_py_syn["outcome"], "syntax_error")
        self.assertEqual(out_py_syn["std_syntax_ok"], False)

        # Valid standard JS C-style for loop -> subset_gap.
        out_js_sub = stage1.classify_response(
            "T1", "js", "fence",
            make_fence_reply("```javascript\nfor (let i = 0; i < 1; i++) { self.move('east'); }\n```"),
            {},
        )
        self.assertEqual(out_js_sub["outcome"], "subset_gap")
        self.assertEqual(out_js_sub["std_syntax_ok"], True)

        # Math.abs compiles cleanly but faults on missing stdlib -> subset_gap (stdlib_gap=True).
        out_js_lib = stage1.classify_response(
            "T1", "js", "fence",
            make_fence_reply("```javascript\nlet x = Math.abs(-1);\n```"),
            {},
        )
        self.assertEqual(out_js_lib["outcome"], "subset_gap")
        self.assertEqual(out_js_lib["stdlib_gap"], True)

        # Non-stdlib runtime fault -> runtime_fault.
        out_rt = stage1.classify_response(
            "T1", "py", "fence",
            make_fence_reply("```python\nx = 1 // 0\n```"),
            {},
        )
        self.assertEqual(out_rt["outcome"], "runtime_fault")

    def test_budget_halt_safety_stops_one_step_and_export(self):
        # Pre-send budget gate raises ValueError without sending.
        s_bud = stage1.initial_state("s1_core_json")
        _, sched = stage1.preflight("s1_core_json")
        s_bud["spent_CNY"] = s_bud["plan"]["budget"]["cap_CNY"]
        with self.assertRaises(ValueError):
            stage1.run_batch(s_bud, sched, lambda _: None, lambda *_: self.fail("must not send"))
        self.assertEqual(s_bud["next_index"], 0)

    def test_hard_stop_gates_and_one_stepping(self):
        # Unexpected model stops batch immediately.
        s_mod = stage1.initial_state("s1_core_fence")
        _, sched = stage1.preflight("s1_core_fence")

        def bad_model(_, row):
            row.update(http=200, transport="response")
            return make_fence_reply('```python\nself.move("east")\n```', model="other-model")

        info = stage1.run_batch(s_mod, sched, lambda _: None, bad_model)
        self.assertEqual(info["phase"], "stopped")
        self.assertEqual(info["completed_slots"], 0)

        # Refusal stops batch immediately.
        s_ref = stage1.initial_state("s1_core_fence")

        def refused(_, row):
            row.update(http=200, transport="response")
            return make_fence_reply(None, refusal="blocked")

        info_ref = stage1.run_batch(s_ref, sched, lambda _: None, refused)
        self.assertEqual(info_ref["phase"], "stopped")

        # HTTP 500 stops batch immediately.
        s_http = stage1.initial_state("s1_core_fence")

        def err500(_, row):
            row.update(http=500, transport="response")
            return {}

        info_500 = stage1.run_batch(s_http, sched, lambda _: None, err500)
        self.assertEqual(info_500["phase"], "stopped")

        # --one steps exactly 1 slot and leaves phase ready; stale plan rejected; export works.
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp) / "run"
            run_dir.mkdir()
            s_one = stage1.initial_state("s1_core_fence")
            stage1.save_state(run_dir, s_one)

            def ok_send(_, row):
                row.update(http=200, transport="response")
                return make_fence_reply('```python\nself.move("east")\n```')

            info1 = stage1.run_batch(s_one, sched, lambda s: stage1.save_state(run_dir, s), ok_send, one=True)
            self.assertEqual(info1["completed_slots"], 1)
            self.assertEqual(info1["phase"], "ready")
            exported = stage1.export_audit(stage1.strict((run_dir / "state.json").read_bytes()))
            self.assertEqual(len(exported["results"]), 1)
            self.assertNotIn("DASHSCOPE_API_KEY", json.dumps(exported))

            s_stale = stage1.initial_state("s1_core_fence")
            s_stale["plan_sha256"] = "0" * 64
            with self.assertRaises(ValueError):
                stage1.run_batch(s_stale, sched, lambda _: None, ok_send)

        # Exceeding cap during usage receipt stops immediately.
        s_cap = stage1.initial_state("s1_core_fence")

        def huge_usage(_, row):
            row.update(http=200, transport="response")
            return make_fence_reply(
                '```python\nself.move("east")\n```',
                usage=mock_usage(p=32000, o=2048),
            )

        s_cap["spent_CNY"] = s_cap["plan"]["budget"]["cap_CNY"]
        with self.assertRaises(ValueError):
            stage1.run_batch(s_cap, sched, lambda _: None, huge_usage)

        s_cap2 = stage1.initial_state("s1_core_fence")
        s_cap2["spent_CNY"] = str(stage1.D(s_cap2["plan"]["budget"]["cap_CNY"]) - stage1.D("0.0001"))
        info_cap2 = stage1.run_batch(s_cap2, sched, lambda _: None, huge_usage)
        self.assertEqual(info_cap2["phase"], "stopped")
        self.assertEqual(info_cap2["completed_slots"], 0)


if __name__ == "__main__":
    unittest.main()
