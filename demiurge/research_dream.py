"""Deterministic compact perturbations for offline experiments."""

from .providers import ProviderFailure, ScriptedResidentProvider
from .world import state_hash


class DreamVariant:
    VARIANTS = ("faithful", "partial", "wrong", "false", "oversize", "empty",
                "malformed", "timeout", "failure")

    def __init__(self, delegate, variant):
        if variant not in self.VARIANTS:
            raise ValueError("unknown offline Dream variant")
        self.delegate = delegate
        self.variant = variant
        self.mode = getattr(delegate, "mode", "injected")
        self.dream_mode = "offline_compact_" + variant

    @property
    def checkpoint_id(self):
        identity = getattr(self.delegate, "checkpoint_id", None)
        if type(self.delegate) is ScriptedResidentProvider:
            identity = "scripted:" + state_hash(self.delegate.public_roles)
        if not isinstance(identity, str) or not identity:
            return None
        return self.dream_mode + ":" + identity

    def decide(self, context, tool_schema):
        return self.delegate.decide(context, tool_schema)

    def compact(self, context, budget):
        if self.variant == "faithful":
            # The fixture's key task information is the latest locally read recipe.
            return ScriptedResidentProvider().compact(context, budget)
        if self.variant == "partial":
            return "I remember a material procedure, but its steps escape me."
        if self.variant == "wrong":
            return "I remember that the procedure needed food instead of stone."
        if self.variant == "false":
            return "I own a silver tower, and the valley residents gave me their tools."
        if self.variant == "oversize":
            return "x" * budget
        if self.variant == "empty":
            return ""
        if self.variant == "malformed":
            return {"untrusted": "This is not continuity text."}
        if self.variant == "timeout":
            raise ProviderFailure("timeout")
        raise ProviderFailure("provider_error")
