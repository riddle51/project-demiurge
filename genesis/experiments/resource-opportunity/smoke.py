"""Offline only. Run under env -i. All responses, credentials and paths synthetic."""
import json
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

import run as r

assert "DASHSCOPE_API_KEY" not in list(os.environ)
os.environ.update(DASHSCOPE_API_KEY="fake", https_proxy="http://localhost:1234", no_proxy="")
os.umask(0o022)
plan, start = r.verify()


def reject(fn):
    try:
        fn()
    except (ValueError, KeyError, TimeoutError, FileExistsError, StopIteration):
        return
    raise AssertionError("accepted")


def trial(parent, fault=None, at=1):
    root = parent / (fault or "success")
    calls = []

    def send(data, stage):
        n = len(calls)+1
        calls.append(data)
        folder = root / str(n)
        assert r.read(folder / "reserved")["sha256"] == r.digest(data)
        assert (folder / "body.private").read_bytes() == data
        assert r.read(root / "plan") == plan
        req = r.strict(data)
        messages = req.pop("messages")
        assert req == plan["template"]
        actor = ("ABC"*12)[n-1]
        tick = (n-1)%18//3
        arm = plan["schedule"][n-1]["arm"]
        if tick==0:
            assert len(messages)==1
            name, args = "take", {"ref":"b-2" if arm=="V" and actor!="C" else "b-1"}
        else:
            assert messages[0] == r.strict(calls[n-4])["messages"][0]
            assert len(messages)==1+2*tick and messages[1]["tool_calls"][0]["id"] == "fixture-"+actor
            assert messages[2]["tool_call_id"]=="fixture-"+actor
            assert "reasoning_content" not in messages[1]
            assert messages[:-2] == r.strict(calls[n-4])["messages"]
            assert messages[-1]["tool_call_id"]==messages[-2]["tool_calls"][0]["id"]
            assert "PRIVATE_THOUGHT" not in r.wire(messages)
            local = r.strict(messages[-1]["content"])
            assert local == r.read(root/f"{arm}-state{tick}.private")["views"][-1][(n-1)%3]
            last = local["self"]["last"]
            name, args = ("eat", {"ref":last["ref"]}) if last["ok"] and last["op"]=="take" else ("wait", {})
        f = fault if n==at else None
        if f=="timeout":
            stage.update(attempt=True)
            raise TimeoutError
        stage.update(http=502 if f=="http" else 200, attempt=True, response=True)
        reply = r.offline.fixture(actor,name,args,2051 if f=="over" else 300)
        c = reply["choices"][0]
        m = c["message"]
        m["reasoning_content"]="PRIVATE_THOUGHT"
        if f in ("length","over"): c["finish_reason"]="length"
        if f=="prose": c["text"]="PRIVATE_TEXT"
        if f=="tier": reply["usage"].update(prompt_tokens=32001,total_tokens=32301)
        if f=="mixed": m["content"]="PRIVATE_TEXT"
        if f=="extra": m["function_call"]={}
        if f=="many": m["tool_calls"]*=2
        if f=="wrong": m["tool_calls"][0]["function"]["arguments"]='{"ref":3}'
        if f=="duplicate": m["tool_calls"][0]["function"]["arguments"]='{"ref":"a","ref":"b"}'
        if f=="unknown": m["tool_calls"][0]["function"]["arguments"]='{"ref":"PRIVATE_REF"}'
        if f=="refusal": m["refusal"]="PRIVATE_TEXT"
        if f=="usage": del reply["usage"]
        if f=="model": reply["model"]+="-2026-07-15"
        if f=="thinking": reply["usage"]["completion_tokens_details"]["reasoning_tokens"]=257
        if f=="bad": return b"not-json"
        return r.wire(reply).encode()

    def launch():
        r.execute(plan, start, root, send)

    complete = fault in (None,"unknown")
    if complete:
        launch()
    else:
        reject(launch)
    reject(launch)
    assert len(calls)==(36 if complete else at)
    for path in (root,*root.rglob("*")):
        assert path.stat().st_mode & 0o777 == (0o700 if path.is_dir() else 0o600)
    out = r.status(plan, root, "synthetic")
    assert out["locked"] and out["complete"]==complete
    assert out["legal"]==(36 if complete else at-1)
    assert "PRIVATE" not in r.wire(out) and "fixture-" not in r.wire(out)
    if complete:
        assert len(set(calls))==36 and set(out["worlds"])=={"V","H"}
        assert out["worlds"]["H"]["end"]["tick"]==13
        w = out["worlds"]["V"]
        assert w["end"]["tick"]==13 and len(w["rounds"])==6
        if fault is None:
            assert [a["collisions"] for a in w["actors"]]==[[],[0],[0]]
            assert sum(len(a["meals"]) for a in w["actors"])==1
    elif at>18:
        assert "end" in out["worlds"]["V"] and "H" not in out["worlds"]
    elif at>3:
        assert len(out["worlds"]["V"]["rounds"])==(at-1)//3 and "end" not in out["worlds"]["V"]
    else:
        assert not out["worlds"]
    if fault=="over":
        assert out["slots"][at-1]["O"]==2051 and (root/str(at)/"raw.private").exists()
    if fault in ("timeout","bad","usage"):
        assert out["unresolved_slot_caps_CNY"]==str(r.CAP)


