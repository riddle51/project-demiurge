import json
import re
import unittest

from demiurge.actions import tool_schema
from demiurge.experiment import replay
from demiurge.web import MAX_TICKS, offline_run, render_app
from demiurge.world import state_hash


class WebUIDataTests(unittest.TestCase):
    def test_standalone_build_embeds_archive_and_replayed_private_request(self):
        html = render_app(live=False)
        match = re.search(r'<script type="application/json" id="workspace-data">(.*?)</script>', html, re.S)
        self.assertIsNotNone(match)
        data = json.loads(match.group(1))
        self.assertFalse(data["live"])
        self.assertEqual(data["trace"]["ticks"], 120)
        self.assertEqual(len(data["experiments"]), 17)
        request = next(row for row in data["requests"] if row["operation"] == "decide" and row["resident"] == "ada")
        self.assertEqual(request["request_hash"], state_hash([request["input"], tool_schema()]))

    def test_new_run_is_real_replayable_offline_output_and_has_fixed_initial_rules(self):
        result = offline_run({"seed": 7, "ticks": 28, "rule_mode": "fixed"})
        trace = result["trace"]
        self.assertEqual(trace["seed"], 7)
        self.assertEqual(trace["ticks"], 28)
        self.assertEqual(trace["modes"]["resident"], "offline_script")
        self.assertEqual(state_hash(replay(trace)), trace["final_state_hash"])
        self.assertEqual(len(result["initial_rules"]), 2)
        self.assertEqual(offline_run({"seed": 7, "ticks": 28, "rule_mode": "fixed"}), result)

    def test_bounds_refuse_wrong_types_modes_and_oversized_runs(self):
        default = {"seed": 7, "ticks": 30, "rule_mode": "open"}
        for override in ({"ticks": 0}, {"ticks": MAX_TICKS + 1}, {"seed": True},
                         {"seed": 2**50}, {"rule_mode": "custom"}, {"endpoint": "unused"}):
            with self.subTest(override=override), self.assertRaises(ValueError):
                offline_run({**default, **override})
