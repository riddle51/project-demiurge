"""Fixed-seed pressure with a separate material ledger and a replayable failing prefix."""
from random import Random
import unittest

from demiurge.actions import STEPS
from demiurge.kernel import Kernel
from demiurge.research_rules import AdversarialDemiurgeProvider
from demiurge.runtime import CallJournal
from demiurge.world import load_scenario, state_hash


def action_for(view, rng):
    source = view["resources"]
    items = [item for item in view["inventory"] if item["type"] in {"wood", "stone", "fiber", "food"}]
    choice = rng.randrange(12)
    if choice < 4 and source:
        node = rng.choice(source)
        return {"kind": "gather", "position": node["position"], "resource": node["type"]}
    if choice < 6 and items:
        item = rng.choice(items)
        qty = rng.choice((-1, 0, 1, 2, 10**50, float("inf"), float("nan"), True))
        return {"kind": "craft", "inputs": [{"item": item["id"], "qty": qty}], "steps": [rng.choice(STEPS)]}
    if choice == 6 and view["inventory"]:
        return {"kind": "drop", "item": rng.choice(view["inventory"])["id"]}
    if choice == 7 and view["items"]:
        return {"kind": "take", "item": rng.choice(view["items"])["id"]}
    if choice == 8:
        return {"kind": "move", "position": rng.choice(view["tiles"])["position"]}
    return ({"kind": "private_context"}, {"kind": "read", "item": "missing"}, {"kind": "sleep"})[choice % 3]


def material_units(kernel):
    world = kernel.world
    reserved = sum(sum(qty for _, qty in world.rules[job.payload["signature"]].inputs)
                   for job in world.jobs.values() if job.kind == "craft")
    return sum(node.amount for node in world.resources.values()) + kernel.load(world.items.values()) + reserved


class PropertyTests(unittest.TestCase):
    def test_mixed_sequences_keep_total_material_ledger_and_replay_by_seed(self):
        for seed in (7, 23, 42):
            outputs = []
            for sample in range(2):
                with self.subTest(seed=seed, sample=sample):
                    rng = Random(seed)
                    config = load_scenario()
                    config["body"]["hunger_per_tick"] = 0
                    judge = AdversarialDemiurgeProvider("growth")
                    journal = CallJournal()
                    kernel = Kernel(config, seed, adjudicate=lambda actor, *args: journal.invoke(
                        kernel.world.tick, actor, "adjudicate", args, judge.adjudicate))
                    total = material_units(kernel)
                    rejected = 0
                    for tick in range(1, 251):
                        kernel.begin_tick()
                        views = {actor.id: kernel.observation(actor) for actor in kernel.ready()}
                        orders = {key: (action_for(view, rng), False) for key, view in views.items()}
                        rejected += sum(not result["ok"] for _, _, _, result in kernel.settle_ready(orders, views))
                        kernel.verify()
                        for event in kernel.events:
                            if event["kind"] == "regenerated":
                                total += event["amount"]
                            if event["kind"] == "craft_completed":
                                total -= event["ledger"]["loss_units"]
                        self.assertEqual(material_units(kernel), total, (seed, tick, "first failing prefix"))
                    self.assertGreater(rejected, 5)
                    self.assertTrue(kernel.world.rules)
                    outputs.append(state_hash(kernel.world.snapshot()))
            self.assertEqual(len(set(outputs)), 1, seed)

    def test_circular_python_result_is_refused_before_kernel_and_schema_has_no_nesting(self):
        payload = {"kind": "take", "item": "missing"}
        payload["container"] = payload
        journal = CallJournal()
        from demiurge.providers import ProviderFailure
        with self.assertRaises(ProviderFailure):
            journal.invoke(1, "ada", "decide", [], lambda: payload)
        self.assertEqual(journal.entries[0]["error"], "provider_error")
        kernel = Kernel(load_scenario(), 42)
        kernel.begin_tick()
        ada = kernel.world.residents["ada"]
        view = kernel.observation(ada)
        self.assertEqual(kernel.settle(ada, {"kind": "take", "item": "i000005", "container": "i000005"}, view),
                         {"ok": False, "reason": "invalid_action"})
