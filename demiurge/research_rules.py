"""Deterministic offline rule-proposal variants for research instrumentation."""
from copy import deepcopy

from .providers import ProviderFailure
from .rules import signature_for


class AdversarialDemiurgeProvider:
    mode = "offline_adversarial"
    cases = ("growth", "multi_tool", "free", "overflow", "unknown_capability", "unknown_field",
             "recursive", "condition", "reject", "exception", "malformed", "conflict")

    def __init__(self, case="growth"):
        if case not in self.cases:
            raise ValueError("unknown offline rule variant")
        self.case = case

    def adjudicate(self, request, allowed_capabilities, relevant_rules):
        inputs = deepcopy(request["inputs"])
        steps = list(request["steps"])
        signature = signature_for([(entry["type"], entry["qty"]) for entry in inputs], steps)
        output = {"type": "sample_" + signature[:16], "label": "Research sample", "material_units": 1,
                  "durability": 1, "capabilities": [{"kind": "inscription", "chars": 10}]}
        proposal = {"schema_version": 1, "decision": "accept", "inputs": inputs, "steps": steps,
                    "duration": 1, "output": output}
        if self.case == "exception":
            raise ProviderFailure("provider_error")
        if self.case == "reject":
            return {"schema_version": 1, "decision": "reject"}
        if self.case == "malformed":
            return []
        if self.case == "free":
            proposal["inputs"] = []
        elif self.case == "overflow":
            output["material_units"] = sum(entry["qty"] for entry in inputs) + 1
        elif self.case == "unknown_capability":
            output["capabilities"] = [{"kind": "self_repair", "amount": 1}]
        elif self.case == "unknown_field":
            output["nested_items"] = [output["type"]]
        elif self.case == "recursive":
            proposal["inputs"] = [{"type": output["type"], "qty": 1}]
        elif self.case == "condition":
            proposal["requires"] = ["invented_condition"]
        elif self.case == "conflict":
            output["type"] = "fixed_sample"
        elif self.case == "multi_tool":
            output["capabilities"] = [{"kind": "carry_bonus", "amount": 4}, {"kind": "cutting", "amount": 2}]
        return proposal
