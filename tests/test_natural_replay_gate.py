import unittest

from demiurge.experiment import replay, run_experiment
from demiurge.providers import ProviderFailure
from demiurge.world import load_scenario
from tools.natural_replay_gate import audit


class NaturalFixture:
    def __init__(self, chosen=False, fail_once=False):
        self.chosen = chosen
        self.fail_once = fail_once

    def decide(self, context, schema):
        observation = context["messages"][-1]["data"]
        if self.chosen and observation["tick"] == 1:
            return {"kind": "sleep"}
        return {"kind": "wait"}

    def compact(self, context, budget):
        if self.fail_once:
            self.fail_once = False
            raise ProviderFailure("invalid_dream")
        return "Remember the observed world."


def scenario():
    config = load_scenario()
    config["residents"] = config["residents"][:1]
    return config


class NaturalReplayGateTests(unittest.TestCase):
    def test_chosen_sleep_recovery_and_retry_are_distinct(self):
        config = scenario()
        config["context"].update(input_limit=60000, soft_limit=50000)
        trace, _ = run_experiment(config, 42, 11, resident_provider=NaturalFixture(chosen=True, fail_once=True))
        report = audit(trace)
        self.assertEqual(report["sleep_recovered"], 2)
        self.assertEqual([(d["cause"], d["ok"]) for d in report["dream_attempts"]],
                         [("chosen", False), ("compact_retry", True)])
        self.assertEqual(report["dream_attempts"][0]["sleep_tick"], 1)

    def test_wait_is_a_decision_and_budget_sleep_is_a_runtime_action(self):
        config = scenario()
        config["context"]["soft_limit"] = 2500
        trace, _ = run_experiment(config, 42, 18, resident_provider=NaturalFixture())
        report = audit(trace)
        self.assertGreater(report["dream_causes"]["runtime_budget"], 0)
        self.assertEqual(report["dream_causes"]["chosen"], 0)
        for row in report["dream_attempts"]:
            self.assertFalse(any(call["operation"] == "decide" and call["tick"] == row["sleep_tick"]
                                 for call in trace["calls"]))

    def test_diagnostic_still_replays_but_is_ineligible(self):
        config = scenario()
        config["context"].update(dream_every_decisions=1, input_limit=60000, soft_limit=50000)
        trace, snapshot = run_experiment(config, 42, 8, resident_provider=NaturalFixture())
        self.assertEqual(replay(trace), snapshot)
        with self.assertRaisesRegex(ValueError, "omit.*dream_every_decisions"):
            audit(trace)
