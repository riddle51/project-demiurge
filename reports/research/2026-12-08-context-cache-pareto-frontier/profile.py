"""Offline Context/Cache study adapted from SWI_PRIOR and the pinned post-SWM
fixture runner. Uses the production-shaped V3 renderer, fixture-only transports
and recorded replays. The tape and cost analysis are original project designs.
"""

import argparse
from collections import Counter, defaultdict
from copy import deepcopy
from dataclasses import replace
from hashlib import sha256
from math import ceil
from pathlib import Path
import re
import socket
from unittest.mock import patch

from demiurge.__main__ import main as cli
from demiurge.checkpoint import load_checkpoint, save_checkpoint
from demiurge.experiment import RecordedJournal, replay, run_experiment
from demiurge.native_tools import (
    ARMS, ResearchInterface, MAAS_DEFAULT_DREAM, MAAS_MODEL, MAAS_RESIDENT, MAAS_STAGE1_DEFAULT_DREAM,
    canonical_rows, definitions, wire_json,
)
from demiurge.providers import ScriptedResidentProvider
from demiurge.runtime import Simulation, byte_size
from demiurge.text_adapter import configured_providers
from demiurge.world import canonical, state_hash, strict_json
from tools.post_swm_swi import project_context, response, setup_scene
from tools.post_swm_swi_stage1 import ENDPOINT
from tools.post_swm_swi_stage2 import reply_for

CAPACITY = {"C1": (18_500, 24_500), "C2": (37_000, 49_000), "C4": (74_000, 98_000)}
SEEDS = (7, 42)
TICKS = 72
NOTE = ('杉木桥 near [2,1]: check the slick stone before crossing. '
        'Mara wrote "wait for daylight"; Bo carries the dry cord. '
        'Leave one ration for the return. 🌿 café')
SIGNAL = ('桥边有松动的石头。Use the dry cord, leave the wet bundle on the bank, '
          'and tell Bo "the food reserve is for the return". 🌿 café')
TASK = 'Observe the local resources before settling the field note.'
RATES = (0.20, 0.04, 0.80)
TOKEN_UNIT = re.compile(r"[A-Za-z]+|[0-9]{1,3}|\s+|[^\s]", re.UNICODE)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    return strict_json(path.read_text(encoding="utf-8"))


def dump(path, data):
    path.write_text(canonical(data) + "\n", encoding="ascii")


def jsonl(path, rows):
    path.write_text("".join(canonical(row) + "\n" for row in rows), encoding="ascii")


def scene_for(capacity):
    soft, hard = CAPACITY[capacity]
    scene = setup_scene({"soft_limit": soft, "input_limit": hard})
    scene["research_task"] = {"resident": "ada", "tick": 2, "text": TASK}
    require(scene["context"]["decision_reserve"] == 2100 and scene["context"]["dream_limit"] == 1024,
            "reserve or Dream limit changed")
    require("dream_every_decisions" not in scene["context"], "scheduled compaction confounds capacity")
    return scene


def tape(view):
    """Same fixed trigger schedule for each arm, with observation-only food upkeep."""
    actor = view["self"]["id"].split("_")[1]
    tick = view["tick"]
    if actor == "ada" and tick in (1, 2, 3):
        if tick == 1:
            return {"kind": "observe"}
        note = ScriptedResidentProvider.visible_note(view)
        return {"kind": "write", "item": note["id"], "text": NOTE} if tick == 2 else {
            "kind": "read", "item": note["id"]}
    if actor == "ada" and tick == 4:
        return {"kind": "speak", "to": next(row["id"] for row in view["residents"] if "_bo_" in row["id"]),
                "text": SIGNAL}
    if actor == "bo" and tick == 5:
        return {"kind": "move", "position": [0, 0]}
    if actor == "ada" and tick == 6:
        return {"kind": "sleep"}
    if view["self"]["hunger"] >= 23:
        food = next((item for item in view["inventory"] if item["type"] == "food"), None)
        if food is not None:
            return {"kind": "eat", "item": food["id"]}
        action = ScriptedResidentProvider().get_material({**view, "resource_targeting": True}, "food")
        if action is not None:
            return action
    return {"kind": "wait"}


