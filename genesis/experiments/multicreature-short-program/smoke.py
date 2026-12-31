"""Offline synthetic CLI harness. No credentials, real transport or real ledger."""
import contextlib
import io
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
import run


class Entry(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(run.os.environ, {"PATH":run.os.environ["PATH"], "DASHSCOPE_API_KEY":"synthetic"}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.calls = []
        self.mode = "ok"
        for obj, name, value in [
            (run, "ROOT", Path(tmp.name)/"ledger"),
            (run.s, "transport", self.fake),
            (run.s.url, "getproxies", lambda: {"https":"http://offline:8888"}),
            (run.s.url, "proxy_bypass", lambda _: False),
        ]:
            mock = patch.object(obj, name, value)
            mock.start()
            self.addCleanup(mock.stop)

    def fake(self, body, stage):
        digest = run.s.sha256_bytes(body)
        self.assertTrue((run.ROOT/digest/"reserved").exists())
        self.assertIn(run.CUE, run.strict(body)["messages"][0]["content"])
        self.calls.append(digest)
        stage.update(transport="possibly_sent")
        if self.mode == "interrupt":
            raise TimeoutError
        stage.update(http=502 if self.mode == "502" else 200, transport="response")
        code = "private_marker = 0\nself.wait()" if self.mode != "bad" else "private_marker ?"
        content = "\x60\x60\x60\n" + code + "\n\x60\x60\x60"
        p = 32001 if self.mode == "large" else 90
        o = 2051 if self.mode == "excess" else 10
        return dict(model=run.s.MODEL, usage=dict(prompt_tokens=p, completion_tokens=o,
                    total_tokens=p+o, prompt_tokens_details=dict(cached_tokens=0),
                    completion_tokens_details=dict(reasoning_tokens=0)),
                    choices=[dict(message=dict(role="assistant", content=content), finish_reason="length" if self.mode in ("length","excess") else "stop")])

    def entry(self, command):
        with patch.object(sys,"argv",["run.py",command]), contextlib.redirect_stdout(io.StringIO()) as out:
            run.main()
        self.assertNotIn("private_marker", out.getvalue())
        return [run.strict(line) for line in out.getvalue().splitlines()]

    def test_success(self):
        self.assertFalse(self.entry("verify")[0]["locked"])
        rows = self.entry("live-once")
        self.assertEqual(len(rows),5)
        self.assertEqual(len(set(self.calls)),3)
        self.assertTrue(self.entry("status")[-1]["complete"])
        self.assertEqual([x["slots"] for x in rows[3:]], [[1,2,3]]*2)
        paired = [run.strict((run.ROOT/("radial-on-"+target+".private")).read_bytes())
                  for target in run.LAYOUTS]
        self.assertEqual(paired[0]["provenance"], paired[1]["provenance"])
        self.assertEqual([r["actor"] for r in paired[0]["provenance"]],list("ABC"))
        for p in run.ROOT.rglob("*"):
            self.assertEqual(stat.S_IMODE(p.stat().st_mode),0o700 if p.is_dir() else 0o600)
        for row in rows:
            if "scores" in row:
                self.assertEqual(len(row["scores"]),3)
                for score in row["scores"].values():
                    self.assertEqual(score["explicitWait"],1)
                    self.assertFalse(score["alive"])
        with self.assertRaises(FileExistsError):
            self.entry("live-once")
        self.assertEqual(len(self.calls),3)

    def stop(self, mode, error):
        self.mode = mode
        with self.assertRaises(error):
            self.entry("live-once")
        self.assertTrue(self.entry("status")[0]["reserved"])
        with self.assertRaises(FileExistsError):
            self.entry("live-once")
        self.assertEqual(len(self.calls),1)

    def test_502(self):
        self.stop("502", ValueError)

    def test_length(self):
        self.stop("length", ValueError)

    def test_excess(self):
        self.stop("excess", ValueError)
        row = self.entry("status")[0]
        self.assertEqual(row["O"],2051)
        self.assertFalse(row["receipt"])
        self.assertFalse(list(run.ROOT.glob("radial-on-*")))

    def test_config(self):
        self.assertTrue(self.entry("preflight")[0]["configured"])
        for key in ("", "bad key"):
            with patch.dict(run.os.environ, {"DASHSCOPE_API_KEY":key}), self.assertRaises(ValueError):
                self.entry("live-once")
        with patch.object(run.s.url, "getproxies", lambda: {}), self.assertRaises(ValueError):
            self.entry("live-once")
        with patch.object(run.s.url, "proxy_bypass", lambda _:True), self.assertRaises(ValueError):
            self.entry("live-once")
        self.assertFalse(run.ROOT.exists())
        self.assertFalse(self.calls)

    def test_tamper(self):
        bad = run.ROOT.parent / "altered"
        bad.write_text("{}")
        with patch.object(run, "MANIFEST", bad), self.assertRaises(ValueError):
            self.entry("live-once")
        self.assertFalse(self.calls)
        self.assertFalse(run.ROOT.exists())

    def test_interrupt(self):
        self.stop("interrupt", TimeoutError)

    def test_parse(self):
        self.stop("bad", ValueError)

    def test_budget(self):
        self.stop("large", ValueError)


if __name__ == "__main__":
    unittest.main()
