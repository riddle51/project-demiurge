"""Versioned, atomic checkpoints at completed ticks for trusted local research runs."""

from dataclasses import asdict
import os
from pathlib import Path
from random import Random
from tempfile import NamedTemporaryFile

from .actions import MAX_QTY, STEPS, MAX_STEPS, WORLD_VERSIONS
from .providers import FixtureDemiurgeProvider, ScriptedResidentProvider
from .rules import make_inputs, recipe_version, signature_for, validate_proposal, RejectedRule
from .runtime import AgentRuntimeState, Simulation
from .world import (
    ItemInstance, Job, MATERIALS, ResidentState, Resource, WorldState, canonical, state_hash, strict_json,
)

VERSION = 1


def require(condition, message):
    if not condition:
        raise ValueError(f"checkpoint: {message}")


def provider_identity(provider):
    if type(provider) is ScriptedResidentProvider:
        return ["script-v1", provider.public_roles]
    if type(provider) is FixtureDemiurgeProvider:
        return ["fixture-v1"]
    identity = getattr(provider, "checkpoint_id", None)
    require(isinstance(identity, str) and bool(identity), "custom provider requires a stateless checkpoint_id")
    return [type(provider).__module__, type(provider).__qualname__, identity]


def provider_ids(run):
    return [provider_identity(run.provider), provider_identity(run.demiurge)]


def save_checkpoint(run, path):
    """Publish a complete JSON file using same-directory atomic replacement."""
    require(run.at_tick_boundary, "cannot save during an incomplete tick")
    world = run.kernel.world
    content = {"version": run.kernel.version, "scenario": run.kernel.config, "modes": run.modes,
               "providers": provider_ids(run), "state": run.snapshot(),
               "item_order": list(world.items), "rule_order": list(world.rules)}
    packed = canonical({"checkpoint": content, "digest": state_hash(content)})
    path = Path(path)
    with NamedTemporaryFile("w", encoding="ascii", dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            handle.write(packed)
            handle.flush()
            os.fsync(handle.fileno())
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def ordered(rows, keys):
    require(set(rows) == set(keys) and len(rows) == len(keys), "object order differs from membership")
    return ((key, rows[key]) for key in keys)


def read_rule(raw, signature, version):
    inputs = tuple(tuple(pair) for pair in raw["inputs"])
    steps = tuple(raw["steps"])
    require(1 <= len(steps) <= MAX_STEPS and all(step in STEPS for step in steps), "unknown rule steps")
    require(signature == signature_for(inputs, steps, version, raw["output"]["type"]), "rule signature mismatch")
    output = raw["output"].copy()
    output["capabilities"] = [{"kind": cap["kind"], cap["parameter"]: cap["value"]}
                              for cap in output["capabilities"]]
    proposal = {"schema_version": raw["version"], "decision": "accept", "inputs": make_inputs(inputs),
                "steps": list(steps), "duration": raw["duration"], "output": output}
    rule = validate_proposal(proposal, inputs, steps, signature, raw["source"], version)
    require(canonical(asdict(rule)) == canonical(raw), "rule definition differs from validated DSL")
    return rule


def read_job(raw, version, deferred_craft):
    if deferred_craft and raw.get("kind") == "craft":
        payload = raw.get("payload")
        require(isinstance(payload, dict) and set(payload) == {"signature", "candidate", "parts"},
                "invalid craft job payload")
        candidate = read_rule(payload["candidate"], payload["signature"], version)
        raw_parts = payload["parts"]
        require(isinstance(raw_parts, list) and bool(raw_parts), "invalid craft parts")
        parts = []
        for entry in raw_parts:
            require(isinstance(entry, list) and len(entry) == 3, "invalid craft parts")
            item_id, material, qty = entry
            require(isinstance(item_id, str) and material in MATERIALS and type(qty) is int and 1 <= qty <= MAX_QTY,
                    "invalid craft parts")
            parts.append((item_id, material, qty))
        return Job(raw["resident"], raw["kind"], raw["due"],
                   {"signature": payload["signature"], "candidate": candidate, "parts": tuple(parts)})
    return Job(**raw)


def decode_world(content, initial, *, deferred_craft=False):
    state = content["state"]["world"]
    require(canonical(initial.terrain) == canonical(state["terrain"]), "terrain differs from scenario")
    require(type(state["tick"]) is int and state["tick"] >= 0, "invalid tick")
    rng = Random(0)
    version, state_vector, gaussian = state["prng_state"]
    rng.setstate((version, tuple(state_vector), gaussian))

    residents = {}
    for key, row in ordered(state["residents"], initial.residents):
        require(key == row["id"], "resident identity changed")
        residents[key] = ResidentState(**{**row, "position": tuple(row["position"])})
    resources = {}
    rows = {(tuple(row["position"]), row["type"]): row for row in state["resources"]}
    require(len(rows) == len(state["resources"]), "duplicate resource")
    for key, row in ordered(rows, initial.resources):
        require(all(row[field] == value for field, value in asdict(initial.resources[key]).items()
                    if field not in ("amount", "position")), "resource parameters changed")
        resources[key] = Resource(**{**row, "position": key[0]})

    items = {}
    for key, row in ordered(state["items"], content["item_order"]):
        position = row["position"]
        items[key] = ItemInstance(**{**row, "position": tuple(position) if position is not None else None,
                                     "capabilities": tuple(row["capabilities"])})
    version = recipe_version(content["version"])
    jobs = {key: read_job(row, version, deferred_craft) for key, row in state["jobs"].items()}
    rules = {key: read_rule(row, key, version) for key, row in ordered(state["rules"], content["rule_order"])}
    require(all(key in rules and rules[key] == val for key, val in initial.rules.items()), "fixed rule changed")
    world = WorldState(state["tick"], initial.seed, rng, initial.terrain, residents, resources,
                       items, jobs, rules, state["next_item"])
    require(canonical(world.snapshot()) == canonical(state), "world snapshot failed round trip")
    return world


def load_checkpoint(path, *, resident_provider=None, demiurge_provider=None, journal=None):
    """Start a fresh journal at the saved tick, with stateless, compatible providers."""
    try:
        packed = strict_json(Path(path).read_text(encoding="ascii"))
        content = packed["checkpoint"]
        require(type(content["version"]) is int and content["version"] in WORLD_VERSIONS
                and content["version"] == content["scenario"].get("world_model_version", VERSION), "unsupported format")
        require(state_hash(content) == packed["digest"], "content digest mismatch")
        seed = content["state"]["world"]["seed"]
        run = Simulation(content["scenario"], seed, resident_provider=resident_provider,
                         demiurge_provider=demiurge_provider, journal=journal)
        require(run.modes == content["modes"] and provider_ids(run) == content["providers"],
                "provider configuration differs from saved experiment")
        agents = {}
        for key, row in ordered(content["state"]["runtime"], run.agents):
            agent = AgentRuntimeState(**row)
            require(agent.prefix == run.agents[key].prefix and type(agent.epoch) is int and agent.epoch >= 0,
                    "resident identity or epoch changed")
            require(isinstance(agent.dream, str) and type(agent.paused) is bool
                    and all(isinstance(part, list) for part in (agent.messages, agent.deferred, agent.inbox))
                    and run.fits_epoch(agent, agent.messages), "invalid resident runtime")
            agents[key] = agent
        world = decode_world(content, run.kernel.world, deferred_craft=run.kernel.deferred_craft)
        run.kernel.restore_checkpoint_world(world)
        run.agents = agents
        return run
    except (KeyError, TypeError, IndexError, OverflowError, RejectedRule) as exc:
        raise ValueError("checkpoint: invalid data") from exc
