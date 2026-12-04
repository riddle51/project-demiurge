"""The single action protocol shared by every Resident provider."""

from .semantic import valid_type_id

WORLD_VERSIONS = (1, 2, 3)
RESOURCE_TARGET_VERSION = 3

MAX_TEXT = 192
MAX_INPUTS = 8
MAX_STEPS = 5
MAX_QTY = 24
STEPS = ("cut", "bind", "weave", "shape", "inscribe")
SPECS = {
    "observe": {}, "inspect": {"item": "id"}, "move": {"position": "position"},
    "gather": {"position": "position", "resource": "resource"},
    "take": {"item": "id"}, "drop": {"item": "id"},
    "give": {"item": "id", "to": "id"}, "eat": {"item": "id"},
    "speak": {"to": "id", "text": "text"}, "read": {"item": "id"},
    "write": {"item": "id", "text": "text"},
    "craft": {"inputs": "inputs", "steps": "steps", "intent": "optional_text"},
    "sleep": {}, "wait": {},
}


SWM_SPECS = {
    **SPECS,
    "craft": {"target": "type_id", "inputs": "inputs", "recipe": "optional_recipe_id"},
    "invent": {"goal": "goal", "inputs": "inputs", "steps": "steps"},
}


RESOURCE_TARGET_SPECS = {**SWM_SPECS, "gather": {"resource": "id"}}


def action_specs(version):
    if version == RESOURCE_TARGET_VERSION:
        return RESOURCE_TARGET_SPECS
    return SWM_SPECS if version == 2 else SPECS


def valid_id(value):
    return (isinstance(value, str) and 0 < len(value) <= 32 and value.isascii()
            and all(char.isalnum() or char in "_-" for char in value))


def bounded_text(value):
    if not isinstance(value, str) or len(value) > MAX_TEXT:
        return False
    try:
        value.encode("utf-8")
    except UnicodeError:
        return False
    return True


def valid_position(value):
    return (isinstance(value, (list, tuple)) and len(value) == 2
            and all(type(coordinate) is int and abs(coordinate) <= 1000 for coordinate in value))


def valid_inputs(value):
    return (isinstance(value, list) and 0 < len(value) <= MAX_INPUTS
            and all(isinstance(entry, dict) and entry.keys() == {"item", "qty"}
                    and valid_id(entry["item"]) and type(entry["qty"]) is int
                    and 0 < entry["qty"] <= MAX_QTY for entry in value)
            and len({entry["item"] for entry in value}) == len(value))


VALIDATORS = {
    "id": valid_id, "position": valid_position, "text": bounded_text, "optional_text": bounded_text,
    "type_id": valid_type_id, "optional_recipe_id": valid_id,
    "goal": lambda value: bounded_text(value) and bool(value.strip()) and value.isprintable(),
    "resource": lambda value: value in ("food", "wood", "stone", "fiber"),
    "inputs": valid_inputs,
    "steps": lambda value: isinstance(value, list) and 0 < len(value) <= MAX_STEPS
    and all(step in STEPS for step in value),
}


def valid_action(action, version=1):
    if not isinstance(action, dict) or not isinstance(action.get("kind"), str):
        return False
    spec = action_specs(version).get(action["kind"])
    if spec is None or action.keys() - (spec.keys() | {"kind"}):
        return False
    return all(
        (key not in action and field.startswith("optional_"))
        or (key in action and VALIDATORS[field](action[key]))
        for key, field in spec.items()
    )


def tool_schema(version=1):
    schema = {
        "actions": {kind: dict(fields) for kind, fields in action_specs(version).items()},
        "materials": ["food", "wood", "stone", "fiber"],
        "steps": list(STEPS),
        "limits": {"max_text_chars": MAX_TEXT, "max_input_items": MAX_INPUTS,
                   "max_input_quantity": MAX_QTY, "max_steps": MAX_STEPS},
    }
    if version > 1:
        schema["world_model_version"] = version
        schema["protocol"] = {
            "references": "Copy an observed item or Creature id exactly. References do not grant access.",
            "gather": "Use the observed resource position and material type.",
            "craft": "Declare a registered item type and exact quantities. Supply a recipe id if required.",
            "invent": "Declare your goal, exact quantities, and ordered process steps.",
        }
    if version == RESOURCE_TARGET_VERSION:
        schema["protocol"]["references"] = (
            "Copy the observed item, Creature or Resource id exactly. References do not grant access."
        )
        schema["protocol"]["gather"] = "Target the exact observed Resource id; no coordinates are needed."
    return schema