class FixtureWire:
    def __init__(self, arm, *, bad_dream=False, cli_profile=False, choose=tape):
        self.arm = arm
        self.bad_dream = bad_dream
        self.cli_profile = cli_profile
        self.choose = choose
        self.requests = []
        self.errors = []

    def __call__(self, endpoint, headers, raw, timeout):
        try:
            return self.respond(endpoint, headers, raw, timeout)
        except Exception as error:
            self.errors.append(str(error))
            raise

    def respond(self, endpoint, headers, raw, timeout):
        require(endpoint == ENDPOINT and "Authorization" not in headers and timeout == 60,
                "fixture transport identity changed")
        self.requests.append(raw)
        body = strict_json(raw.decode("utf-8"))
        messages = body["messages"]
        first_user = strict_json(messages[1]["content"])
        controls = {k: v for k, v in body.items()
                    if k not in {"messages", "model", "tools", "tool_choice", "parallel_tool_calls"}}
        if "epoch_messages" in first_user:
            require(controls == ({} if self.cli_profile else MAAS_DEFAULT_DREAM), "Dream controls changed")
            require(all("native_call" not in row for row in first_user["epoch_messages"]),
                    "native metadata in Dream")
            if self.bad_dream:
                return response(content=wire_json({"dream": "x" * 1025}))
            compact = ScriptedResidentProvider().compact(
                {"dream": first_user["previous_dream"], "messages": first_user["epoch_messages"]},
                first_user["budget_bytes"])
            return response(content=wire_json({"dream": compact}))
        require(controls == ({} if self.cli_profile else MAAS_RESIDENT), "Wake controls changed")
        require(body.get("tools") == (None if self.arm == "S0" else definitions()), "tools changed")
        view = project_context(messages)["messages"][-1]["data"]
        expected_task = view["tick"] == 2 and "_ada_" in view["self"]["id"]
        require(first_user.get("task") == (TASK if expected_task else None), "task owner or tick changed")
        return reply_for(self.arm, self.choose(view), f"fixture-{view['self']['id']}-{view['tick']}")


def settings(arm):
    route = {"endpoint": ENDPOINT, "model": MAAS_MODEL, "attempts": 1, "timeout": 60}
    return {"interface": arm, "resident": route, "dream": route}


def providers(scene, arm, fixture):
    return configured_providers(settings(arm), scene, transport=fixture,
                                checkpoint_id="context-cache-stage0-fixture/1",
                                wire_profile=MAAS_STAGE1_DEFAULT_DREAM)


def approx_tokens(value):
    """Transparent lexical units, no provider tokenizer/template supplied."""
    return sum(ceil(len(word) / 4) if word.isascii() and word.isalpha() else 1
               for word in TOKEN_UNIT.findall(value))


def tagged_json(value, label, child):
    """Partition exact sorted JSON, letting child mark disjoint nested spans."""
    if isinstance(value, dict):
        rows = [(wire_json(key) + ":", child(key, value[key])) for key in sorted(value)]
        left, right = "{", "}"
    else:
        rows = [("", child(index, entry)) for index, entry in enumerate(value)]
        left, right = "[", "]"
    spans = [(label, left)]
    for index, (key, parts) in enumerate(rows):
        if index:
            spans.append((label, ","))
        if key:
            spans.append((label, key))
        spans.extend(parts)
    return [*spans, (label, right)]


