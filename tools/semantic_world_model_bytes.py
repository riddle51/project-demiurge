"""Measure reference encodings on a frozen, verified fixture tape.

This project-original experiment implements SWM_HANDOFF (REFERENCES.md).
Every row represents a replayed payload or settled action. The encoder touches
known structured slots. It neither reruns policy nor alters prose or Dream.
"""

from copy import deepcopy
from pathlib import Path
import argparse
import re

from demiurge.actions import tool_schema
from demiurge.experiment import replay
from demiurge.kernel import Kernel
from demiurge.semantic import Kind
from demiurge.text_adapter import DECISION_INSTRUCTION, DREAM_INSTRUCTION, json_bytes
from demiurge.world import canonical, state_hash, strict_json


REF = re.compile(r"([cir])_([a-z0-9_]+)_([0-9a-v]{8})")
FORMATS = ("R0", "Rtyped", "R1", "R2", "R1_without_resource_ref")


def length(value):
    return len(json_bytes(value))


def wire_size(system, data):
    return length({"model": "offline-shape", "messages": [
        {"role": "system", "content": system},
        {"role": "user", "content": json_bytes(data).decode("utf-8")},
    ]})


class Projection:
    def __init__(self, kernel, encoding):
        self.kernel = kernel
        self.encoding = encoding

    def ref(self, value):
        match = REF.fullmatch(value)
        if not match:
            return value
        kind, stem, suffix = match.groups()
        if self.encoding == "R0":
            identity = self.kernel.refs.identity(Kind(kind), value)
            return identity if identity is not None else value
        if self.encoding == "Rtyped":
            return f"{kind}_{suffix}"
        if self.encoding == "R2":
            return f"{stem}_{kind}{suffix}"
        return value

    def entity(self, entity):
        return {**entity, "id": self.ref(entity["id"])}

    def observation(self, view):
        resources = view["resources"]
        if self.encoding in ("R0", "R1_without_resource_ref"):
            resources = [{key: value for key, value in row.items() if key != "id"} for row in resources]
        elif self.encoding != "R1":
            resources = [self.entity(row) for row in resources]
        return {**view, "self": self.entity(view["self"]), "resources": resources,
                **{key: [self.entity(row) for row in view[key]] for key in ("residents", "inventory", "items")}}

    def action(self, action):
        result = dict(action)
        for key in ("item", "to"):
            if key in result:
                result[key] = self.ref(result[key])
        if "inputs" in result:
            result["inputs"] = [{**row, "item": self.ref(row["item"])} for row in result["inputs"]]
        return result

    def feedback(self, value):
        result = dict(value)
        if "item" in result:
            item = result["item"]
            result["item"] = self.entity(item) if isinstance(item, dict) else self.ref(item)
        if "to" in result:
            result["to"] = self.ref(result["to"])
        if "observation" in result:
            result["observation"] = self.observation(result["observation"])
        if result.get("inscription"):
            result["inscription"] = {**result["inscription"], "author": self.ref(result["inscription"]["author"])}
        return result

    def message(self, message):
        data = message["data"]
        kind = message["kind"]
        if kind == "observation":
            data = self.observation(data)
        elif kind == "action":
            data = self.action(data)
        elif kind == "feedback":
            data = {**data, "result": self.feedback(data["result"])}
        elif kind == "heard":
            data = {**data, "from": self.ref(data["from"])}
        return {**message, "data": data}

    def prefix(self, prefix):
        first, stop, tail = prefix.partition(".")
        name, _, ref = first.rpartition(" ")
        return name + " " + self.ref(ref) + stop + tail

    def examples(self):
        refs = [self.kernel.refs.reference(Kind.ITEM, item, material)
                for item, material in (("i000006", "stone"), ("i000007", "wood"))]
        materials = [{"item": self.ref(ref), "qty": qty} for ref, qty in zip(refs, (1, 2), strict=True)]
        return [
            {"kind": "craft", "target": "stone_marker", "inputs": materials, "recipe": "rule-0123456789abcdef"},
            {"kind": "invent", "goal": "Make a marker for inscriptions.", "inputs": materials,
             "steps": ["shape", "bind"]},
        ]


