"""Offline integration tests for opt-in deferred crafting on the formal SWM v2/v3 pipeline."""

from collections import deque
from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from demiurge.checkpoint import load_checkpoint, save_checkpoint
from demiurge.experiment import replay, run_experiment
from demiurge.kernel import Kernel
from demiurge.providers import FixtureDemiurgeProvider, ProviderFailure, ScriptedResidentProvider
from demiurge.rules import CAPABILITIES, SWM_VERSION, proposal_shape
from demiurge.runtime import Simulation
from demiurge.text_adapter import ChatEndpoint, Endpoint, TextDemiurgeProvider, configured_providers
from demiurge.world import canonical, load_scenario, state_hash, strict_json


HATCHET = "Make a tool for harvesting wood."
MARKER = "Make a marker for inscriptions."
PAIR = ["shape", "bind"]


def config(version=2, *, deferred=True):
    path = Path("scenarios/valley-swm-resource.json") if version == 3 else Path("scenarios/valley-swm.json")
    scene = load_scenario(path)
    scene["deferred_craft_settlement"] = deferred
    return scene


def ledger(kernel):
    snap = kernel.world.snapshot()
    return {key: snap[key] for key in ("items", "rules", "next_item")}


def setup(case="normal", version=2):
    def judge(actor, request, caps, relevant):
        proposal = FixtureDemiurgeProvider().adjudicate(request, caps, relevant)
        if case in ("reject", "clarify"):
            return {"schema_version": request["schema_version"], "decision": case}
        if case == "process":
            proposal["steps"] = ["shape"]
        elif case == "function":
            proposal["output"]["capabilities"][0]["amount"] = 999
        elif case == "balance":
            proposal["output"]["material_units"] = 99
        elif case == "bad_output":
            proposal["output"]["type"] = "resource_fake"
        elif case == "conflict" and actor == "bo":
            proposal["output"]["durability"] += 1
        return proposal

    scene = config(version)
    scene["base_capacity"] = 24
    kernel = Kernel(scene, 42, adjudicate=judge)
    kernel.begin_tick()
    return kernel, kernel.world.residents["ada"]


def invent_request(kernel, resident):
    parts = [kernel.new_material(kind, qty, resident.id) for kind, qty in (("stone", 1), ("wood", 2))]
    return {
        "kind": "invent", "goal": HATCHET, "steps": list(PAIR),
        "inputs": [{"item": kernel.item_ref(item), "qty": item.qty} for item in parts],
    }, parts


def envelope(value):
    return json.dumps({"choices": [{"message": {"content": json.dumps(value)}}]}).encode()


class FakeTransport:
    def __init__(self, *responses):
        self.responses = deque(responses)
        self.requests = []

    def __call__(self, endpoint, headers, body, timeout):
        self.requests.append((endpoint, headers, json.loads(body), timeout))
        return self.responses.popleft()


class DeferredScenarioValidationTests(unittest.TestCase):
    def test_requires_bool_and_swm_v2_or_higher(self):
        v1 = load_scenario()
        v1["deferred_craft_settlement"] = True
        with self.assertRaisesRegex(ValueError, "requires SWM v2"):
            Kernel(v1, 42)
        v2 = config(2)
        v2["deferred_craft_settlement"] = "yes"
        with self.assertRaisesRegex(ValueError, "deferred_craft_settlement"):
            Kernel(v2, 42)


