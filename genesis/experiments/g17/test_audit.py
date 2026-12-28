"""Read archived evidence and inject only synthetic decisions. No batch execution."""
import copy
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import sys
import unittest

from observer import FIELDS, abstract_request, diagnose, observe, status

ROOT = Path(__file__).resolve().parents[1] / "g16"
sys.path.insert(0, str(ROOT))
from ledger import World, Denied

VALID = dict(first="paper", second="tape", feature="storage", slots=1, energy=2, ticks=2)


def fixture(w, actor="A"):
    return dict(items=w.view(actor, "local"), required=["paper", "tape"],
                process="Fold first and seal the sides with second. Leave top open.")


class Audit(unittest.TestCase):
    def test_receipts(self):
        raw = (ROOT / "journal.jsonl").read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(),
                         "46f76606f0df85e9b47c0fcc113bb2625275c4e603f0c1bb0ac9f050b2b011a2")
        rows = [json.loads(line) for line in raw.splitlines()]
        sent, received = ([r for r in rows if r.get("transport") == mode]
                          for mode in ("reserved", "response"))
        self.assertEqual([r["slot"] for r in sent], list(range(1, 12)))
        self.assertEqual([r["case"] for r in sent],
                         "authorA authorB authorC draftA draftB draftC foldA roll vague illegal foldB".split())
        self.assertEqual([r["sha256"] for r in sent[:3] + sent[6:]], rows[0]["fixed_sha256"])
        self.assertEqual([r["decision"] for r in received], ["invent"] * 3 + ["accept"] * 8)
        for req, res in zip(sent, received):
            for field in ("slot", "case", "sha256", "bytes"):
                self.assertEqual(req[field], res[field])
            self.assertEqual((res["model"], res["http"], res["protocol"], res["R"], res["H"]),
                             ("qwen3.7-flash", 200, True, 256, 0))
            self.assertEqual(res["T"], res["P"] + res["O"])
            self.assertEqual(Decimal(res["CNY"])*10000000, 2*res["P"] + 8*res["O"])
        self.assertEqual([sum(r[k] for r in received) for k in "PHORT"], [6828,0,3870,2816,10698])
        total = sum(Decimal(r["CNY"]) for r in received)
        self.assertEqual(total, Decimal(rows[-1]["batch_CNY"]))
        self.assertEqual(total+Decimal(rows[0]["prior_CNY"]), Decimal("0.26036724"))
        decisions = {r["case"]:r for r in rows if "verdict" in r}
        self.assertEqual(len(decisions), 8)
        for r in rows:
            if "author" in r:
                self.assertEqual(r["proposal"], decisions["draft"+r["actor"]]["proposal"])
        ok = {"draftA", "roll", "foldB"}
        self.assertEqual({k for k,r in decisions.items() if r["status"]=="accept"}, ok)
        originals = {r["case"]:r["settlement"] for r in rows if "settlement" in r}
        copies = [r for r in rows if "repeat" in r]
        self.assertEqual(set(originals), ok)
        self.assertEqual({r["case"] for r in copies}, ok)
        consumed = []
        for r in copies:
            old, new = originals[r["case"]], r["repeat"]
            self.assertEqual((r["roundtrips"],r["compiler_calls_for_repeat"],new["reused"]), (2,0,True))
            for key in ("owner","ref","definition"):
                self.assertEqual(old[key],new[key])
            consumed.extend(old["consumed"] + new["consumed"])
        self.assertEqual(len(set(consumed)),12)
        self.assertEqual(len({r["ref"] for r in originals.values()}),3)
        self.assertEqual(rows[-2]["energy"], dict(A=8,B=8,C=8))
        self.assertEqual(rows[-2]["tick"],22)

    def test_mismatch(self):
        for key in FIELDS:
            for value in (True, "private-raw" if type(VALID[key]) is str else 42):
                w = World()
                p = fixture(w)
                args = dict(VALID, **{key:value})
                before = copy.deepcopy((w.__dict__, args, p))
                event = observe(w, "n", "A", p, "accept", args, Denied)
                self.assertEqual(event["stage"], "schedule_denied")
                self.assertEqual(event["comparison"]["checks"][key],
                                 "type" if value is True else "different")
                self.assertNotIn("private-raw",json.dumps(event))
                self.assertEqual((w.__dict__,args,p), before)
        self.assertEqual(diagnose(p, dict(VALID, private=True)), {"stage":"keys"})

    def test_boundary(self):
        w = World()
        p = fixture(w)
        for decision in ("reject", "clarify"):
            self.assertEqual(observe(w,"n","A",p,decision,{},Denied)["stage"], "not_scheduled")
        p["required"].append("paper")
        self.assertEqual(observe(w,"n","A",p,"accept",VALID,Denied)["stage"],"declared_supply")
        self.assertEqual(status(w,"n"),"absent")
        p = fixture(w)
        for n in ("n","m"):
            self.assertEqual(observe(w,n,"A",p,"accept",VALID,Denied)["stage"],"pending")
        w.step()
        self.assertEqual(status(w,"m"),"pending")
        w.step()
        self.assertEqual([status(w,n) for n in ("n","m")],["committed","commit_denied"])
        event = observe(w,"s","A",p,"accept",VALID,Denied)
        self.assertEqual(event["stage"],"schedule_denied")
        self.assertEqual(set(event["comparison"]["checks"].values()),{"match"})
        self.assertEqual(len(w.used),2)

    def test_parameter_boundary(self):
        w = World()
        a,b = fixture(w),fixture(w,"B")
        self.assertNotEqual(a["items"],b["items"])
        self.assertEqual(abstract_request(a),abstract_request(b))
        for method in ("use first", "fold first with second and m01"):
            with self.assertRaises(ValueError):
                abstract_request(dict(a,process=method))
        for key in ("A","B"):
            p = fixture(w,key)
            p["process"] += " " + p["items"][0]["id"]
            observe(w,key,key,p,"accept",VALID,Denied)
        w.step();w.step()
        self.assertNotEqual(w.done["A"]["ref"],w.done["B"]["ref"])

if __name__ == "__main__":
    unittest.main()
