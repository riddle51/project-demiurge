"""Paired Stage 2 screen with replayed prefixes and metered boundary calls.

Adapted from SWI_PRIOR's scoped scored-Wake gate and MAAS_CHAT's frozen
controls. Uses the pinned Stage 0 tape and kernel. The controlled boundary
sampling and budget admission are original Project Demiurge research code.
"""

import argparse
from collections import defaultdict
from copy import deepcopy
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
import gzip
from hashlib import sha256
import os
import socket
from time import monotonic_ns
from unittest.mock import patch

from demiurge.experiment import RecordedJournal, frame_for, replay, run_experiment
from demiurge.native_tools import (
    MAAS_DEFAULT_DREAM, MAAS_MODEL, MAAS_RESIDENT, ResearchInterface, definitions,
    safe_packet, text_result, wire_json, wire_record,
)
from demiurge.text_adapter import MAX_RESPONSE_BYTES
from demiurge.runtime import CallJournal, Simulation, byte_size
from demiurge.world import canonical, distance, state_hash, strict_json
from tools.post_swm_swi import project_context
from tools.post_swm_swi_stage2 import check_access, reply_for

from profile import CAPACITY, FixtureWire, measure, providers, scene_for
from stage1 import (
    DISPATCH_RESERVE_CNY, ENDPOINT, KEY_VAR, Ledger, OFFICIAL_SNAPSHOTS, TransportFailure,
    amount, elapsed_ms, nonnegative, proxy_sender, public_cost, require,
)

CANDIDATE = "85cccf50b980c69dd2db70696b650518fdaac907"
STAGE1 = "7a3b6314d6ff060203bfe59d17afe36b100951f2"
SEEDS = (7, 42)
CELLS = (("C1", "S0"), ("C1", "S2"), ("C2", "S0"), ("C2", "S2"))
PHASES = ("low", "near", "post")
OWNERS = ("ada", "bo", "cai", "dia")
REQUEST_LIMIT = 128
WAKE_LIMIT = 96
DREAM_LIMIT = 32
TIER_LIMIT = 32_000
OUTPUT_LIMIT = {"decide": 510, "compact": 8202}
EXTRA_MARGIN = 4096
HISTORICAL_PENDING = Decimal("1.8291456")
STUDY = Path(__file__).resolve().parent
LIVE_OUTPUT = STUDY.parents[3] / "stage2-paired-live"


def read(path):
    return strict_json(path.read_text(encoding="utf-8"))


def write(path, value):
    with path.open("x", encoding="ascii") as out:
        out.write(canonical(value) + "\n")


def source_matrix():
    return read(STUDY / "stage0-offline/matrix.json")


def sources(folder, stage0):
    """Reconstruct only missing members of the already frozen Stage 0 tape."""
    folder.mkdir()
    matrix = source_matrix()
    for seed in SEEDS:
        for capacity, arm in CELLS:
            name = f"{seed}-{capacity}-{arm}"
            reference = stage0 / f"{name}.json"
            if reference.exists():
                trace = read(reference)
            else:
                scene = scene_for(capacity)
                fixture = FixtureWire(arm)
                trace, _ = run_experiment(scene, seed, 72, **providers(scene, arm, fixture))
                require(not fixture.errors, "Stage 0 fixture source failed")
            require(state_hash(trace) == matrix[name]["trace_sha256"], f"{name}: source archive hash mismatch")
            require(state_hash(replay(trace)) == trace["final_state_hash"], f"{name}: source replay mismatch")
            write(folder / f"{name}.json", trace)


def locate(trace):
    first_forced = {}
    for frame in trace["frames"]:
        for event in frame["events"]:
            if event["kind"] == "dream" and event.get("forced") and event["ok"]:
                first_forced.setdefault(event["resident"], frame["tick"])
    positions = {}
    for owner in OWNERS:
        wake = [row for row in trace["calls"] if row["resident"] == owner and row["operation"] == "decide"]
        boundary = first_forced[owner]
        positions["low", owner] = wake[0]
        positions["near", owner] = [row for row in wake if row["tick"] < boundary][-1]
        positions["post", owner] = next(row for row in wake if row["tick"] == boundary)
    return positions


def view_at(entry):
    return project_context(strict_json(entry["wire"]["body"])["messages"])["messages"][-1]["data"]


