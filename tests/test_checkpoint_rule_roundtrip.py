"""Offline regression tests for checkpoint rule round-trip and deferred settlement diagnostics."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from demiurge.checkpoint import load_checkpoint, save_checkpoint
from demiurge.providers import ScriptedResidentProvider
from demiurge.runtime import Simulation
from demiurge.world import canonical, load_scenario, state_hash


HATCHET = "Make a tool for harvesting wood."


class RepeatedInventResident:
    mode = "test_repeated_invent"
    checkpoint_id = "test-repeated-invent-v1"

    def __init__(self):
        self.fallback = ScriptedResidentProvider()

    def decide(self, context, schema):
        view = context["messages"][-1]["data"]
        stone = next((item for item in view["inventory"] if item["type"] == "stone"), None)
        wood = next((item for item in view["inventory"] if item["type"] == "wood"), None)
        if stone and wood and stone["qty"] >= 1 and wood["qty"] >= 2:
            return {
                "kind": "invent", "goal": HATCHET, "steps": ["shape", "bind"],
                "inputs": [{"item": stone["id"], "qty": 1}, {"item": wood["id"], "qty": 2}],
            }
        return {"kind": "wait"}

    def compact(self, context, budget):
        return self.fallback.compact(context, budget)


class SingleInventResident:
    mode = "test_single_invent"
    checkpoint_id = "test-single-invent-v1"

    def __init__(self):
        self.fallback = ScriptedResidentProvider()

    def decide(self, context, schema):
        view = context["messages"][-1]["data"]
        if view["tick"] == 1:
            stone = next((item for item in view["inventory"] if item["type"] == "stone"), None)
            wood = next((item for item in view["inventory"] if item["type"] == "wood"), None)
            if stone and wood:
                return {
                    "kind": "invent", "goal": HATCHET, "steps": ["shape", "bind"],
                    "inputs": [{"item": stone["id"], "qty": 1}, {"item": wood["id"], "qty": 2}],
                }
        return {"kind": "wait"}

    def compact(self, context, budget):
        return self.fallback.compact(context, budget)


def scene(version=2, *, deferred=False, fixed=False):
    path = Path("scenarios/valley-swm-resource.json") if version == 3 else Path("scenarios/valley-swm.json")
    config = load_scenario(path)
    config["deferred_craft_settlement"] = deferred
    config["base_capacity"] = 24
    if fixed:
        config["rule_mode"] = "fixed"
    config["context"].update(input_limit=65536, soft_limit=60000, dream_limit=2048, decision_reserve=4000)
    return config


def make_sim(version, *, deferred, provider):
    run = Simulation(scene(version, deferred=deferred), 42, resident_provider=provider)
    for material, qty in (("stone", 2), ("wood", 4)):
        run.kernel.new_material(material, qty, "ada")
    return run


def invent_results(events):
    return [event["result"] for event in events
            if event.get("resident") == "ada" and event["kind"] == "action"
            and event["action"]["kind"] == "invent"]


class CheckpointRuleRoundTripTests(unittest.TestCase):
    def test_repeat_invention_matches_uninterrupted_after_recovery(self):
        for version in (2, 3):
            for deferred in (False, True):
                with self.subTest(version=version, deferred=deferred), TemporaryDirectory() as folder:
                    path = Path(folder, "checkpoint.json")
                    run = make_sim(version, deferred=deferred, provider=RepeatedInventResident())
                    first = run.step()
                    self.assertEqual([(result["ok"], result["due"]) for result in invent_results(first)],
                                     [(True, 5)])
                    self.assertIn("ada", run.kernel.world.jobs)
                    save_checkpoint(run, path)
                    restored = load_checkpoint(path, resident_provider=RepeatedInventResident())
                    self.assertEqual(run.kernel.world.rules, restored.kernel.world.rules)
                    events = []
                    for _ in range(9):
                        run_events = run.step()
                        restored_events = restored.step()
                        self.assertEqual(canonical(run_events), canonical(restored_events))
                        events.extend(restored_events)
                    self.assertEqual([(result["ok"], result["due"]) for result in invent_results(events)],
                                     [(True, 9)])
                    self.assertEqual(state_hash(run.snapshot()), state_hash(restored.snapshot()))
                    self.assertEqual(len(restored.kernel.world.rules), 1)
                    self.assertEqual(sum(item.type == "stone_hatchet" for item in restored.kernel.inventory("ada")), 2)

    def test_interruption_matches_uninterrupted_after_recovery(self):
        for version in (2, 3):
            with self.subTest(version=version), TemporaryDirectory() as folder:
                path = Path(folder, "checkpoint.json")
                run = make_sim(version, deferred=True, provider=SingleInventResident())
                run.step()
                save_checkpoint(run, path)
                restored = load_checkpoint(path, resident_provider=SingleInventResident())
                parts = run.kernel.world.jobs["ada"].payload["parts"]
                wood_id = next(item_id for item_id, material, _ in parts if material == "wood")
                run.kernel.transfer(run.kernel.world.items[wood_id], holder="bo")
                restored.kernel.transfer(restored.kernel.world.items[wood_id], holder="bo")
                interrupted = []
                for _ in range(4):
                    events = run.step()
                    self.assertEqual(canonical(events), canonical(restored.step()))
                    interrupted.extend(event for event in events if event["kind"] == "craft_interrupted")
                self.assertEqual([(event["resident"], event["reason"]) for event in interrupted],
                                 [("ada", "inaccessible")])
                self.assertFalse(restored.kernel.world.rules)
                self.assertEqual(state_hash(run.snapshot()), state_hash(restored.snapshot()))

    def test_fixed_registry_checkpoint_roundtrip_matches_uninterrupted(self):
        for version in (2, 3):
            for deferred in (False, True):
                with self.subTest(version=version, deferred=deferred), TemporaryDirectory() as folder:
                    path = Path(folder, "checkpoint.json")
                    run = Simulation(scene(version, deferred=deferred, fixed=True), 42)
                    for _ in range(30):
                        if run.kernel.world.jobs.get("ada") and run.kernel.world.jobs["ada"].kind == "craft":
                            break
                        run.step()
                    else:
                        self.fail("no fixed-registry craft job")
                    save_checkpoint(run, path)
                    restored = load_checkpoint(path)
                    self.assertEqual(run.kernel.world.rules, restored.kernel.world.rules)
                    self.assertEqual(len(restored.kernel.world.rules), 2)
                    self.assertTrue(all(type(rule.steps) is tuple for rule in restored.kernel.world.rules.values()))
                    for _ in range(10):
                        self.assertEqual(canonical(run.step()), canonical(restored.step()))
                    self.assertEqual(len(restored.kernel.world.rules), 2)
                    self.assertTrue(any(item.type == "stone_hatchet" for item in restored.kernel.inventory("ada")))
                    self.assertEqual(state_hash(run.snapshot()), state_hash(restored.snapshot()))

    def test_tight_budget_pause_logs_pending_craft_settlement(self):
        config = load_scenario(Path("scenarios/valley-swm.json"))
        config["deferred_craft_settlement"] = True
        config["base_capacity"] = 24
        config["context"].update(input_limit=4800, soft_limit=4600, dream_limit=512, decision_reserve=300)
        run = Simulation(config, 42, resident_provider=SingleInventResident())
        for material, qty in (("stone", 1), ("wood", 2)):
            run.kernel.new_material(material, qty, "ada")
        events = []
        for _ in range(12):
            events.extend(run.step())
        self.assertTrue(run.agents["ada"].paused)
        self.assertEqual([entry["data"]["action"] for entry in run.agents["ada"].deferred],
                         ["craft_settlement"])
        undelivered = [event for event in events if event["kind"] == "craft_outcome_undelivered"]
        self.assertEqual(len(undelivered), 1)
        self.assertEqual(undelivered[0]["resident"], "ada")
        self.assertEqual(undelivered[0]["reason"], "pending_feedback_exceeds_budget")
        self.assertEqual(undelivered[0]["outcome"]["status"], "completed")


if __name__ == "__main__":
    unittest.main(verbosity=2)
