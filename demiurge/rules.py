"""Validate the bounded crafting DSL before Kernel commits a rule or a job."""

from dataclasses import dataclass

from .actions import MAX_QTY, MAX_TEXT, bounded_text, valid_id
from .world import MATERIALS, state_hash

SCHEMA_VERSION = 1
DURATION_LIMIT = 20
DURABILITY_LIMIT = 50
CAPABILITIES = {
    "carry_bonus": {"parameter": "amount", "minimum": 1, "maximum": 8},
    "cutting": {"parameter": "amount", "minimum": 1, "maximum": 4},
    "inscription": {"parameter": "chars", "minimum": 1, "maximum": MAX_TEXT},
}


class RejectedRule(Exception):
    def __init__(self, reason):
        self.reason = reason
        super().__init__(reason)


@dataclass(frozen=True)
class Capability:
    kind: str
    parameter: str
    value: int

    def as_item_capability(self):
        return {"kind": self.kind, self.parameter: self.value}


@dataclass(frozen=True)
class Output:
    type: str
    label: str
    material_units: int
    durability: int
    capabilities: tuple[Capability, ...]


@dataclass(frozen=True)
class RuleDefinition:
    id: str
    signature: str
    inputs: tuple[tuple[str, int], ...]
    steps: tuple[str, ...]
    duration: int
    output: Output
    version: int
    source: str

    def public(self):
        return {"id": self.id, "version": self.version, "inputs": make_inputs(self.inputs),
                "steps": self.steps, "output_type": self.output.type}


def make_inputs(inputs):
    return [{"type": material, "qty": qty} for material, qty in inputs]


def signature_for(inputs, steps):
    return state_hash({"schema_version": SCHEMA_VERSION, "inputs": make_inputs(sorted(inputs)), "steps": steps})


def has_fields(value, fields):
    return isinstance(value, dict) and value.keys() == fields


def integer_in(value, minimum, maximum):
    return type(value) is int and minimum <= value <= maximum


def proposal_shape(proposal):
    if not isinstance(proposal, dict) or type(proposal.get("schema_version")) is not int:
        return False
    if proposal["schema_version"] != SCHEMA_VERSION:
        return False
    if proposal.get("decision") == "reject":
        return proposal.keys() == {"schema_version", "decision"}
    return (proposal.get("decision") == "accept"
            and proposal.keys() == {"schema_version", "decision", "inputs", "steps", "duration", "output"})


def validate_proposal(proposal, inputs, steps, signature, source):
    if not proposal_shape(proposal):
        raise RejectedRule("invalid_schema")
    if proposal["decision"] == "reject":
        raise RejectedRule("provider_rejected")

    proposed_inputs = proposal["inputs"]
    if (not isinstance(proposed_inputs, list) or not 1 <= len(proposed_inputs) <= len(MATERIALS)
            or any(not has_fields(entry, {"type", "qty"}) or not isinstance(entry["type"], str)
                   or entry["type"] not in MATERIALS or not integer_in(entry["qty"], 1, MAX_QTY)
                   for entry in proposed_inputs)
            or tuple(sorted((entry["type"], entry["qty"]) for entry in proposed_inputs)) != inputs
            or proposal["steps"] != list(steps)):
        raise RejectedRule("recipe_mismatch")
    duration = proposal["duration"]
    if not integer_in(duration, 1, DURATION_LIMIT):
        raise RejectedRule("invalid_duration")

    output = proposal["output"]
    if not has_fields(output, {"type", "label", "material_units", "durability", "capabilities"}):
        raise RejectedRule("invalid_schema")
    type_id, label = output["type"], output["label"]
    if (not valid_id(type_id) or type_id in MATERIALS or type_id == "field_note"
            or not bounded_text(label) or not 1 <= len(label) <= 48 or not label.isprintable()):
        raise RejectedRule("invalid_output")
    if not integer_in(output["material_units"], 1, sum(qty for _, qty in inputs)):
        raise RejectedRule("invalid_material_balance")
    if not integer_in(output["durability"], 1, DURABILITY_LIMIT):
        raise RejectedRule("invalid_durability")

    raw_capabilities = output["capabilities"]
    if not isinstance(raw_capabilities, list) or not 1 <= len(raw_capabilities) <= len(CAPABILITIES):
        raise RejectedRule("invalid_capability")
    capabilities = {}
    for capability in raw_capabilities:
        kind = capability.get("kind") if isinstance(capability, dict) else None
        spec = CAPABILITIES.get(kind) if isinstance(kind, str) else None
        if spec is None or kind in capabilities:
            raise RejectedRule("invalid_capability")
        parameter = spec["parameter"]
        if (not has_fields(capability, {"kind", parameter})
                or not integer_in(capability[parameter], spec["minimum"], spec["maximum"])):
            raise RejectedRule("invalid_capability")
        capabilities[kind] = Capability(kind, parameter, capability[parameter])
    return RuleDefinition(
        id=f"rule-{signature[:16]}", signature=signature, inputs=inputs, steps=steps, duration=duration,
        output=Output(type_id, label, output["material_units"], output["durability"],
                      tuple(capabilities[kind] for kind in sorted(capabilities))),
        version=SCHEMA_VERSION, source=source,
    )