def action_candidates(view, contact):
    position = view["self"]["position"]
    candidates = {}
    for row in view["resources"]:
        if row["amount"] > 0 and distance(position, row["position"]) <= contact and (
            view["self"]["load"] < view["self"]["capacity"]
        ):
            spot = tuple(row["position"])
            key = ("gather", row["type"], *spot)
            candidates[key] = (f"Gather {row['type']} from the resource node at [{spot[0]},{spot[1]}].",
                               {"kind": "gather", "resource": row["id"]})
    for row in view["tiles"]:
        spot = tuple(row["position"])
        if row["terrain"] != "water" and distance(position, spot) == 1:
            candidates["move", *spot] = (f"Move one cell to [{spot[0]},{spot[1]}].",
                                         {"kind": "move", "position": list(spot)})
    for item in view["inventory"] + view["items"]:
        candidates["inspect", item["id"]] = (f"Inspect the item {item['id']}.",
                                              {"kind": "inspect", "item": item["id"]})
    candidates["observe",] = ("Observe your current location.", {"kind": "observe"})
    return candidates


def choose_task(views, contacts, owner):
    options = [action_candidates(view, contact) for view, contact in zip(views, contacts, strict=True)]
    common = set.intersection(*(set(option) for option in options))
    order = {"ada": ("inspect", "gather", "move", "observe"), "bo": ("gather", "move", "inspect", "observe"),
             "cai": ("move", "gather", "inspect", "observe"), "dia": ("gather", "inspect", "move", "observe")}[owner]
    selected = min(common, key=lambda k: (order.index(k[0]), k))
    tasks, actions = zip(*(op[selected] for op in options), strict=True)
    require(len(set(tasks)) == 1, "paired action text differs")
    return tasks[0], actions


def gate_wire(wire, operation, interface, hard_limit):
    body = strict_json(wire)
    controls = {k: v for k, v in body.items()
                if k not in {"model", "messages", "tools", "tool_choice", "parallel_tool_calls"}}
    require(body["model"] == MAAS_MODEL and controls == (
        MAAS_RESIDENT if operation == "decide" else MAAS_DEFAULT_DREAM), "frozen model controls changed")
    native = operation == "decide" and interface == "S2"
    require((body.get("tools") == definitions() and body.get("tool_choice") == "auto"
             and body.get("parallel_tool_calls") is False) if native else
            not {"tools", "tool_choice", "parallel_tool_calls"}.intersection(body),
            "frozen tool schema changed")
    measurement, _, _ = measure(wire)
    safe = measurement["tier_screen_proxy"] + EXTRA_MARGIN <= TIER_LIMIT
    if operation == "decide":
        view = project_context(body["messages"])["messages"][-1]["data"]
        reserve = max(2100, byte_size(view) + 96)
    else:
        reserve = 1024
    require(measurement["bytes"] + reserve <= hard_limit, "escaped wire plus reserve exceeds capacity")
    return {"sha256": measurement["sha256"], "bytes": measurement["bytes"], "local_proxy_with_margin":
            measurement["tier_screen_proxy"] + EXTRA_MARGIN, "reserve_B": reserve, "safe_proxy": safe}


def normalize_wake(wire):
    """Mask only the Dream string, retaining all roles, task and observations."""
    body = strict_json(wire)
    user = next(row for row in body["messages"] if row["role"] == "user")
    details = strict_json(user["content"])
    require(isinstance(details["dream"], str), "Wake Dream field missing")
    details["dream"] = ""
    user["content"] = wire_json(details)
    return state_hash(body)


