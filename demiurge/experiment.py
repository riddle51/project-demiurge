"""Produce a portable research trace and replay captured provider decisions."""

from collections import Counter
from copy import deepcopy
from dataclasses import asdict
from difflib import unified_diff
import json
from pathlib import Path

from .actions import WORLD_VERSIONS
from .providers import ProviderFailure
from .runtime import Simulation
from .world import canonical, state_hash

TRACE_VERSION = 1
VIEWER = Path(__file__).with_name("viewer")


class RecordedJournal:
    def __init__(self, entries, *, on_request=None):
        self.on_request = on_request
        self.recording = entries
        self.entries = []

    def invoke(self, tick, resident, operation, arguments, unused_provider_method):
        index = len(self.entries)
        if index >= len(self.recording):
            raise ValueError(f"provider recording ended before {operation} at tick {tick}")
        entry = self.recording[index]
        expected = {"tick": tick, "resident": resident, "operation": operation,
                    "request_hash": state_hash(arguments)}
        if any(entry.get(key) != value for key, value in expected.items()) or (
            set(entry) not in (expected.keys() | {"error"}, expected.keys() | {"value"})
        ):
            raise ValueError(f"recorded provider request mismatch at entry {index + 1}, tick {tick}")
        if self.on_request is not None:
            self.on_request(entry, arguments)
        self.entries.append(entry)
        if "error" in entry:
            raise ProviderFailure(entry["error"])
        return deepcopy(entry["value"])


def frame_for(run, events):
    kernel = run.kernel
    world = kernel.world
    bodies = {}
    for resident in world.residents.values():
        inventory = kernel.inventory(resident.id)
        bodies[resident.id] = {**asdict(resident), "load": kernel.load(inventory),
                               "capacity": kernel.capacity(inventory)}
    return {
        "tick": world.tick,
        "residents": bodies,
        "resources": [node.visible() for node in world.resources.values()],
        "items": list(asdict(item) for item in world.items.values()),
        "runtime": {
            key: {"epoch": agent.epoch, "budget_bytes": run.budget_used(agent),
                  "queued": len(agent.inbox), "paused": agent.paused}
            for key, agent in run.agents.items()
        },
        "events": events,
    }


def run_experiment(config, seed, ticks, **providers):
    if type(ticks) is not int or ticks < 1:
        raise ValueError("ticks must be a positive integer")
    run = Simulation(config, seed, **providers)
    modes = deepcopy(run.modes)
    frames = [frame_for(run, [])]
    for _ in range(ticks):
        frames.append(frame_for(run, run.step()))
    snapshot = run.snapshot()
    trace = {"version": run.kernel.version, "scenario": deepcopy(run.kernel.config), "seed": seed, "ticks": ticks,
             "modes": modes, "budget_unit": "utf8_json_bytes",
             "terrain": run.kernel.world.terrain, "frames": frames, "calls": deepcopy(run.journal.entries),
             "final_world_hash": state_hash(snapshot["world"]), "final_state_hash": state_hash(snapshot)}
    return trace, snapshot


def replay(trace, *, on_request=None, **unused_providers):
    if (type(trace.get("version")) is not int or trace["version"] not in WORLD_VERSIONS
            or trace["version"] != trace["scenario"].get("world_model_version", TRACE_VERSION)):
        raise ValueError("unsupported trace version")
    journal = RecordedJournal(trace["calls"], on_request=on_request)
    reconstructed, snapshot = run_experiment(
        trace["scenario"], trace["seed"], trace["ticks"], journal=journal, modes=trace["modes"], **unused_providers
    )
    if len(journal.entries) != len(journal.recording):
        raise ValueError("unused provider entries remain in recording")
    if trace["final_state_hash"] != reconstructed["final_state_hash"]:
        raise ValueError("replayed final state hash differs")
    if state_hash(trace) != state_hash(reconstructed):
        raise ValueError("recorded frame data differs from replay")
    return snapshot


def summary_for(trace, snapshot):
    frames = trace["frames"]
    counts = Counter(event["kind"] for frame in frames for event in frame["events"])
    calls = Counter(call["operation"] for call in trace["calls"])
    rules = snapshot["world"]["rules"]
    return {
        "scenario": trace["scenario"]["name"], "seed": trace["seed"], "ticks": frames[-1]["tick"],
        "modes": trace["modes"], "budget_unit": trace["budget_unit"],
        "final_world_hash": trace["final_world_hash"], "final_state_hash": trace["final_state_hash"],
        "trace_hash": state_hash(trace), "event_counts": dict(counts), "provider_calls": dict(calls),
        "registered_rules": [rule["id"] for rule in rules.values()],
        "residents": {
            key: {"alive": body["alive"], "epoch": frames[-1]["runtime"][key]["epoch"],
                  "paused": frames[-1]["runtime"][key]["paused"],
                  "max_budget_bytes": max(frame["runtime"][key]["budget_bytes"] for frame in frames)}
            for key, body in frames[-1]["residents"].items()
        },
    }



def research_viewer_html(trace):
    """Recover verified request contents from provider-free replay."""
    requests = []

    def capture(entry, arguments):
        captured = {**deepcopy(entry), "input": deepcopy(arguments[0])}
        if entry["operation"] == "compact" and isinstance(entry.get("value"), str):
            captured["dream_diff"] = list(unified_diff(
                arguments[0]["dream"].splitlines(), entry["value"].splitlines(),
                fromfile="previous Dream", tofile="provider output", lineterm="",
            ))
        requests.append(captured)

    replay(trace, on_request=capture)
    return viewer_html({**trace, "research_requests": requests})


def viewer_html(trace):
    viewer_data = {key: value for key, value in trace.items() if key != "calls"}
    safe_json = (canonical(viewer_data).replace("&", r"\u0026").replace("<", r"\u003c").replace(">", r"\u003e"))
    template = (VIEWER / "index.html").read_text(encoding="utf-8")
    head, _, remainder = template.partition("<!-- VIEWER_STYLES -->")
    layout, _, remainder = remainder.partition("<!-- TRACE_DATA -->")
    middle, _, end = remainder.partition("<!-- VIEWER_SCRIPT -->")
    styles = (VIEWER / "viewer.css").read_text(encoding="utf-8")
    script = (VIEWER / "viewer.js").read_text(encoding="utf-8")
    return head + styles + layout + safe_json + middle + script + end


def write_experiment(folder, trace, snapshot):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "trace.json").write_text(canonical(trace) + "\n", encoding="ascii")
    for name, content in (("summary.json", summary_for(trace, snapshot)), ("snapshot.json", snapshot)):
        (folder / name).write_text(json.dumps(content, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (folder / "index.html").write_text(viewer_html(trace), encoding="utf-8")