def split_body(body):
    """The joins must reproduce original wire, including both escape layers."""
    def field(label, data):
        return [(label, wire_json(data))]

    def history(_index, row):
        kind = row["kind"]
        label = f"canonical_{kind}"
        if kind == "observation":
            return tagged_json(row, label, lambda k, v: (
                tagged_json(v, label, lambda name, item: field(
                    "observation_tick" if name == "tick" else label, item))
                if k == "data" else field(label, v)))
        return field(label, row)

    def user_field(key, value):
        if key in {"messages", "epoch_messages"}:
            return tagged_json(value, "canonical_history_framing", history)
        return field({"previous_dream": "dream", "tool_schema": "schema"}.get(key, key), value)

    def call(_index, envelope):
        return tagged_json(envelope, "native_call", lambda key, value: field(
            "dynamic_call_id" if key == "id" else "native_call", value))

    def message(_index, row):
        role = row["role"]

        def message_field(key, value):
            if key == "content" and role == "user":
                nested = tagged_json(strict_json(value), "user_framing", user_field)
                return [("role_framing", '"'),
                        *((label, wire_json(text)[1:-1]) for label, text in nested),
                        ("role_framing", '"')]
            if key == "tool_calls":
                return tagged_json(value, "native_call", call)
            return field({"system": "system", "tool": "native_result"}.get(role, "role_framing")
                         if key == "content" else
                         "dynamic_call_id" if key == "tool_call_id" else "role_framing", value)

        return tagged_json(row, "role_framing", message_field)

    def top(key, value):
        if key == "messages":
            return tagged_json(value, "role_framing", message)
        return field("schema" if key == "tools" else "wire_settings", value)

    spans = tagged_json(strict_json(body), "wire_framing", top)
    require("".join(text for _, text in spans) == body, "component partition did not reproduce wire")
    return [(label, text.encode("utf-8")) for label, text in spans]


def measure(body):
    packet = strict_json(body)
    spans = split_body(body)
    serialized = body.encode("utf-8")
    byte_counts = Counter()
    wire_units = Counter()
    for label, span in spans:
        byte_counts[label] += len(span)
        wire_units[label] += approx_tokens(span.decode("utf-8"))
    # Local proxy uses decoded content and explicit modeled markers. Raw JSON
    # and double escaping remain measurable separately in the wire partition.
    parts = []
    for message in packet["messages"]:
        parts.append(message["role"])
        if isinstance(message.get("content"), str):
            parts.append(message["content"])
        for key in ("tool_calls", "tool_call_id"):
            if key in message:
                parts.append(wire_json(message[key]))
    if "tools" in packet:
        parts.append(wire_json(packet["tools"]))
    proxy = sum(approx_tokens(part) for part in parts) + 4 * len(packet["messages"]) + 8
    return {"bytes": len(serialized), "sha256": sha256(serialized).hexdigest(), "components_B": dict(byte_counts),
            "components_wire_lexical_units": dict(wire_units), "input_lexical_proxy": proxy,
            "tier_screen_proxy": max(ceil(len(serialized) / 2), proxy) + 1024}, serialized, spans


def segment_at(spans, offset):
    for label, span in spans:
        if offset < len(span):
            return label
        offset -= len(span)
    return "end"


def lcp(current, previous):
    measurement, wire, spans = current
    previous_measurement, other, other_spans = previous
    length = next((idx for idx, (a, b) in enumerate(zip(wire, other)) if a != b),
                  min(len(wire), len(other)))
    return {"bytes": length, "wire_prefix_lexical_units": approx_tokens(wire[:length].decode("utf-8", "ignore")),
            "first_changed": [segment_at(other_spans, length), segment_at(spans, length)],
            "same_body_sha256": measurement["sha256"] == previous_measurement["sha256"]}


def frame_event(frame, owner, kind):
    return next(event for event in frame["events"] if event["kind"] == kind and event["resident"] == owner)


