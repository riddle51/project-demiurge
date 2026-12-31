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
        self.calls = []
        self.mode = "ok"
        for obj, name, value in [
            (run, "ROOT", Path(tmp.name)/"ledger"),
            (run.s, "transport", self.fake),
            (run.s.url, "getproxies", lambda: {"https":"offline"}),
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
        stage.update(http=200, transport="response")
        code = "private_marker = 0\nself.wait()" if self.mode != "bad" else "private_marker ?"
        content = "\x60\x60\x60\n" + code + "\n\x60\x60\x60"
        p = 32001 if self.mode == "large" else 90
        return dict(model=run.s.MODEL, usage=dict(prompt_tokens=p, completion_tokens=10,
                    total_tokens=p+10, prompt_tokens_details=dict(cached_tokens=0),
                    completion_tokens_details=dict(reasoning_tokens=0)),
                    choices=[dict(message=dict(role="assistant", content=content), finish_reason="stop")])

    def entry(self, command):
        with patch.object(sys,"argv",["run.py",command]), contextlib.redirect_stdout(io.StringIO()) as out:
            run.main()
        self.assertNotIn("private_marker", out.getvalue())
        return [run.strict(line) for line in out.getvalue().splitlines()]

    def test_success(self):
        self.assertFalse(self.entry("verify")[0]["locked"])
        rows = self.entry("live-once")
        self.assertEqual(len(rows),10)
        self.assertEqual(len(set(self.calls)),6)
        self.assertTrue(self.entry("status")[-1]["complete"])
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
        self.assertEqual(len(self.calls),6)

    def stop(self, mode, error):
        self.mode = mode
        with self.assertRaises(error):
            self.entry("live-once")
        self.assertTrue(self.entry("status")[0]["reserved"])
        with self.assertRaises(FileExistsError):
            self.entry("live-once")
        self.assertEqual(len(self.calls),1)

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