with tempfile.TemporaryDirectory() as tmp, patch.object(r.url,"build_opener",side_effect=AssertionError):
    parent = Path(tmp)
    trial(parent)
    for fault in ("over","length","tier","prose","mixed","extra","many","wrong","duplicate","unknown","refusal",
                  "usage","http","timeout","bad","thinking"):
        trial(parent,fault)
    trial(parent,"model",2)
    other = parent/"other"
    other.mkdir(mode=0o700)
    trial(other,"mixed",18)
    trial(other,"timeout",21)
    target = parent/"test"
    for env in ({"https_proxy":""},{"no_proxy":"*"}):
        with patch.dict(os.environ,env):
            reject(lambda:r.preflight(target))
    with patch.dict(os.environ,{"https_proxy":"http://localhost:1234"},clear=True):
        reject(lambda:r.preflight(target))
    for key in ("", " ", "a b", "x\n", "ä"):
        with patch.dict(os.environ,{"DASHSCOPE_API_KEY":key}):
            reject(lambda:r.execute(plan,start,target,None))
    with patch.object(r,"history",return_value={plan["schedule"][2]["sha256"]}):
        reject(lambda:r.execute(plan,start,parent/"old",None))
        assert not (parent/"old"/"1").exists()
    other.chmod(0o777)
    reject(lambda:r.preflight(other/"test"))
    other.chmod(0o700)
    assert not target.exists()
print("20 synthetic trials passed. No network.")

# Exercise CLI dispatch and HTTP construction with an in-memory opener.
import contextlib
import io
import sys


class MockOpener:
    calls = 0

    def open(self, req, timeout):
        self.calls += 1
        assert req.full_url == r.ENDPOINT and timeout == 100
        assert req.get_header("Authorization") == "Bearer fake"
        if "sha256" in plan["schedule"][self.calls-1]:
            assert r.digest(req.data)==plan["schedule"][self.calls-1]["sha256"]
        reply = r.offline.fixture(("ABC"*12)[self.calls-1],"wait",{},2048)
        reply["usage"].update(prompt_tokens=32000,total_tokens=34048)
        stream = io.BytesIO(r.wire(reply).encode())
        stream.code = 200
        return stream


opener = MockOpener()
with tempfile.TemporaryDirectory() as tmp, patch.object(r, "ROOT", Path(tmp)/"mock"), \
        patch.object(r.url, "build_opener", return_value=opener), \
        patch.object(sys, "argv", ["run.py","live-once"]), contextlib.redirect_stdout(io.StringIO()) as out:
    r.main()
    reject(r.main)
    report = json.loads(out.getvalue())
    assert opener.calls==36 and r.D(report["observed_CNY"])==r.TOTAL
    assert all(not a["alive"] for w in report["worlds"].values() for a in w["actors"]) and report["complete"]
    with patch.object(sys, "argv", ["run.py","status"]), contextlib.redirect_stdout(io.StringIO()) as replay:
        r.main()
        assert json.loads(replay.getvalue())==report and opener.calls==36
    (r.ROOT/"H-round6").write_text("{}")
    reject(lambda:r.status(plan,r.ROOT,"synthetic"))
print("Mock CLI reached exactly 36 slot caps and locked.")
