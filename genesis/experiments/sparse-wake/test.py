"""Exercise the published crash entry and one additional mock Wake."""
from copy import deepcopy
import json
from pathlib import Path
import signal
import sqlite3
import subprocess
import sys
import tempfile

from candidate import BASE, body, deliver_second, sparse_request, submit_second, wake


def reject(fn):
    try:
        fn()
    except (ValueError, KeyError, TypeError):
        return
    raise AssertionError("accepted invalid history or reply")


def run(path):
    def cli(command):
        p = subprocess.run([sys.executable, "-B", BASE/"wake.py", path, command],
                           capture_output=True, timeout=20)
        assert p.returncode == (-signal.SIGKILL if command == "start" else 0), p.stderr

    cli("start")
    cli("recover")
    db = sqlite3.connect(path)

    def state():
        return json.loads(db.execute("SELECT body FROM head").fetchone()[0])

    s = state()
    first, latest = s["views"][0][0], s["views"][2][0]
    original = s["jobs"]["A"]["receipt"]
    reject(lambda: body("A", [first, latest], s["history"]["A"]))
    for mutate in (
        lambda a: a["settled"].append(a["settled"][1]),
        lambda a: a["settled"][1].update(tick=0),
        lambda a: a["settled"][1].update(tick=1),
        lambda a: a["settled"][1].update(tick=3),
        lambda a: a["settled"][1].update(tick=2.0),
        lambda a: a["settled"][1].update(epoch=2),
        lambda a: a["history"]["A"][0]["tool_calls"][0].update(id="fixture-B"),
        lambda a: a["jobs"]["A"]["receipt"].update(key=a["jobs"]["B"]["key"]),
        lambda a: a["views"][-1][0].update(hidden="global"),
        lambda a: a["journal"][-1]["intents"]["A"].update(bushRef="b-2"),
    ):
        bad = deepcopy(s)
        mutate(bad)
        reject(lambda: sparse_request(bad, original["key"]))

    data, second = submit_second(db)
    initial = body("A", [first], [])
    messages = json.loads(data)["messages"]
    assert messages == [*json.loads(initial)["messages"], *s["history"]["A"],
                        dict(role="tool", tool_call_id="fixture-A", content=wake.offline.wire(latest))]
    assert latest["self"]["last"]["reason"] == "depleted"
    reject(lambda: deliver_second(db, original))
    for field, value in (("id", "fixture-A"), ("id", "fixture-B"), ("function", {})):
        bad = deepcopy(second)
        bad["reply"]["choices"][0]["message"]["tool_calls"][0][field] = value
        reject(lambda: deliver_second(db, bad))
    deliver_second(db, second)
    reject(lambda: deliver_second(db, second))
    wake.advance(db)
    cli("recover")
    final = state()
    assert final["jobs"]["C"] == s["jobs"]["C"] and final["jobs"]["C"]["status"] == "unknown"
    assert [json.loads(row[0])["actorId"] for row in db.execute(
        "SELECT binding FROM mock ORDER BY rowid")] == list("ABCBA")
    assert final["settled"] == s["settled"] + [
        dict(actor="A", epoch=2, tick=3, op="take", ok=True, ref="it-1", kind="berry", edible=True)]
    assert [m["tool_calls"][0]["id"] for m in final["history"]["A"]] == ["fixture-A", "fixture-A-2"]
    print("A1 bytes", len(initial), "A2 bytes", len(data), "ticks 0 -> 2 -> 3, C unknown")
    db.close()


with tempfile.TemporaryDirectory() as tmp:
    run(Path(tmp)/"offline.db")
