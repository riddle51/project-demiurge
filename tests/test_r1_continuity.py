from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from demiurge.checkpoint import load_checkpoint, save_checkpoint
from demiurge.providers import ScriptedResidentProvider
from demiurge.research_dream import DreamVariant
from demiurge.runtime import Simulation
from demiurge.world import canonical, load_scenario, state_hash, strict_json


class Schedule(ScriptedResidentProvider):
    checkpoint_id = "r1-sleep-and-observe"

    def decide(self, context, tool_schema):
        view = context["messages"][-1]["data"]
        actor = view["self"]["id"]
        if actor == "ada" and view["tick"] == 1:
            return {"kind": "sleep"}
        if actor == "bo" and view["tick"] in (2, 3):
            return {"kind": "speak", "to": "ada", "text": f"message {view['tick']}"}
        return {"kind": "wait"}


class ContinuityTests(unittest.TestCase):
    def config(self):
        config = load_scenario()
        config["body"]["hunger_per_tick"] = 0
        return config

    def test_fallible_text_never_changes_objective_state_for_equal_decisions(self):
        results = []
        for variant in ("faithful", "partial", "wrong", "false"):
            run = Simulation(self.config(), 42, resident_provider=DreamVariant(Schedule(), variant))
            events = [e for _ in range(42) for e in run.step()]
            self.assertGreater(run.agents["ada"].epoch, 1)
            self.assertGreater(sum(e["kind"] == "dream" and e["ok"] for e in events), 1)
            if variant == "false":
                self.assertIn("I own a silver tower", run.agents["ada"].dream)
                self.assertNotIn("silver tower", canonical(run.kernel.world.snapshot()))
            results.append(state_hash(run.kernel.world.snapshot()))
        self.assertEqual(len(set(results)), 1)

    def test_invalid_dreams_preserve_context_and_archive_until_bounded_pause(self):
        for variant, reason in (("oversize", "invalid_dream"), ("empty", "invalid_dream"),
                                ("malformed", "invalid_dream"), ("timeout", "timeout"),
                                ("failure", "provider_error")):
            with self.subTest(variant=variant):
                run = Simulation(self.config(), 42, resident_provider=DreamVariant(Schedule(), variant))
                initial_events = run.step()
                old = canonical(run.agents["ada"].context())
                frames = [e for _ in range(10) for e in run.step()]
                tries = [e for e in frames if e["kind"] == "dream" and e["resident"] == "ada"]
                self.assertEqual([(e["ok"], e["reason"], e["epoch_after"]) for e in tries],
                                 [(False, reason, 0), (False, reason, 0)])
                self.assertTrue(run.agents["ada"].paused)
                self.assertEqual(canonical(run.agents["ada"].context()), old)
                self.assertEqual([m["text"] for m in run.agents["ada"].inbox], ["message 2", "message 3"])
                self.assertTrue(any(e["kind"] == "perceived" for e in initial_events))
                self.assertEqual(len([e for e in run.journal.entries if e["resident"] == "ada"
                                      and e["operation"] == "decide"]), 1)

    def test_resume_conserves_queued_speech_and_epoch_and_rejects_bad_file(self):
        provider = lambda: DreamVariant(Schedule(), "faithful")
        run = Simulation(self.config(), 23, resident_provider=provider())
        for _ in range(3):
            run.step()
        with TemporaryDirectory() as folder:
            path = Path(folder) / "checkpoint.json"
            save_checkpoint(run, path)
            with self.assertRaisesRegex(ValueError, "provider configuration"):
                load_checkpoint(path)
            resumed = load_checkpoint(path, resident_provider=provider())
            self.assertEqual(canonical(run.snapshot()), canonical(resumed.snapshot()))
            suffix = []
            for _ in range(27):
                events = resumed.step()
                suffix.extend(events)
                self.assertEqual(canonical(events), canonical(run.step()))
            self.assertEqual([e["message"]["text"] for e in suffix if e["kind"] == "speech_delivered"
                              and e["resident"] == "ada"], ["message 2", "message 3"])
            self.assertEqual(state_hash(run.snapshot()), state_hash(resumed.snapshot()))
            packed = strict_json(path.read_text())
            packed["checkpoint"]["state"]["world"]["tick"] += 1
            path.write_text(canonical(packed))
            with self.assertRaisesRegex(ValueError, "content digest"):
                load_checkpoint(path, resident_provider=provider())

    def test_death_on_wake_does_not_call_compact_for_dead_actor(self):
        config = self.config()
        config["body"].update(hunger_per_tick=1, starvation=6)
        run = Simulation(config, 42, resident_provider=Schedule())
        frames = [e for _ in range(6) for e in run.step()]
        self.assertTrue(any(e["kind"] == "starved" and e["resident"] == "ada" for e in frames))
        self.assertFalse(any(e["kind"] == "dream" and e["resident"] == "ada" for e in frames))

    def test_soft_budget_can_be_below_idle_context_without_immediately_pausing(self):
        config = self.config()
        config["context"]["soft_limit"] = 400
        run = Simulation(config, 42)
        events = run.step()
        self.assertTrue(any(e["kind"] == "perceived" and e["resident"] == "ada" for e in events))
        self.assertFalse(run.agents["ada"].paused)
        self.assertTrue(any(e["kind"] == "action" and e["resident"] == "ada" and e["forced"]
                            for tick in range(5) for e in run.step()))

    def test_sleeping_inbox_limit_records_rejected_deliveries(self):
        config = self.config()
        config["context"]["inbox_limit"] = 1
        run = Simulation(config, 42, resident_provider=Schedule())
        events = [e for _ in range(6) for e in run.step()]
        self.assertEqual([e["message"]["text"] for e in events if e["kind"] == "speech_delivered"],
                         ["message 2"])
        refused = [e for e in events if e["kind"] == "speech_undelivered"]
        self.assertEqual([(e["reason"], e["message"]["text"]) for e in refused],
                         [("inbox_full", "message 3")])
