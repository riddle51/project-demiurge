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

    def test_pinned_24_request_hashes_match_dfcd885(self):
        expected_24 = [
            "80065afba5b4fae36ca2c7b90b778c3f7c4df7c932e05e1698e4676016a6541a",
            "3de9dec63949992231e66a3c43f82f30f4988118a4224d2dcc3b55d65c1e25e5",
            "1a72887a78a326d854befc9cb2e854e5b21d26fccd0620f209dde14b7fb0d38f",
            "683b9ecbaba409205b3faa75b83b61f81eedef8484ca3563f090ddd2a6cca8d3",
            "012890e23cdfbba43ecb8df5ccb43625fd3f6f1d4315b47e9d47aa382b0dddb0",
            "7344d2232a7f5f20a26886650245b00bbd57f351294926ae101514c96f96ed71",
            "37653bf5e225697babf39d78d21c5816d42a1c84f5154b6c730be33f259b426b",
            "ff44590bdecb10e95a08a35a56cd634384d1bbeb477e61afd6a2cb1938cf0874",
            "2356ca3b9b5f5827c372b565177a4c1a65ef2e3b1737ba2c3faca9804602a9c1",
            "3105b573b08aa5441dfd4f23774fb434baba68e27b01e286fa3a121ace80724e",
            "3adb84ad28ff9ae8fd79b15ae69c19be0b51161dca417a5ac87631b9987226f0",
            "ef4a8e7ac7444631c593384c9c839e36eeff670918ca35308fff523b58d8c2d7",
            "e0b826de20640b263c19ab7354f31852e96d87b61a36c62359f781b40e04efa7",
            "84f3ad555ba8dc787178b99c4b107fc68acd26e7e5ef7a1940c87f4e4a5216ae",
            "92d5358b98fe5389f535f515c656e05ea330e3a4dab6998bfcd52fa657387a2b",
            "b3e1f7f0f8aac0a8db40ec16fc61c366bc880cd2411c6180752202fa35be8142",
            "4986b008aadffb29d0ff181a7cffdb4e40cfeb82b47196193283837f44b2d387",
            "dfb3e29ffdb2657dbfe371fe8b194cb77198643098c5c4804e818a62e42af9da",
            "b703012cce1a9d41805489fddcdcc4b4f5529e80ecc093540b0de28fd228580c",
            "8e5d5aae9645b7ffcf828bc067938f61861647470fccf82d255d4e0779008401",
            "ad11246b4629690119b6f91ee71721f3de27638f983e65ebc4af74b48fba814e",
            "7d8a01eabcd41bb5737366335e26cda014ac51767f107356ce8fbc95aa6d14dc",
            "8f6ee8fc2f56db394af9c90a4457ab372af5dac98e7263eb911134c8dfe2e9c7",
            "1d4fe172dd1005b9c80fffab2bb14e981c55f246fdd82cc2b7c5942d9a373b19",
        ]
        plan, sched = stage1.preflight("s1_2x2")
        self.assertEqual([item["sha256"] for item in sched], expected_24)
        self.assertEqual([item["sha256"] for item in plan["schedule"]], expected_24)

    def test_canonical_lf_vs_crlf_hashing(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            lf_hashes = {}
            crlf_hashes = {}
            for p in (*stage1.FROZEN_FILES, stage1.MANIFEST_PATH):
                lf_bytes = p.read_bytes().replace(b"\r\n", b"\n")
                crlf_bytes = lf_bytes.replace(b"\n", b"\r\n")
                p_lf = tmp_path / (p.name + ".lf")
                p_crlf = tmp_path / (p.name + ".crlf")
                p_lf.write_bytes(lf_bytes)
                p_crlf.write_bytes(crlf_bytes)
                lf_hashes[p.name] = stage1.sha256_bytes(stage1.canonical_file_bytes(p_lf))
                crlf_hashes[p.name] = stage1.sha256_bytes(stage1.canonical_file_bytes(p_crlf))
            self.assertEqual(lf_hashes, crlf_hashes)

    def test_tamper_rejection_manifest_state_schedule_and_frozen_source(self):
        def must_not_send(*_):
            self.fail("tampered gate must block before sending")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            missing_manifest = tmp_path / "missing.json"
            with self.assertRaisesRegex(ValueError, "missing_manifest"):
                stage1.initial_state("s1_core_fence", manifest_path=missing_manifest)

            bad_manifest = tmp_path / "bad_manifest.json"
            m = stage1.strict(stage1.canonical_file_bytes(stage1.MANIFEST_PATH))
            m["primary"]["budget"]["cap_CNY"] = "0.9999999"
            bad_manifest.write_text(stage1.wire(m), encoding="utf-8", newline="\n")
            with self.assertRaisesRegex(ValueError, "manifest_mismatch"):
                stage1.initial_state("s1_core_fence", manifest_path=bad_manifest)

            # Tampered state / manifest_sha256 / schedule rejected by run_batch.
            valid_state = stage1.initial_state("s1_core_fence")
            _, sched = stage1.preflight("s1_core_fence")
            with self.assertRaisesRegex(ValueError, "missing_manifest"):
                stage1.run_batch(valid_state, sched, lambda _: None, must_not_send, manifest_path=missing_manifest)
            with self.assertRaisesRegex(ValueError, "manifest_mismatch"):
                stage1.run_batch(valid_state, sched, lambda _: None, must_not_send, manifest_path=bad_manifest)

            bad_mhash = dict(valid_state, manifest_sha256="f" * 64)
            with self.assertRaisesRegex(ValueError, "manifest_digest_mismatch"):
                stage1.run_batch(bad_mhash, sched, lambda _: None, must_not_send)

            bad_sched = [dict(sched[0], sha256="a" * 64), *sched[1:]]
            with self.assertRaisesRegex(ValueError, "schedule_tampered"):
                stage1.run_batch(valid_state, bad_sched, lambda _: None, must_not_send)

            # Tampered frozen source file rejected before sending.
            good_copy = tmp_path / "MANIFEST.json"
            good_copy.write_bytes(stage1.canonical_file_bytes(stage1.MANIFEST_PATH))
            orig_frozen = stage1.FROZEN_FILES
            tampered_file = tmp_path / "tampered_sim.cjs"
            tampered_file.write_bytes(orig_frozen[0].read_bytes() + b"\n// tamper\n")
            # Keep relative_to() valid by monkeypatching only frozen file check inside build_manifest.
            orig_canonical = stage1.canonical_file_bytes
            def tampered_canonical(p):
                return orig_canonical(tampered_file) if Path(p).resolve() == orig_frozen[0].resolve() else orig_canonical(p)
            stage1.canonical_file_bytes = tampered_canonical
            try:
                with self.assertRaisesRegex(ValueError, "manifest_mismatch"):
                    stage1.initial_state("s1_core_fence", manifest_path=good_copy)
                with self.assertRaisesRegex(ValueError, "manifest_mismatch"):
                    stage1.run_batch(valid_state, sched, lambda _: None, must_not_send, manifest_path=good_copy)
            finally:
                stage1.canonical_file_bytes = orig_canonical

    def test_fence_whitespace_crlf_accept_and_strict_reject(self):
        accepted = [
            '\n```python\nself.move("east")\n```\n',
            '\r\n```python\r\nself.move("east")\r\n```\r\n',
            '  \t\r\n```Python  \r\nself.move("east")\r\n  ``` \t\r\n',
            '\n```javascript\r\nself.move("east");\r\n```\n',
            '```\nself.move("east")\n```',
        ]
        for content in accepted:
            lang = "js" if "javascript" in content else "py"
            out = stage1.classify_response("T1", lang, "fence", make_fence_reply(content), {})
            self.assertEqual(out["outcome"], "pass", repr(content))

        rejected = [
            ('Sure:\n```python\nself.move("east")\n```', "fence_prose"),
            ('```python\nself.move("east")\n```\nDone!', "fence_prose"),
            ('```python extra\nself.move("east")\n```', "fence_prose"),
            ('```python\nself.move("east")', "fence_unclosed"),
            ('```python\nx=1\n```\n```python\ny=2\n```', "fence_multi"),
            ('```python\n   \n```', "fence_empty"),
            ('```python\n\n```', "fence_empty"),
            ('self.move("east")', "fence_missing"),
        ]
        for content, expected_reason in rejected:
            row = {}
            out = stage1.classify_response("T1", "py", "fence", make_fence_reply(content), row)
            self.assertEqual(out["outcome"], "envelope_fail", repr(content))
            self.assertEqual(out["reason"], expected_reason, repr(content))

    def test_uncertain_billing_fuel_preemption_replay_anomaly_and_eval_crash(self):
        _, sched = stage1.preflight("s1_core_fence")

        # 1. HTTP 200 with unparseable/missing usage -> uncertain_pending, reserved cap held, blocks resume.
        s_bad_usage = stage1.initial_state("s1_core_fence")
        calls = []
        def bad_usage_send(_, row):
            calls.append(row["slot"])
            row.update(http=200, transport="response")
            return {"model": "qwen3.7-flash", "choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": '```python\nself.move("east")\n```'}}], "usage": {"prompt_tokens": "bad"}}

        info = stage1.run_batch(s_bad_usage, sched, lambda _: None, bad_usage_send)
        self.assertEqual(len(calls), 1)
        self.assertEqual(info["phase"], "stopped")
        self.assertEqual(info["pending_reserved_CNY"], "0.0080384")
        self.assertEqual(info["effective_reserved_CNY"], "0.0080384")
        self.assertEqual(info["pending_slot"]["billing_status"], "uncertain_pending")
        self.assertEqual(s_bad_usage["journal"][-1]["billing_status"], "uncertain_pending")
        s_bad_usage["phase"] = "ready"
        with self.assertRaisesRegex(ValueError, "pending_slot_unresolved"):
            stage1.run_batch(s_bad_usage, sched, lambda _: None, lambda *_: self.fail("must not send"))

        # 2. Exception after possibly_sent -> uncertain_pending with reserved cap.
        s_mid = stage1.initial_state("s1_core_fence")
        def mid_fail(_, row):
            row.update(transport="possibly_sent")
            raise TimeoutError("socket timeout")

        info_mid = stage1.run_batch(s_mid, sched, lambda _: None, mid_fail)
        self.assertEqual(info_mid["phase"], "stopped")
        self.assertEqual(info_mid["pending_reserved_CNY"], "0.0080384")
        self.assertEqual(info_mid["pending_slot"]["billing_status"], "uncertain_pending")

        # 3. Pre-origin proxy 403 -> not_sent_to_origin, zero pending reserve.
        s_403 = stage1.initial_state("s1_core_fence")
        def pre_origin_403(_, row):
            row.update(transport="proxy_connect_403_before_origin")
            raise OSError("CONNECT 403")

        info_403 = stage1.run_batch(s_403, sched, lambda _: None, pre_origin_403)
        self.assertEqual(info_403["phase"], "stopped")
        self.assertIsNone(info_403["pending_slot"])
        self.assertEqual(info_403["pending_reserved_CNY"], "0")
        self.assertEqual(s_403["journal"][-1]["billing_status"], "not_sent_to_origin")

        # 4. Valid usage + refusal -> billed cost preserved in spent_CNY, pending_slot stays None.
        s_ref = stage1.initial_state("s1_core_fence")
        def refusal_send(_, row):
            row.update(http=200, transport="response")
            return make_fence_reply(None, refusal="policy")

        info_ref = stage1.run_batch(s_ref, sched, lambda _: None, refusal_send)
        self.assertEqual(info_ref["phase"], "stopped")
        self.assertIsNone(info_ref["pending_slot"])
        self.assertGreater(stage1.D(info_ref["spent_CNY"]), stage1.D(0))
        self.assertEqual(s_ref["journal"][-1]["billing_status"], "billed")
        self.assertEqual(s_ref["journal"][-1]["stop_reason"], "refusal")

        # 5. Fuel preemption classified distinctly (both real infinite loop and synthetic oracle_ok=True).
        out_loop = stage1.classify_response(
            "T1", "py", "fence",
            make_fence_reply("```python\nwhile True:\n    x = 1\n```"),
            {},
        )
        self.assertEqual(out_loop["outcome"], "fuel_preempted")
        self.assertEqual(out_loop["oracle_ok"], False)

        out_preempt_ok = stage1.classify_response(
            "T1", "py", "fence",
            make_fence_reply('```python\nself.move("east")\n```'),
            {},
            evaluator=lambda _: {
                "logosParseOk": True, "parseError": None, "stdJsSyntaxOk": None, "stdJsSyntaxError": None,
                "execClean": False, "preemptedCount": 1, "faultError": None, "stdlibGap": False,
                "oracleOk": True, "oraclePass": False, "oracleDetail": {}, "repairFingerprint": "abcd1234",
                "fullStateDigest": "0" * 64, "replayMatch": True, "eventsSummary": [],
            },
        )
        self.assertEqual(out_preempt_ok["outcome"], "fuel_preempted")
        self.assertEqual(out_preempt_ok["oracle_ok"], True)

        # 6. Replay mismatch -> replay_anomaly, billed cost preserved, batch stops immediately (not logic_fail).
        s_rep = stage1.initial_state("s1_core_fence")
        def ok_send(_, row):
            row.update(http=200, transport="response")
            return make_fence_reply('```python\nself.move("east")\n```')

        info_rep = stage1.run_batch(
            s_rep, sched, lambda _: None, ok_send,
            evaluator=lambda _: {
                "logosParseOk": True, "parseError": None, "stdJsSyntaxOk": None, "stdJsSyntaxError": None,
                "execClean": True, "preemptedCount": 0, "faultError": None, "stdlibGap": False,
                "oracleOk": True, "oraclePass": False, "oracleDetail": {}, "repairFingerprint": "abcd1234",
                "fullStateDigest": "0" * 64, "replayMatch": False, "eventsSummary": [],
            },
        )
        self.assertEqual(info_rep["phase"], "stopped")
        self.assertIsNone(info_rep["pending_slot"])
        self.assertGreater(stage1.D(info_rep["spent_CNY"]), stage1.D(0))
        self.assertEqual(s_rep["journal"][-1]["stop_reason"], "replay_anomaly")
        self.assertEqual(len(s_rep["results"]), 0)

        # 7. Evaluator crash -> billed cost preserved, batch stops immediately, zero retry.
        s_crash = stage1.initial_state("s1_core_fence")
        def boom(_):
            raise RuntimeError("node crashed")

        info_crash = stage1.run_batch(s_crash, sched, lambda _: None, ok_send, evaluator=boom)
        self.assertEqual(info_crash["phase"], "stopped")
        self.assertIsNone(info_crash["pending_slot"])
        self.assertGreater(stage1.D(info_crash["spent_CNY"]), stage1.D(0))
        self.assertEqual(s_crash["journal"][-1]["billing_status"], "billed")
        self.assertEqual(s_crash["journal"][-1]["stop_reason"], "RuntimeError")


if __name__ == "__main__":
    unittest.main()