class DeferredKernelIntegrationTests(unittest.TestCase):
    def advance(self, kernel, resident, duration):
        end = kernel.world.tick + duration
        self.assertEqual(resident.next_ready_tick, end)
        for _ in range(duration):
            self.assertNotIn(resident, kernel.ready())
            kernel.begin_tick()
            kernel.verify()
        self.assertIn(resident, kernel.ready())
        self.assertEqual(kernel.world.tick, end)

    def test_unified_illegal_attempts_consume_time_only(self):
        cases = (
            ("short", "invalid_material_inputs"),
            ("access", "inaccessible"),
            ("process", "recipe_mismatch"),
            ("function", "invalid_capability"),
            ("balance", "invalid_material_balance"),
            ("bad_output", "invalid_output"),
            ("reject", "provider_rejected"),
            ("clarify", "clarify"),
            ("duplicate", "invalid_action"),
        )
        for case, reason in cases:
            with self.subTest(case=case):
                k, r = setup(case)
                action, parts = invent_request(k, r)
                seen = k.observation(r)
                if case == "short":
                    action["inputs"][0]["qty"] += 1
                elif case == "duplicate":
                    action["inputs"] = action["inputs"] * 2
                elif case == "access":
                    k.transfer(parts[1], holder="bo")
                before = ledger(k)
                self.assertEqual(k.settle(r, action, seen), {"ok": False, "reason": reason})
                self.assertFalse(k.world.jobs)
                self.assertEqual(ledger(k), before)
                expected_duration = k.config["durations"]["wait" if case == "duplicate" else "invent"]
                self.advance(k, r, expected_duration)
                self.assertEqual(ledger(k), before)

    def test_produce_illegal_attempts_consume_time_only(self):
        k, r = setup()
        # Register two recipes for stone_marker so omitting recipe yields recipe_required.
        for steps in (PAIR, ["shape", "inscribe"]):
            parts = [k.new_material(kind, qty, r.id) for kind, qty in (("stone", 1), ("wood", 2))]
            action = {
                "kind": "invent", "goal": MARKER, "steps": steps,
                "inputs": [{"item": k.item_ref(item), "qty": item.qty} for item in parts],
            }
            self.assertEqual(k.settle(r, action, k.observation(r)), {"ok": True, "due": k.world.tick + 3})
            self.advance(k, r, 3)

        parts = [k.new_material(kind, qty, r.id) for kind, qty in (("stone", 1), ("wood", 2))]
        inputs = [{"item": k.item_ref(item), "qty": item.qty} for item in parts]
        for action, reason in (
            ({"kind": "craft", "target": "missing_type", "inputs": inputs}, "recipe_unavailable"),
            ({"kind": "craft", "target": "stone_marker", "inputs": inputs}, "recipe_required"),
            ({"kind": "craft", "target": "stone_marker", "inputs": [{**inputs[0], "qty": 2}, inputs[1]]},
             "invalid_material_inputs"),
        ):
            with self.subTest(reason=reason):
                before = ledger(k)
                self.assertEqual(k.settle(r, action, k.observation(r)), {"ok": False, "reason": reason})
                self.assertFalse(k.world.jobs)
                self.assertEqual(ledger(k), before)
                self.advance(k, r, k.config["durations"]["craft"])
                self.assertEqual(ledger(k), before)

    def test_interruption_no_duplication_and_no_substitution(self):
        for case in ("transfer", "short", "death"):
            with self.subTest(case=case):
                k, r = setup()
                action, parts = invent_request(k, r)
                before = ledger(k)
                seen = k.observation(r)
                self.assertEqual(k.settle(r, action, {**seen, "tick": 0}), {"ok": False, "reason": "stale_observation"})
                self.assertIn(r, k.ready())
                self.assertEqual(k.settle(r, action, seen), {"ok": True, "due": 5})
                self.assertEqual(k.settle(r, action, seen), {"ok": False, "reason": "not_ready"})
                self.assertEqual(ledger(k), before)
                if case == "death":
                    r.hunger = k.config["body"]["starvation"] - 1
                    k.begin_tick()
                    k.verify()
                    self.assertFalse(r.alive)
                    for item in before["items"].values():
                        if item["holder"] == r.id:
                            item.update(holder=None, position=r.position)
                    self.assertEqual(k.craft_outcomes, [])
                else:
                    if case == "transfer":
                        k.transfer(parts[1], holder="bo")
                        k.new_material("wood", 2, r.id)
                    else:
                        k.consume(parts[1], 1)
                    before = ledger(k)
                    self.advance(k, r, 4)
                    expected = "inaccessible" if case == "transfer" else "invalid_material_inputs"
                    self.assertEqual(len(k.craft_outcomes), 1)
                    self.assertEqual(k.craft_outcomes[0][0], r.id)
                    self.assertEqual(k.craft_outcomes[0][1]["status"], "interrupted")
                    self.assertEqual(k.craft_outcomes[0][1]["reason"], expected)
                self.assertFalse(k.world.jobs)
                self.assertEqual(ledger(k), before)
                self.assertEqual([e["released"] for e in k.events if e["kind"] == "craft_interrupted"], [[]])

    def test_same_tick_conflict_settles_uniquely(self):
        k, r = setup("conflict")
        bo = k.world.residents["bo"]
        a_action, _ = invent_request(k, r)
        b_action, bo_parts = invent_request(k, bo)
        before = ledger(k)
        rows = list(k.settle_ready({"bo": (b_action, False), "ada": (a_action, False)},
                                   {actor.id: k.observation(actor) for actor in (bo, r)}))
        self.assertEqual([row[-1] for row in rows], [{"ok": True, "due": 5}, {"ok": True, "due": 5}])
        self.assertEqual(ledger(k), before)
        self.advance(k, bo, 4)
        self.assertEqual(len(k.world.rules), 1)
        self.assertEqual(k.world.next_item, before["next_item"] + 1)
        for item in bo_parts:
            self.assertEqual(ledger(k)["items"][item.id], before["items"][item.id])
        self.assertEqual([(e["resident"], e["reason"]) for e in k.events if e["kind"] == "craft_interrupted"],
                         [("bo", "rule_conflict")])
        statuses = {resident: outcome["status"] for resident, outcome in k.craft_outcomes}
        self.assertEqual(statuses, {"ada": "completed", "bo": "interrupted"})

    def test_success_and_craft_reuse_on_v2_and_v3(self):
        for version in (2, 3):
            with self.subTest(version=version):
                k, r = setup(version=version)
                for n in (1, 2):
                    action, parts = invent_request(k, r)
                    if n == 2:
                        action = {"kind": "craft", "target": "stone_hatchet", "inputs": action["inputs"]}
                    before = ledger(k)
                    self.assertEqual(k.settle(r, action, k.observation(r)), {"ok": True, "due": k.world.tick + 4})
                    self.assertEqual(ledger(k), before)
                    self.advance(k, r, 4)
                    self.assertEqual(len(k.world.rules), 1)
                    self.assertFalse(any(item.id in k.world.items for item in parts))
                    self.assertEqual(sum(item.type == "stone_hatchet" for item in k.inventory(r.id)), n)
                    self.assertEqual(k.world.next_item, before["next_item"] + 1)
                    record, = [e["ledger"] for e in k.events if e["kind"] == "craft_completed"]
                    self.assertEqual((record["input_units"], record["output_units"], record["loss_units"]), (3, 2, 1))
                    self.assertEqual(k.craft_outcomes[0][1]["status"], "completed")


