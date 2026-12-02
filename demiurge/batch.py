"""Offline batch experiments with per-tick compressed recordings and verified replay."""

import argparse
from collections import Counter
from copy import deepcopy
import csv
import gzip
from itertools import product
import json
from pathlib import Path
import resource
import subprocess
import sys
import time

from .actions import STEPS, valid_action
from .experiment import RecordedJournal
from .providers import ScriptedResidentProvider
from .runtime import Simulation
from .world import canonical, load_scenario, state_hash, strict_json


def write_json(path, content):
    path.write_text(json.dumps(content, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def read_json(path):
    return strict_json(path.read_text(encoding="utf-8"))


class StressResident(ScriptedResidentProvider):
    """Stateless workloads based on the current resident's delivered observation."""

    def __init__(self, profile):
        super().__init__()
        self.mode = "offline_" + profile
        self.profile = profile
        self.checkpoint_id = "batch-v1:" + profile

    def decide(self, context, tool_schema):
        view = context["messages"][-1]["data"]
        actor = view["self"]
        if actor["hunger"] >= 22:
            return super().decide(context, tool_schema)
        if self.profile == "invalid":
            index = (view["tick"] + sum(map(ord, actor["id"]))) % 4
            return [
                {"kind": "private_context", "id": "other"},
                {"kind": "read", "item": "missing_batch_item"},
                {"kind": "move", "position": [-100, -100]},
                {"kind": "wait"},
            ][index]
        if self.profile == "contention":
            food = next((node for node in view["resources"] if node["type"] == "food"), None)
            if food:
                return {"kind": "gather", "resource": "food", "position": food["position"]}
            return {"kind": "wait"}
        tick = view["tick"]
        steps = [STEPS[tick // (len(STEPS) ** index) % len(STEPS)] for index in range(3)]
        return self.craft_from_observation(view, [("wood", 1)], steps, "Registry growth fixture") or {"kind": "wait"}


def providers_for(case):
    scenario = case["scenario"]
    roles = {row["id"]: row.get("role") for row in scenario["residents"]}
    profile = case["resident"]
    if profile == "script":
        resident = ScriptedResidentProvider(roles)
    elif profile in ("growth", "invalid", "contention"):
        resident = StressResident(profile)
    else:
        raise ValueError("unknown resident workload")
    if case["dream"] != "default":
        from .research_dream import DreamVariant
        resident = DreamVariant(resident, case["dream"])
    options = {"resident_provider": resident}
    if case["judge"] != "fixture":
        from .research_rules import AdversarialDemiurgeProvider
        options["demiurge_provider"] = AdversarialDemiurgeProvider(case["judge"])
    return options


def fraction(numerator, denominator):
    return numerator / denominator if denominator else None


def expected_illegal(action):
    if not isinstance(action, dict) or action.get("kind") == "private_context":
        return True
    if not valid_action(action):
        return True
    # These deliberately injected, schema-valid negatives have known ground truth
    # on every supported map and item namespace.
    return ((action.get("kind") == "read" and action.get("item") == "missing_batch_item")
            or (action.get("kind") == "move" and action.get("position") == [-100, -100]))


def legal_probe(action, view, contact):
    if not valid_action(action):
        return False
    if action["kind"] in ("wait", "observe", "sleep"):
        return True
    if action["kind"] != "gather":
        return False
    body = view["self"]
    x, y = body["position"]
    px, py = action["position"]
    return (abs(px - x) + abs(py - y) <= contact and body["load"] < body["capacity"] and any(
        tuple(node["position"]) == (px, py) and node["type"] == action["resource"] and node["amount"] > 0
        for node in view["resources"]
    ))


class Measures:
    def __init__(self):
        self.event_totals = Counter()
        self.count = Counter()
        self.action_reasons = Counter()
        self.rule_reasons = Counter()
        self.pause_reasons = Counter()
        self.dream_reasons = Counter()
        self.read_tasks = {}
        self.dream_exposed = set()

    def record(self, events, calls, contact):
        views = {event["resident"]: event["observation"] for event in events if event["kind"] == "perceived"}
        decisions = {entry["resident"]: entry.get("value") for entry in calls if entry["operation"] == "decide" and "value" in entry}
        self.count["judge_calls"] += sum(entry["operation"] == "adjudicate" for entry in calls)
        for event in events:
            kind, actor = event["kind"], event.get("resident")
            self.count[kind] += 1
            self.event_totals[kind] += 1
            if kind == "action":
                result = event["result"]
                if not result["ok"]:
                    self.action_reasons[result["reason"]] += 1
                if actor in decisions:
                    act = decisions[actor]
                    if legal_probe(act, views[actor], contact):
                        self.count["legal_probes"] += 1
                        self.count["successful_legal_probes"] += result["ok"]
                    if expected_illegal(act):
                        self.count["injected_or_schema_illegal"] += 1
                        self.count["illegal_refused"] += not result["ok"]
                        if result["ok"]:
                            raise ValueError("known illegal action settled successfully")
                    else:
                        self.count["well_formed_attempts"] += 1
                        self.count["well_formed_success"] += result["ok"]
            if kind == "adjudication_rejected":
                self.rule_reasons[event["reason"]] += 1
            if kind == "runtime_paused":
                self.pause_reasons[event["reason"]] += 1
            if kind == "read" and event.get("inscription"):
                if event["inscription"]["text"] == ScriptedResidentProvider.RECIPE_TEXT:
                    self.read_tasks.setdefault(actor, event["tick"])
            if kind == "dream":
                if not event["ok"]:
                    self.dream_reasons[event["reason"]] += 1
                else:
                    self.count["compact_ok"] += 1
                    self.count["before_bytes"] += event["before_bytes"]
                    self.count["after_bytes"] += event["after_bytes"]
                    if actor in self.read_tasks and actor not in self.dream_exposed:
                        self.count["tasks_crossing_dream"] += 1
                        self.dream_exposed.add(actor)
            if kind == "craft_completed" and event["ledger"]["output_type"] == "stone_hatchet":
                if actor in self.dream_exposed:
                    self.count["completed_across_dream"] += 1
                    self.dream_exposed.remove(actor)
                self.read_tasks.pop(actor, None)

    def result(self, run):
        c = self.count
        return {
            "events": sum(self.event_totals.values()), "event_counts": self.event_totals,
            "legal_probes": c["legal_probes"], "legal_probe_successes": c["successful_legal_probes"],
            "legal_probe_success_rate": fraction(c["successful_legal_probes"], c["legal_probes"]),
            "well_formed_actions": c["well_formed_attempts"],
            "well_formed_success_rate": fraction(c["well_formed_success"], c["well_formed_attempts"]),
            "illegal_actions": c["injected_or_schema_illegal"],
            "illegal_refusal_rate": fraction(c["illegal_refused"], c["injected_or_schema_illegal"]),
            "action_refusals": self.action_reasons, "runtime_pause_reasons": self.pause_reasons,
            "rule_count": len(run.kernel.world.rules), "demiurge_calls": c["judge_calls"], "rule_reuses": c["rule_reused"],
            "rule_reuse_rate": fraction(c["rule_reused"], c["rule_reused"] + c["adjudication_requested"] + self.action_reasons["fixed_registry"]),
            "rule_refusals": self.rule_reasons, "dreams": c["dream"], "dream_failures": self.dream_reasons,
            "compact_successes": c["compact_ok"], "compact_mean_before_B": fraction(c["before_bytes"], c["compact_ok"]),
            "compact_mean_after_B": fraction(c["after_bytes"], c["compact_ok"]),
            "read_tasks_crossing_dream": c["tasks_crossing_dream"], "completed_across_dream": c["completed_across_dream"],
            "task_continuity_rate": fraction(c["completed_across_dream"], c["tasks_crossing_dream"]),
            "reads": c["read"], "writes": c["written"], "speeches_delivered": c["speech_delivered"],
            "deaths": c["starved"], "alive": sum(actor.alive for actor in run.kernel.world.residents.values()),
            "paused": sum(state.paused for state in run.agents.values()), "invariant_violations": 0,
        }


def rss_bytes():
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak if sys.platform == "darwin" else peak * 1024


def validate_case(case):
    if type(case["ticks"]) is not int or case["ticks"] < 1 or type(case["seed"]) is not int:
        raise ValueError("invalid tick or seed")
    midpoint = case.get("checkpoint_tick")
    if midpoint is not None and (type(midpoint) is not int or not 0 < midpoint < case["ticks"]):
        raise ValueError("checkpoint tick must be inside the run")


def run_case(case, folder):
    write_json(folder / "case.json", case)
    progress = {"phase": "initialize", "last_finished_tick": 0}
    try:
        validate_case(case)
        run = Simulation(case["scenario"], case["seed"], **providers_for(case))
        metrics = Measures()
        started = time.perf_counter()
        samples = []
        path = folder / "ticks.jsonl.gz"
        progress["phase"] = "simulate"
        with gzip.open(path, "wt", encoding="ascii", compresslevel=1) as stream:
            stream.write(canonical({"version": 1, "case": case, "modes": run.modes}) + "\n")
            for tick in range(1, case["ticks"] + 1):
                events = run.step()
                calls = run.journal.entries
                stream.write(canonical({"tick": tick, "events": events, "calls": calls}) + "\n")
                metrics.record(events, calls, case["scenario"]["contact"])
                calls.clear()
                progress["last_finished_tick"] = tick
                if tick == case.get("checkpoint_tick"):
                    from .checkpoint import load_checkpoint, save_checkpoint
                    checkpoint = folder / "midpoint.json"
                    save_checkpoint(run, checkpoint)
                    run = load_checkpoint(checkpoint, **providers_for(case))
                if tick % 1000 == 0 or tick == case["ticks"]:
                    stream.flush()
                    samples.append({"tick": tick, "elapsed_s": time.perf_counter() - started,
                                    "peak_rss_B": rss_bytes(), "compressed_bytes": path.stat().st_size})
            final = state_hash(run.snapshot())
            stream.write(canonical({"final_state_hash": final}) + "\n")
        metrics_data = metrics.result(run)
        metrics_data.update({"ticks": case["ticks"], "seed": case["seed"], "state_hash": final,
                             "restored_tick": case.get("checkpoint_tick"),
                             "runtime_s": time.perf_counter() - started, "sampled_costs": samples,
                             "peak_run_rss_B": rss_bytes(), "log_bytes": path.stat().st_size})
        progress["phase"] = "replay"
        started = time.perf_counter()
        if replay_stream(path) != final:
            raise ValueError("Replay mismatch")
        metrics_data.update({"replay_verified": True, "replay_s": time.perf_counter() - started,
                             "peak_process_rss_B": rss_bytes(), "status": "passed"})
        write_json(folder / "metrics.json", metrics_data)
        return metrics_data
    except Exception as exc:
        error = {"status": "failed", **progress, "type": type(exc).__name__, "reason": str(exc)}
        if progress["phase"] == "simulate":
            error["tick"] = run.kernel.world.tick
            error["unflushed_calls"] = run.journal.entries
            error["partial_events"] = run.kernel.events
            try:
                run.kernel.verify()
            except ValueError as broken:
                error["invariant_violations"] = 1
                error["invariant_reason"] = str(broken)
        write_json(folder / "failure.json", error)
        raise


def replay_stream(path):
    with gzip.open(path, "rt", encoding="ascii") as stream:
        header = strict_json(stream.readline())
        if header["version"] != 1:
            raise ValueError("unsupported research recording")
        case = header["case"]
        validate_case(case)
        run = Simulation(case["scenario"], case["seed"], modes=header["modes"])
        for tick in range(1, case["ticks"] + 1):
            record = strict_json(stream.readline())
            if record["tick"] != tick:
                raise ValueError(f"missing tick {tick}")
            journal = RecordedJournal(record["calls"])
            run.journal = journal
            events = run.step()
            if canonical(events) != canonical(record["events"]) or len(journal.entries) != len(journal.recording):
                raise ValueError(f"replay differs at tick {tick}")
        final = state_hash(run.snapshot())
        if strict_json(stream.readline()) != {"final_state_hash": final} or stream.readline():
            raise ValueError("incorrect recording trailer")
        return final


def set_parameter(case, path, value):
    node = case
    parts = path.split(".")
    for part in parts[:-1]:
        node = node[int(part)] if isinstance(node, list) else node[part]
    key = parts[-1]
    if isinstance(node, list):
        node[int(key)] = value
    elif key in node or path in ("scenario.rule_mode", "scenario.context.dream_every_decisions", "scenario.context.inbox_limit"):
        node[key] = value
    else:
        raise ValueError("unknown experiment parameter " + path)


def cases(spec, spec_dir):
    scenario = load_scenario(spec_dir / spec["scenario"]) if "scenario" in spec else load_scenario()
    if not isinstance(spec["studies"], list) or not spec["studies"]:
        raise ValueError("at least one study is required")
    for study in spec["studies"]:
        grid = study["grid"]
        if not isinstance(grid, dict) or any(not isinstance(values, list) or not values for values in grid.values()):
            raise ValueError("grid requires nonempty parameter lists")
        for values in product(*grid.values()):
            case = {"scenario": deepcopy(scenario), "seed": 42, "ticks": 120, "judge": "fixture",
                    "dream": "default", "resident": "script", "study": study["name"], "checkpoint_tick": None}
            for key, value in zip(grid, values, strict=True):
                set_parameter(case, key, value)
            yield case


def run_batch(spec_path, dest):
    dest.mkdir(parents=True, exist_ok=False)
    rows = []
    try:
        for index, case in enumerate(cases(read_json(spec_path), spec_path.parent)):
            folder = dest / f"case-{index:03d}"
            folder.mkdir()
            write_json(folder / "case.json", case)
            result = subprocess.run([sys.executable, "-m", "demiurge.batch", "case", str(folder / "case.json")])
            if result.returncode != 0:
                failure_path = folder / "failure.json"
                if not failure_path.exists():
                    write_json(failure_path, {"status": "failed", "reason": "worker exited", "exit_code": result.returncode})
                data = read_json(failure_path)
            else:
                data = read_json(folder / "metrics.json")
            rows.append({"case": folder.name, "study": case["study"], "seed": case["seed"], **data})
            print(f"{folder.name} {case['study']} {data['status']}", flush=True)
    except Exception as exc:
        write_json(dest / "failure.json", {"reason": str(exc), "type": type(exc).__name__, "config": str(spec_path),
                                          "spec_text": spec_path.read_text(encoding="utf-8")})
        raise
    write_json(dest / "metrics.json", rows)
    with (dest / "metrics.csv").open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=sorted({key for row in rows for key in row}))
        writer.writeheader()
        for row in rows:
            writer.writerow({key: canonical(value) if isinstance(value, (dict, list)) else value
                             for key, value in row.items()})
    return all(row["status"] == "passed" for row in rows)


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    batch = sub.add_parser("run")
    batch.add_argument("spec", type=Path)
    batch.add_argument("--out", type=Path, required=True)
    worker = sub.add_parser("case")
    worker.add_argument("case", type=Path)
    playback = sub.add_parser("replay")
    playback.add_argument("recording", type=Path)
    args = parser.parse_args()
    if args.command == "run":
        return 0 if run_batch(args.spec, args.out) else 1
    if args.command == "case":
        if any((args.case.parent / name).exists() for name in ("metrics.json", "ticks.jsonl.gz", "failure.json")):
            parser.error("use case.json in a fresh directory for a new run")
        run_case(read_json(args.case), args.case.parent)
    else:
        print(replay_stream(args.recording))
    return 0


if __name__ == "__main__":
    sys.exit(main())
