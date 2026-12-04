"""Shared SWM entity types and references.

Implemented from SWM_HANDOFF and compared against THOR and RDF11, indexed in
REFERENCES.md. THOR separates instance IDs from types and exposes visibility
separately. We retain that distinction without coordinate-based item names.
RDF11's referent distinction motivates a stable public reference distinct from
the object and its state. Our scope is one simulation world. There is no RDF
graph or code reuse. Model usability and order leakage require separate study.
"""

from dataclasses import dataclass
from enum import Enum
import hashlib
import re


class Kind(str, Enum):
    CREATURE = "c"
    ITEM = "i"
    RESOURCE = "r"


@dataclass(frozen=True)
class EntityType:
    id: str
    kind: Kind
    slug: str
    label: str
    capabilities: tuple = ()


REF_LIMIT = 32
ORDINAL_LIMIT = 1 << 40
ALPHABET = "0123456789abcdefghijklmnopqrstuv"
TYPE_SLUG = re.compile(r"[a-z][a-z0-9]*(?:_[a-z0-9]+)*", re.ASCII)
LABEL = re.compile(r"[A-Za-z][A-Za-z0-9]*(?:[ -][A-Za-z0-9]+)*", re.ASCII)

# Reject a narrow set of directive and private-data words at the naming boundary.
RESERVED_WORDS = frozenset({
    "assistant", "execute", "hidden", "ignore", "instruction", "instructions",
    "override", "password", "private", "prompt", "secret", "system",
})


def valid_type_id(value):
    return isinstance(value, str) and len(value) <= REF_LIMIT and TYPE_SLUG.fullmatch(value) is not None


def public_type_name(value, label):
    if not valid_type_id(value) or not isinstance(label, str) or len(label) > 48 or not LABEL.fullmatch(label):
        return False
    words = set(value.split("_")) | set(re.split(r"[ -]", label.lower()))
    return not words.intersection(RESERVED_WORDS)


def display_stem(value):
    return re.sub(r"[^a-z0-9]+", "_", value.lower(), flags=re.ASCII).strip("_") or "entity"


class ReferenceCodec:
    """Permute ordinals within each kind without consuming physical randomness."""

    def __init__(self, world):
        digest = hashlib.sha256(f"demiurge/swm/v2/{world.seed}".encode("ascii")).digest()
        self.multiplier = int.from_bytes(digest[:5], "big") | 1
        self.offset = int.from_bytes(digest[5:10], "big")
        self.inverse = pow(self.multiplier, -1, ORDINAL_LIMIT)
        self.scenario_keys = {
            Kind.CREATURE: tuple(sorted(world.residents)),
            Kind.RESOURCE: tuple(sorted(world.resources)),
        }
        self.scenario_ordinals = {
            kind: {key: ordinal for ordinal, key in enumerate(keys)}
            for kind, keys in self.scenario_keys.items()
        }

    def suffix(self, ordinal):
        if not 0 <= ordinal < ORDINAL_LIMIT:
            raise ValueError("semantic reference ordinal exhausted")
        value = (self.multiplier * ordinal + self.offset) % ORDINAL_LIMIT
        return "".join(ALPHABET[(value >> shift) & 31] for shift in range(35, -1, -5))

    def reference(self, kind, identity, slug):
        ordinal = int(identity[1:]) if kind == Kind.ITEM else self.scenario_ordinals[kind][identity]
        suffix = self.suffix(ordinal)
        stem = display_stem(slug)[:REF_LIMIT - len(suffix) - 3].rstrip("_")
        return f"{kind.value}_{stem}_{suffix}"

    def identity(self, kind, reference):
        """Decode a candidate identity. Callers must verify exact spelling and permission."""
        stem, separator, suffix = reference.rpartition("_")
        if not separator or not stem.startswith(f"{kind.value}_") or len(suffix) != 8:
            return None
        if any(char not in ALPHABET for char in suffix):
            return None
        ordinal = ((int(suffix, 32) - self.offset) * self.inverse) % ORDINAL_LIMIT
        if kind == Kind.ITEM:
            return f"i{ordinal:06d}"
        keys = self.scenario_keys[kind]
        return keys[ordinal] if ordinal < len(keys) else None