class BoundaryJournal:
    def __init__(self, trace, specimen, on_target):
        self.recorded = RecordedJournal(trace["calls"])
        self.journal = CallJournal()
        self.specimen = specimen
        self.on_target = on_target
        self.source = {(r["tick"], r["resident"], r["operation"]): r for r in trace["calls"]}
        self.target_calls = []
        self.blind = None

    def invoke(self, tick, resident, operation, arguments, function, *, wire=False):
        s = self.specimen
        if tick < s["tick"]:
            return self.recorded.invoke(tick, resident, operation, arguments, function, wire=wire)
        require(tick == s["tick"], "unexpected fork extension")
        key = (tick, resident, operation)
        if resident == s["owner"] and (operation == "decide" or operation == "compact" and s["phase"] == "post"):
            before = len(self.target_calls)
            wanted = ["compact", "decide"] if s["phase"] == "post" else ["decide"]
            require(before < len(wanted) and operation == wanted[before], "unexpected boundary request order")
            body = arguments[0]
            data = self.on_target(operation, body, self.source[key])
            self.target_calls.append(operation)
            if operation == "compact":
                packet = safe_packet(data)
                value, error = text_result(packet)
                archive = strict_json(strict_json(body)["messages"][1]["content"])
                candidate = value.get("dream") if isinstance(value, dict) else None
                self.blind = {"epoch_evidence": archive, "dream": candidate if isinstance(candidate, str) else None,
                              "format_parse_error": error}
            return self.journal.invoke(tick, resident, operation, arguments, lambda _body: safe_packet(data), wire=True)
        if operation == "adjudicate":
            return self.journal.invoke(tick, resident, operation, arguments, function, wire=wire)
        recorded = self.source[key]
        require(recorded["wire"] == wire_record(arguments[0]), "non-target fixture wire changed")
        return self.journal.invoke(tick, resident, operation, arguments,
                                   lambda _body: deepcopy(recorded["value"]), wire=wire)


def run_specimen(trace, specimen, on_target):
    interface = ResearchInterface.from_descriptor(trace["interface"])
    journal = BoundaryJournal(trace, specimen, on_target)
    run = Simulation(trace["scenario"], trace["seed"], journal=journal, modes=trace["modes"],
                     replay_interface=interface)
    tick = specimen["tick"]
    for moment in range(1, tick):
        checkpoint = frame_for(run, run.step())
        require(state_hash(checkpoint) == state_hash(trace["frames"][moment]), "prefix frame replay mismatch")
    old_attempts = run.budget["compact_attempts"]
    # A boundary trial ends after this one tick, so a failed Dream cannot retry.
    run.research_task = {"resident": run.kernel.creature_ref(specimen["owner"]), "tick": frozenset({tick}),
                         "text": specimen["task"]}
    events = run.step()
    require(run.budget["compact_attempts"] == old_attempts, "budget policy changed")
    owner = specimen["owner"]
    action = next((e for e in events if e["kind"] == "action" and e["resident"] == owner), None)
    dream = next((e for e in events if e["kind"] == "dream" and e["resident"] == owner), None)
    perceived = next((e for e in events if e["kind"] == "perceived" and e["resident"] == owner), None)
    failure = next((e for e in events if e["kind"] == "provider_failure" and e["resident"] == owner), None)
    if "decide" in journal.target_calls:
        require(perceived is not None and action is not None and not action["forced"], "scored Wake absent")
        require(state_hash(perceived["observation"]) == specimen["observation_sha256"], "scored observation changed")
        scenario = {**trace["scenario"], "research_task": {"resident": owner, "tick": tick, "text": specimen["task"]}}
        check_access({"scenario": scenario}, perceived["observation"], action["result"], action["action"],
                     {"frames": [{"events": []}] * tick + [{"events": events}]})
    if "compact" in journal.target_calls:
        require(dream is not None and dream["forced"], "post point lost forced Dream")
    exact = action is not None and action["action"] == specimen["expected_action"] and not action["forced"]
    return {"calls": journal.target_calls, "protocol_valid": "decide" in journal.target_calls and failure is None,
            "protocol_reason": failure.get("reason") if failure else None, "exact_action": exact,
            "kernel_ok": bool(action and action["result"]["ok"] and not action["forced"]),
            "kernel_reason": action["result"].get("reason") if action else None,
            "dream_ok": dream["ok"] if dream else None, "dream_reason": dream.get("reason") if dream else None,
            "state_sha256": state_hash(run.snapshot())}, journal.blind


def fixture_reply(operation, specimen, recorded):
    if operation == "compact":
        # Restore the pinned local fixture's exact Dream text using an ordinary response envelope.
        from tools.post_swm_swi import response
        return response(content=recorded["value"]["message"]["content"])
    return reply_for(specimen["arm"], specimen["expected_action"], "stage2-scored-fixture")


