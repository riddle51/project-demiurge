"""Replaceable providers receive only a detached, protocol-specific request."""

from __future__ import annotations

import re
from typing import Protocol

from .actions import RESOURCE_TARGET_VERSION
from .world import distance


class ProviderFailure(Exception):
    """A typed failure that can be recorded without including transport data."""

    CODES = frozenset((
        "provider_error", "transport_error", "timeout", "rate_limited", "bad_response", "invalid_json",
        "invalid_action", "invalid_dream", "invalid_proposal", "response_too_large",
    ))

    def __init__(self, code):
        self.code = code if code in self.CODES else "provider_error"
        super().__init__(self.code)


class ResidentProvider(Protocol):
    def decide(self, context: dict, tool_schema: dict) -> dict: ...
    def compact(self, context: dict, budget: int) -> str: ...


class DemiurgeProvider(Protocol):
    def adjudicate(self, request: dict, allowed_capabilities: dict, relevant_rules: list) -> dict: ...


class ScriptedResidentProvider:
    mode = "offline_script"
    RECIPE_TEXT = "Recipe: stone=1 wood=2; shape,bind"
    REFUSAL_MEMORY = "I attempted to inscribe wood alone and the craft was refused."
    RECIPE_PATTERN = re.compile(r"Recipe: stone=(1) wood=(2); (shape),(bind)")

    def __init__(self, public_roles=None):
        self.public_roles = dict(public_roles or {})

    def decide(self, context, tool_schema):
        view = context["messages"][-1]["data"]
        body = view["self"]
        if tool_schema.get("world_model_version") == RESOURCE_TARGET_VERSION:
            view = {**view, "resource_targeting": True}
        if body["hunger"] >= 22:
            for item in view["inventory"]:
                if item["type"] == "food":
                    return {"kind": "eat", "item": item["id"]}
            food = self.get_material(view, "food")
            if food:
                return food
            if body["load"] >= body["capacity"]:
                return {"kind": "drop", "item": view["inventory"][-1]["id"]}
        if body["fatigue"] >= 28:
            return {"kind": "sleep"}

        role = self.public_roles.get(body["id"])
        if role in ("maker", "maker_fixed"):
            action = (self.make_and_document(view, context, fixed=True) if role == "maker_fixed"
                      else self.make_and_document(view, context))
            if action:
                return action
        if role == "learner":
            action = self.learn_and_replicate(view, context)
            if action:
                return action
        if role == "forager" and view["tick"] == 1:
            return {"kind": "observe"}
        return {"kind": "wait"}

    @staticmethod
    def get_material(view, material):
        here = view["self"]["position"]
        nodes = [node for node in view["resources"] if node["type"] == material and node["amount"] > 0]
        if not nodes:
            return None
        node = min(nodes, key=lambda entry: distance(here, entry["position"]))
        target = node["position"]
        if distance(here, target) <= 1:
            return gather_action(view, node)
        for tile in view["tiles"]:
            position = tile["position"]
            if (distance(position, here) == 1 and distance(position, target) < distance(here, target)
                    and tile["terrain"] != "water"):
                return {"kind": "move", "position": position}
        return None

    def craft_from_observation(self, view, required, steps, intent, *, target=None):
        inputs = []
        for material, quantity in required:
            for item in view["inventory"]:
                if item["type"] == material and quantity:
                    amount = min(quantity, item["qty"])
                    inputs.append({"item": item["id"], "qty": amount})
                    quantity -= amount
            if quantity:
                return self.get_material(view, material)
        if view["self"].get("type") == "creature":
            if target:
                return {"kind": "craft", "target": target, "inputs": inputs}
            return {"kind": "invent", "goal": intent, "inputs": inputs, "steps": steps}
        return {"kind": "craft", "inputs": inputs, "steps": steps, "intent": intent}

    @staticmethod
    def feedback(context):
        return [message["data"] for message in context["messages"] if message["kind"] == "feedback"]

    @staticmethod
    def visible_note(view):
        return next((item for item in [*view["items"], *view["inventory"]]
                     if item["type"] == "field_note"), None)

    def make_and_document(self, view, context, *, fixed=False):
        hatchet = next((item for item in view["inventory"] if item["type"] == "stone_hatchet"), None)
        if hatchet is None:
            return self.craft_from_observation(view, [("stone", 1), ("wood", 2)], ["shape", "bind"],
                                               "Make a tool for harvesting wood.",
                                               target="stone_hatchet" if fixed else None)
        if hatchet["durability"] == 2:
            return self.get_material(view, "wood")
        note = self.visible_note(view)
        if note and not note["written"]:
            text = self.RECIPE_TEXT
            if view["self"].get("type") == "creature":
                text += "; target=stone_hatchet"
            return {"kind": "write", "item": note["id"], "text": text}
        feedback = self.feedback(context)
        if feedback and feedback[-1]["action"] == "write":
            return {"kind": "sleep"}
        rejected = any(entry["action"] in ("craft", "invent") and entry["result"].get("reason") == "provider_rejected"
                       for entry in feedback)
        if not fixed and not rejected and self.REFUSAL_MEMORY not in context["dream"]:
            return self.craft_from_observation(view, [("wood", 1)], ["inscribe"], "Make a self-filling ration.")
        return None

    def learn_and_replicate(self, view, context):
        if any(item["type"] == "stone_hatchet" for item in view["inventory"]):
            return None
        recipe = self.RECIPE_PATTERN.search(context["dream"])
        swm = view["self"].get("type") == "creature"
        if recipe:
            target = re.match(r"; target=([a-z][a-z0-9_]*)", context["dream"][recipe.end():]) if swm else None
            if not swm or target:
                stone, wood, step_one, step_two = recipe.groups()
                return self.craft_from_observation(view, [("stone", int(stone)), ("wood", int(wood))],
                                                   [step_one, step_two], "Try the procedure from the field note.",
                                                   target=target[1] if target else None)
        for entry in self.feedback(context):
            inscription = entry["result"].get("inscription")
            if entry["action"] == "read" and inscription and self.RECIPE_PATTERN.search(inscription["text"]):
                return {"kind": "sleep"}
        note = self.visible_note(view)
        if note and note["written"]:
            return {"kind": "read", "item": note["id"]}
        return None

    def compact(self, context, budget):
        snippets = []
        for entry in reversed(self.feedback(context)):
            result = entry["result"]
            inscription = result.get("inscription")
            if entry["action"] in ("read", "write") and inscription:
                snippets.append(f'I encountered an inscription by {inscription["author"]}: {inscription["text"]}')
            if entry["action"] in ("craft", "invent") and result.get("reason") == "provider_rejected":
                snippets.append(self.REFUSAL_MEMORY)
            if len(snippets) >= 2:
                break
        last_resource = next((
            entry["result"]["resource"] for entry in reversed(self.feedback(context))
            if entry["action"] == "gather" and entry["result"].get("ok") and "resource" in entry["result"]
        ), None)
        if last_resource:
            snippets.append(f"I gathered from {last_resource}.")
        snippets.extend(context["dream"].splitlines())
        if not snippets:
            snippets.append("I rested after local activity.")
        text = "\n".join(dict.fromkeys(snippets))
        while len(text.encode("utf-8")) > budget // 2:
            text = text[:-1]
        return text or "Rested."


