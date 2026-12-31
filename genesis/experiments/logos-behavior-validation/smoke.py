"""Offline entry-point check with synthetic responses only."""
import contextlib
import io
import os
import secrets
import sys
import tempfile
from unittest import TestCase
from pathlib import Path
from unittest.mock import patch

import run

wire = run.wire
samples = ['def PRIVATE_NAME():\n    self.move("east")', 'self.move("east")',
           'return "PRIVATE_VALUE";', 'self.wait();', 'if False:\n    self.wait()',
           'bad PRIVATE_SYNTAX', 'self.wait()', 'self.wait()', 'self.wait();', 'self.wait();']


def fake(body, stage):
    i = len(sent) + 1
    sent.append(run.s.sha256_bytes(body))
    stage.update(http=200, transport="response")
    req = run.strict(body)
    code = samples[i]
    msg = dict(role="assistant")
    if "tools" in req:
        fn = dict(name="run", arguments=wire(dict(code=code)))
        msg["tool_calls"] = [dict(id="offline", type="function", function=fn)]
    else:
        msg["content"] = chr(96)*3 + "\n" + code + "\n" + chr(96)*3
    u = dict(prompt_tokens=90, completion_tokens=10, total_tokens=100,
             prompt_tokens_details=dict(cached_tokens=0), completion_tokens_details=dict(reasoning_tokens=0))
    return dict(model=req["model"], usage=u, choices=[dict(message=msg, finish_reason="stop")])


def stop(body, stage):
    assert (run.ROOT / expected[0] / "reserved").is_file()
    raise SystemExit(77)


def entry(command):
    sys.argv = ["run.py", command]
    with contextlib.redirect_stdout(io.StringIO()) as out:
        run.main()
    assert "PRIVATE" not in out.getvalue()
    return [run.strict(line) for line in out.getvalue().splitlines()]


if __name__ == "__main__":
    sent = []
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {
        "DASHSCOPE_API_KEY": secrets.token_hex(), "HTTPS_PROXY": "offline", "PATH": os.environ["PATH"]
    }, clear=True), patch.object(run.s, "transport", fake):
        plan = run.build()[0]
        expected = [row["sha256"] for row in plan["schedule"][1:]]
        check = TestCase()
        os.umask(0o077)

        def setup(name):
            run.ROOT = Path(tmp) / name
            run.ROOT.mkdir()
            run.keep(run.ROOT / "plan", run.original(plan))
            first = run.ROOT / plan["schedule"][0]["sha256"]
            first.mkdir()
            run.keep(first / "reserved", dict(time="offline", cap="0.0080384"))
            return first

        first = setup("wrong-reservation")
        with check.assertRaisesRegex(ValueError, "reservation"):
            entry("continue-live")
        run.FIRST_RESERVATION = run.s.sha256_bytes((first / "reserved").read_bytes())
        setup("extra")
        (run.ROOT / expected[-1]).mkdir()
        with check.assertRaisesRegex(ValueError, "already attempted"):
            entry("continue-live")
        setup("settled").joinpath("reply").touch()
        with check.assertRaisesRegex(ValueError, "first slot changed"):
            entry("continue-live")
        bad = Path(tmp) / "tampered"
        bad.write_text("{}")
        with patch.object(run, "MANIFEST", bad), check.assertRaisesRegex(ValueError, "manifest"):
            entry("continue-live")
        assert not sent
        setup("trial")
        rows = entry("continue-live")
        assert rows == entry("status")[1:] and sent == expected
        assert rows[0]["goal"] and rows[2]["explicit_wait"] == 1 and rows[4]["action"] == "parse_error"
        for h, code in zip(sent, samples[1:], strict=True):
            assert (run.ROOT / h / "source").read_bytes() == code.encode()
        assert all(p.stat().st_mode & 0o077 == 0 for p in run.ROOT.rglob("*"))
        with check.assertRaisesRegex(ValueError, "already attempted"):
            entry("continue-live")

        for error in (stop, ConnectionError, PermissionError):
            setup(error.__name__)
            with patch.object(run.s, "transport", side_effect=error) as mock:
                with check.assertRaises(SystemExit if error is stop else error):
                    entry("continue-live")
                with check.assertRaisesRegex(ValueError, "already attempted"):
                    entry("continue-live")
                assert mock.call_count == 1 and entry("status")[1]["incomplete"]
        setup("over")
        sent.clear()

        def excessive(body, stage):
            response = fake(body, stage)
            response["usage"].update(prompt_tokens=32001, total_tokens=32011)
            return response

        with patch.object(run.s, "transport", excessive), check.assertRaisesRegex(ValueError, "usage"):
            entry("continue-live")
        assert sent == expected[:1] and (run.ROOT / sent[0] / "source").is_file()
    print("PASS slots 2-10, parity, privacy, ledger, rejection, exit, disconnect, cap and no restart")
