import unittest

from demiurge.experiment import replay, run_experiment
from demiurge.world import load_scenario, state_hash


class ResearchArchiveTests(unittest.TestCase):
    def test_next_scan_cannot_rewrite_a_finished_experiment(self):
        config = load_scenario()
        modes = {"resident": "offline_script", "dream": "offline_script", "demiurge": "offline_fixture"}
        trace, snapshot = run_experiment(config, 42, 3, modes=modes)
        recorded = state_hash(trace)
        config["body"]["hunger_per_tick"] += 1
        modes["resident"] = "another experiment"
        self.assertEqual(state_hash(trace), recorded)
        self.assertEqual(state_hash(replay(trace)), state_hash(snapshot))
