"""Synthetic CLI checks, offline temporary directories only. See README.md."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


class Test(unittest.TestCase):
    def test_seal_reveal_settle(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)/"session"

            def cli(*args, data=None, fail=False):
                r = subprocess.run([sys.executable, "-B", "coordinator.py", str(root), *args],
                    cwd=Path(__file__).resolve().parent, capture_output=True, input=json.dumps(data).encode())
                self.assertEqual(r.returncode == 0, not fail, r.stderr)
                if not fail:
                    return json.loads(r.stdout)

            cli("init")
            cli("init", fail=True)
            deck = cli("deck")
            self.assertEqual(set(deck),set("ABCDEF"))
            self.assertEqual(len(set(deck.values())),6)
            cli("reveal",fail=True)
            pred = {k:dict(label="clarify",reason="synthetic") for k in deck}
            for i in ("1","2"):
                cli("predict",i,data=pred)
            cli("predict","1",data=pred,fail=True)
            compact = dict(status="accept",sites=3,links=[[0,2],[1,0],[2,1]],drive=[[0],[1],[2]])
            for n, raw in enumerate([{"status":"reject"},compact,{"status":"clarify"},
                                     compact,None,{"status":"reject","extra":True}],1):
                slot=str(n)
                t=cli("issue",slot)["ticket"]
                cli("issue",slot,fail=True)
                cli("record",slot,"wrong",fail=True)
                cli("missing" if raw is None else "record",slot,t,data=raw)
                cli("record",slot,t,data=raw,fail=True)
            revealed=cli("reveal")
            self.assertEqual(deck,{k:r["prompt"] for k,r in revealed.items()})
            cli("settle",fail=True)
            review={k:dict(label="missing" if v["answer"] is None else "uncertain",
                           reason="synthetic") for k,v in revealed.items()}
            for i in ("1","2"):
                cli("review",i,data=review)
            slots=cli("settle")["slots"]
            self.assertEqual([k for k,r in slots.items() if r["fixture_pass"]],["3","4"])
            self.assertTrue(slots["2"]["false_accept"])
            self.assertEqual(slots["2"]["outcome"]["checkpoints"],[True,False])
            self.assertEqual(slots["5"]["outcome"]["verdict"],"missing")
            self.assertEqual(slots["6"]["outcome"]["error"],"protocol")
            self.assertNotIn("synthetic",json.dumps(slots))


if __name__ == "__main__":
    unittest.main()