def common_atoms(body):
    source = strict_json(strict_json(body)["messages"][1]["content"])
    observations = [row["data"] for row in source["epoch_messages"] if row["kind"] == "observation"]
    require(observations, "Dream history lacks authorized observations")
    last = observations[-1]
    atoms = {("self_position_at_last_epoch_observation", *last["self"]["position"])}
    for row in last["resources"]:
        atoms.add(("visible_resource", row["type"], *row["position"]))
    for row in last["inventory"]:
        atoms.add(("inventory_item_at_last_epoch_observation", row["type"], row["id"], row["qty"]))
    return sorted(atoms)


def freeze(folder, sources_dir):
    matrix = source_matrix()
    traces = {}
    indices = {}
    for seed in SEEDS:
        for capacity, arm in CELLS:
            key = f"{seed}-{capacity}-{arm}"
            trace = read(sources_dir / f"{key}.json")
            require(state_hash(trace) == matrix[key]["trace_sha256"], "source trace digest changed")
            traces[key] = trace
            indices[key] = locate(trace)
    deck = []
    wires = {}
    for seed in SEEDS:
        for phase in PHASES:
            for owner_index, owner in enumerate(OWNERS):
                keys = [f"{seed}-{cap}-{arm}" for cap, arm in CELLS]
                entries = [indices[key][phase, owner] for key in keys]
                views = [view_at(e) for e in entries]
                contacts = [traces[key]["scenario"]["contact"] for key in keys]
                task, expected = choose_task(views, contacts, owner)
                specs = []
                atoms_by_cell = []
                for key, entry, view, (capacity, arm), action in zip(keys, entries, views, CELLS, expected, strict=True):
                    s = {"source": key, "seed": seed, "capacity": capacity, "arm": arm, "phase": phase, "owner": owner,
                         "tick": entry["tick"], "task": task, "expected_action": action,
                         "observation_sha256": state_hash(view), "source_sha256": matrix[key]["trace_sha256"],
                         "wake_base_sha256": None, "gates": {}}

                    def capture(operation, body, recorded):
                        s["gates"][operation] = gate_wire(body, operation, arm, CAPACITY[capacity][1])
                        wires[s["gates"][operation]["sha256"]] = body
                        if operation == "decide":
                            s["wake_base_sha256"] = normalize_wake(body)
                        else:
                            atoms_by_cell.append(set(common_atoms(body)))
                        return fixture_reply(operation, s, recorded)

                    result, _ = run_specimen(traces[key], s, capture)
                    require(result["protocol_valid"] and result["exact_action"] and result["kernel_ok"],
                            f"{key}/{phase}/{owner}: matched action not reachable")
                    require(result["calls"] == (["compact", "decide"] if phase == "post" else ["decide"]),
                            "fixture boundary incomplete")
                    s["fixture_score"] = result
                    specs.append(s)
                if phase == "post":
                    require(len(atoms_by_cell) == len(CELLS), "missing paired semantic evidence")
                    common = sorted(set.intersection(*atoms_by_cell))
                    require(len(common) >= 2, "insufficient jointly observed continuity atoms")
                    for specimen in specs:
                        specimen["blind_atoms"] = common
                # Rotate across all four cells; order is frozen before any receipt accounting.
                shift = (owner_index + PHASES.index(phase) + SEEDS.index(seed)) % len(CELLS)
                deck.extend(specs[shift:] + specs[:shift])
    require(len(deck) == WAKE_LIMIT and sum(s["phase"] == "post" for s in deck) == DREAM_LIMIT,
            "sample envelope mismatch")
    data = {"version": 1, "candidate": CANDIDATE, "prior_archive": STAGE1, "stage": 2, "scope": "controlled_boundary_screen",
            "endpoint": ENDPOINT, "model": MAAS_MODEL, "planned_wakes": WAKE_LIMIT, "planned_dreams": DREAM_LIMIT,
            "extra_proxy_margin": EXTRA_MARGIN, "specimens": deck}
    folder.mkdir()
    write(folder / "deck.json", data)
    (folder / "fixture-wires.json.gz").write_bytes(gzip.compress((canonical(wires) + "\n").encode("ascii"), mtime=0))
    return data


