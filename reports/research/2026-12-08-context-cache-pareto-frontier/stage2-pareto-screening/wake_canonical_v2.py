"""Canonical wake fixture v2, offline only. Adapted from this project's
wake_receipt_2x2.py (8f8e99796c8f729a209f5ff717c25dac846c84d54a9141b76e60873ef8b37c24).
Keep the frozen v1 study unchanged. No equal-byte constraint or dispatch.
Run with the same candidate and PYTHONPATH as S2_WAKE_DECISION_2026-12-12.md.
"""
import json
import socket
from unittest.mock import patch
import wake_receipt_2x2 as w

def prepare_wire(x, arm, detail):
    raw = x["result"]
    if (arm not in ("S1","S2") or detail not in ("full","masked")
            or set(raw) != {"ok","reason"} or raw["ok"] is not False
            or raw["reason"] not in ("capacity","inaccessible")):
        raise ValueError("outside the two-cause study")
    prior = x["prior"]
    call = dict(id=x["prior_id"], name="give", finish_reason="tool_calls",
                arguments=w.wire_json({k:prior[k] for k in ("item","to")}))
    result = dict(raw) if detail=="full" else dict(ok=False,reason="not_reported")
    stamp = w.bound_pair("ada",0,x["pre"]["tick"],call,prior,result)
    ctx = dict(prefix=x["prefix"],dream="",messages=[
        dict(kind="observation",data=x["pre"]),
        dict(kind="action",data=prior,forced=False,native_call=stamp),
        dict(kind="feedback",data=dict(action="give",result=result)),
        dict(kind="observation",data=x["post"])])
    api = w.ResearchInterface(arm,w.MAAS_MODEL,w.MAAS_MODEL,w.MAAS_STAGE1_DEFAULT_DREAM)
    body = api.decision_body(ctx,task=w.TASK)
    messages = json.loads(body)["messages"]
    if w.project_context(messages)["messages"][2]["data"]["result"] != result:
        raise ValueError("lossy projection")
    if arm=="S2":
        tool = messages[3]
        if (tool["role"]!="tool" or tool["tool_call_id"]!=messages[2]["tool_calls"][0]["id"]
                or tool["content"]!=w.wire_json(result)):
            raise ValueError("native receipt mismatch")
    return body

def test():
    deck = json.loads(w.FROZEN.read_text())["slots"]
    matches = changed = 0
    for layout in w.VOLUME:
        masked = {}
        for cause in ("capacity","inaccessible"):
            x = w.kernel_witness(layout,cause)
            facts = {}
            for arm in ("S1","S2"):
                full = prepare_wire(x,arm,"full")
                mask = prepare_wire(x,arm,"masked")
                assert mask.count("not_reported")==1 and mask.replace("not_reported",cause)==full
                assert masked.setdefault(arm,mask)==mask
                for detail,b in (("full",full),("masked",mask)):
                    packet = json.loads(b)
                    m = packet.pop("messages")
                    fact = (packet,m[0],w.project_context(m))
                    assert facts.setdefault(detail,fact)==fact
                    if cause==layout[-1]:
                        old, = [r["body"] for r in deck if (r["case"],r["arm"],r["detail"])==(layout[0],arm,detail)]
                        assert old.replace("capacity    ","capacity")==b
                        matches += old==b
                        changed += old!=b
    for bad in ["capacity    ","not_reported","unknown"]:
        try:
            prepare_wire(dict(x,result=dict(ok=False,reason=bad)),"S2","full")
        except ValueError:
            continue
        raise AssertionError(bad)
    assert (matches,changed)==(6,2)
    print("16 renders, 6 unchanged historical bodies, 2 corrected, 3 invalid reasons rejected")

if __name__=="__main__":
    with patch("socket.socket.connect",w.forbidden), patch("socket.create_connection",w.forbidden):
        test()
