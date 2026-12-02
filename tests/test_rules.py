from copy import deepcopy
import unittest

from demiurge.kernel import Kernel
from demiurge.providers import FixtureDemiurgeProvider
from demiurge.world import load_scenario


class RuleTests(unittest.TestCase):
    def setup_kernel(self, alter=None):
        fixture = FixtureDemiurgeProvider()
        calls = []

        def adjudicate(resident, request, capabilities, rules):
            calls.append((resident, deepcopy(request)))
            request = deepcopy(request)
            request["steps"] = list(request["steps"])
            result = fixture.adjudicate(request, capabilities, rules)
            return alter(result) if alter else result

        kernel = Kernel(load_scenario(), 42, adjudicate=adjudicate)
        kernel.rule_source = fixture.mode
        return kernel, calls

    def recipe(self, kernel, resident, *, carrier=False):
        inputs = [("wood", 3), ("fiber", 2)] if carrier else [("wood", 2), ("stone", 1)]
        entries = []
        for material, qty in inputs:
            item = kernel.new_material(material, qty, resident)
            entries.append({"item": item.id, "qty": qty})
        return {"kind": "craft", "inputs": entries, "steps": ["shape", "weave" if carrier else "bind"]}

    def advance_to(self, kernel, tick):
        while kernel.world.tick < tick:
            kernel.begin_tick()
            kernel.verify()

    def act(self, kernel, resident, action):
        actor = kernel.world.residents[resident]
        return kernel.settle(actor, action, kernel.observation(actor))

    def test_unknown_then_same_tick_reuse_calls_fixture_once_and_reserves_distinct_inputs(self):
        kernel, calls = self.setup_kernel()
        first = self.recipe(kernel, "ada")
        second = self.recipe(kernel, "bo")
        second["inputs"].reverse()
        second["intent"] = "a different intention"
        kernel.begin_tick()
        ready = kernel.ready()
        seen = {actor.id: kernel.observation(actor) for actor in ready}
        for actor, action in zip(ready[:2], (first, second), strict=True):
            result = kernel.settle(actor, action, seen[actor.id])
            self.assertEqual(result["due"], 5)
        self.assertEqual(len(calls), 1)
        self.assertEqual(len(kernel.world.rules), 1)
        self.assertFalse(any(item.type in ("stone", "wood") for item in kernel.world.items.values()))
        self.assertEqual(self.act(kernel, "ada", first)["reason"], "not_ready")
        self.advance_to(kernel, 5)
        self.assertEqual(sum(item.type == "stone_hatchet" for item in kernel.world.items.values()), 2)
        completions = [event for event in kernel.events if event["kind"] == "craft_completed"]
        self.assertEqual(len(completions), 2)
        self.assertTrue(all(event["ledger"]["loss_units"] == 1 for event in completions))
        self.assertEqual(self.act(kernel, "ada", first)["reason"], "inaccessible")
        self.assertEqual(len(calls), 1)

    def test_malformed_and_policy_invalid_proposals_are_atomic(self):
        cases = [
            ("invalid_material_balance", lambda r: r["output"].update(material_units=4)),
            ("invalid_capability", lambda r: r["output"].update(capabilities=[{"kind": "teleport", "amount": 1}])),
            ("invalid_capability", lambda r: r["output"].update(capabilities=[{"kind": "cutting", "amount": True}])),
            ("invalid_duration", lambda r: r.update(duration=-1)),
            ("invalid_duration", lambda r: r.update(duration=999)),
            ("invalid_schema", lambda r: r.update(expression="run()")),
            ("invalid_schema", lambda r: r.update(schema_version=True)),
            ("invalid_durability", lambda r: r["output"].update(durability=0)),
            ("recipe_mismatch", lambda r: r["inputs"][0].update(qty=2)),
        ]
        for reason, invalid in cases:
            with self.subTest(reason=reason):
                def alter(result):
                    invalid(result)
                    return result
                kernel, calls = self.setup_kernel(alter)
                action = self.recipe(kernel, "ada")
                kernel.begin_tick()
                original_items = deepcopy(kernel.world.items)
                result = self.act(kernel, "ada", action)
                self.assertEqual(result["reason"], reason)
                self.assertEqual(len(calls), 1)
                self.assertEqual(kernel.world.items, original_items)
                self.assertFalse(kernel.world.rules)
                self.assertFalse(kernel.world.jobs)

    def test_conflicting_output_identity_cannot_replace_registered_rule(self):
        def alter(result):
            result["output"]["type"] = "same_type"
            return result

        kernel, calls = self.setup_kernel(alter)
        first = self.recipe(kernel, "ada")
        second = self.recipe(kernel, "bo", carrier=True)
        kernel.begin_tick()
        self.assertTrue(self.act(kernel, "ada", first)["ok"])
        original = deepcopy(kernel.world.rules)
        before = deepcopy(kernel.world.items)
        self.assertEqual(self.act(kernel, "bo", second)["reason"], "rule_conflict")
        self.assertEqual(len(calls), 2)
        self.assertEqual(kernel.world.items, before)
        self.assertEqual(kernel.world.rules, original)
        self.assertNotIn("bo", kernel.world.jobs)

    def test_ordered_steps_differ_and_fixture_refuses_unknown_recipe(self):
        kernel, calls = self.setup_kernel()
        reversed_steps = self.recipe(kernel, "ada")
        reversed_steps["steps"].reverse()
        kernel.begin_tick()
        before = deepcopy(kernel.world.items)
        self.assertEqual(self.act(kernel, "ada", reversed_steps)["reason"], "provider_rejected")
        self.assertEqual(before, kernel.world.items)
        self.assertEqual(len(calls), 1)

    def test_cutting_effect_stops_at_zero_durability(self):
        kernel, _ = self.setup_kernel()
        ration = kernel.inventory("ada")[0]
        kernel.consume(ration, ration.qty)
        craft = self.recipe(kernel, "ada")
        self.advance_to(kernel, 1)
        self.assertTrue(self.act(kernel, "ada", craft)["ok"])
        wood = kernel.world.resources[(2, 1), "wood"]
        wood.amount = wood.maximum
        gather = {"kind": "gather", "position": [2, 1], "resource": "wood"}
        for tick, quantity, bonus in ((5, 4, 2), (7, 4, 2), (9, 2, 0)):
            self.advance_to(kernel, tick)
            result = self.act(kernel, "ada", gather)
            self.assertEqual((result["item"]["qty"], result["bonus"]), (quantity, bonus))
        hatchet = next(item for item in kernel.inventory("ada") if item.type == "stone_hatchet")
        self.assertEqual(hatchet.durability, 0)
        self.assertEqual(kernel.load(kernel.inventory("ada")), 12)
        kernel.verify()

    def test_carrier_enables_extra_load_but_cannot_be_dropped_when_over_baseline(self):
        kernel, _ = self.setup_kernel()
        craft = self.recipe(kernel, "ada", carrier=True)
        self.advance_to(kernel, 1)
        self.assertTrue(self.act(kernel, "ada", craft)["ok"])
        self.advance_to(kernel, 5)
        carrier = next(item for item in kernel.inventory("ada") if item.type == "woven_carrier")
        kernel.new_material("fiber", 6, "ada")
        gather = {"kind": "gather", "position": [2, 1], "resource": "wood"}
        for tick, quantity in ((5, 2), (7, 2), (9, 1)):
            self.advance_to(kernel, tick)
            self.assertEqual(self.act(kernel, "ada", gather)["item"]["qty"], quantity)
            self.assertTrue(any(event["kind"] == "capability_used" for event in kernel.events))
        self.advance_to(kernel, 11)
        self.assertEqual(self.act(kernel, "ada", gather)["reason"], "capacity")
        self.advance_to(kernel, 13)
        self.assertEqual(self.act(kernel, "ada", {"kind": "drop", "item": carrier.id})["reason"], "capacity")
        self.assertEqual(carrier.holder, "ada")
        kernel.verify()

    def test_manufactured_inscription_capability_enforces_limit_and_attribution(self):
        def accept(resident, request, capabilities, rules):
            return {"schema_version": 1, "decision": "accept", "inputs": request["inputs"],
                    "steps": list(request["steps"]), "duration": 1,
                    "output": {"type": "tablet", "label": "Tablet", "material_units": 1, "durability": 4,
                               "capabilities": [{"kind": "inscription", "chars": 8}]}}

        kernel = Kernel(load_scenario(), 42, adjudicate=accept)
        raw = kernel.new_material("wood", 1, "ada")
        self.advance_to(kernel, 1)
        result = self.act(kernel, "ada", {"kind": "craft", "inputs": [{"item": raw.id, "qty": 1}],
                                          "steps": ["inscribe"]})
        self.assertTrue(result["ok"])
        self.advance_to(kernel, 2)
        tablet = next(item for item in kernel.inventory("ada") if item.type == "tablet")
        self.assertEqual(self.act(kernel, "ada", {"kind": "write", "item": tablet.id,
                                                   "text": "123456789"})["reason"], "unwritable")
        self.advance_to(kernel, 3)
        self.assertTrue(self.act(kernel, "ada", {"kind": "write", "item": tablet.id, "text": "Hello Bo"})["ok"])
        self.advance_to(kernel, 4)
        self.assertTrue(self.act(kernel, "ada", {"kind": "drop", "item": tablet.id})["ok"])
        self.advance_to(kernel, 5)
        result = self.act(kernel, "bo", {"kind": "read", "item": tablet.id})
        self.assertEqual(result["inscription"], {"text": "Hello Bo", "author": "ada", "tick": 3})
