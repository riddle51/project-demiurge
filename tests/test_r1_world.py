from copy import deepcopy
import itertools
from random import Random
import unittest

from demiurge.kernel import Kernel
from demiurge.research_rules import AdversarialDemiurgeProvider
from demiurge.world import load_scenario, state_hash


def laboratory(case="growth", **overrides):
    config = load_scenario()
    config.update(overrides)
    provider = AdversarialDemiurgeProvider(case)
    return Kernel(config, 42, adjudicate=lambda actor, *args: provider.adjudicate(*args))


def act(kernel, action, who="ada"):
    actor = kernel.world.residents[who]
    return kernel.settle(actor, action, kernel.observation(actor))


def craft(kernel, material, steps=("shape",), who="ada"):
    return act(kernel, {"kind": "craft", "inputs": [{"item": material.id, "qty": 1}],
                        "steps": list(steps)}, who)


class BoundaryTests(unittest.TestCase):
    def test_old_or_foreign_observation_cannot_spend_another_turn(self):
        k = laboratory()
        ada, bo = (k.world.residents[key] for key in ("ada", "bo"))
        k.begin_tick()
        view = k.observation(ada)
        gather = {"kind": "gather", "position": [2, 1], "resource": "wood"}
        self.assertTrue(k.settle(ada, gather, view)["ok"])
        self.assertEqual(k.settle(ada, gather, view)["reason"], "not_ready")
        k.begin_tick()
        k.begin_tick()
        same = k.world.snapshot()
        for invalid in (view, k.observation(bo)):
            self.assertEqual(k.settle(ada, gather, invalid), {"ok": False, "reason": "stale_observation"})
            self.assertEqual(k.world.snapshot(), same)

    def test_last_wear_on_combined_tool_preserves_effective_capacity(self):
        k = laboratory("multi_tool", base_capacity=2)
        k.begin_tick()
        self.assertTrue(craft(k, k.inventory("ada")[0])["ok"])
        k.begin_tick()
        result = act(k, {"kind": "gather", "position": [2, 1], "resource": "wood"})
        k.verify()
        self.assertEqual(result["item"]["qty"], 2)
        tool = next(item for item in k.inventory("ada") if item.type.startswith("sample"))
        self.assertEqual(tool.durability, 1)

    def test_fixed_mode_starts_with_rules_and_never_calls_judge(self):
        k = laboratory("exception", rule_mode="fixed")
        self.assertEqual(len(k.world.rules), 2)
        k.begin_tick()
        self.assertEqual(craft(k, k.inventory("ada")[0])["reason"], "fixed_registry")
        self.assertFalse(any(event["kind"] == "adjudication_requested" for event in k.events))

    def test_invalid_numeric_state_is_rejected(self):
        for value in (float("nan"), float("inf"), True, 1.5):
            with self.subTest(value=value):
                k = laboratory()
                item = next(item for item in k.world.items.values() if item.type == "field_note")
                item.qty = value
                with self.assertRaises(ValueError):
                    k.verify()

    def test_refusal_is_atomic_for_every_rule_variant(self):
        for case in ("free", "overflow", "unknown_capability", "unknown_field", "recursive", "condition",
                     "reject", "exception", "malformed"):
            with self.subTest(case=case):
                k = laboratory(case)
                k.begin_tick()
                before = k.world.snapshot()
                result = craft(k, k.inventory("ada")[0])
                self.assertFalse(result["ok"])
                after = k.world.snapshot()
                for field in ("items", "next_item", "jobs", "rules", "resources"):
                    self.assertEqual(before[field], after[field])
                self.assertTrue(any(event["kind"] == "adjudication_rejected" for event in k.events))

    def test_distinct_ordered_procedures_grow_registry_then_reuse(self):
        k = laboratory()
        k.config["body"]["hunger_per_tick"] = 0
        for steps in itertools.product(("cut", "shape", "bind"), repeat=3):
            k.begin_tick()
            for item in k.inventory("ada"):
                if item.type != "food":
                    k.transfer(item, position=(2, 2))
            self.assertTrue(craft(k, k.new_material("fiber", 1, "ada"), steps)["ok"])
            k.verify()
        self.assertEqual(len(k.world.rules), 27)
        k.begin_tick()
        self.assertTrue(craft(k, k.new_material("fiber", 1, "ada"), ("cut", "cut", "cut"))["ok"])
        self.assertFalse(any(event["kind"] == "adjudication_requested" for event in k.events))
        self.assertEqual(len(k.world.rules), 27)

    def test_starvation_interrupts_pending_craft_and_releases_inputs_once(self):
        config = load_scenario()
        config["body"]["starvation"] = 3
        k = Kernel(config, 42, adjudicate=lambda actor, *args: {
            **AdversarialDemiurgeProvider("growth").adjudicate(*args), "duration": 4,
        })
        k.begin_tick()
        raw = k.inventory("ada")[0]
        self.assertTrue(craft(k, raw)["ok"])
        k.begin_tick()
        k.begin_tick()
        refunds = [e for e in k.events if e["kind"] == "craft_interrupted"]
        self.assertEqual(len(refunds), 1)
        self.assertEqual(refunds[0]["inputs"], [{"type": "food", "qty": 1}])
        self.assertNotIn("ada", k.world.jobs)
        self.assertEqual(sum(i.qty for i in k.world.items.values() if i.type == "food"), 8)
        self.assertEqual(len(k.world.rules), 1)
        for _ in range(6):
            k.begin_tick()
            self.assertFalse([e for e in k.events if e["kind"] in ("craft_completed", "craft_interrupted")])
            k.verify()
