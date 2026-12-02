from __future__ import annotations

from copy import deepcopy
from dataclasses import asdict, dataclass, field
import hashlib
import json
from pathlib import Path
from random import Random

MATERIALS = frozenset(("food", "wood", "stone", "fiber"))
TERRAIN = frozenset(("grass", "forest", "rock", "water"))
DEFAULT_SCENARIO = Path(__file__).resolve().parent.parent / "scenarios" / "valley.json"


def canonical(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":"), allow_nan=False)


def state_hash(value):
    return hashlib.sha256(canonical(value).encode("ascii")).hexdigest()


def strict_json(text):
    def object_from_pairs(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("duplicate JSON field")
            result[key] = value
        return result

    def invalid_constant(value):
        raise ValueError("invalid JSON number")

    return json.loads(text, object_pairs_hook=object_from_pairs, parse_constant=invalid_constant)


def load_scenario(path=DEFAULT_SCENARIO):
    return strict_json(Path(path).read_text(encoding="utf-8"))


def distance(first, second):
    return sum(abs(a - b) for a, b in zip(first, second, strict=True))


@dataclass
class ResidentState:
    id: str
    position: tuple[int, int]
    hunger: int = 0
    fatigue: int = 0
    alive: bool = True
    next_ready_tick: int = 1
    action: str = "idle"


@dataclass
class ItemInstance:
    id: str
    type: str
    label: str
    qty: int
    material_units: int
    holder: str | None = None
    position: tuple[int, int] | None = None
    durability: int | None = None
    capabilities: tuple[dict, ...] = ()
    text: dict | None = None

    def visible(self):
        result = {
            "id": self.id, "type": self.type, "label": self.label, "qty": self.qty,
            "units": self.material_units,
        }
        if self.position is not None:
            result["position"] = self.position
        if self.durability is not None:
            result["durability"] = self.durability
        if self.capabilities:
            result["capabilities"] = deepcopy(self.capabilities)
        if self.capability("inscription") is not None:
            result["written"] = self.text is not None
        return result

    def capability(self, kind):
        if self.durability == 0:
            return None
        return next((cap for cap in self.capabilities if cap["kind"] == kind), None)


@dataclass
class Resource:
    type: str
    position: tuple[int, int]
    amount: int
    maximum: int
    regen_every: int
    regen_amount: int
    phase: int

    def visible(self):
        return {"type": self.type, "position": self.position, "amount": self.amount}


@dataclass
class Job:
    resident: str
    kind: str
    due: int
    payload: dict = field(default_factory=dict)


@dataclass
class WorldState:
    tick: int
    seed: int
    rng: Random
    terrain: tuple[tuple[str, ...], ...]
    residents: dict[str, ResidentState]
    resources: dict[tuple[tuple[int, int], str], Resource]
    items: dict[str, ItemInstance] = field(default_factory=dict)
    jobs: dict[str, Job] = field(default_factory=dict)
    rules: dict = field(default_factory=dict)
    next_item: int = 1

    def snapshot(self):
        return {
            "tick": self.tick, "seed": self.seed, "prng_state": self.rng.getstate(),
            "terrain": self.terrain, "next_item": self.next_item,
            "residents": {key: asdict(value) for key, value in self.residents.items()},
            "resources": [asdict(self.resources[key]) for key in sorted(self.resources)],
            "items": {key: asdict(value) for key, value in self.items.items()},
            "jobs": {key: asdict(value) for key, value in self.jobs.items()},
            "rules": {key: asdict(value) for key, value in self.rules.items()},
        }