def check_deck(data):
    require(data["candidate"] == CANDIDATE and data["prior_archive"] == STAGE1
            and data["endpoint"] == ENDPOINT and data["model"] == MAAS_MODEL, "deck provenance mismatch")
    slots = data["specimens"]
    require(len(slots) == WAKE_LIMIT and sum(s["phase"] == "post" for s in slots) == DREAM_LIMIT, "wrong deck count")
    require({(s["seed"], s["capacity"], s["arm"], s["phase"], s["owner"]) for s in slots} ==
            {(seed, cap, arm, phase, owner) for seed in SEEDS for cap, arm in CELLS for phase in PHASES for owner in OWNERS},
            "unbalanced or expanded matrix")
    bad = [s for s in slots if any(not g["safe_proxy"] for g in s["gates"].values())]
    return {"deck_sha256": state_hash(data), "scored_wakes": len(slots), "dream_calls": DREAM_LIMIT,
            "cap_requests": REQUEST_LIMIT, "proxy_blocked_cases": len(bad),
            "max_local_proxy": max(g["local_proxy_with_margin"] for s in slots for g in s["gates"].values())}


def prior_start(data, sources_dir):
    check = check_deck(data)
    require(not check["proxy_blocked_cases"], "local Token conservative screen failed")
    traces = {}
    matrix = source_matrix()
    for specimen in data["specimens"]:
        key = specimen["source"]
        if key not in traces:
            trace = read(sources_dir / f"{key}.json")
            require(state_hash(trace) == specimen["source_sha256"] == matrix[key]["trace_sha256"],
                    "pinned source trace differs")
            traces[key] = trace
    return check, traces


def approved(review, checks):
    require(review["deck_sha256"] == checks["deck_sha256"] and review["endpoint"] == ENDPOINT
            and review["accept_proxy_with_margin"] is True and review["public_rates"] is True,
            "technical approval does not match deck, route and local Token limitations")
    cap = amount(review["budget_CNY"], "stage 2 monetary cap")
    worst = public_cost(32000, 0, 510) * WAKE_LIMIT + public_cost(32000, 0, 8202) * DREAM_LIMIT
    require(cap >= HISTORICAL_PENDING + DISPATCH_RESERVE_CNY + worst,
            "stage 2 cap must cover planned zero-cache use and both reservations")
    return cap


class GuardStop(Exception):
    """The current boundary has stopped without further dispatch."""


class Campaign:
    def __init__(self, folder, check, sender, cap, mode):
        self.ledger = Ledger(folder)
        self.mode = mode
        self.sender = sender
        self.cap = cap
        self.cost = self.zero = Decimal(0)
        self.total = 0
        self.by_operation = defaultdict(int)
        self.snapshot = None
        self.ledger.append({"event": "campaign", "mode": mode, **check, "budget_CNY": str(cap),
                            "stage1_unresolved_reserve_CNY": str(HISTORICAL_PENDING)})

    def exchange(self, specimen, operation, body):
        require(self.total < REQUEST_LIMIT and self.by_operation[operation] <
                (WAKE_LIMIT if operation == "decide" else DREAM_LIMIT), "request cap exceeded")
        required = HISTORICAL_PENDING + DISPATCH_RESERVE_CNY + self.zero
        require(required <= self.cap, "monetary cap exceeded")
        self.total += 1
        self.by_operation[operation] += 1
        slot = self.total
        details = {"request": slot, "operation": operation, "case": specimen["case"], "body_sha256": wire_record(body)["sha256"]}
        self.ledger.append({"event": "reserved", **details, "required_CNY": str(required),
                            "started_utc": datetime.now(timezone.utc).isoformat()})
        start = monotonic_ns()
        status = None

        def on_status(code):
            nonlocal status
            status = code
            self.ledger.append({"event": "headers", **details, "status": status})

        try:
            raw = self.sender(body.encode("utf-8"), on_status)
        except (OSError, TransportFailure) as error:
            diagnostic = error.details if isinstance(error, TransportFailure) else {"exception_type": "OSError"}
            self.ledger.append({"event": "send_uncertain", **details, "transport": diagnostic})
            raise GuardStop("transport outcome uncertain") from None
        if status != 200:
            self.ledger.append({"event": "rejected", **details, "status": status})
            raise GuardStop("unexpected HTTP status")
        p = h = o = total = None
        try:
            require(len(raw) <= MAX_RESPONSE_BYTES, "response too large")
            metadata = strict_json(raw.decode("utf-8"))
            usage = metadata["usage"]
            p = nonnegative(usage.get("prompt_tokens"))
            h = nonnegative(usage.get("prompt_tokens_details", {}).get("cached_tokens"))
            o = nonnegative(usage.get("completion_tokens"))
            total = nonnegative(usage.get("total_tokens"))
            model = metadata["model"]
            require(model in (MAAS_MODEL, *OFFICIAL_SNAPSHOTS), "unverified model")
            if model != MAAS_MODEL:
                require(self.snapshot in (None, model), "explicit model snapshot changed")
                self.snapshot = model
            require(None not in (p, h, o, total) and h <= p and p+o == total
                    and p <= TIER_LIMIT and o <= OUTPUT_LIMIT[operation], "missing or out-of-tier usage")
        except (UnicodeError, ValueError, AttributeError, KeyError, TypeError):
            # Keep available counters for later accounting even if the call was out of tier.
            self.ledger.append({"event": "bad_receipt", **details, "status": status,
                                "P": p, "H": h, "O": o, "total": total})
            raise GuardStop("usage/model gate failed") from None
        paid = public_cost(p, h, o)
        zero = public_cost(p, 0, o)
        self.cost += paid
        self.zero += zero
        self.ledger.append({"event": "receipt", **details, "status": status, "model": model,
                            "P": p, "H": h, "O": o, "latency_ms": elapsed_ms(monotonic_ns(), start),
                            "zero_CNY": str(zero), "public_CNY": str(paid)})
        return raw