class DeferredCheckpointAndRuntimeTests(unittest.TestCase):
    def test_mid_craft_checkpoint_single_and_conflict_match_uninterrupted(self):
        with TemporaryDirectory() as folder:
            path = Path(folder, "checkpoint.json")
            # Single pending invent job via formal Simulation.
            run = Simulation(config(2), 42)
            while not run.kernel.world.jobs.get("ada") or run.kernel.world.jobs["ada"].kind != "craft":
                self.assertLess(run.kernel.world.tick, 25)
                run.step()
            self.assertEqual(run.kernel.world.rules, {})
            save_checkpoint(run, path)
            restored = load_checkpoint(path)
            self.assertIsInstance(restored.kernel.world.jobs["ada"].payload["parts"], tuple)
            for _ in range(30):
                self.assertEqual(canonical(run.step()), canonical(restored.step()))
            self.assertEqual(state_hash(run.snapshot()), state_hash(restored.snapshot()))

            # Two pending conflicting candidate jobs with unregistered rules.
            class ConflictJudge:
                mode = "offline_conflict"
                checkpoint_id = "offline-conflict-v1"

                def adjudicate(self, request, caps, relevant):
                    proposal = FixtureDemiurgeProvider().adjudicate(request, caps, relevant)
                    if relevant is not None and proposal.get("decision") == "accept":
                        proposal["output"]["durability"] = 2
                    return proposal

            class DualInventResident:
                mode = "offline_dual_invent"
                checkpoint_id = "offline-dual-invent-v1"

                def __init__(self):
                    self.fallback = ScriptedResidentProvider()

                def decide(self, context, schema):
                    view = context["messages"][-1]["data"]
                    if view["tick"] == 1:
                        stone = next(i for i in view["inventory"] if i["type"] == "stone")
                        wood = next(i for i in view["inventory"] if i["type"] == "wood")
                        return {
                            "kind": "invent", "goal": HATCHET, "steps": list(PAIR),
                            "inputs": [{"item": stone["id"], "qty": 1}, {"item": wood["id"], "qty": 2}],
                        }
                    return {"kind": "wait"}

                def compact(self, context, budget):
                    return self.fallback.compact(context, budget)

            class ConflictByCallJudge(ConflictJudge):
                def __init__(self):
                    self.calls = 0

                def adjudicate(self, request, caps, relevant):
                    self.calls += 1
                    proposal = FixtureDemiurgeProvider().adjudicate(request, caps, relevant)
                    if self.calls == 2:
                        proposal["output"]["durability"] += 1
                    return proposal

            scene = config(2)
            scene["base_capacity"] = 24
            sim = Simulation(scene, 42, resident_provider=DualInventResident(), demiurge_provider=ConflictByCallJudge())
            for resident in ("ada", "bo"):
                sim.kernel.new_material("stone", 1, resident)
                sim.kernel.new_material("wood", 2, resident)
            sim.step()
            self.assertEqual(set(sim.kernel.world.jobs), {"ada", "bo"})
            self.assertEqual(sim.kernel.world.rules, {})
            save_checkpoint(sim, path)
            reloaded = load_checkpoint(path, resident_provider=DualInventResident(),
                                       demiurge_provider=ConflictByCallJudge())
            for _ in range(6):
                self.assertEqual(canonical(sim.step()), canonical(reloaded.step()))
            self.assertEqual(state_hash(sim.snapshot()), state_hash(reloaded.snapshot()))
            self.assertEqual(len(reloaded.kernel.world.rules), 1)
            self.assertTrue(any(
                m["kind"] == "feedback" and m["data"]["action"] == "craft_settlement"
                and m["data"]["result"]["status"] == "completed"
                for m in reloaded.agents["ada"].messages
            ))
            self.assertTrue(any(
                m["kind"] == "feedback" and m["data"]["action"] == "craft_settlement"
                and m["data"]["result"]["status"] == "interrupted"
                and m["data"]["result"]["reason"] == "rule_conflict"
                for m in reloaded.agents["bo"].messages
            ))

    def test_checkpoint_rejects_tampered_payload_even_with_valid_digest(self):
        with TemporaryDirectory() as folder:
            path = Path(folder, "checkpoint.json")
            run = Simulation(config(2), 42)
            while not run.kernel.world.jobs.get("ada") or run.kernel.world.jobs["ada"].kind != "craft":
                run.step()
            save_checkpoint(run, path)
            baseline = strict_json(path.read_text())

            mutations = (
                lambda p: p["candidate"]["output"]["capabilities"][0].update(value=999),
                lambda p: p["candidate"]["output"].update(durability=99),
                lambda p: p.update(signature="0" * 64),
                lambda p: p["parts"][0].__setitem__(2, p["parts"][0][2] + 1),
                lambda p: p["parts"].append(list(p["parts"][0])),
                lambda p: p["parts"][0].__setitem__(1, "hatchet"),
                lambda p: p.update(extra="bad"),
            )
            for idx, mutate in enumerate(mutations):
                with self.subTest(mutation=idx):
                    data = deepcopy(baseline)
                    mutate(data["checkpoint"]["state"]["world"]["jobs"]["ada"]["payload"])
                    data["digest"] = state_hash(data["checkpoint"])
                    path.write_text(canonical(data))
                    with self.assertRaises(ValueError):
                        load_checkpoint(path)

    def test_runtime_delivery_no_raw_ids_and_tight_budget_compaction(self):
        for version in (2, 3):
            with self.subTest(version=version):
                trace, snapshot = run_experiment(config(version), 42, 40)
                self.assertEqual(state_hash(replay(trace)), state_hash(snapshot))
                delivered = []
                for frame in trace["frames"]:
                    for event in frame["events"]:
                        if event["kind"] == "feedback_delivered":
                            for msg in event["messages"]:
                                if msg["kind"] == "feedback" and msg["data"]["action"] == "craft_settlement":
                                    delivered.append(msg["data"]["result"])
                self.assertTrue(any(row["status"] == "completed" for row in delivered))
                for row in delivered:
                    encoded = canonical(row)
                    self.assertNotIn("i000", encoded)
                    self.assertNotIn('"ada"', encoded)
                    self.assertNotIn('"bo"', encoded)

        # Tight budget defers settlement delivery safely across compaction.
        class WaitResident:
            mode = "offline_wait"

            def __init__(self):
                self.fallback = ScriptedResidentProvider()

            def decide(self, context, schema):
                view = context["messages"][-1]["data"]
                if view["tick"] == 1:
                    stone = next(i for i in view["inventory"] if i["type"] == "stone")
                    wood = next(i for i in view["inventory"] if i["type"] == "wood")
                    return {
                        "kind": "invent", "goal": HATCHET, "steps": list(PAIR),
                        "inputs": [{"item": stone["id"], "qty": 1}, {"item": wood["id"], "qty": 2}],
                    }
                return {"kind": "wait"}

            def compact(self, context, budget):
                return self.fallback.compact(context, budget)

        scene = config(2)
        scene["base_capacity"] = 24
        scene["context"].update(soft_limit=3000, input_limit=8192, dream_limit=1024, decision_reserve=2100)
        sim = Simulation(scene, 42, resident_provider=WaitResident())
        sim.kernel.new_material("stone", 1, "ada")
        sim.kernel.new_material("wood", 2, "ada")
        delivered = False
        for _ in range(15):
            events = sim.step()
            for event in events:
                if event["kind"] == "feedback_delivered" and any(
                    msg["data"].get("action") == "craft_settlement" for msg in event["messages"]
                ):
                    delivered = True
        self.assertTrue(delivered)
        self.assertGreaterEqual(sim.agents["ada"].epoch, 1)


