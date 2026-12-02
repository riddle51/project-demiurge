"""Independently audit exported Valley files without importing simulator modules."""

from argparse import ArgumentParser
from collections import Counter, defaultdict, deque
import hashlib
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
from tempfile import TemporaryDirectory


DEFAULT_SEEDS = [1, 7, 23, 42, 99]
REQUIRED = {"rule_registered", "rule_reused", "adjudication_rejected", "craft_completed",
            "capability_used", "written", "read", "dream"}


def require(condition, description):
    if not condition:
        raise ValueError(description)


def digest(data):
    serialized = json.dumps(data, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(serialized.encode("ascii")).hexdigest()


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def node_key(record, material_field):
    return tuple(record["position"]), record[material_field]


def raw_units(frame):
    return sum(item["material_units"] for item in frame["items"]) + sum(node["amount"] for node in frame["resources"])


def local_distance(first, second):
    return abs(first[0] - second[0]) + abs(first[1] - second[1])


def check_frame(frame, scenario, terrain, last_items, seen_ids):
    ids, loads = set(), Counter()
    for item in frame["items"]:
        identity = item["id"]
        holder, tile = item["holder"], item["position"]
        require(identity not in ids, "duplicate item instance")
        require(identity not in seen_ids or identity in last_items, "consumed item ID reappeared")
        require((holder is None) != (tile is None) and item["material_units"] > 0 and item["qty"] > 0,
                "invalid item occupancy or quantity")
        if holder is not None:
            require(frame["residents"][holder]["alive"], "item held by a deceased resident")
            loads[holder] += item["material_units"]
        else:
            require(terrain[tile[1]][tile[0]] != "water", "item occupies water")
        ids.add(identity)
    seen_ids.update(ids)

    for actor, body in frame["residents"].items():
        x, y = body["position"]
        require(terrain[y][x] != "water" and body["alive"], "default resident died or occupied water")
        require(loads[actor] == body["load"] <= body["capacity"], "inventory load exceeds effective capacity")
        runtime = frame["runtime"][actor]
        require(not runtime["paused"] and runtime["budget_bytes"] <= scenario["context"]["input_limit"],
                "resident paused or overflowed budget")
    return ids


def audit(folder):
    trace, summary, snapshot = (read_json(folder / name) for name in ("trace.json", "summary.json", "snapshot.json"))
    frames, scenario = trace["frames"], trace["scenario"]
    require(len(frames) == 121, "default run failed to deliver 120 ticks")
    require(digest(trace) == summary["trace_hash"], "trace hash differs from summary")
    require(digest(snapshot) == trace["final_state_hash"] == summary["final_state_hash"], "state hash differs")
    require(digest(snapshot["world"]) == trace["final_world_hash"] == summary["final_world_hash"], "world hash differs")
    require(trace["modes"] == {"resident": "offline_script", "dream": "offline_script", "demiurge": "offline_fixture"},
            "wrong provider mode")

    initial = frames[0]
    latest_resources = Counter({node_key(node, "type"): node["amount"] for node in initial["resources"]})
    maxima = {node_key(node, "type"): node["max"] for node in scenario["resources"]}
    body_ids = sorted(initial["residents"])
    physical_units = raw_units(initial)
    calls = Counter((call["tick"], call["resident"], call["operation"]) for call in trace["calls"])
    require(not any("error" in call for call in trace["calls"]), "unexpected provider failure")
    pending_work, registered, rule_ids, timestamps, seen_items = {}, {}, set(), defaultdict(list), set()
    inboxes = {actor: deque() for actor in body_ids}
    epochs, counts, latest_items, first_ticks = Counter(), Counter(), set(), {}
    prior = initial
    prior_max_budget = {actor: 0 for actor in body_ids}

    for tick, frame in enumerate(frames):
        require(frame["tick"] == tick, "missing or reordered world tick")
        latest_items = check_frame(frame, scenario, trace["terrain"], latest_items, seen_items)
        called = Counter()
        acted = []
        for event in frame["events"]:
            kind, actor = event["kind"], event.get("resident")
            require(event["tick"] == tick, "event recorded against the wrong tick")
            counts[kind] += 1
            first_ticks.setdefault(kind, tick)
            if kind == "regenerated":
                latest_resources[node_key(event, "resource")] += event["amount"]
                physical_units += event["amount"]
            elif kind == "gathered":
                key = node_key(event, "resource")
                latest_resources[key] -= event["quantity"]
                require(latest_resources[key] == event["remaining"] >= 0, "gather ledger mismatch")
            elif kind == "ate":
                physical_units -= event["material"]["food"]
            elif kind == "adjudication_requested":
                called[tick, actor, "adjudicate"] += 1
                require(event["signature"] not in registered, "registered signature was sent back to Demiurge")
            elif kind == "rule_registered":
                signature, identity = event["signature"], event["rule"]["id"]
                require(signature not in registered and identity not in rule_ids, "duplicate registered rule")
                require(event["rule"]["version"] == 1, "unexpected rule version")
                registered[signature] = event["rule"]
                rule_ids.add(identity)
            elif kind == "rule_reused":
                require(registered[event["signature"]] == event["rule"], "rule changed during reuse")
            elif kind == "craft_started":
                require(actor not in pending_work and event["due"] > tick, "overlapping crafts")
                units = sum(item["qty"] for item in event["inputs"])
                pending_work[actor] = event["due"], event["rule_id"], units
            elif kind == "craft_completed":
                ledger = event["ledger"]
                require(pending_work.pop(actor, None) == (tick, event["rule_id"], ledger["input_units"]),
                        "craft completed without matching reserved inputs")
                require(ledger["input_units"] == ledger["output_units"] + ledger["loss_units"]
                        and ledger["loss_units"] >= 0, "craft ledger does not balance")
                physical_units -= ledger["loss_units"]
            elif kind == "action":
                acted.append(actor)
                timestamps[actor].append(tick)
                require(prior["residents"][actor]["next_ready_tick"] <= tick < event["ready_at"],
                        "resident acted before ready or without spending a tick")
                require(frame["residents"][actor]["next_ready_tick"] == event["ready_at"], "ready tick mismatch")
                require(not event["forced"] or (event["action"]["kind"] == "sleep" and not called[tick, actor, "decide"]),
                        "forced sleep consulted the Resident Provider")
            elif kind == "perceived":
                called[tick, actor, "decide"] += 1
                view = event["observation"]
                require(view["self"]["id"] == actor and event["epoch"] == epochs[actor], "mixed private context")
                require(all(local_distance(view["self"]["position"], entry["position"]) <= scenario["visibility"]
                            for name in ("tiles", "resources", "items", "residents") for entry in view[name]),
                        "resident observation contains an out-of-range object")
            elif kind == "speech_sent":
                inboxes[event["to"]].append({"from": actor, "text": event["text"], "tick": tick})
            elif kind == "speech_delivered":
                require(bool(inboxes[actor]) and inboxes[actor].popleft() == event["message"]
                        and event["message"]["tick"] < tick, "speech delivery is out of order")
            elif kind == "dream":
                called[tick, actor, "compact"] += 1
                budget = scenario["context"]
                require(event["ok"] and event["epoch_before"] == epochs[actor]
                        and event["epoch_after"] == epochs[actor] + 1, "failed or repeated epoch switch")
                require(event["input_bytes"] + budget["dream_limit"] <= budget["input_limit"]
                        and event["output_bytes"] <= budget["dream_limit"]
                        and event["after_bytes"] < event["before_bytes"], "compact budget differs")
                epochs[actor] += 1
            elif kind in ("runtime_paused", "provider_failure", "starved"):
                raise ValueError(f"unexpected {kind} at tick {tick}")

        shift = (tick - 1) % len(body_ids)
        rotation = body_ids[shift:] + body_ids[:shift]
        require(acted == [actor for actor in rotation if actor in acted], "settlement did not follow rotating ready order")
        for key, count in called.items():
            require(calls.pop(key, 0) == count == 1, f"unexpected providers for {key}")
        for actor, runtime in frame["runtime"].items():
            require(runtime["epoch"] == epochs[actor], "snapshot epoch does not match Dream events")
            prior_max_budget[actor] = max(prior_max_budget[actor], runtime["budget_bytes"])
        for resource in frame["resources"]:
            key = node_key(resource, "type")
            require(resource["amount"] == latest_resources[key] and 0 <= resource["amount"] <= maxima[key],
                    "resource debit or growth differs from event ledger")
        require(physical_units == raw_units(frame) + sum(job[2] for job in pending_work.values()),
                "physical material discrepancy after growth, meals, work in progress and craft loss")
        prior = frame

    require(not calls, "unmatched provider calls")
    require(REQUIRED <= counts.keys(), "one or more demonstration milestones did not occur")
    require(counts == summary["event_counts"], "event counts differ from summary")
    require(len(registered) == 1 and counts["rule_reused"] == counts["adjudication_rejected"] == 1,
            "expected one new rule, one reuse and one refusal")
    require(all(epochs[actor] >= 2 for actor in body_ids), "fewer than two epochs for a resident")
    gaps = {actor: max(b - a for a, b in zip([0, *ticks], [*ticks, 120], strict=True))
            for actor, ticks in timestamps.items()}
    require(gaps.keys() == set(body_ids) and max(gaps.values()) <= 20, "resident made no timely progress")
    require(set(snapshot["world"]["rules"]) == set(registered), "final Registry differs from events")
    return {"seed": trace["seed"], "ticks": trace["ticks"], "state_hash": trace["final_state_hash"],
            "trace_hash": summary["trace_hash"], "rules": len(registered), "reuses": counts["rule_reused"],
            "adjudications": counts["adjudication_requested"], "refusals": counts["adjudication_rejected"],
            "epochs": dict(epochs), "max_budget_bytes": max(prior_max_budget.values()), "max_action_gap": max(gaps.values()),
            "alive": len(body_ids), "first_milestone_ticks": {kind: first_ticks[kind] for kind in sorted(REQUIRED)}}


def execute(args, environment, command_log):
    command = [sys.executable, "-m", "demiurge", *args]
    print("$ " + shlex.join(command), flush=True)
    result = subprocess.run(command, env=environment, text=True, capture_output=True, timeout=30)
    print(result.stdout + result.stderr, end="", flush=True)
    command_log.append({"command": command, "exit_code": result.returncode, "output": result.stdout + result.stderr})
    require(result.returncode == 0, "subprocess failed")


def main():
    parser = ArgumentParser()
    parser.add_argument("--out", type=Path, default=Path("reports/stability.json"))
    parser.add_argument("--seeds", type=int, nargs="+", default=DEFAULT_SEEDS)
    parser.add_argument("--baseline", type=Path, default=Path("runs/demo"))
    options = parser.parse_args()
    require(len(set(options.seeds)) == len(options.seeds), "seed list contains duplicates")
    env = {key: value for key, value in os.environ.items() if not (key.endswith("_API_KEY") or key == "OPENAI_API_KEY")}
    baseline = audit(options.baseline)
    runs, commands = [], []
    with TemporaryDirectory(prefix="demiurge-audit-") as temporary:
        for seed in options.seeds:
            folder = Path(temporary) / f"seed-{seed}"
            execute(["demo", "--seed", str(seed), "--ticks", "120", "--out", str(folder)], env, commands)
            result = audit(folder)
            execute(["replay", "--input", str(folder / "trace.json")], env, commands)
            result["replay"] = "verified"
            if seed == baseline["seed"]:
                require(result["trace_hash"] == baseline["trace_hash"], "same-seed export differs from the baseline")
            runs.append(result)
            print(f"PASS seed {seed} | {result['alive']} alive | {result['rules']} rule | peak {result['max_budget_bytes']} B")

    data = {"status": "passed", "baseline_audit": baseline, "runs": runs, "commands": commands}
    options.out.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(f"{len(runs)} seeds × 120 ticks passed. Results: {options.out}")


if __name__ == "__main__":
    main()
