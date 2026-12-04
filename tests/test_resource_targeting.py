from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from demiurge.actions import tool_schema, valid_action
from demiurge.checkpoint import load_checkpoint, save_checkpoint
from demiurge.experiment import replay, run_experiment
from demiurge.kernel import Kernel
from demiurge.runtime import Simulation
from demiurge.world import canonical, load_scenario, state_hash


SCENE = Path("scenarios/valley-swm-resource.json")


class ResourceTargetingTests(unittest.TestCase):
    def setUp(self):
        scene = load_scenario(SCENE)
        scene["resources"].append({**scene["resources"][1], "position": [1, 2]})
        self.kernel = Kernel(scene, 42)
        self.kernel.begin_tick()
        self.ada = self.kernel.world.residents["ada"]

    def observed(self, position, resource_type):
        return next(row for row in self.kernel.observation(self.ada)["resources"]
                    if row["position"] == position and row["type"] == resource_type)

    def test_same_type_exact_node_and_audit_identity(self):
        west, north = (self.observed(position, "wood") for position in ((1, 2), (2, 1)))
        self.assertNotEqual(west["id"], north["id"])
        world = self.kernel.world
        before = {key: resource.amount for key, resource in world.resources.items()}
        action = {"kind": "gather", "resource": west["id"]}
        result = self.kernel.settle(self.ada, action, self.kernel.observation(self.ada))
        self.assertTrue(result["ok"])
        self.assertEqual(result["resource"], west["id"])
        self.assertEqual(result["item"]["type"], "wood")
        gathered = next(e for e in self.kernel.events if e["kind"] == "gathered")
        self.assertEqual((gathered["position"], gathered["resource"], gathered["resource_ref"]),
                         ((1, 2), "wood", west["id"]))
        self.assertEqual(before[(2, 1), "wood"], world.resources[(2, 1), "wood"].amount)
        self.assertEqual(before[(1, 2), "wood"] - result["item"]["qty"], world.resources[(1, 2), "wood"].amount)

    def test_depleted_and_regenerated_stock_use_same_authorized_ref(self):
        before = self.observed((2, 1), "wood")
        wood = self.kernel.world.resources[(2, 1), "wood"]
        wood.amount = 0
        action = {"kind": "gather", "resource": before["id"]}
        self.assertEqual(self.kernel.settle(self.ada, action, self.kernel.observation(self.ada)),
                         {"ok": False, "reason": "depleted", "resource": before["id"]})
        for _ in range(wood.regen_every):
            self.kernel.begin_tick()
        self.assertGreater(wood.amount, 0)
        self.assertEqual(before["id"], self.observed((2, 1), "wood")["id"])
        self.assertTrue(self.kernel.settle(self.ada, action, self.kernel.observation(self.ada))["ok"])

    def test_stale_movement_hidden_forged_and_out_of_range(self):
        from demiurge.semantic import Kind

        k = self.kernel
        original = k.observation(self.ada)
        north = self.observed((2, 1), "wood")["id"]
        hidden = k.refs.reference(Kind.RESOURCE, ((8, 8), "food"), "food")
        forged = "r_stone_" + north.rsplit("_", 1)[1]
        k.settle(self.ada, {"kind": "move", "position": [3, 2]}, original)
        k.begin_tick()
        action = {"kind": "gather", "resource": north}
        self.assertEqual(k.settle(self.ada, action, original), {"ok": False, "reason": "stale_observation"})
        for ref in (north, hidden, forged, "r_wood_00000000"):
            seen = k.observation(self.ada)
            snapshot = deepcopy(k.world.snapshot())
            result = k.settle(self.ada, {"kind": "gather", "resource": ref}, seen)
            self.assertEqual(result, {"ok": False, "reason": "inaccessible"})
            for key in ("resources", "items", "next_item"):
                self.assertEqual(snapshot[key], k.world.snapshot()[key])
            k.begin_tick()
            k.begin_tick()

    def test_v1_v2_and_v3_action_contracts_are_explicit(self):
        legacy = {"kind": "gather", "position": [2, 1], "resource": "wood"}
        direct = {"kind": "gather", "resource": self.observed((2, 1), "wood")["id"]}
        self.assertTrue(valid_action(legacy, 1))
        self.assertTrue(valid_action(legacy, 2))
        self.assertFalse(valid_action(legacy, 3))
        self.assertFalse(valid_action(direct, 2))
        self.assertTrue(valid_action(direct, 3))
        self.assertEqual(len(tool_schema(3)["actions"]), 15)
        self.assertEqual({k: v for k, v in tool_schema(3)["actions"].items() if k != "gather"},
                         {k: v for k, v in tool_schema(2)["actions"].items() if k != "gather"})

    def test_resource_identity_reaches_history_dream_replay_and_checkpoint(self):
        scene = load_scenario(SCENE)
        trace, end = run_experiment(scene, 42, 55)
        compacted = []

        def inspect(entry, args):
            if entry["operation"] == "compact":
                compacted.append((args[0]["messages"], entry.get("value", "")))

        self.assertEqual(state_hash(replay(trace, on_request=inspect)), state_hash(end))
        gathered = []
        for messages, dream in compacted:
            refs = [row["data"]["result"]["resource"] for row in messages
                    if row["kind"] == "feedback" and row["data"]["action"] == "gather"
                    and row["data"]["result"].get("resource") and row["data"]["result"]["ok"]]
            if refs:
                self.assertIn(refs[-1], dream)
                gathered.extend(refs)
        self.assertTrue(gathered)
        with TemporaryDirectory() as temp:
            path = Path(temp, "checkpoint.json")
            run = Simulation(scene, 42)
            for _ in range(20):
                run.step()
            save_checkpoint(run, path)
            resumed = load_checkpoint(path)
            for _ in range(35):
                self.assertEqual(canonical(run.step()), canonical(resumed.step()))
            self.assertEqual(state_hash(resumed.snapshot()), state_hash(end))

    def test_recipe_result_and_note_are_authorized_without_registry_broadcast(self):
        trace, _ = run_experiment(load_scenario(SCENE), 42, 70)
        records = []

        def capture(entry, args):
            if entry["operation"] == "decide":
                records.append((entry, args[0]))

        replay(trace, on_request=capture)
        self.assertTrue(any(entry["resident"] == "ada" and any(
            row["kind"] == "feedback" and row["data"]["action"] == "invent" and "rule" in row["data"]["result"]
            for row in context["messages"]
        ) for entry, context in records))
        bo = [context for entry, context in records if entry["resident"] == "bo"]
        self.assertTrue(any("target=stone_hatchet" in context["dream"] for context in bo))
        self.assertTrue(any(any(row["kind"] == "feedback" and row["data"]["action"] == "read"
                                and "target=stone_hatchet" in row["data"]["result"]["inscription"]["text"]
                                for row in context["messages"]) for context in bo))
        for entry, context in records:
            if entry["resident"] not in ("ada", "bo"):
                self.assertNotIn("stone_hatchet", canonical(context))
            self.assertNotIn("registry", context)
        self.assertFalse(any(entry["resident"] == "bo" and entry["operation"] == "adjudicate"
                             for entry in trace["calls"]))
