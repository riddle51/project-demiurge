"""The single action protocol shared by every Resident provider."""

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
    "resource": lambda value: value in ("food", "wood", "stone", "fiber"),
    "inputs": valid_inputs,
    "steps": lambda value: isinstance(value, list) and 0 < len(value) <= MAX_STEPS
    and all(step in STEPS for step in value),
}


def valid_action(action):
    if not isinstance(action, dict) or not isinstance(action.get("kind"), str):
        return False
    spec = SPECS.get(action["kind"])
    if spec is None or action.keys() - (spec.keys() | {"kind"}):
        return False
    return all(
        (key not in action and field == "optional_text")
        or (key in action and VALIDATORS[field](action[key]))
        for key, field in spec.items()
    )


def tool_schema():
    return {
        "actions": {kind: dict(fields) for kind, fields in SPECS.items()},
        "materials": ["food", "wood", "stone", "fiber"],
        "steps": list(STEPS),
        "limits": {"max_text_chars": MAX_TEXT, "max_input_items": MAX_INPUTS,
                   "max_input_quantity": MAX_QTY, "max_steps": MAX_STEPS},
    }
