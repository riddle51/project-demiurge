"""Provider-free research harness implemented from SWM_HANDOFF (REFERENCES.md).

The schedule tests Kernel decisions with the project's bounded fixture DSL.
Recorded journals reproduce the same actions without instantiating this policy.
"""

from collections import Counter
from copy import deepcopy
from pathlib import Path
import argparse

from demiurge.actions import RESOURCE_TARGET_VERSION
from demiurge.experiment import replay, run_experiment
from demiurge.providers import ScriptedResidentProvider, gather_action
from demiurge.world import canonical, load_scenario, state_hash


SEEDS = (7, 42, 91)
HATCHET = "Make a tool for harvesting wood."
MARKER = "Make a marker for inscriptions."
OUTPUTS = ("stone_hatchet", "stone_marker")
BASE = Path("scenarios/valley-swm.json")


def creature_name(view):
    identity = view["self"]["id"]
    return identity.split("_")[1] if view["self"].get("type") else identity


def gather_at(view, schema, position, material):
    view = {**view, "resource_targeting": schema.get("world_model_version") == RESOURCE_TARGET_VERSION}
    node = next(node for node in view["resources"] if tuple(node["position"]) == position and node["type"] == material)
    return gather_action(view, node)


def inputs_from_view(view):
    return [
        {"item": next(row["id"] for row in view["inventory"] if row["type"] == material), "qty": qty}
        for material, qty in (("stone", 1), ("wood", 2))
    ]


class ManufacturingFixture(ScriptedResidentProvider):
    mode = "offline_swm_manufacturing"

    def decide(self, context, tool_schema):
        view = context["messages"][-1]["data"]
        actor, tick = creature_name(view), view["tick"]
        if actor not in ("ada", "bo"):
            return {"kind": "wait"}
        if tick in (1, 10) or actor == "bo" and tick in (18, 26):
            return gather_at(view, tool_schema, (2, 3), "stone")
        if tick in (3, 12) or actor == "bo" and tick in (20, 28):
            return gather_at(view, tool_schema, (2, 1), "wood")
        if tick == 5:
            return {"kind": "invent", "inputs": inputs_from_view(view), "steps": ["shape", "bind"],
                    "goal": HATCHET if actor == "ada" else MARKER}
        if tick == 14 and actor == "ada":
            return {"kind": "craft", "inputs": inputs_from_view(view), "target": "stone_hatchet"}
        if tick in (14, 30) and actor == "bo":
            return {"kind": "invent", "inputs": inputs_from_view(view), "goal": MARKER,
                    "steps": ["shape", "inscribe"]}
        if tick in (22, 23) and actor == "bo":
            action = {"kind": "craft", "inputs": inputs_from_view(view), "target": "stone_marker"}
            if tick == 23:
                original = next(row["result"]["rule"] for row in self.feedback(context)
                                if row["action"] == "invent" and row["result"]["ok"])
                action["recipe"] = original["id"]
            return action
        if tick == 34:
            return {"kind": "sleep"}
        return {"kind": "wait"}


class CommonFixture(ScriptedResidentProvider):
    mode = "offline_swm_common"

    def decide(self, context, tool_schema):
        view = context["messages"][-1]["data"]
        actor, tick = creature_name(view), view["tick"]
        if actor not in ("ada", "bo"):
            return {"kind": "wait"}
        if actor == "bo":
            if tick in (4, 5):
                note = self.visible_note(view)["id"]
                return {"kind": "read" if tick == 4 else "drop", "item": note}
            return {"kind": "wait"}
        if tick in (1, 6):
            return {"kind": "take", "item": self.visible_note(view)["id"]}
        if tick == 2:
            return {"kind": "write", "item": self.visible_note(view)["id"], "text": "Ada wrote i000005."}
        if tick in (3, 4):
            target = view["residents"][0]["id"]
            if tick == 3:
                return {"kind": "give", "item": self.visible_note(view)["id"], "to": target}
            return {"kind": "speak", "to": target, "text": "Ada wrote i000005."}
        if tick == 7:
            return {"kind": "eat", "item": next(item["id"] for item in view["inventory"] if item["type"] == "food")}
        if tick == 8:
            return gather_at(view, tool_schema, (3, 2), "food")
        if tick == 10:
            return {"kind": "move", "position": [2, 1]}
        return {"kind": "sleep" if tick == 11 else "wait"}


def fixture_scene():
    scene = load_scenario(BASE)
    scene["name"] = "Valley SWM acceptance fixture"
    scene["residents"][1]["position"] = scene["residents"][0]["position"].copy()
    # Fixed action schedules need identical budget headroom in all controls.
    scene["context"]["input_limit"] = 150_000
    scene["context"]["soft_limit"] = 100_000
    return scene


def write_trace(out, label, trace):
    (out / f"{label}.trace.json").write_text(canonical(trace) + "\n", encoding="ascii")
    if state_hash(replay(trace)) != trace["final_state_hash"]:
        raise ValueError(f"Replay mismatch for {label}")


def run(out, resource_targets=False):
    out.mkdir(parents=True, exist_ok=True)
    scene = fixture_scene()
    if resource_targets:
        scene["world_model_version"] = RESOURCE_TARGET_VERSION
    baseline = deepcopy(scene)
    del baseline["world_model_version"]
    del baseline["durations"]["invent"]
    for seed in SEEDS:
        common_runs = {}
        for label, config in (("common-b0", baseline), ("common-swm", scene)):
            trace, snapshot = run_experiment(config, seed, 18, resident_provider=CommonFixture())
            common_runs[label] = snapshot["world"]
            write_trace(out, f"{label}-{seed}", trace)
        baseline_world, swm_world = common_runs.values()
        if state_hash(baseline_world) != state_hash(swm_world):
            raise ValueError(f"Common subset objective state mismatch for seed {seed}")
        print(f"seed {seed} common-subset world SHA-256 {state_hash(swm_world)}")

        trace, _ = run_experiment(scene, seed, 42, resident_provider=ManufacturingFixture())
        events = [event for frame in trace["frames"] for event in frame["events"]]
        products = Counter(event["ledger"]["output_type"] for event in events if event["kind"] == "craft_completed")
        calls = [call for call in trace["calls"] if call["operation"] == "adjudicate"]
        registrations = [event for event in events if event["kind"] == "rule_registered"]
        if (products != Counter(stone_hatchet=2, stone_marker=4) or len(calls) != 4 or len(registrations) != 3
                or not any(event.get("reason") == "recipe_required" for event in events)
                or any(call["tick"] in (14, 22, 23) and call["resident"] == "ada" for call in calls)):
            raise ValueError(f"Unexpected manufacturing acceptance evidence for seed {seed}")
        if any(event["ledger"]["input_units"] != event["ledger"]["output_units"] + event["ledger"]["loss_units"]
               for event in events if event["kind"] == "craft_completed"):
            raise ValueError(f"Material ledger mismatch for seed {seed}")
        write_trace(out, f"manufacturing-{seed}", trace)
        print(f"seed {seed} manufacture {dict(products)} adjudications {len(calls)} recipes {len(registrations)}")
        print(f"seed {seed} manufacture state SHA-256 {trace['final_state_hash']}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--resource-targets", action="store_true")
    arguments = parser.parse_args()
    run(arguments.out, arguments.resource_targets)
