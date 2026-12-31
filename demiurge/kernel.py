from __future__ import annotations

from collections import Counter
from copy import deepcopy
from random import Random

from .actions import MAX_QTY, RESOURCE_TARGET_VERSION, valid_action
from .providers import FixtureDemiurgeProvider, ProviderFailure
from .rules import (
    CAPABILITIES, SCHEMA_VERSION, RejectedRule, RuleDefinition, make_inputs, recipe_version, signature_for,
    validate_proposal,
)
from .scenario import validate, whole
from .semantic import EntityType, Kind, ORDINAL_LIMIT, ReferenceCodec
from .world import ItemInstance, Job, MATERIALS, ResidentState, Resource, WorldState, distance


class Kernel:
    """Owns the world clock and all objective mutations."""

    def __init__(self, config, seed, *, adjudicate=None):
        self.adjudicate = adjudicate
        self.rule_source = "none"
        validate(config)
        self.config = deepcopy(config)
        self.version = config.get("world_model_version", 1)
        self.recipe_version = recipe_version(self.version)
        rng = Random(seed)
        terrain = tuple(tuple(config["terrain"][symbol] for symbol in row) for row in config["map"])
        residents = {
            row["id"]: ResidentState(row["id"], tuple(row["position"])) for row in config["residents"]
        }
        resources = {}
        for row in config["resources"]:
            position = tuple(row["position"])
            resources[position, row["type"]] = Resource(
                row["type"], position, row["initial"] + rng.randrange(row["jitter"] + 1),
                row["max"], row["regen_every"], row["regen_amount"],
                rng.randrange(row["regen_every"]) if row["regen_every"] else 0,
            )
        self.world = WorldState(0, seed, rng, terrain, residents, resources)
        self.refs = ReferenceCodec(self.world) if self.version > 1 else None
        self.deferred_craft = bool(self.refs and config.get("deferred_craft_settlement", False))
        rule_mode = config.get("rule_mode", "open")
        if rule_mode not in ("fixed", "open"):
            raise ValueError("invalid scenario rule_mode")
        if rule_mode == "fixed":
            for (inputs, steps), spec in FixtureDemiurgeProvider.FIXTURES.items():
                duration, type_id, label, units, durability, capability = spec
                proposal = {
                    "schema_version": self.recipe_version, "decision": "accept", "inputs": make_inputs(inputs),
                    "steps": list(steps), "duration": duration, "output": {
                        "type": type_id, "label": label, "material_units": units, "durability": durability,
                        "capabilities": [dict(capability)],
                    },
                }
                signature = signature_for(inputs, steps, self.recipe_version, type_id)
                self.world.rules[signature] = validate_proposal(
                    proposal, inputs, steps, signature, "fixed_fixture", self.recipe_version,
                )
        self.events = []
        self.messages = []
        self.sleep_wakes = []
        self.craft_outcomes = []
        for resident in sorted(residents):
            if config["initial_food_per_resident"]:
                self.new_material("food", config["initial_food_per_resident"], resident)
        note = config.get("initial_note")
        if note:
            self.new_item("field_note", "Field note", 1, 1, position=tuple(note["position"]),
                          durability=20, capabilities=({"kind": "inscription", "chars": note["chars"]},))
        self.verify()

    def event(self, kind, **fields):
        event = {"tick": self.world.tick, "kind": kind, **deepcopy(fields)}
        self.events.append(event)
        return event

    def new_item(self, type_id, label, qty, material_units, **location_and_features):
        if self.refs and self.world.next_item >= ORDINAL_LIMIT:
            raise ValueError("semantic reference ordinal exhausted")
        item_id = f"i{self.world.next_item:06d}"
        self.world.next_item += 1
        item = ItemInstance(item_id, type_id, label, qty, material_units, **location_and_features)
        self.world.items[item_id] = item
        return item

    def new_material(self, type_id, qty, holder):
        return self.new_item(type_id, type_id, qty, qty, holder=holder)

    def consume(self, item, qty):
        if item.qty == qty:
            del self.world.items[item.id]
        else:
            item.qty -= qty
            item.material_units -= qty

    def inventory(self, resident):
        return [item for item in self.world.items.values() if item.holder == resident]

    @staticmethod
    def load(inventory):
        return sum(item.material_units for item in inventory)

    def capacity(self, inventory):
        return self.config["base_capacity"] + max(
            (bonus["amount"] for item in inventory if (bonus := item.capability("carry_bonus"))),
            default=0,
        )

    def terrain_at(self, position):
        x, y = position
        terrain = self.world.terrain
        if 0 <= y < len(terrain) and 0 <= x < len(terrain[y]):
            return terrain[y][x]
        return None

    def entity_types(self):
        """Derive registered definitions from the scenario and recipe registry."""
        definitions = {
            "creature": EntityType("creature", Kind.CREATURE, "creature", "Creature"),
        }
        for material in sorted(MATERIALS):
            definitions[material] = EntityType(material, Kind.ITEM, material, material)
            type_id = f"resource_{material}"
            definitions[type_id] = EntityType(type_id, Kind.RESOURCE, material, material)
        note = self.config.get("initial_note")
        if note:
            definitions["field_note"] = EntityType(
                "field_note", Kind.ITEM, "field_note", "Field note",
                (("inscription", "chars", note["chars"]),),
            )
        for rule in self.world.rules.values():
            definitions[rule.output.type] = self.type_for_rule(rule)
        return definitions

    def creature_ref(self, identity):
        return self.refs.reference(Kind.CREATURE, identity, identity) if self.refs else identity

    def item_ref(self, item):
        return self.refs.reference(Kind.ITEM, item.id, item.type) if self.refs else item.id

    def visible_item(self, item):
        visible = item.visible()
        visible["id"] = self.item_ref(item)
        return visible

    def visible_resource(self, resource):
        visible = resource.visible()
        if self.refs:
            visible["id"] = self.refs.reference(Kind.RESOURCE, (resource.position, resource.type), resource.type)
            visible["type_id"] = f"resource_{resource.type}"
        return visible

    def visible_creature(self, creature):
        visible = {"id": self.creature_ref(creature.id), "position": creature.position}
        if self.refs:
            visible["type"] = "creature"
        return visible

    def visible_inscription(self, inscription):
        if self.refs and inscription:
            return {**inscription, "author": self.creature_ref(inscription["author"])}
        return deepcopy(inscription)

    def observation(self, resident):
        position = resident.position
        radius = self.config["visibility"]
        inventory = self.inventory(resident.id)
        tiles = []
        for y in range(position[1] - radius, position[1] + radius + 1):
            for x in range(position[0] - radius, position[0] + radius + 1):
                location = (x, y)
                terrain = self.terrain_at(location)
                if terrain and distance(position, location) <= radius:
                    tiles.append({"position": location, "terrain": terrain})
        return {
            "tick": self.world.tick, "self": {
                **self.visible_creature(resident), "alive": resident.alive,
                "hunger": resident.hunger, "fatigue": resident.fatigue,
                "load": self.load(inventory), "capacity": self.capacity(inventory),
            },
            "tiles": tiles,
            "inventory": [self.visible_item(item) for item in inventory],
            "resources": [
                self.visible_resource(resource) for resource in self.world.resources.values()
                if distance(position, resource.position) <= radius
            ],
            "items": [
                self.visible_item(item) for item in self.world.items.values()
                if item.position is not None and distance(position, item.position) <= radius
            ],
            "residents": [
                self.visible_creature(other)
                for other in self.world.residents.values()
                if other.id != resident.id and other.alive
                and distance(position, other.position) <= radius
            ],
        }

    def begin_tick(self):
        self.world.tick += 1
        tick = self.world.tick
        self.events.clear()
        self.messages.clear()
        self.sleep_wakes.clear()
        self.craft_outcomes.clear()
        for resident_id in sorted(self.world.jobs):
            job = self.world.jobs[resident_id]
            if job.due <= tick:
                del self.world.jobs[resident_id]
                self.complete_job(job)
        for resource in self.world.resources.values():
            if resource.regen_every and (tick + resource.phase) % resource.regen_every == 0:
                added = min(resource.regen_amount, resource.maximum - resource.amount)
                if added:
                    resource.amount += added
                    self.event("regenerated", resource=resource.type, position=resource.position, amount=added)
        body = self.config["body"]
        for resident in self.world.residents.values():
            if not resident.alive:
                continue
            resident.hunger += body["hunger_per_tick"]
            resident.fatigue = min(body["max_fatigue"], resident.fatigue + body["fatigue_per_tick"])
            if resident.hunger >= body["starvation"]:
                resident.alive = False
                resident.action = "dead"
                for item in self.inventory(resident.id):
                    self.transfer(item, position=resident.position)
                self.event("starved", resident=resident.id, position=resident.position)
                job = self.world.jobs.pop(resident.id, None)
                if job is not None and job.kind == "craft":
                    rule = self.job_rule(job)
                    released = [] if self.deferred_craft else [
                        self.new_item(material, material, quantity, quantity,
                                      position=resident.position).id
                        for material, quantity in rule.inputs
                    ]
                    self.event("craft_interrupted", resident=resident.id, rule_id=rule.id,
                               reason="starvation", inputs=make_inputs(rule.inputs),
                               released=released, position=resident.position)
            elif resident.next_ready_tick <= tick:
                resident.action = "idle"

    def complete_job(self, job):
        resident = self.world.residents[job.resident]
        if job.kind == "craft":
            self.finish_craft(resident, job)
            return
        if job.kind == "sleep" and resident.alive:
            prior = resident.fatigue
            resident.fatigue = max(0, prior - self.config["body"]["sleep_recovery"])
            self.event("sleep_recovered", resident=resident.id, fatigue_before=prior, fatigue_after=resident.fatigue)
            self.sleep_wakes.append((resident.id, job.payload.get("forced", False)))

    def ready(self):
        ids = sorted(self.world.residents)
        if not ids:
            return []
        shift = (self.world.tick - 1) % len(ids)
        return [self.world.residents[key] for key in ids[shift:] + ids[:shift]
                if self.world.residents[key].alive
                and self.world.residents[key].next_ready_tick <= self.world.tick]

    def settle_ready(self, plans, observations):
        """Apply already-collected plans in world order, ignoring arrival order."""
        for resident in self.ready():
            plan = plans.get(resident.id)
            if plan is not None:
                action, forced = plan
                result = self.settle(resident, action, observations[resident.id], forced=forced)
                yield resident.id, action, forced, result

    @staticmethod
    def denied(reason):
        return {"ok": False, "reason": reason}

    @staticmethod
    def transfer(item, holder=None, position=None):
        item.holder = holder
        item.position = position

    def accessible_item(self, resident, item_id, seen, *, owned=False, radius=None):
        held = any(item["id"] == item_id for item in seen["inventory"])
        visible = any(item["id"] == item_id for item in seen["items"])
        if not (held or (visible and not owned)):
            return None
        identity = self.refs.identity(Kind.ITEM, item_id) if self.refs else item_id
        item = self.world.items.get(identity)
        if item is None or self.item_ref(item) != item_id:
            return None
        if item and held and item.holder == resident.id:
            return item
        if (item and not owned and visible and item.position is not None
                and distance(resident.position, item.position) <= radius):
            return item
        return None

    def nearby_resident(self, resident, target, seen, radius):
        if not any(other["id"] == target for other in seen["residents"]):
            return None
        identity = self.refs.identity(Kind.CREATURE, target) if self.refs else target
        other = self.world.residents.get(identity)
        if other is None or self.creature_ref(other.id) != target:
            return None
        if other and other.alive and distance(resident.position, other.position) <= radius:
            return other
        return None

    def settle(self, resident, action, seen, *, forced=False):
        if (not resident.alive or resident.next_ready_tick > self.world.tick
                or (self.refs and resident.id in self.world.jobs)):
            return self.denied("not_ready")
        if (seen.get("tick") != self.world.tick or seen.get("self", {}).get("id") != self.creature_ref(resident.id)
                or resident is not self.world.residents.get(resident.id)):
            return self.denied("stale_observation")
        if not valid_action(action, self.version):
            result = self.denied("invalid_action")
            kind = "wait"
            audited_action = {"kind": "invalid"}
        else:
            kind = action["kind"]
            audited_action = action
            handler = getattr(self, f"do_{kind}")
            result = handler(resident, action, seen)
        if not result["ok"]:
            self.event("action_refused", resident=resident.id, action=audited_action["kind"], reason=result["reason"])
        job = self.world.jobs.get(resident.id)
        if job and job.kind == "sleep":
            job.payload["forced"] = forced
        resident.next_ready_tick = job.due if job else self.world.tick + self.config["durations"][kind]
        resident.action = kind
        self.event("action", resident=resident.id, action=audited_action, result=result,
                   ready_at=resident.next_ready_tick, forced=forced)
        return result

    def do_observe(self, resident, action, seen):
        return {"ok": True, "observation": seen}

    def do_inspect(self, resident, action, seen):
        item = self.accessible_item(resident, action["item"], seen, radius=self.config["visibility"])
        return {"ok": True, "item": self.visible_item(item)} if item else self.denied("inaccessible")

    def do_move(self, resident, action, seen):
        position = tuple(action["position"])
        if distance(position, resident.position) != 1 or self.terrain_at(position) in (None, "water"):
            return self.denied("unreachable")
        before = resident.position
        resident.position = position
        self.event("moved", resident=resident.id, before=before, position=position)
        return {"ok": True, "position": position}

    def gather_target(self, resident, action, seen):
        if self.version == RESOURCE_TARGET_VERSION:
            reference = action["resource"]
            if not any(entry["id"] == reference for entry in seen["resources"]):
                return None
            identity = self.refs.identity(Kind.RESOURCE, reference)
            resource = self.world.resources.get(identity)
            if (resource is None or self.visible_resource(resource)["id"] != reference
                    or distance(resource.position, resident.position) > self.config["visibility"]):
                return None
        else:
            position = tuple(action["position"])
            type_id = action["resource"]
            if not any(tuple(entry["position"]) == position and entry["type"] == type_id
                       for entry in seen["resources"]):
                return None
            resource = self.world.resources[position, type_id]
        return resource if distance(resource.position, resident.position) <= self.config["contact"] else None

    def do_gather(self, resident, action, seen):
        resource = self.gather_target(resident, action, seen)
        if resource is None:
            return self.denied("inaccessible")
        position, type_id = resource.position, resource.type
        projected = {"resource": action["resource"]} if self.version == RESOURCE_TARGET_VERSION else {}
        if not resource.amount:
            return {**self.denied("depleted"), **projected}
        inventory = self.inventory(resident.id)
        free = self.capacity(inventory) - self.load(inventory)
        if not free:
            return {**self.denied("capacity"), **projected}
        base = self.config["gather_amount"][type_id]
        tool = next((item for item in inventory if item.capability("cutting")), None) if type_id == "wood" else None
        bonus = tool.capability("cutting")["amount"] if tool else 0
        amount = min(base + bonus, resource.amount, free)
        baseline = min(base, resource.amount, free)
        if amount > baseline and tool.durability == 1 and tool.capability("carry_bonus"):
            # The final cutting use also expires this item's carrying bonus.
            other_carriers = [item for item in inventory if item is not tool]
            free_after_wear = self.capacity(other_carriers) - self.load(inventory)
            amount = max(baseline, min(amount, free_after_wear))
        gain = amount - baseline
        normally_free = max(0, self.config["base_capacity"] - self.load(inventory))
        carrier_gain = amount - min(amount, normally_free)
        if carrier_gain:
            carrier = max((item for item in inventory if item.capability("carry_bonus")),
                          key=lambda item: item.capability("carry_bonus")["amount"])
            self.event("capability_used", resident=resident.id, capability="carry_bonus", item=carrier.id,
                       bonus=carrier_gain, quantity=amount, capacity=self.capacity(inventory))
        resource.amount -= amount
        item = self.new_material(type_id, amount, resident.id)
        if gain:
            tool.durability -= 1
            self.event("capability_used", resident=resident.id, capability="cutting", item=tool.id,
                       bonus=gain, quantity=amount, durability=tool.durability)
        self.event("gathered", resident=resident.id, item=item.id, resource=type_id, position=position,
                   quantity=amount, remaining=resource.amount,
                   **({"resource_ref": projected["resource"]} if projected else {}))
        return {"ok": True, "item": self.visible_item(item), "bonus": gain, **projected}

    def do_take(self, resident, action, seen):
        item = self.accessible_item(resident, action["item"], seen, radius=self.config["contact"])
        if item is None or item.position is None:
            return self.denied("inaccessible")
        inventory = [*self.inventory(resident.id), item]
        if self.load(inventory) > self.capacity(inventory):
            return self.denied("capacity")
        self.transfer(item, holder=resident.id)
        self.event("transferred", resident=resident.id, item=item.id, holder=resident.id)
        return {"ok": True, "item": self.visible_item(item)}

    def do_drop(self, resident, action, seen):
        item = self.accessible_item(resident, action["item"], seen, owned=True)
        if item is None:
            return self.denied("inaccessible")
        remaining = [value for value in self.inventory(resident.id) if value.id != item.id]
        if self.load(remaining) > self.capacity(remaining):
            return self.denied("capacity")
        self.transfer(item, position=resident.position)
        self.event("transferred", resident=resident.id, item=item.id, position=resident.position)
        return {"ok": True, "item": self.visible_item(item)}

    def do_give(self, resident, action, seen):
        item = self.accessible_item(resident, action["item"], seen, owned=True)
        other = self.nearby_resident(resident, action["to"], seen, self.config["contact"])
        if item is None or other is None:
            return self.denied("inaccessible")
        remaining = [value for value in self.inventory(resident.id) if value.id != item.id]
        receiving = [*self.inventory(other.id), item]
        if self.load(remaining) > self.capacity(remaining) or self.load(receiving) > self.capacity(receiving):
            return self.denied("capacity")
        self.transfer(item, holder=other.id)
        self.event("transferred", resident=resident.id, item=item.id, holder=other.id)
        return {"ok": True, "item": self.visible_item(item), "to": self.creature_ref(other.id)}

    def do_eat(self, resident, action, seen):
        item = self.accessible_item(resident, action["item"], seen, owned=True)
        if item is None:
            return self.denied("inaccessible")
        if item.type != "food":
            return self.denied("not_food")
        self.consume(item, 1)
        resident.hunger = max(0, resident.hunger - self.config["body"]["food_recovery"])
        self.event("ate", resident=resident.id, material={"food": 1}, hunger=resident.hunger)
        return {"ok": True, "hunger": resident.hunger}

    def do_speak(self, resident, action, seen):
        other = self.nearby_resident(resident, action["to"], seen, self.config["communication"])
        if other is None:
            return self.denied("inaccessible")
        message = {"from": self.creature_ref(resident.id), "text": action["text"], "tick": self.world.tick}
        self.messages.append((other.id, message))
        self.event("speech_sent", resident=resident.id, to=other.id, text=action["text"])
        return {"ok": True, "to": self.creature_ref(other.id)}

    def do_read(self, resident, action, seen):
        item = self.accessible_item(resident, action["item"], seen, radius=self.config["contact"])
        if item is None:
            return self.denied("inaccessible")
        if item.capability("inscription") is None:
            return self.denied("unreadable")
        self.event("read", resident=resident.id, item=item.id, inscription=item.text)
        return {"ok": True, "item": self.item_ref(item), "inscription": self.visible_inscription(item.text)}

    def do_write(self, resident, action, seen):
        item = self.accessible_item(resident, action["item"], seen, radius=self.config["contact"])
        if item is None:
            return self.denied("inaccessible")
        inscription = item.capability("inscription")
        if inscription is None or len(action["text"]) > inscription["chars"]:
            return self.denied("unwritable")
        item.text = {"text": action["text"], "author": resident.id, "tick": self.world.tick}
        self.event("written", resident=resident.id, item=item.id, inscription=item.text)
        return {"ok": True, "item": self.item_ref(item), "inscription": self.visible_inscription(item.text)}

    def craft_inputs(self, resident, action, seen):
        selected = []
        totals = Counter()
        for entry in action["inputs"]:
            item = self.accessible_item(resident, entry["item"], seen, owned=True)
            if item is None:
                raise RejectedRule("inaccessible")
            if item.type not in MATERIALS or item.qty < entry["qty"]:
                raise RejectedRule("invalid_material_inputs")
            qty = entry["qty"]
            selected.append((item, qty))
            totals[item.type] += qty
        if sum(totals.values()) > MAX_QTY:
            raise RejectedRule("invalid_material_inputs")
        return selected, tuple(sorted(totals.items()))

    def do_craft(self, resident, action, seen):
        if self.refs:
            return self.produce(resident, action, seen)
        try:
            selected, inputs = self.craft_inputs(resident, action, seen)
        except RejectedRule as exc:
            return self.denied(exc.reason)

        steps = tuple(action["steps"])
        signature = signature_for(inputs, steps)
        registry = self.world.rules
        rule = registry.get(signature)
        recipe_event = {"resident": resident.id, "signature": signature}
        if rule is None:
            if self.config.get("rule_mode") == "fixed":
                return self.denied("fixed_registry")
            if self.adjudicate is None:
                return self.denied("unsupported_recipe")
            request = {"schema_version": SCHEMA_VERSION, "inputs": make_inputs(inputs),
                       "steps": steps, "intent": action.get("intent", "")}
            relevant = [existing.public() for existing in registry.values() if existing.inputs == inputs]
            self.event("adjudication_requested", **recipe_event, request=request, source=self.rule_source)
            try:
                proposal = self.adjudicate(resident.id, request, deepcopy(CAPABILITIES), relevant)
                rule = validate_proposal(proposal, inputs, steps, signature, self.rule_source)
                if signature in registry or any(
                    existing.id == rule.id or existing.output.type == rule.output.type
                    for existing in registry.values()
                ):
                    raise RejectedRule("rule_conflict")
                selected, current_inputs = self.craft_inputs(resident, action, seen)
                if current_inputs != inputs:
                    raise RejectedRule("recipe_mismatch")
            except (ProviderFailure, RejectedRule) as exc:
                reason = exc.code if isinstance(exc, ProviderFailure) else exc.reason
                self.event("adjudication_rejected", **recipe_event, source=self.rule_source, reason=reason)
                return self.denied(reason)

            registry[signature] = rule
            self.event("rule_registered", **recipe_event, rule=rule.public(), source=rule.source)
        else:
            self.event("rule_reused", **recipe_event, rule=rule.public(), source=rule.source)

        return self.start_craft(resident, selected, rule)

    @staticmethod
    def type_for_rule(rule):
        output = rule.output
        return EntityType(
            output.type, Kind.ITEM, output.type, output.label,
            tuple((cap.kind, cap.parameter, cap.value) for cap in output.capabilities),
        )

    def produce(self, resident, action, seen):
        try:
            selected, inputs = self.craft_inputs(resident, action, seen)
        except RejectedRule as exc:
            return self.denied(exc.reason)

        matches = [rule for rule in self.world.rules.values()
                   if rule.output.type == action["target"] and rule.inputs == inputs]
        if "recipe" in action:
            matches = [rule for rule in matches if rule.id == action["recipe"]]
        if len(matches) != 1:
            return self.denied("recipe_required" if matches else "recipe_unavailable")
        rule = matches[0]
        if not self.deferred_craft:
            self.event("rule_reused", resident=resident.id, signature=rule.signature, rule=rule.public(),
                       source=rule.source)
        return self.start_craft(resident, selected, rule)

    def compatible_rule(self, rule):
        registry = self.world.rules
        current = registry.get(rule.signature)
        if current:
            if (rule.inputs, rule.steps, rule.output, rule.duration) != (
                current.inputs, current.steps, current.output, current.duration
            ):
                raise RejectedRule("rule_conflict")
            return current
        entity_type = self.entity_types().get(rule.output.type)
        if entity_type is not None and entity_type != self.type_for_rule(rule):
            raise RejectedRule("type_conflict")
        if any(existing.id == rule.id for existing in registry.values()):
            raise RejectedRule("rule_conflict")
        return rule

    def do_invent(self, resident, action, seen):
        try:
            _, inputs = self.craft_inputs(resident, action, seen)
        except RejectedRule as exc:
            return self.denied(exc.reason)
        if self.config.get("rule_mode") == "fixed":
            return self.denied("fixed_registry")
        if self.adjudicate is None:
            return self.denied("unsupported_recipe")
        steps = tuple(action["steps"])
        request = {"schema_version": self.recipe_version, "inputs": make_inputs(inputs),
                   "steps": steps, "goal": action["goal"]}
        registry = self.world.rules
        relevant = [
            {**rule.public(), "label": rule.output.label,
             "capabilities": [cap.as_item_capability() for cap in rule.output.capabilities]}
            for rule in registry.values() if rule.inputs == inputs or rule.output.type == action["goal"]
        ]
        audit = {"resident": resident.id, "source": self.rule_source}
        self.event("adjudication_requested", **audit, request=request)
        try:
            proposal = self.adjudicate(resident.id, request, deepcopy(CAPABILITIES), relevant)
            rule = validate_proposal(proposal, inputs, steps, None, self.rule_source, self.recipe_version,
                                     allow_clarify=self.deferred_craft)
            selected, current_inputs = self.craft_inputs(resident, action, seen)
            if inputs != current_inputs:
                raise RejectedRule("recipe_mismatch")
            if not resident.alive or resident.id in self.world.jobs or resident.next_ready_tick > self.world.tick:
                raise RejectedRule("not_ready")
            current = registry.get(rule.signature)
            rule = self.compatible_rule(rule)
        except (ProviderFailure, RejectedRule) as exc:
            reason = exc.code if isinstance(exc, ProviderFailure) else exc.reason
            self.event("adjudication_rejected", **audit, reason=reason)
            return self.denied(reason)
        if not self.deferred_craft:
            registry[rule.signature] = rule
            self.event("rule_reused" if current else "rule_registered", resident=resident.id,
                       signature=rule.signature, rule=rule.public(), source=rule.source)
        return self.start_craft(resident, selected, rule)

    def start_craft(self, resident, selected, rule):
        if not self.deferred_craft:
            for item, qty in selected:
                self.consume(item, qty)
        due = self.world.tick + rule.duration
        payload = {"signature": rule.signature}
        if self.deferred_craft:
            payload.update(candidate=rule, parts=tuple((item.id, item.type, qty) for item, qty in selected))
        elif self.refs:
            payload.update(recipe_id=rule.id, recipe_version=rule.version)
        self.world.jobs[resident.id] = Job(resident.id, "craft", due, payload)
        self.event("craft_started", resident=resident.id, signature=rule.signature,
                   rule_id=rule.id, due=due, inputs=make_inputs(rule.inputs))
        if self.deferred_craft:
            return {"ok": True, "due": due}
        return {"ok": True, "due": due, "rule": rule.public()}

    def job_rule(self, job):
        if not self.deferred_craft:
            rule = self.world.rules[job.payload["signature"]]
            if self.refs and job.payload != {
                "signature": rule.signature, "recipe_id": rule.id, "recipe_version": rule.version,
            }:
                raise ValueError("craft job recipe pin differs from registry")
            return rule
        if not isinstance(job.payload, dict) or set(job.payload) != {"signature", "candidate", "parts"}:
            raise ValueError("invalid craft pin")
        rule = job.payload["candidate"]
        parts = job.payload["parts"]
        if not isinstance(rule, RuleDefinition):
            raise ValueError("invalid craft pin")
        if not isinstance(parts, tuple) or not parts:
            raise ValueError("invalid craft selection")
        totals = Counter()
        seen = set()
        for entry in parts:
            if not isinstance(entry, tuple) or len(entry) != 3:
                raise ValueError("invalid craft selection")
            key, material, qty = entry
            if (not isinstance(key, str) or not key.startswith("i") or not key[1:].isascii()
                    or not key[1:].isdigit() or key in seen or material not in MATERIALS or not whole(qty, 1)):
                raise ValueError("invalid craft selection")
            seen.add(key)
            totals[material] += qty
        if (sum(totals.values()) > MAX_QTY
                or rule.signature != job.payload["signature"]
                or rule.version != self.recipe_version
                or rule.signature != signature_for(rule.inputs, rule.steps, self.recipe_version, rule.output.type)
                or rule.output.material_units > sum(qty for _, qty in rule.inputs)
                or tuple(sorted(totals.items())) != rule.inputs):
            raise ValueError("invalid craft pin")
        return rule

    def finish_craft(self, resident, job):
        rule = self.job_rule(job)
        if self.deferred_craft:
            try:
                rule = self.compatible_rule(rule)
                if not resident.alive or self.world.next_item >= ORDINAL_LIMIT:
                    raise RejectedRule("unavailable")
                selected = []
                for key, material, qty in job.payload["parts"]:
                    item = self.world.items.get(key)
                    if not item or item.holder != resident.id:
                        raise RejectedRule("inaccessible")
                    if item.type != material or item.qty < qty:
                        raise RejectedRule("invalid_material_inputs")
                    selected.append((item, qty))
            except RejectedRule as exc:
                self.event("craft_interrupted", resident=resident.id, rule_id=rule.id,
                           reason=exc.reason, inputs=make_inputs(rule.inputs), released=[])
                if resident.alive:
                    self.craft_outcomes.append((resident.id, {
                        "status": "interrupted", "tick": self.world.tick,
                        "reason": exc.reason, "rule_id": rule.id,
                    }))
                return
            # Atomic commit: no callbacks or other actions between checks and mutations.
            for item, qty in selected:
                self.consume(item, qty)
            reused = rule.signature in self.world.rules
            self.world.rules[rule.signature] = rule
            self.event("rule_reused" if reused else "rule_registered", resident=resident.id,
                       signature=rule.signature, rule=rule.public(), source=rule.source)
        output = rule.output
        capabilities = tuple(cap.as_item_capability() for cap in output.capabilities)
        item = self.new_item(output.type, output.label, 1, output.material_units, holder=resident.id,
                             durability=output.durability, capabilities=capabilities)
        inventory = self.inventory(resident.id)
        if not resident.alive or self.load(inventory) > self.capacity(inventory):
            self.transfer(item, position=resident.position)
        input_units = sum(qty for _, qty in rule.inputs)
        self.event("craft_completed", resident=resident.id, rule_id=rule.id, version=rule.version, item=item.id,
                   destination={"holder": item.holder, "position": item.position},
                   ledger={"inputs": make_inputs(rule.inputs), "input_units": input_units,
                           "output_type": output.type, "output_units": output.material_units,
                           "loss_units": input_units - output.material_units})
        if self.deferred_craft and resident.alive:
            self.craft_outcomes.append((resident.id, {
                "status": "completed", "tick": self.world.tick,
                "rule": rule.public(), "item": self.visible_item(item),
                "held": item.holder == resident.id,
            }))

    def do_sleep(self, resident, action, seen):
        due = self.world.tick + self.config["durations"]["sleep"]
        self.world.jobs[resident.id] = Job(resident.id, "sleep", due)
        return {"ok": True, "due": due}

    def do_wait(self, resident, action, seen):
        return {"ok": True}

    def restore_checkpoint_world(self, world):
        if self.world.tick != 0:
            raise ValueError("checkpoint installation requires a fresh kernel")
        original = self.world
        try:
            self.world = world
            self.verify()
            if self.config.get("rule_mode") == "fixed" and world.rules != original.rules:
                raise ValueError("checkpoint changed the fixed registry")
        except Exception:
            self.world = original
            raise

    def verify(self):
        world = self.world
        if not whole(world.tick) or not whole(world.next_item, 1):
            raise ValueError("invalid world tick or item counter")
        if self.refs and world.next_item > ORDINAL_LIMIT:
            raise ValueError("invalid semantic reference ordinal")
        for resident in world.residents.values():
            if self.terrain_at(resident.position) in (None, "water"):
                raise ValueError(f"invalid resident position: {resident.id}")
            inventory = self.inventory(resident.id)
            if (not whole(resident.hunger) or not whole(resident.fatigue)
                    or not whole(resident.next_ready_tick) or type(resident.alive) is not bool
                    or self.load(inventory) > self.capacity(inventory)
                    or resident.fatigue > self.config["body"]["max_fatigue"]):
                raise ValueError(f"invalid resident state: {resident.id}")
        for resource in world.resources.values():
            if (self.terrain_at(resource.position) in (None, "water") or resource.type not in MATERIALS
                    or not whole(resource.amount) or resource.amount > resource.maximum):
                raise ValueError(f"invalid resource: {resource.position}")
        for key, item in world.items.items():
            if self.refs and item.text is not None and item.text.get("author") not in world.residents:
                raise ValueError(f"invalid inscription author: {item.id}")
            if (key != item.id or (item.holder is None) == (item.position is None)
                    or not whole(item.qty, 1) or not whole(item.material_units, 1)
                    or not key.startswith("i") or not key[1:].isascii() or not key[1:].isdigit()
                    or not 0 < int(key[1:]) < world.next_item
                    or (item.holder is not None and item.holder not in world.residents)
                    or (item.position is not None and self.terrain_at(item.position) in (None, "water"))
                    or (item.type in MATERIALS and item.material_units != item.qty)
                    or (item.durability is not None and not whole(item.durability))):
                raise ValueError(f"invalid item: {item.id}")
        for resident, job in world.jobs.items():
            if (resident != job.resident or job.kind not in ("sleep", "craft") or not whole(job.due)
                    or job.due <= world.tick or world.residents[resident].next_ready_tick != job.due):
                raise ValueError(f"invalid pending job: {resident}")
        if len({rule.id for rule in world.rules.values()}) != len(world.rules):
            raise ValueError("duplicate registered rule")
        if self.version == 1 and len({rule.output.type for rule in world.rules.values()}) != len(world.rules):
            raise ValueError("duplicate registered rule")
        for key, rule in world.rules.items():
            if (rule.version != self.recipe_version or key != rule.signature
                    or key != signature_for(rule.inputs, rule.steps, self.recipe_version, rule.output.type)
                    or rule.output.material_units > sum(qty for _, qty in rule.inputs)):
                raise ValueError(f"invalid rule: {rule.id}")
        for job in world.jobs.values():
            if job.kind == "craft":
                if not self.deferred_craft and job.payload.get("signature") not in world.rules:
                    raise ValueError("craft job references a missing rule")
                self.job_rule(job)
        if self.refs:
            definitions = self.entity_types()
            for rule in world.rules.values():
                if definitions[rule.output.type] != self.type_for_rule(rule):
                    raise ValueError(f"inconsistent item type: {rule.output.type}")
            for item in world.items.values():
                definition = definitions.get(item.type)
                if (definition is None or definition.kind != Kind.ITEM or item.label != definition.label
                        or item.capabilities != tuple({"kind": kind, parameter: value}
                                                     for kind, parameter, value in definition.capabilities)):
                    raise ValueError(f"item differs from its type: {item.id}")
