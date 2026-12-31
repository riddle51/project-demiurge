"""Isolated SWM v2 settlement checks. See README.md for provenance."""
import hashlib
import importlib.util
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
sys.path.insert(0, str(ROOT))
from demiurge.providers import FixtureDemiurgeProvider
from demiurge.runtime import Simulation
from demiurge.world import load_scenario, canonical


def candidate():
    src = ROOT / "demiurge/kernel.py"
    if hashlib.sha256(src.read_bytes()).hexdigest() != "01a06ee91e244b1146e013ef15243497ea4980119103cb3a3421db58cbf0df55":
        raise RuntimeError("unexpected kernel version")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "kernel.py"
        shutil.copyfile(src, path)
        subprocess.run(["patch", "-s", "-F0", path.name, "-i", str(HERE / "kernel.patch")],
                       cwd=tmp, check=True)
        spec = importlib.util.spec_from_file_location("demiurge._atomic", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod.Kernel


Kernel = candidate()


def config():
    scene = load_scenario()
    scene["world_model_version"] = 2
    scene["durations"]["invent"] = 2
    return scene


def ledger(k):
    snap = k.world.snapshot()
    return {key: snap[key] for key in ("items", "rules", "next_item")}


def setup(case="normal"):
    def judge(actor, request, caps, relevant):
        p = FixtureDemiurgeProvider().adjudicate(request, caps, relevant)
        if case in ("reject", "clarify"):
            return {"schema_version": request["schema_version"], "decision": case}
        if case == "process":
            p["steps"] = ["shape"]
        if case == "function":
            p["output"]["capabilities"][0]["amount"] = 999
        if case == "conflict" and actor == "bo":
            p["output"]["durability"] += 1
        return p

    k = Kernel(dict(config(), base_capacity=24), 42, adjudicate=judge)
    k.begin_tick()
    return k, k.world.residents["ada"]


def request(k, r):
    parts = [k.new_material(t, n, r.id) for t, n in (("stone", 1), ("wood", 2))]
    return {"kind": "invent", "goal": "Make a tool for harvesting wood.", "steps": ["shape", "bind"],
            "inputs": [{"item": k.item_ref(it), "qty": it.qty} for it in parts]}, parts


class Atomic(unittest.TestCase):
    def advance(self, k, r, duration):
        end = k.world.tick + duration
        self.assertEqual(r.next_ready_tick, end)
        for _ in range(duration):
            self.assertNotIn(r, k.ready())
            k.begin_tick()
            k.verify()
        self.assertIn(r, k.ready())
        self.assertEqual(k.world.tick, end)

    def test_early(self):
        for case, reason in dict(short="invalid_material_inputs", process="recipe_mismatch",
                                 function="invalid_capability", reject="provider_rejected",
                                 clarify="clarify", duplicate="invalid_action",
                                 access="inaccessible").items():
            with self.subTest(case=case):
                k, r = setup(case)
                action, parts = request(k, r)
                seen = k.observation(r)
                if case == "short":
                    action["inputs"][0]["qty"] += 1
                if case == "duplicate":
                    action["inputs"] *= 2
                if case == "access":
                    k.transfer(parts[1], holder="bo")
                before = ledger(k)
                self.assertEqual(k.settle(r, action, seen), {"ok": False, "reason": reason})
                self.assertFalse(k.world.jobs)
                self.assertEqual(ledger(k), before)
                self.advance(k, r, k.config["durations"]["wait" if case == "duplicate" else "invent"])
                self.assertEqual(ledger(k), before)

    def test_interruption_and_no_substitution(self):
        for case in ("transfer", "short", "death"):
            with self.subTest(case=case):
                k, r = setup()
                action, parts = request(k, r)
                before = ledger(k)
                seen = k.observation(r)
                self.assertEqual(k.settle(r, action, dict(seen, tick=0))["reason"], "stale_observation")
                self.assertIn(r, k.ready())
                self.assertEqual(k.settle(r, action, seen), {"ok": True, "due": 5})
                self.assertEqual(k.settle(r, action, seen)["reason"], "not_ready")
                self.assertEqual(ledger(k), before)
                if case == "death":
                    r.hunger = k.config["body"]["starvation"] - 1
                    k.begin_tick()
                    k.verify()
                    self.assertFalse(r.alive)
                    for it in before["items"].values():
                        if it["holder"] == r.id:
                            it.update(holder=None, position=r.position)
                else:
                    if case == "transfer":
                        k.transfer(parts[1], holder="bo")
                        k.new_material("wood", 2, r.id)
                    else:
                        k.consume(parts[1], 1)
                    before = ledger(k)
                    self.advance(k, r, 4)
                self.assertFalse(k.world.jobs)
                self.assertEqual(ledger(k), before)
                self.assertEqual([e["released"] for e in k.events if e["kind"] == "craft_interrupted"], [[]])

    def test_success_and_reuse(self):
        k, r = setup()
        for n in (1, 2):
            action, parts = request(k, r)
            if n == 2:
                action = dict(kind="craft", target="stone_hatchet", inputs=action["inputs"])
            before = ledger(k)
            self.assertTrue(k.settle(r, action, k.observation(r))["ok"])
            self.assertEqual(ledger(k), before)
            self.advance(k, r, 4)
            self.assertEqual(len(k.world.rules), 1)
            self.assertFalse(any(it.id in k.world.items for it in parts))
            self.assertEqual(sum(it.type == "stone_hatchet" for it in k.inventory(r.id)), n)
            self.assertEqual(k.world.next_item, before["next_item"] + 1)
            record, = [e["ledger"] for e in k.events if e["kind"] == "craft_completed"]
            self.assertEqual((record["input_units"], record["output_units"], record["loss_units"]), (3, 2, 1))

    def test_same_tick_conflict(self):
        k, r = setup("conflict")
        b = k.world.residents["bo"]
        a, _ = request(k, r)
        other, original = request(k, b)
        before = ledger(k)
        rows = list(k.settle_ready({"bo": (other, False), "ada": (a, False)},
                                   {x.id: k.observation(x) for x in (b, r)}))
        self.assertEqual([row[-1]["due"] for row in rows], [5, 5])
        self.assertEqual(ledger(k), before)
        self.advance(k, b, 4)
        self.assertEqual(len(k.world.rules), 1)
        self.assertEqual(k.world.next_item, before["next_item"] + 1)
        for it in original:
            self.assertEqual(ledger(k)["items"][it.id], before["items"][it.id])
        self.assertEqual([(e["resident"], e["reason"]) for e in k.events
                          if e["kind"] == "craft_interrupted"], [("bo", "rule_conflict")])

    def test_runtime(self):
        with patch("demiurge.runtime.Kernel", Kernel):
            sim = Simulation(config(), 42)
            for _ in range(25):
                canonical(sim.step())
                if any(e["kind"] == "craft_completed" for e in sim.kernel.events):
                    return
            self.fail("no completed craft")


if __name__ == "__main__":
    unittest.main(verbosity=2)
