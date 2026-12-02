from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

from demiurge.experiment import replay, run_experiment, summary_for, viewer_html, write_experiment
from demiurge.world import canonical, load_scenario, state_hash


class PlaybackTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.config = load_scenario()
        cls.trace, cls.snapshot = run_experiment(cls.config, 42, 120)

    def test_same_seed_and_configuration_reproduce_trace_and_state(self):
        second, snapshot = run_experiment(self.config, 42, 120)
        self.assertEqual(self.trace["final_state_hash"], second["final_state_hash"])
        self.assertEqual(state_hash(self.trace), state_hash(second))
        self.assertEqual(state_hash(self.snapshot), state_hash(snapshot))
        other, _ = run_experiment(self.config, 43, 120)
        self.assertNotEqual(self.trace["final_world_hash"], other["final_world_hash"])

    def test_recording_replays_without_calling_any_provider(self):
        class OfflineBomb:
            def invoked(self, *args):
                raise AssertionError("providers are unavailable during replay")

            decide = compact = adjudicate = invoked

        recording = json.loads(canonical(self.trace))
        reconstructed = replay(recording, resident_provider=OfflineBomb(), demiurge_provider=OfflineBomb())
        self.assertEqual(state_hash(reconstructed), self.trace["final_state_hash"])

    def test_replay_detects_frame_and_tape_tampering(self):
        trace = deepcopy(self.trace)
        trace["frames"][1]["residents"]["ada"]["hunger"] = 999
        with self.assertRaisesRegex(ValueError, "frame data differs"):
            replay(trace)
        trace = deepcopy(self.trace)
        trace["calls"][0]["request_hash"] = "incorrect"
        with self.assertRaisesRegex(ValueError, "provider request mismatch"):
            replay(trace)
        trace = deepcopy(self.trace)
        trace["calls"].append(trace["calls"][0])
        with self.assertRaisesRegex(ValueError, "unused provider"):
            replay(trace)

    def test_default_trace_proves_the_requested_event_chain(self):
        events = [event for frame in self.trace["frames"] for event in frame["events"]]
        by_kind = {key: [event for event in events if event["kind"] == key]
                   for key in ("rule_registered", "capability_used", "written", "read", "dream",
                               "rule_reused", "adjudication_rejected", "craft_completed")}
        registered, = by_kind["rule_registered"]
        use, = by_kind["capability_used"]
        written, = by_kind["written"]
        read, = by_kind["read"]
        reused, = by_kind["rule_reused"]
        rejected, = by_kind["adjudication_rejected"]
        self.assertEqual(registered["rule"], reused["rule"])
        self.assertEqual(written["inscription"], read["inscription"])
        self.assertNotEqual(written["resident"], read["resident"])
        self.assertEqual((use["quantity"], use["bonus"]), (4, 2))
        self.assertEqual(rejected["reason"], "provider_rejected")
        completed, replica = by_kind["craft_completed"]
        self.assertEqual(completed["item"], use["item"])
        self.assertEqual(replica["resident"], reused["resident"])
        learner_dream = next(dream for dream in by_kind["dream"] if dream["ok"]
                             and dream["resident"] == read["resident"]
                             and read["inscription"]["text"] in dream["dream"])
        chain = [event["tick"] for event in (registered, completed, use, written, read, learner_dream, reused, replica)]
        self.assertEqual(chain, sorted(set(chain)))
        self.assertEqual(len([call for call in self.trace["calls"]
                              if call["operation"] == "adjudicate"]), 2)
        self.assertTrue(all(resident["alive"] for resident in self.snapshot["world"]["residents"].values()))
        self.assertTrue(all(not state["paused"] for state in self.snapshot["runtime"].values()))

    def test_outputs_are_readable_and_playback_embeds_escaped_data(self):
        unsafe = '</script><script>document.body.dataset.injected="yes"</script>'
        trace = deepcopy(self.trace)
        trace["scenario"]["name"] = unsafe
        with tempfile.TemporaryDirectory() as folder:
            write_experiment(folder, trace, self.snapshot)
            path = Path(folder)
            self.assertEqual(json.loads((path / "trace.json").read_text())["scenario"]["name"], unsafe)
            self.assertEqual(state_hash(json.loads((path / "snapshot.json").read_text())), trace["final_state_hash"])
            self.assertEqual(json.loads((path / "summary.json").read_text()), summary_for(trace, self.snapshot))
            self.assertNotIn(unsafe, viewer_html(trace))
            self.assertIn(r"\u003c/script\u003e", (path / "index.html").read_text())