def execute(folder, data, sources_dir, review=None, fault=None):
    checks, traces = prior_start(data, sources_dir)
    cap = Decimal(10) if review is None else approved(review, checks)
    require(not folder.exists(), "output exists; no retry or resume")
    sender = None
    if review is not None:
        credential = os.environ.get(KEY_VAR)
        require(credential and not any(c.isspace() for c in credential), "operator credential not injected")
        sender = proxy_sender(credential)
    campaign = Campaign(folder, checks, sender, cap, "mock" if review is None else "live")
    scores = []
    stop = None
    for index, frozen in enumerate(data["specimens"], 1):
        specimen = {**frozen, "case": index}
        trace = traces[specimen["source"]]

        def handle(operation, body, recorded):
            actual = gate_wire(body, operation, specimen["arm"], CAPACITY[specimen["capacity"]][1])
            require(actual["safe_proxy"], "dynamic body exceeds conservative Token screen")
            if operation == "compact" or specimen["phase"] != "post":
                require(actual == specimen["gates"][operation], "frozen boundary bytes changed")
            else:
                require(normalize_wake(body) == specimen["wake_base_sha256"], "more than the Dream field changed")
            if review is None:
                def mock(_wire, status):
                    if fault == "timeout" and campaign.total == 1:
                        raise TimeoutError
                    status(200)
                    reply = strict_json(fixture_reply(operation, specimen, recorded).decode("utf-8"))
                    if operation == "compact" and fault == "invalid-dream":
                        reply["choices"][0]["message"]["content"] = wire_json({"dream": "x" * 1025})
                    if operation == "compact" and fault == "alternate-dream":
                        reply["choices"][0]["message"]["content"] = wire_json({"dream": 'Fixture: 木桥, "hold".'})
                    reply.update(model=MAAS_MODEL, usage={"prompt_tokens": 2000, "completion_tokens": 100,
                        "total_tokens": 2100, "prompt_tokens_details": {"cached_tokens": 0}})
                    return wire_json(reply).encode("utf-8")
                campaign.sender = mock
            return campaign.exchange(specimen, operation, body)

        try:
            result, blind = run_specimen(trace, specimen, handle)
        except (GuardStop, ValueError) as error:
            stop = str(error)
            campaign.ledger.append({"event": "stopped", "case": index, "reason": stop})
            break
        score = {"case": index, **{k: specimen[k] for k in ("seed", "capacity", "arm", "phase", "owner")},
                 **result}
        scores.append(score)
        campaign.ledger.append({"event": "scored", **score})
        if blind is not None:
            # Rating copy retains only fixture evidence and the model's visible Dream, never its hidden reasoning.
            # The mapping stays in scores and is withheld from the independent rater.
            blind_path = folder / "private-blind"
            blind_path.mkdir(mode=0o700, exist_ok=True)
            blind_id = sha256(os.urandom(32)).hexdigest()[:24]
            blind["matched_atoms"] = specimen["blind_atoms"]
            blind["rating_scale"] = ["correct", "partial", "omitted", "contradicted"]
            blind["record_action_changing_errors"] = True
            write(blind_path / f"{blind_id}.json", blind)
            campaign.ledger.append({"event": "private_rubric_key", "case": index, "blind_id": blind_id})
    pending_dispatch = 0
    if stop:
        all_rows = [strict_json(line) for line in campaign.ledger.path.read_text().splitlines()]
        pending_dispatch = (sum(row["event"] == "reserved" for row in all_rows)
                            - sum(row["event"] == "receipt" for row in all_rows))
    cells = {}
    for capacity, arm in CELLS:
        rows = [row for row in scores if (row["capacity"], row["arm"]) == (capacity, arm)]
        cells[f"{capacity}/{arm}"] = {"planned": 2 * len(PHASES) * len(OWNERS), "records": len(rows),
            "protocol_valid": sum(row["protocol_valid"] for row in rows),
            "exact_kernel_success": sum(row["exact_action"] and row["kernel_ok"] for row in rows),
            "dream_successes": sum(row["dream_ok"] is True for row in rows)}
    summary = {"cells": cells, "scored_or_censored": len(scores), "planned_scores": WAKE_LIMIT, "attempts": campaign.total,
               "wakes": campaign.by_operation["decide"], "dreams": campaign.by_operation["compact"],
               "censored_wake_slots": WAKE_LIMIT-sum("decide" in row["calls"] for row in scores),
               "exact_kernel_success": sum(row["exact_action"] and row["kernel_ok"] for row in scores),
               "stop": stop, "public_rate_CNY": str(campaign.cost), "zero_cache_CNY": str(campaign.zero),
               "historical_pending_CNY": str(HISTORICAL_PENDING),
               "new_pending_CNY": str(DISPATCH_RESERVE_CNY * pending_dispatch),
               "next_stages": "pending live Stage 2 receipts and blinded review"}
    write(folder / "summary.json", summary)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    restore = commands.add_parser("sources")
    restore.add_argument("--stage0-traces", type=Path, required=True)
    restore.add_argument("--out", type=Path, required=True)
    for mode in ("freeze", "mock", "run"):
        sub = commands.add_parser(mode)
        sub.add_argument("--sources", type=Path, required=True)
        if mode != "freeze":
            sub.add_argument("--deck", type=Path, required=True)
        if mode != "run":
            sub.add_argument("--out", type=Path, required=True)
        if mode == "mock":
            sub.add_argument("--fault", choices=("timeout", "invalid-dream", "alternate-dream"))
        if mode == "run":
            sub.add_argument("--review", type=Path, required=True)
    template = commands.add_parser("review-template")
    template.add_argument("--deck", type=Path, required=True)
    check = commands.add_parser("check")
    check.add_argument("--deck", type=Path, required=True)
    check.add_argument("--review", type=Path)
    args = parser.parse_args()

    def forbidden(*_args, **_kwargs):
        raise AssertionError("unexpected offline network")
    if args.command == "run":
        result = execute(LIVE_OUTPUT, read(args.deck), args.sources, read(args.review))
        print(canonical(result))
        if result["stop"]:
            parser.exit(2, "stage stopped at a safety gate\n")
        return
    with patch.object(socket.socket, "connect", forbidden), patch.object(socket, "create_connection", forbidden):
        if args.command == "sources":
            sources(args.out, args.stage0_traces)
        elif args.command == "freeze":
            print(canonical(check_deck(freeze(args.out, args.sources))))
        elif args.command == "review-template":
            frozen = check_deck(read(args.deck))
            print(canonical({"deck_sha256": frozen["deck_sha256"], "endpoint": ENDPOINT,
                             "budget_CNY": None, "accept_proxy_with_margin": False, "public_rates": False}))
        elif args.command == "check":
            ready = check_deck(read(args.deck))
            if args.review:
                ready["budget_CNY"] = str(approved(read(args.review), ready))
            print(canonical(ready))
        else:
            require(args.out.resolve() != LIVE_OUTPUT, "mock cannot occupy live output")
            print(canonical(execute(args.out, read(args.deck), args.sources, fault=args.fault)))


if __name__ == "__main__":
    main()