def actual_rows(trace, fixture, capacity, arm, seed):
    frames = {frame["tick"]: frame for frame in trace["frames"]}
    last_owner = {}
    last_global = None
    rows = []
    wire_calls = [(index, entry) for index, entry in enumerate(trace["calls"], 1) if "wire" in entry]
    require([call["wire"]["body"].encode("utf-8") for _, call in wire_calls] == fixture.requests,
            "fixture request and journal differ")
    require(not fixture.errors, "fixture transport failed")
    seen_native = {}
    for order, entry in wire_calls:
        owner, tick, operation = (entry[key] for key in ("resident", "tick", "operation"))
        frame = frames[tick]
        body = entry["wire"]["body"]
        packet = strict_json(body)
        metric = measure(body)
        info = metric[0]
        require(info["sha256"] == entry["wire"]["sha256"], "journal digest mismatch")
        row = {"sequence": order, "actor": owner, "tick": tick, "operation": operation,
               "arm": arm, "capacity": capacity, "seed": seed, "usage": None, **info}
        if operation == "decide":
            event = frame_event(frame, owner, "perceived")
            view = event["observation"]
            row["epoch"] = event["epoch"]
            row["reserve_B"] = max(2100, byte_size(view) + 96)
            row["observation_B"] = byte_size(view)
            settlement = frame_event(frame, owner, "action")
            row["action"] = settlement["action"]["kind"]
            row["kernel_ok"] = settlement["result"]["ok"]
            row["kernel_reason"] = settlement["result"].get("reason")
            failures = [e["reason"] for e in frame["events"]
                        if e["kind"] == "provider_failure" and e["resident"] == owner and e["operation"] == "decide"]
            require(not failures, "the scripted fixture produced an invalid provider decision")
            row["protocol_valid"] = not failures
            row["native_pairs"] = sum(msg["role"] == "tool" for msg in packet["messages"])
            for index, msg in enumerate(packet["messages"]):
                if msg["role"] == "tool":
                    require(index > 0 and packet["messages"][index - 1]["role"] == "assistant",
                            "orphaned tool result")
                if msg["role"] == "assistant":
                    call = msg["tool_calls"][0]
                    call_id = call["id"]
                    result = packet["messages"][index + 1]
                    require(result.get("tool_call_id") == call_id and
                            seen_native.get((owner, call_id)) == (call, result["content"]),
                            "broken adjacency, fabricated ID, different settlement or cross-owner native history")
            if arm == "S2":
                envelope = entry["value"]["message"]["call"]
                call = {"id": envelope["id"], "type": envelope["type"], "function": {
                    key: envelope[key] for key in ("name", "arguments")}}
                require(not settlement["forced"] and (owner, call["id"]) not in seen_native,
                        "unexpected forced action or duplicate fixture ID")
                seen_native[owner, call["id"]] = call, wire_json(settlement["result"])
            require(info["bytes"] == event["budget_bytes"], "rendered Wake differs from runtime budget")
        else:
            event = frame_event(frame, owner, "dream")
            row.update(epoch=event["epoch_before"], epoch_after=event["epoch_after"],
                       dream_ok=event["ok"], forced=event["forced"], reserve_B=1024,
                       dream_output_B=event.get("output_bytes"))
            require(info["bytes"] == event["input_bytes"], "rendered Dream differs from runtime budget")
        require(info["bytes"] + row["reserve_B"] <= CAPACITY[capacity][1], "escaped body exceeds budget")
        row["max_completion_tokens"] = packet["max_completion_tokens"]
        for key, previous in (("same_actor", last_owner.get(owner)), ("global", last_global)):
            if previous is not None:
                old, old_metric = previous
                row[f"previous_{key}"] = {"sequence": old["sequence"], "tick": old["tick"], "epoch": old["epoch"],
                                          "actor": old["actor"], "operation": old["operation"],
                                          **lcp(metric, old_metric)}
        last_owner[owner] = last_global = (row, metric)
        rows.append(row)

    # Fixture Demiurge calls use the ordinary journal but no provider-shaped body.
    for order, entry in enumerate(trace["calls"], 1):
        if entry["operation"] == "adjudicate":
            rows.append({"sequence": order, "actor": entry["resident"], "tick": entry["tick"],
                         "operation": "adjudicate", "arm": arm, "capacity": capacity, "seed": seed,
                         "journal_input_sha256": entry["request_hash"], "usage": None})
    return sorted(rows, key=lambda row: row["sequence"])


