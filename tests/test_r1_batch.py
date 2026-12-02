from copy import deepcopy
import gzip
import json
from pathlib import Path
import tempfile
import unittest

from demiurge.batch import Measures, cases, replay_stream, run_case


class BatchTests(unittest.TestCase):
    def configurations(self, grid):
        return list(cases({"studies": [{"name": "fixture", "grid": grid}]}, Path(".")))

    def test_scan_independent_worlds_and_failure_evidence(self):
        first, second = self.configurations({"scenario.context.dream_every_decisions": [1, 3]})
        self.assertEqual(first["scenario"]["context"]["dream_every_decisions"], 1)
        self.assertEqual(second["scenario"]["context"]["dream_every_decisions"], 3)
        for key, value in (("dream", "unregistered mock"), ("ticks", -1), ("checkpoint_tick", 120)):
            with tempfile.TemporaryDirectory() as name:
                folder = Path(name)
                bad = {**first, key: value}
                with self.assertRaises(ValueError):
                    run_case(bad, folder)
                self.assertEqual(json.loads((folder / "case.json").read_text()), bad)
                self.assertEqual(json.loads((folder / "failure.json").read_text())["phase"], "initialize")

    def test_tick_stream_rechecks_events_calls_final_state_and_checkpoint_suffix(self):
        case, = self.configurations({"ticks": [20], "checkpoint_tick": [7]})
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            metrics = run_case(case, folder)
            self.assertIsNone(metrics["illegal_refusal_rate"])
            self.assertEqual(metrics["restored_tick"], 7)
            self.assertTrue((folder / "midpoint.json").is_file())
            path = folder / "ticks.jsonl.gz"
            with gzip.open(path, "rt") as stream:
                records = [json.loads(line) for line in stream]
            for mode in ("events", "calls", "trailer", "duplicate"):
                with self.subTest(mode=mode):
                    damaged = deepcopy(records)
                    if mode == "events":
                        damaged[1]["events"][0]["tick"] = 0
                    elif mode == "calls":
                        damaged[1]["calls"][0]["request_hash"] = "invalid"
                    elif mode == "trailer":
                        damaged[-1]["final_state_hash"] = "invalid"
                    else:
                        damaged.insert(2, damaged[1])
                    with gzip.open(path, "wt") as stream:
                        stream.writelines(json.dumps(record) + "\n" for record in damaged)
                    with self.assertRaises(ValueError):
                        replay_stream(path)

    def test_legality_oracle_would_detect_simulator_accepting_an_illegal_request(self):
        events = [{"kind": "perceived", "resident": "ada", "observation": {}},
                  {"kind": "action", "resident": "ada", "result": {"ok": True}}]
        calls = [{"operation": "decide", "resident": "ada", "value": {"kind": "private_context"}}]
        with self.assertRaisesRegex(ValueError, "known illegal"):
            Measures().record(events, calls, 1)

    def test_normal_death_and_illegal_rejections_are_separate_from_engine_failure(self):
        case, = self.configurations({"ticks": [30], "resident": ["invalid"],
                                    "scenario.body.hunger_per_tick": [3], "scenario.initial_food_per_resident": [0]})
        with tempfile.TemporaryDirectory() as name:
            metrics = run_case(case, Path(name))
            self.assertGreater(metrics["illegal_actions"], 0)
            self.assertEqual(metrics["illegal_refusal_rate"], 1)
            self.assertEqual(metrics["deaths"], 4 - metrics["alive"])
            self.assertEqual(metrics["invariant_violations"], 0)
            self.assertTrue(metrics["replay_verified"])
