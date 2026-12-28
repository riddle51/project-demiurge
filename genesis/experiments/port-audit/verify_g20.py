"""Read archived G20 evidence only. No runner, replay, inference, or code execution."""
import ast
from collections import Counter
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1] / "g20"
sys.path.insert(0, str(root))
from basin import valid

if not __debug__:
    raise RuntimeError("assertions required")
raw = (root / "audit.json").read_bytes()
assert hashlib.sha256(raw).hexdigest() == "a15a318bcd17819a7d8641e3d46f0a56b8224adad4d9f943fc930ed68a5c1b08"
d = json.loads(raw)
j = d["journal"]
assert len(j) == 72
actions = {}
totals = Counter()
cost = 0
for i in range(36):
    req, res = j[2*i:2*i+2]
    assert (req["kind"], res["kind"]) == ("flash_reserved","flash_response")
    assert all(req[k] == res[k] for k in ("slot","actor","tick","bytes","sha256"))
    t, offset = divmod(i,3)
    actor = "ABC"[(t+offset)%3]
    assert (res["slot"],res["actor"],res["tick"]) == (i+1,actor,t)
    assert (res["http"],res["model"],res["R"]) == (200,"qwen3.7-flash",256)
    assert res["protocol"] == (i not in (0,11))
    if not res["protocol"]:
        assert res["code"] == "mixed_content"
    actions[t,actor] = res.get("decision","miss")
    p,h,o = (res[k] for k in "PHO")
    assert p+o == res["T"] and 0 <= h <= p <= 32000 and 256 <= o <= 2048
    amount = 20*(p-h)+4*h+80*o
    assert Decimal(res["CNY"])*10**8 == amount
    cost += amount
    totals.update({k:res[k] for k in "PHORT"})
assert [totals[k] for k in "PHORT"] == [59151,33984,10381,9216,69532]
s = d["summary"]
assert Decimal(s["batch_CNY"])*10**8 == cost == 1469756
assert Decimal(s["cumulative_CNY"]) == Decimal("0.26859424")+Decimal(s["batch_CNY"])
assert (s["tick"],s["wake"],s["luna"],s["phase"],s["pending"]) == (12,36,0,"done",None)
assert not (s["protected"] or s["retrieved"] or d["receipts"] or d["origin"])
events = d["events"]
assert Counter(x["result"] for x in events) == dict(collected=2, miss=2,wait=14,
    unavailable=12,template_domain=6,swept_away=3)
assert Counter(actions[x["t"],x["actor"]] for x in events if x["result"]=="unavailable") == dict(collect=3,take=2,put=5,make=2)
assert sorted(x["actor"] for x in events if x["result"]=="swept_away" and x["t"]==9)==list("ABC")
samples = json.loads((root / "rejected-inventions.json").read_bytes())
assert len(samples)==6
keys = {(x["tick"],x["actor"]) for x in samples}
assert keys == {k for k,v in actions.items() if v=="invent"} == {(e["t"],e["actor"]) for e in events if e["result"]=="template_domain"}
for x in samples:
    assert (x["first"], x["second"]) == {"A":("m01","m02"),"B":("m03","m04"),"C":("m05","m06")}[x["actor"]]
    assert not valid(x["process"])
    try:
        ast.parse(x["process"])
    except SyntaxError:
        continue
    raise AssertionError("unexpected parse")
assert len({x["process"] for x in samples}) == 5
print("G20 archive verified: 36 paired receipts, 6 syntax errors, 0 adjudications")