def gather_action(view, node):
    if view.get("resource_targeting"):
        return {"kind": "gather", "resource": node["id"]}
    return {"kind": "gather", "position": node["position"], "resource": node["type"]}


class FixtureDemiurgeProvider:
    mode = "offline_fixture"

    FIXTURES = {
        ((("stone", 1), ("wood", 2)), ("shape", "bind")): (
            4, "stone_hatchet", "Stone hatchet", 2, 2, {"kind": "cutting", "amount": 2},
        ),
        ((("fiber", 2), ("wood", 3)), ("shape", "weave")): (
            4, "woven_carrier", "Woven carrier", 4, 12, {"kind": "carry_bonus", "amount": 5},
        ),
    }

    def adjudicate(self, request, allowed_capabilities, relevant_rules):
        from .rules import SWM_VERSION

        inputs = tuple((entry["type"], entry["qty"]) for entry in request["inputs"])
        version = request["schema_version"]
        steps = tuple(request["steps"])
        fixture = self.FIXTURES.get((inputs, steps))
        if version == SWM_VERSION:
            if request["goal"] == "Make a marker for inscriptions." and inputs == (("stone", 1), ("wood", 2)):
                if steps in (("shape", "bind"), ("shape", "inscribe")):
                    fixture = (3, "stone_marker", "Stone marker", 2, 5, {"kind": "inscription", "chars": 80})
            elif request["goal"] not in ("Make a tool for harvesting wood.", "Make a woven carrier."):
                fixture = None
            elif fixture and fixture[1] != {
                "Make a tool for harvesting wood.": "stone_hatchet",
                "Make a woven carrier.": "woven_carrier",
            }[request["goal"]]:
                fixture = None
        if fixture is None:
            return {"schema_version": version, "decision": "reject"}
        duration, type_id, label, units, durability, capability = fixture
        return {
            "schema_version": version, "decision": "accept", "inputs": request["inputs"],
            "steps": list(steps), "duration": duration,
            "output": {"type": type_id, "label": label, "material_units": units,
                       "durability": durability, "capabilities": [dict(capability)]},
        }
