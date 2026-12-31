import json
from pathlib import Path
import signal
import sqlite3
import subprocess
import sys
import tempfile

from replacement import deliver, init, submit, tick, wake


def reject(fn):
    try:
        fn()
    except ValueError as e:
        assert str(e) in ("inactive", "mock mismatch", "occupied", "no deliberate interruption")
        return
    raise AssertionError("accepted")


def run(path):
    def restart(phase="recover"):
        result = subprocess.run([sys.executable, "-B", Path(__file__).with_name("replacement.py"),
                                 path, phase], timeout=20)
        assert result.returncode == (-signal.SIGKILL if phase == "cut" else 0)

    db = sqlite3.connect(path)
    init(db)

    def state():
        return json.loads(db.execute("SELECT body FROM head").fetchone()[0])

    a, b, c = [submit(db, actor) for actor in "ABC"]
    original = state()["holds"]
    deliver(db, b)
    tick(db, 3, 1, 3)
    restart()
    reject(lambda: submit(db, "C", True))
    reject(lambda: submit(db, "C"))
    reject(lambda: deliver(db, c))
    second = submit(db, "A", True)
    assert second["key"]["jobId"] != a["key"]["jobId"]
    reject(lambda: submit(db, "A", True))
    reject(lambda: deliver(db, a))
    reject(lambda: deliver(db, dict(key=second["key"], reply=a["reply"])))
    reject(lambda: deliver(db, dict(key=a["key"], reply=second["reply"])))
    deliver(db, submit(db, "B"))
    tick(db, 3, 1, 3)
    assert [r["op"] for r in state()["settled"]] == ["take", "eat"]
    deliver(db, second)
    reject(lambda: deliver(db, second))
    before = state()
    db.close()
    restart("cut")
    db = sqlite3.connect(path)
    assert state() == before
    restart()
    final = state()
    restart()
    restart()
    reject(lambda: deliver(db, a))
    reject(lambda: deliver(db, second))
    reject(lambda: submit(db, "A", True))
    assert state() == final
    assert final["quarantine"] == dict(status="unknown", key=a["key"], superseded=True)
    assert final["jobs"]["C"] == dict(status="unknown", key=c["key"])
    assert len(final["holds"]) == 5 and all(final["holds"][k] == v for k,v in original.items())
    assert [(r["actor"], r["epoch"], r["tick"], r["ok"]) for r in final["settled"]] == [
        ("B",1,1,True), ("B",2,2,True), ("A",2,3,True)]
    assert len(final["history"]["A"]) == 1
    rows = [(json.loads(k), json.loads(d)["messages"]) for k,d in db.execute(
        "SELECT binding,request FROM mock ORDER BY rowid")]
    assert [k["actorId"] for k,_ in rows] == list("ABCAB")
    assert len({k["jobId"] for k,_ in rows}) == 5
    local = wake.scene(final["journal"][:1])["local"][0]
    local["self"]["last"] = None
    messages = rows[3][1]
    assert messages[:-1] == rows[0][1] and messages[-1]["role"] == "user"
    assert json.loads(messages[-1]["content"]) == dict(current=local,
        sensed=[dict(tick=1, ref="b-1", count=0)])
    assert sum('"sensed"' in m["content"] for _,ms in rows for m in ms if m["content"]) == 1
    print(wake.report(db))
    db.close()


with tempfile.TemporaryDirectory() as tmp:
    run(Path(tmp)/"offline.db")
