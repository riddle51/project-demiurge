"""Frozen MAAS cache attribution deck, derived from Stage 0 configured replay.

Compared against MAAS_CHAT and the pinned Post-SWM Stage 1 envelope and Stage 0
profiling fixture. Captures read-only runtime histories and the existing
renderer; no replayed event is settled twice and no model response is used.
"""

import argparse
from collections import Counter
from copy import deepcopy
from dataclasses import replace
import gzip
from hashlib import sha256
from pathlib import Path

from demiurge.experiment import RecordedJournal
from demiurge.native_tools import ARMS, ResearchInterface, canonical_rows, wire_record
from demiurge.kernel import Kernel
from demiurge.runtime import Simulation
from demiurge.world import canonical, state_hash, strict_json

from profile import CAPACITY, measure, lcp
from tools.post_swm_swi_stage1 import ENDPOINT

TRACE_HASH = "64dd9beadfe2a304be774e00465ea82ddb19aa6af1625ee7579fadfe8de93460"
SOURCE = "85cccf50b980c69dd2db70696b650518fdaac907"
REPEATS = (("R1", "ada", 1), ("R2", "bo", 7), ("R3", "ada", 11))
GROWTH = (("G1", "bo", (6, 7, 8)), ("G2", "ada", (11, 12, 13)))
FORWARD = (("S0", "S1", "S2"), ("S1", "S2", "S0"), ("S2", "S0", "S1"))
REVERSE = tuple(tuple(reversed(order)) for order in FORWARD)
LIMIT = 36


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def new_text(path, data):
    with path.open("x", encoding="ascii") as output:
        output.write(canonical(data) + "\n")


