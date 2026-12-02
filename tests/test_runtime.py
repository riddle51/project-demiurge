from copy import deepcopy
import unittest

from demiurge.providers import ScriptedResidentProvider
from demiurge.runtime import Simulation
from demiurge.world import load_scenario


class LocalProvider(ScriptedResidentProvider):
    def __init__(self, *, broken=False):
        super().__init__()
        self.broken = broken
        self.received = []
        self.dreams = []

    def decide(self, context, tool_schema):
        view = context["messages"][-1]["data"]
        resident, tick = view["self"]["id"], view["tick"]
        self.received.append((resident, tick, deepcopy(context)))
        if resident == "ada" and tick == 1:
            return {"kind": "sleep"}
        if resident == "bo" and tick in (2, 3):
            return {"kind": "speak", "to": "ada", "text": f"Message {tick}"}
        if resident == "cai" and tick == 1:
            return {"kind": "read_context", "resident": "ada"}
        return super().decide(context, tool_schema)

    def compact(self, context, budget):
        self.dreams.append(deepcopy(context))
        if self.broken:
            raise RuntimeError("transport details that must remain private")
        return super().compact(context, budget)


class RuntimeTests(unittest.TestCase):
    def test_wake_context_is_append_only_between_dreams_and_archive_retains_events(self):
        run = Simulation(load_scenario(), 42)
        history = []
        for _ in range(30):
            history.extend(run.step())
        last = {}
        for event in history:
            if event["kind"] == "dream" and event["ok"]:
                self.assertEqual(event["epoch_after"], event["epoch_before"] + 1)
                self.assertLess(event["after_bytes"], event["before_bytes"])
            if event["kind"] == "perceived":
                key = event["resident"], event["epoch"]
                self.assertGreater(event["budget_bytes"], last.get(key, 0))
                last[key] = event["budget_bytes"]
        self.assertGreaterEqual(sum(event["kind"] == "dream" and event["ok"] for event in history), 2)
        self.assertTrue(any(event["kind"] == "perceived" and event["tick"] == 1 for event in history))
        self.assertGreaterEqual(run.agents["ada"].epoch, 2)
        self.assertTrue(any(event["kind"] == "action" and event["forced"] for event in history))

    def test_sleep_excludes_decisions_and_delivers_queued_speech_in_order(self):
        provider = LocalProvider()
        run = Simulation(load_scenario(), 42, resident_provider=provider)
        trace = [event for _ in range(6) for event in run.step()]
        self.assertEqual(
            [tick for resident, tick, _ in provider.received if resident == "ada"], [1, 6]
        )
        ada_context = next(context for resident, tick, context in provider.received if (resident, tick) == ("ada", 6))
        heard = [message["data"] for message in ada_context["messages"] if message["kind"] == "heard"]
        self.assertEqual(heard, [
            {"from": "bo", "text": "Message 2", "tick": 2},
            {"from": "bo", "text": "Message 3", "tick": 3},
        ])
        self.assertTrue(all(event["tick"] == 6 for event in trace if event["kind"] == "speech_delivered"))
        self.assertEqual(set(provider.dreams[0]), {"dream", "messages"})
        self.assertNotIn("Message 2", str(provider.dreams[0]))
        self.assertNotIn("messages", run.kernel.world.snapshot())

    def test_private_context_tool_is_refused_and_request_is_local(self):
        provider = LocalProvider()
        run = Simulation(load_scenario(), 42, resident_provider=provider)
        run.agents["ada"].dream = "uniquely private story"
        trace = run.step()
        context = next(context for resident, _, context in provider.received if resident == "cai")
        self.assertEqual(set(context), {"prefix", "dream", "messages"})
        self.assertNotIn("uniquely private story", str(context))
        self.assertNotIn('"ada"', str(context))
        self.assertTrue(any(event["kind"] == "action_refused" and event["resident"] == "cai"
                            and event["reason"] == "invalid_action" for event in trace))
        self.assertNotIn("uniquely private story", str(trace))

    def test_failure_keeps_complete_context_then_pauses_after_finite_retries(self):
        provider = LocalProvider(broken=True)
        run = Simulation(load_scenario(), 42, resident_provider=provider)
        run.step()
        original = deepcopy(run.agents["ada"].context())
        trace = [event for _ in range(11) for event in run.step()]
        self.assertEqual(original, run.agents["ada"].context())
        self.assertEqual(run.agents["ada"].epoch, 0)
        self.assertTrue(run.agents["ada"].paused)
        failures = [event for event in trace if event["kind"] == "dream" and event["resident"] == "ada"]
        self.assertEqual([event["attempt"] for event in failures], [1, 2])
        self.assertTrue(all(event["reason"] == "provider_error" for event in failures))
        self.assertTrue(any(event["kind"] == "sleep_recovered" and event["resident"] == "ada" for event in trace))
        self.assertNotIn("transport details", str(trace))

    def test_provider_cannot_mutate_live_context_or_world(self):
        class MutatingProvider(ScriptedResidentProvider):
            def decide(self, context, tool_schema):
                context["messages"][-1]["data"]["self"]["hunger"] = 999
                tool_schema.clear()
                return {"kind": "wait"}

        run = Simulation(load_scenario(), 42, resident_provider=MutatingProvider())
        run.step()
        self.assertEqual(run.kernel.world.residents["ada"].hunger, 1)
        self.assertEqual(run.agents["ada"].messages[0]["data"]["self"]["hunger"], 1)
        self.assertTrue(run.schema)

    def test_oversized_fresh_view_pauses_without_overflowing_or_calling_provider(self):
        provider = LocalProvider()
        run = Simulation(load_scenario(), 42, resident_provider=provider)
        for index in range(120):
            run.kernel.new_item("debris", f"visible fragment {index}", 1, 1, position=(2, 2))
        events = run.step()
        self.assertTrue(run.agents["ada"].paused)
        self.assertFalse(any(resident == "ada" for resident, _, _ in provider.received))
        self.assertEqual(run.agents["ada"].messages, [])
        self.assertTrue(any(event["kind"] == "runtime_paused" and event["resident"] == "ada"
                            and event["reason"] == "fresh_observation_exceeds_budget" for event in events))

    def test_dream_retries_successfully_without_repeating_epoch_transition(self):
        class RetryProvider(LocalProvider):
            def compact(self, context, budget):
                if context["messages"][0]["data"]["self"]["id"] == "ada" and not self.dreams:
                    self.dreams.append(deepcopy(context))
                    raise RuntimeError
                return ScriptedResidentProvider.compact(self, context, budget)

        run = Simulation(load_scenario(), 42, resident_provider=RetryProvider())
        events = [event for _ in range(11) for event in run.step()]
        dreams = [event for event in events if event["kind"] == "dream" and event["resident"] == "ada"]
        self.assertEqual([(event["ok"], event["epoch_after"]) for event in dreams], [(False, 0), (True, 1)])
        messages = [event["message"]["text"] for event in events if event["kind"] == "speech_delivered"]
        self.assertEqual(messages, ["Message 2", "Message 3"])

    def test_compact_retains_reservation_for_its_full_output(self):
        config = load_scenario()
        run = Simulation(config, 42)
        hard, output = config["context"]["input_limit"], config["context"]["dream_limit"]
        history = [event for _ in range(30) for event in run.step()]
        dreams = [event for event in history if event["kind"] == "dream"]
        self.assertTrue(dreams)
        self.assertTrue(all(event["input_bytes"] + output <= hard for event in dreams))
        config["context"]["dream_limit"] = 4500
        config["context"]["decision_reserve"] = 100
        with self.assertRaisesRegex(ValueError, "invalid context budget"):
            Simulation(config, 42)
