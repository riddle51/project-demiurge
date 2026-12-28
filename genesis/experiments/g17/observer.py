"""Research-only sidecar. No network, model, logging of model text or changes to G16."""
import re

FIELDS = ("first", "second", "feature", "slots", "energy", "ticks")


def diagnose(proposal, args):
    """Compare against the trusted two-unit contract, never return untrusted values."""
    kinds = tuple(item["kind"] for item in proposal["items"])
    if len(kinds) != 2:
        raise ValueError("fixture")
    if type(args) is not dict or set(args) != set(FIELDS):
        return {"stage": "keys"}
    target = kinds + ("storage", 1, 2, 2)
    checks = {}
    for key, expected in zip(FIELDS, target):
        value = args[key]
        checks[key] = ("type" if type(value) is not type(expected) else
                       "match" if value == expected else "different")
    return {"stage": "compared", "checks": checks}


def observe(world, nonce, actor, proposal, verdict, args, denied):
    """Instrument one post-protocol decision in the isolated ledger; no retries."""
    if verdict not in ("accept", "reject", "clarify"):
        raise ValueError("protocol")
    event = {"verdict": verdict, "stage": "not_scheduled"}
    if verdict != "accept":
        return event
    items = proposal["items"]
    if proposal["required"] != [item["kind"] for item in items]:
        return dict(event, stage="declared_supply")
    event["comparison"] = diagnose(proposal, args)
    if event["comparison"]["stage"] == "keys":
        return dict(event, stage="schema")
    try:
        world.schedule(nonce, actor, [item["id"] for item in items],
                       process=proposal["process"], args=args)
    except denied:
        return dict(event, stage="schedule_denied")
    return dict(event, stage="pending")


def status(world, nonce):
    if nonce in world.jobs:
        return "pending"
    if nonce not in world.done:
        return "absent"
    return "committed" if world.done[nonce] is not None else "commit_denied"


def abstract_request(proposal):
    """Candidate arm only. Never rewrite an ID-bearing method into a template."""
    text = proposal["process"]
    if re.search(r"m[0-9]+", text, re.ASCII | re.I):
        raise ValueError("literal_reference")
    names = ("first", "second")
    words = set(re.findall(r"[a-zA-Z0-9_]+", text))
    if not words.issuperset(names):
        raise ValueError("missing_parameter")
    kinds = [r["kind"] for r in proposal["items"]]
    if len(kinds) != 2:
        raise ValueError("fixture")
    return {"parameters": dict(zip(names, kinds)), "required": list(proposal["required"]),
            "process": text, "interface": "storage", "slots": 1}