def counterfactual(trace):
    """Recover unchanged S2 runtime state from recorded journal boundaries."""
    rows = []
    descriptor = trace["interface"]
    interface = ResearchInterface.from_descriptor(descriptor)
    previous = {}

    def capture(entry, _arguments):
        if entry["operation"] != "decide":
            return
        owner, tick = entry["resident"], entry["tick"]
        agent = sim.agents[owner]
        context = agent.context()
        task = sim.research_task
        task_text = task["text"] if (
            context["messages"][-1]["data"]["self"]["id"] == task["resident"] and tick in task["tick"]) else None
        metrics = {arm: measure(replace(interface, arm=arm).decision_body(context, task=task_text)) for arm in ARMS}
        require(metrics["S2"][0]["sha256"] == entry["wire"]["sha256"], "counterfactual source differs from journal")
        reserve = sim.reserve_for(context["messages"][-1]["data"])
        dream_B = sim.dream_input_used({"dream": context["dream"], "messages": canonical_rows(context["messages"])})
        projections = {}
        for arm, metric in metrics.items():
            info = metric[0]
            projections[arm] = {**info, "fits_hard": {
                cap: max(info["bytes"] + reserve, dream_B + reserve + 1024) <= hard
                for cap, (_, hard) in CAPACITY.items()}}
            if (owner, arm) in previous:
                projections[arm]["previous_same_actor"] = lcp(metric, previous[(owner, arm)])
            previous[owner, arm] = metric
        rows.append({"tick": tick, "actor": owner, "epoch": agent.epoch, "seed": trace["seed"],
                     "canonical_payload_sha256": state_hash({"dream": context["dream"],
                                                            "messages": canonical_rows(context["messages"])}),
                     "task_present": task_text is not None, "reserve_B": reserve, "canonical_dream_B": dream_B,
                     "native_pairs": sum("native_call" in row for row in context["messages"]),
                     "s0_s1": lcp(metrics["S1"], metrics["S0"]), "s1_s2": lcp(metrics["S2"], metrics["S1"]),
                     "arms": projections})
    journal = RecordedJournal(trace["calls"], on_request=capture)
    sim = Simulation(trace["scenario"], trace["seed"], journal=journal, modes=trace["modes"],
                     replay_interface=interface)
    for _ in range(trace["ticks"]):
        sim.step()
    require(len(journal.entries) == len(trace["calls"]) and state_hash(sim.snapshot()) == trace["final_state_hash"],
            "counterfactual boundary replay diverged")
    return rows


def cost(prompt, cached, output, rates=RATES):
    return (rates[0] * (prompt - cached) + rates[1] * cached + rates[2] * output) / 1_000_000


def projection(rows, previous_key, fraction, output_mode="historical"):
    total = 0.0
    for row in rows:
        prompt = row["input_lexical_proxy"]
        # Preserve the route tier boundary for calculations; this is still a proxy.
        rates = RATES if row["tier_screen_proxy"] <= 32_000 else tuple(3 * rate for rate in RATES)
        byte_share = row.get(previous_key, {}).get("bytes", 0) / row["bytes"]
        cached = prompt * byte_share * fraction
        completion = ({"decide": 173, "compact": 2250}[row["operation"]]
                      if output_mode == "historical" else row["max_completion_tokens"])
        total += cost(prompt, cached, completion, rates)
    return total