def provision(kernel):
    projection = Projection(kernel, "R0")
    v2_examples = projection.examples()
    v1_examples = [
        {"kind": "craft", "inputs": v2_examples[0]["inputs"], "steps": ["shape", "bind"],
         "intent": "Make a marker for inscriptions."},
    ]
    return {
        "v1_schema": length(tool_schema(1)),
        "v2_schema": length(tool_schema(2)),
        "v1_manufacturing_specs": length({"craft": tool_schema(1)["actions"]["craft"]}),
        "v2_manufacturing_specs": length({key: tool_schema(2)["actions"][key] for key in ("craft", "invent")}),
        "v1_manufacturing_example": length(v1_examples),
        "v2_manufacturing_examples_with_v1_refs": length(v2_examples),
    }


def measure(path):
    trace = strict_json(path.read_text(encoding="ascii"))
    kernel = Kernel(trace["scenario"], trace["seed"])
    if kernel.version != 2:
        raise ValueError("reference measurement requires a v2 fixture")
    rows = {encoding: [] for encoding in FORMATS}
    projections = {encoding: Projection(kernel, encoding) for encoding in FORMATS}

    def capture(entry, args):
        operation = entry["operation"]
        for encoding, projection in projections.items():
            row = {key: entry[key] for key in ("tick", "resident", "operation")}
            if operation in ("decide", "compact"):
                source = args[0]
                messages = [projection.message(message) for message in source["messages"]]
                row["dream_text"] = length(source["dream"])
                row["history"] = length(messages[:-1] if operation == "decide" else messages)
            if operation == "decide":
                schema = args[1]
                examples = projection.examples()
                context = {"prefix": projection.prefix(source["prefix"]), "dream": source["dream"], "messages": messages}
                row["schema"] = length(schema)
                row["schema_instructions_examples"] = length({
                    "schema": schema, "system": context["prefix"] + "\n" + DECISION_INSTRUCTION, "examples": examples,
                })
                row["observation"] = length(messages[-1]["data"])
                row["epoch_budget"] = length({"context": context, "tool_schema": schema})
                row["wire"] = wire_size(context["prefix"] + "\n" + DECISION_INSTRUCTION, {
                    "dream": context["dream"], "messages": messages, "tool_schema": schema, "examples": examples,
                })
            elif operation == "compact":
                row["dream_source"] = length({"dream": source["dream"], "messages": messages})
                row["dream_output"] = length(entry.get("value", entry.get("error")))
                row["wire"] = wire_size(DREAM_INSTRUCTION, {
                    "previous_dream": source["dream"], "epoch_messages": messages, "budget_bytes": args[1],
                })
            elif operation == "adjudicate":
                row["adjudication_payload"] = length(args)
            rows[encoding].append(row)

    replay(trace, on_request=capture)
    for frame in trace["frames"]:
        for event in frame["events"]:
            if event["kind"] != "action":
                continue
            for encoding, projection in projections.items():
                action, result = projection.action(event["action"]), projection.feedback(event["result"])
                rows[encoding].append({
                    "tick": event["tick"], "resident": event["resident"], "operation": "settled_action",
                    "action": length(action), "result": length(result),
                })
    return {"trace": path.name, "trace_hash": state_hash(trace), "final_state_hash": trace["final_state_hash"],
            "rows": rows,
            "manufacturing_interface": provision(kernel), "http_requests": 0}


def aggregate(results):
    summary = {}
    for encoding in FORMATS:
        totals = {}
        peaks = {}
        calls = {}
        wire_by_operation = {}
        for result in results:
            for row in result["rows"][encoding]:
                operation = row["operation"]
                calls[operation] = calls.get(operation, 0) + 1
                if "wire" in row:
                    wire_by_operation[operation] = wire_by_operation.get(operation, 0) + row["wire"]
                for key, value in row.items():
                    if key in ("tick", "resident", "operation"):
                        continue
                    totals[key] = totals.get(key, 0) + value
                    peaks[key] = max(peaks.get(key, 0), value)
        summary[encoding] = {"totals": totals, "peaks": peaks, "counts": calls, "wire_by_operation": wire_by_operation}
    summary["resource_ref_delta"] = {
        key: value - summary["R1_without_resource_ref"]["totals"][key]
        for key, value in summary["R1"]["totals"].items()
    }
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("traces", metavar="TRACE", nargs="+", type=Path)
    options = parser.parse_args()
    evidence = [measure(path) for path in options.traces]
    options.out.write_text(canonical({"raw": evidence, "summary": aggregate(evidence)}) + "\n", encoding="ascii")