def generate(path):
    data = path.read_bytes()
    require(sha256(data).hexdigest() == TRACE_HASH, "Stage 0 trace hash does not match")
    trace = strict_json(data.decode("ascii"))
    interface = ResearchInterface.from_descriptor(trace["interface"])
    ref_kernel = Kernel(trace["scenario"], trace["seed"])
    owner_refs = {person: ref_kernel.creature_ref(person) for _, person, _ in (*REPEATS, *GROWTH)}
    wanted = {(owner, tick) for _, owner, tick in REPEATS}
    wanted.update((owner, tick) for _, owner, ticks in GROWTH for tick in ticks)
    captured = {}

    def capture(entry, _args):
        key = entry["resident"], entry["tick"]
        if entry["operation"] != "decide" or key not in wanted:
            return
        owner, tick = key
        agent = run.agents[owner]
        context = deepcopy(agent.context())
        view = context["messages"][-1]["data"]
        require(view["self"]["id"] == owner_refs[owner] and view["tick"] == tick, "incorrect scoped history")
        require(run.decision_request(context) == entry["wire"]["body"], "configured Wake differs from source")
        pairs = [row["native_call"] for row in context["messages"] if "native_call" in row]
        require(all(p["owner"] == owner and p["tick"] < tick and p["envelope"]["id"].startswith("fixture-")
                    for p in pairs), "fixture pair is foreign or uses a live call ID")
        await_review = {}
        dream_bytes = run.dream_input_used({"dream": context["dream"], "messages": canonical_rows(context["messages"])})
        reserve = run.reserve_for(view)
        for arm in ARMS:
            body = replace(interface, arm=arm).decision_body(context)
            result = measure(body)
            proxy = result[0]["tier_screen_proxy"]
            record = wire_record(body)
            fits = {capacity: max(record["bytes"] + reserve, dream_bytes + reserve + 1024) <= limits[1]
                    for capacity, limits in CAPACITY.items() if capacity in {"C1", "C2"}}
            require(fits["C2"] and proxy <= 32_000, "selected Wake failed local byte or token triage")
            if arm == "S2":
                require(body == entry["wire"]["body"], "selected history unexpectedly injects task text")
            await_review[arm] = {**record, "local_token_screen": proxy, "fits_escaped_hard_budget": fits}
        captured[key] = {"owner": owner, "tick": tick, "epoch": agent.epoch, "dream": context["dream"],
                         "history": canonical_rows(context["messages"]), "native_fixture_pairs": len(pairs),
                         "decision_reserve_B": reserve, "companion_dream_input_B": dream_bytes,
                         "rendered": await_review}

    journal = RecordedJournal(trace["calls"], on_request=capture)
    run = Simulation(trace["scenario"], trace["seed"], journal=journal, modes=trace["modes"],
                     replay_interface=interface)
    for _ in range(trace["ticks"]):
        run.step()
    require(len(journal.entries) == len(trace["calls"]) and state_hash(run.snapshot()) == trace["final_state_hash"],
            "the authenticated recording failed provider-free replay")
    require(set(captured) == wanted, "missing Wake")
    for _, owner, ticks in GROWTH:
        entries = [captured[owner, tick] for tick in ticks]
        for first, second in zip(entries, entries[1:]):
            require(first["epoch"] == second["epoch"] and first["dream"] == second["dream"]
                    and len(first["history"]) < len(second["history"])
                    and first["history"] == second["history"][:len(first["history"])],
                    "growth sequence is not an ordered extension within an epoch")

    bodies = {}
    rows = []
    previous_growth = {}
    def add(group, kind, round_number, owner, tick, arm):
        capture_row = captured[owner, tick]
        body = capture_row["rendered"][arm]
        digest = body["sha256"]
        bodies[digest] = body["body"]
        growth = (group, arm)
        old = previous_growth.get(growth)
        row = {"slot": len(rows) + 1, "case": group, "type": kind, "round": round_number, "arm": arm,
               "actor": owner, "tick": tick, "epoch": capture_row["epoch"], "body_sha256": digest,
               "body_B": body["bytes"], "local_token_screen": body["local_token_screen"],
               "fits_escaped_hard_budget": body["fits_escaped_hard_budget"],
               "decision_reserve_B": capture_row["decision_reserve_B"],
               "companion_dream_input_B": capture_row["companion_dream_input_B"],
               "native_fixture_pairs": capture_row["native_fixture_pairs"] if arm == "S2" else 0,
               "history_sha256": state_hash([capture_row["dream"], capture_row["history"]]),
               "prior_same_hash_slots": [r["slot"] for r in rows if r["body_sha256"] == digest],
               "previous_growth_wire_lcp_B": None if old is None else
               lcp(measure(body["body"]), measure(bodies[old]))["bytes"]}
        rows.append(row)
        if kind == "growth":
            previous_growth[growth] = digest

    for round_number, rotation in enumerate((FORWARD, REVERSE), 1):
        for (group, owner, tick), order in zip(REPEATS, rotation, strict=True):
            for arm in order:
                add(group, "repeat", round_number, owner, tick, arm)
    for index, orders in enumerate(zip(FORWARD, REVERSE, strict=True)):
        positions = (0, 1) if index % 2 == 0 else (1, 0)
        for pos in positions:
            group, owner, ticks = GROWTH[pos]
            for arm in orders[pos]:
                add(group, "growth", index + 1, owner, ticks[index], arm)

    require(len(rows) == LIMIT and Counter(r["type"] for r in rows) == {"repeat": 18, "growth": 18},
            "incorrect split")
    return {"version": 1, "route": ENDPOINT, "model": interface.resident_model,
            "source_commit": SOURCE, "source_trace_sha256": TRACE_HASH, "source_trace_state_sha256": trace["final_state_hash"],
            "slots": rows, "bodies": bodies}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trace", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    deck = generate(args.trace)
    args.out.mkdir()
    raw = (canonical(deck) + "\n").encode("ascii")
    payload = gzip.compress(raw, mtime=0)
    with (args.out / "deck.json.gz").open("xb") as out:
        out.write(payload)
    new_text(args.out / "manifest.json", {"deck_sha256": sha256(raw).hexdigest(),
             "unique_body_count": len(deck["bodies"]), "source_commit": SOURCE,
             "model": deck["model"], "route": deck["route"], "source_trace_sha256": TRACE_HASH,
             "source_trace_state_sha256": deck["source_trace_state_sha256"], "requests": deck["slots"]})
    print(f"{len(deck['slots'])} planned Wakes, {len(deck['bodies'])} distinct bodies, {sha256(raw).hexdigest()}")


if __name__ == "__main__":
    main()