def summaries(trace, rows):
    events = [(frame["tick"], event) for frame in trace["frames"] for event in frame["events"]]
    wire = [row for row in rows if row["operation"] != "adjudicate"]
    wake = [row for row in wire if row["operation"] == "decide"]
    dreams = [row for row in wire if row["operation"] == "compact"]
    sleeps = [(tick, event) for tick, event in events if
              event["kind"] == "action" and event["action"]["kind"] == "sleep" and event["result"]["ok"]]
    deliveries = [(tick, e) for tick, e in events if e["kind"] == "native_feedback_delivered"]
    keys = [(e["resident"], e["decision_tick"]) for _, e in deliveries]
    require(len(keys) == len(set(keys)), "duplicate logical delivery")
    sources = {(row["actor"], row["tick"]): row for row in wake}
    require(all((e["resident"], e["decision_tick"]) in sources for _, e in deliveries), "unearned native pair")
    epochs = defaultdict(list)
    for row in wire:
        epochs[row["actor"], row["epoch"]].append(row)
    epoch_rows = []
    for (actor, epoch), requests in sorted(epochs.items()):
        decisions = [row for row in requests if row["operation"] == "decide"]
        first, last = (decisions[0], decisions[-1]) if decisions else (None, None)
        epoch_rows.append({"actor": actor, "epoch": epoch, "start_tick": requests[0]["tick"],
                           "last_tick": requests[-1]["tick"], "wakes": len(decisions),
                           "completed": any(row.get("dream_ok") for row in requests),
                           "wake_B_growth": None if len(decisions) < 2 else (
                               last["bytes"] - first["bytes"]) / (len(decisions) - 1),
                           "wake_proxy_growth": None if len(decisions) < 2 else (
                               last["input_lexical_proxy"] - first["input_lexical_proxy"]) / (len(decisions) - 1)})
    live_actor_ticks = sum(body["alive"] for frame in trace["frames"][1:]
                           for body in frame["residents"].values())
    actor_ticks = sum(body["alive"] and not frame["runtime"][actor]["paused"]
                      for frame in trace["frames"][1:] for actor, body in frame["residents"].items())
    prices = {name: projection(wire, previous, fraction) for name, previous, fraction in (
        ("zero", "previous_global", 0), ("half_global_prefix", "previous_global", 0.5),
        ("idealized_same_actor_prefix", "previous_same_actor", 1))}
    settled = sum(row["kernel_ok"] for row in wake)
    dream_cost = projection(dreams, "previous_global", 0)
    post_dream = sum(row.get("previous_same_actor", {}).get("operation") == "compact" for row in wake)
    matrix = {"ticks": trace["ticks"], "alive_creature_ticks": live_actor_ticks, "active_creature_ticks": actor_ticks,
              "wake_count": len(wake), "dream_count": len(dreams), "post_dream_wakes": post_dream,
              "dreams_per_wake": len(dreams) / len(wake), "forced_sleep": sum(e["forced"] for _, e in sleeps),
              "voluntary_sleep": sum(not e["forced"] for _, e in sleeps), "settled_wakes": settled,
              "peak_wake_B": max(row["bytes"] for row in wake),
              "peak_dream_B": max((row["bytes"] for row in dreams), default=0),
              "peak_observation_B": max(row["observation_B"] for row in wake),
              "max_tier_screen_proxy": max(row["tier_screen_proxy"] for row in wire),
              "over_32k_screen": sum(row["tier_screen_proxy"] > 32_000 for row in wire),
              "projection_CNY": prices,
              "zero_CNY_at_output_guards": projection(wire, "previous_global", 0, "guards"),
              "kernel_refusal_reasons": dict(Counter(r["kernel_reason"] for r in wake if not r["kernel_ok"])), "zero_per_100_world_ticks": 100 * prices["zero"] / trace["ticks"],
              "zero_per_100_alive_creature_ticks": 100 * prices["zero"] / live_actor_ticks,
              "zero_per_100_active_creature_ticks": 100 * prices["zero"] / actor_ticks,
              "zero_per_wake": prices["zero"] / len(wake), "zero_per_settled_wake": prices["zero"] / settled,
              "zero_per_dream": dream_cost / len(dreams) if dreams else None,
              "separate_wake_CNY_zero": prices["zero"] - dream_cost, "separate_dream_CNY_zero": dream_cost,
              "native_deliveries": len(deliveries), "trace_sha256": state_hash(trace),
              "final_state_sha256": trace["final_state_hash"], "final_world_sha256": trace["final_world_hash"],
              "dream_outcomes": [{"actor": row["actor"], "tick": row["tick"], "forced": row["forced"],
                                  "ok": row["dream_ok"]} for row in dreams],
              "sleeps": [{"actor": e["resident"], "tick": tick, "forced": e["forced"]} for tick, e in sleeps],
              "paused": [actor for actor, state in trace["frames"][-1]["runtime"].items() if state["paused"]]}
    return matrix, epoch_rows


