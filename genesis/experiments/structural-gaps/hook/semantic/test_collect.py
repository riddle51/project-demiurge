"""Synthetic end-to-end controls only. No provider, keys or real responses."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


class Test(unittest.TestCase):
    def test_cli(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)/"private"

            def cli(*args, data="", fail=False):
                result = subprocess.run([sys.executable, "-B", "collect.py", str(root), *args],
                    cwd=Path(__file__).resolve().parent, capture_output=True, input=data.encode())
                self.assertEqual(result.returncode == 0, not fail, result.stderr)
                if not fail:
                    return json.loads(result.stdout)

            cli("init")
            cli("init",fail=True)
            self.assertEqual(root.stat().st_mode & 0o777, 0o700)
            deck = cli("deck")
            self.assertEqual(set(deck), set("ABCDEF"))
            self.assertEqual(len(set(deck.values())), 6)
            cli("reveal",fail=True)
            cli("review","1",data="{}",fail=True)
            predicts = {k:dict(label="reject",reason="synthetic") for k in deck}
            for i in ("1","2"):
                cli("predict",i,data=json.dumps(predicts))
            cli("predict","1",data=json.dumps(predicts),fail=True)
            cli("reveal",fail=True)
            accept='{"status":"accept","artifact":{"build":["bind","shaft","tie"],"use":["reap","bush"]}}'
            replies=[accept,'{"status":"clarify"}',accept,'not JSON',None,'{"status":"reject"}']
            for n,raw in enumerate(replies,1):
                slot=str(n)
                ticket=cli("issue",slot)["ticket"]
                cli("issue",slot,fail=True)
                self.assertEqual(cli("status")[slot]["pending"],ticket)
                cli("record",slot,"wrong",data="wrong",fail=True)
                cli("missing" if raw is None else "record",slot,ticket,data=raw or "")
                cli("record",slot,ticket,data="changed",fail=True)
                self.assertEqual((root/("answer"+slot)).stat().st_mode & 0o777,0o600)
            saved=(root/"answer1").read_bytes()
            (root/"answer1").write_bytes(saved.replace(b"accept",b"reject"))
            cli("reveal",fail=True)
            (root/"answer1").write_bytes(saved)
            revealed=cli("reveal")
            self.assertEqual(revealed,cli("reveal"))
            self.assertEqual({k:v["prompt"] for k,v in revealed.items()},deck)
            cli("settle",fail=True)
            reviews={k:dict(label="missing" if r["answer"] is None else "uncertain",
                            reason="synthetic") for k,r in revealed.items()}
            for i in ("1","2"):
                cli("review",i,data=json.dumps(reviews))
            result=cli("settle")
            self.assertEqual(result, cli("settle"))
            slots=result["slots"]
            self.assertTrue(slots["3"]["false_binding"])
            self.assertEqual(slots["4"]["outcome"]["verdict"],"invalid_reply")
            self.assertEqual(slots["5"]["outcome"]["verdict"],"missing")
            self.assertEqual([k for k,v in slots.items() if v["fixture_pass"]],["1","2","6"])
            self.assertNotIn("synthetic",json.dumps(result))
            self.assertNotIn("not JSON",json.dumps(result))


if __name__ == "__main__":
    unittest.main()