class OfflineClarifyAdapterTests(unittest.TestCase):
    def test_proposal_shape_and_text_demiurge_clarify_opt_in(self):
        clarify = {"schema_version": SWM_VERSION, "decision": "clarify"}
        self.assertFalse(proposal_shape(clarify, SWM_VERSION))
        self.assertTrue(proposal_shape(clarify, SWM_VERSION, allow_clarify=True))
        self.assertFalse(proposal_shape({**clarify, "extra": "x"}, SWM_VERSION, allow_clarify=True))

        spec = Endpoint.from_mapping({
            "endpoint": "https://judge.example.invalid/v1/chat/completions",
            "model": "offline-test",
        })
        fake = FakeTransport(envelope(clarify))
        provider = TextDemiurgeProvider(ChatEndpoint(spec, transport=fake), schema_version=SWM_VERSION,
                                        allow_clarify=True)
        result = provider.adjudicate({"schema_version": SWM_VERSION}, CAPABILITIES, [])
        self.assertEqual(result, clarify)
        self.assertIn("clarify", fake.requests[0][2]["messages"][0]["content"])

        bad = FakeTransport(envelope({**clarify, "note": "extra"}), envelope({**clarify, "note": "extra"}))
        bad_provider = TextDemiurgeProvider(ChatEndpoint(spec, transport=bad), schema_version=SWM_VERSION,
                                            allow_clarify=True)
        with self.assertRaisesRegex(ProviderFailure, "invalid_proposal"):
            bad_provider.adjudicate({"schema_version": SWM_VERSION}, CAPABILITIES, [])

        with self.assertRaisesRegex(ValueError, "offline demo, checkpoint and replay"):
            configured_providers(
                {"demiurge": {"endpoint": "https://judge.example.invalid/v1/chat/completions", "model": "x"}},
                config(2),
                transport=fake,
            )


if __name__ == "__main__":
    unittest.main(verbosity=2)