def verify_cli(out):
    work = out / "cli"
    work.mkdir()
    scene = scene_for("C1")
    dump(work / "scene.json", scene)
    dump(work / "providers.json", settings("S2"))
    args = ["--scenario", str(work / "scene.json"), "--seed", "42", "--ticks", "17", "--out", str(work / "run")]
    fixture = FixtureWire("S2", cli_profile=True)
    with patch("sys.argv", ["demiurge", "run", *args, "--providers", str(work / "providers.json")]):
        cli(transport=fixture)
    trace_file = work / "run/trace.json"
    command = ["--input", str(trace_file)]
    with patch("sys.argv", ["demiurge", "replay", *command]):
        cli()
    with patch("sys.argv", ["demiurge", "inspect", *command, "--out", str(work / "audit.html")]):
        cli()
    require(not fixture.errors and len(fixture.requests) > 0, "CLI fixture did not run")
    require("tool_call_id" in (work / "audit.html").read_text(), "CLI inspect did not expose tool roles")
    return {"configured_run_fixture_requests": len(fixture.requests), "replay": True, "inspect": True,
            "profile": "CLI default research envelope, injectable in-process transport",
            "state_sha256": read(trace_file)["final_state_hash"]}


def verify_boundary(out):
    scene = scene_for("C4")
    fixture = FixtureWire("S2")
    sim = Simulation(scene, 42, **providers(scene, "S2", fixture))
    for _ in range(6):
        sim.step()
    require(any(row.get("native_call") and row["data"]["kind"] == "sleep" for row in sim.agents["ada"].deferred),
            "no pending Sleep pair at checkpoint")
    path = out / "research-checkpoint.json"
    save_checkpoint(sim, path)
    fresh = FixtureWire("S2")
    resumed = load_checkpoint(path, **providers(scene, "S2", fresh))
    require(not fresh.requests and canonical(resumed.snapshot()) == canonical(sim.snapshot()),
            "checkpoint load dispatched or changed state")
    events = []
    original_request_count = len(fixture.requests)
    for _ in range(13):
        expected = sim.step()
        actual = resumed.step()
        require(canonical(actual) == canonical(expected), "checkpoint suffix differs")
        events.extend((sim.kernel.world.tick, event) for event in actual)
    require(canonical(sim.snapshot()) == canonical(resumed.snapshot()) and
            fixture.requests[original_request_count:] == fresh.requests, "resumed state or request suffix differs")
    require(not fixture.errors and not fresh.errors, "checkpoint fixture transport failed")
    dreams = [tick for tick, e in events if e["kind"] == "dream" and e["resident"] == "ada" and e["ok"]]
    delivered = [tick for tick, e in events if e["kind"] == "native_feedback_delivered"
                 and e["resident"] == "ada" and e["decision_tick"] == 6]
    require(dreams and len(delivered) == 1 and dreams[0] <= delivered[0], "Sleep pair not delivered once after Dream")

    invalid = FixtureWire("S2", bad_dream=True)
    bad_run = load_checkpoint(path, **providers(scene, "S2", invalid))
    require(not invalid.requests, "invalid Dream checkpoint loading dispatched")
    failure = []
    for _ in range(13):
        agent = bad_run.agents["ada"]
        before = deepcopy((agent.dream, agent.epoch, agent.messages, agent.deferred))
        frame = bad_run.step()
        failure = [e for e in frame if e["kind"] == "dream" and e["resident"] == "ada"]
        if failure:
            break
    require(len(failure) == 1 and not failure[0]["ok"] and failure[0]["reason"] == "invalid_dream"
            and before == (agent.dream, agent.epoch, agent.messages, agent.deferred) and not invalid.errors,
            "invalid Dream modified continuity state")
    return {"checkpoint_tick": 6, "capacity": "C4", "checkpoint_load_requests": 0, "request_suffix_matches": True,
            "final_state_sha256": state_hash(resumed.snapshot()), "sleep_pair_delivery_tick": delivered[0],
            "dream_tick": dreams[0], "invalid_dream_continuity_unchanged": True,
            "invalid_dream_failure_counter": agent.compact_failures, "invalid_dream_reason": failure[0]["reason"],
            "invalid_dream_test_stopped_at_first_ada_failure": True}


def verify_large_observation():
    """Use only legal gathers and drops to grow the existing authorized view."""
    def stockpile(view):
        actor = view["self"]["id"].split("_")[1]
        material = {"ada": "wood", "bo": "fiber"}.get(actor)
        if material is None:
            return {"kind": "wait"}
        held = next((item for item in view["inventory"] if item["type"] == material), None)
        if held is not None:
            return {"kind": "drop", "item": held["id"]}
        resource = next((row for row in view["resources"] if row["type"] == material and row["amount"]), None)
        return {"kind": "gather", "resource": resource["id"]} if resource else {"kind": "wait"}

    evidence = {}
    for capacity in ("C1", "C2"):
        scene = scene_for(capacity)
        fixture = FixtureWire("S2", choose=stockpile)
        trace, snapshot = run_experiment(scene, 42, 38, **providers(scene, "S2", fixture))
        require(canonical(replay(trace)) == canonical(snapshot), "large observation replay mismatch")
        rows = actual_rows(trace, fixture, capacity, "S2", 42)
        dynamic = [r for r in rows if r["operation"] == "decide" and r["reserve_B"] > 2100]
        require(dynamic, "large observation did not exercise the dynamic reserve")
        actions = Counter(r["action"] for r in rows if r.get("kernel_ok"))
        require(actions["gather"] and actions["drop"], "authorized inventory changes did not occur")
        evidence[capacity] = {"dynamic_wakes": len(dynamic), "first": dynamic[0],
                              "peak_observation_B": max(r["observation_B"] for r in dynamic),
                              "peak_reserve_B": max(r["reserve_B"] for r in dynamic),
                              "fixture_requests": len(rows), "settled_gather_drop": {
                                  key: actions[key] for key in ("gather", "drop")},
                              "final_state_sha256": trace["final_state_hash"]}
    return evidence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    out = args.out
    out.mkdir(parents=True)
    network = []

    def forbidden(*_args, **_kwargs):
        network.append("blocked socket connection")
        raise AssertionError(network[-1])

    with patch.object(socket.socket, "connect", forbidden), patch.object(socket.socket, "connect_ex", forbidden), \
            patch.object(socket, "create_connection", forbidden):
        result = {}
        all_rows, all_epochs, all_fixed = [], [], []
        for seed in SEEDS:
            for capacity in CAPACITY:
                for arm in ARMS:
                    scene = scene_for(capacity)
                    fixture = FixtureWire(arm)
                    trace, state = run_experiment(scene, seed, TICKS, **providers(scene, arm, fixture))
                    require(canonical(replay(strict_json(canonical(trace)))) == canonical(state), "replay differs")
                    label = f"{seed}-{capacity}-{arm}"
                    rows = actual_rows(trace, fixture, capacity, arm, seed)
                    result[label], epochs = summaries(trace, rows)
                    require(not result[label]["paused"] and all(row["ok"] for row in result[label]["dream_outcomes"]),
                            "unexpected pause or Dream failure in matrix")
                    all_rows.extend(rows)
                    all_epochs.extend({"run": label, **epoch} for epoch in epochs)
                    if seed == 42:
                        trace_path = out / "traces"
                        trace_path.mkdir(exist_ok=True)
                        dump(trace_path / f"{label}.json", trace)
                    if capacity == "C4" and arm == "S2":
                        all_fixed.extend(counterfactual(trace))
                    print(label, result[label]["wake_count"], result[label]["dream_count"], flush=True)
        dump(out / "matrix.json", result)
        jsonl(out / "requests.jsonl", all_rows)
        jsonl(out / "epochs.jsonl", all_epochs)
        jsonl(out / "fixed-history.jsonl", all_fixed)
        dump(out / "entry-points.json", {"cli": verify_cli(out), "research_checkpoint": verify_boundary(out),
                                         "large_observation": verify_large_observation()})
    require(not network, "unexpected connection attempt")
    dump(out / "zero-usage.json", {"model_requests": 0, "paid_requests": 0, "socket_attempts": len(network),
                                  "matrix_fixture_wake_dream_requests": sum("sha256" in row for row in all_rows),
                                  "external_provider_usage": None, "billed_CNY_stage0": 0,
                                  "external_model_receipt": None, "scope": "local execution guard and fixture journal"})


if __name__ == "__main__":
    main()
