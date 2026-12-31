"""One committed local edge, varied fixture strengths and ordering."""
import json
import sqlite3
from uuid import uuid4

from passive import next_mock, tick, wake


def reject(fn):
    try:
        fn()
    except ValueError as e:
        assert str(e) in ("occupied", "unbound", "ineligible")
        return
    raise AssertionError("unexpected admission")


def trial(strength, first="B"):
    db = sqlite3.connect(":memory:")
    db.executescript("CREATE TABLE head(id INTEGER PRIMARY KEY, body TEXT); CREATE TABLE mock(binding TEXT);")
    initial = dict(run=str(uuid4()), jobs={}, history={a: [] for a in "ABC"},
                   journal=[], views=[wake.scene([])["local"]], settled=[])
    with db:
        db.execute("INSERT INTO head VALUES (1,?)", (json.dumps(initial),))

    def state():
        return json.loads(db.execute("SELECT body FROM head").fetchone()[0])

    def pulse():
        tick(db, strength, sense=1, interrupt=3)

    a, b, _ = [wake.submit(db, actor) for actor in "ABC"]
    wake.deliver(db, a if first == "A" else b)
    pulse()
    one = state()
    assert one["settled"][0]["actor"] == first and one["settled"][0]["ok"]
    job = one["jobs"]["A"]
    event = dict(tick=1, ref="b-1", count=0)
    assert job.get("pending") == (event if strength >= 1 else None)
    if first == "A":
        assert job["status"] == "done" and "superseded" not in job
        wake.deliver(db, b)
        pulse()
        assert state()["settled"][0] == one["settled"][0]
        assert state()["settled"][1]["reason"] == "depleted"
    else:
        wake.deliver(db, wake.submit(db, "B"))
        if strength >= 3:
            assert job["status"] == "unknown" and job["superseded"]
            assert job["key"] == a["key"]
            reject(lambda: wake.deliver(db, a))
            reject(lambda: wake.submit(db, "A"))
            reject(lambda: next_mock(db))
        else:
            assert job["status"] == "sent"
            wake.deliver(db, a)
        pulse()
        assert state()["settled"][-1]["op"] == "eat" and state()["settled"][-1]["ok"]
        if strength >= 3:
            assert state()["jobs"]["A"] == job and not state()["history"]["A"]
            assert [r["actor"] for r in state()["settled"]] == ["B", "B"]
        else:
            assert state()["settled"][1]["reason"] == "depleted"
            sensed, reply = next_mock(db)
            assert sensed == ([event] if strength >= 1 else [])
            reject(lambda: next_mock(db))
            wake.deliver(db, reply)
            pulse()
            assert "pending" not in state()["jobs"]["A"]
            assert state()["settled"][-1]["actor"] == "A" and state()["settled"][-1]["ok"]
            reject(lambda: next_mock(db))

    wake.recover(db, False)
    wake.recover(db, False)
    assert state()["jobs"]["C"]["status"] == "unknown"
    reject(lambda: wake.submit(db, "C"))
    actors = [json.loads(row[0])["actorId"] for row in db.execute("SELECT binding FROM mock ORDER BY rowid")]
    assert "".join(actors) == ("ABC" if first == "A" else "ABCB" if strength >= 3 else "ABCBA")
    report = wake.report(db)
    print(first, strength, report["tick"], report["jobs"], report["harvests"], report["meals"])
    db.close()


for strength in (0, 1, 2, 3):
    trial(strength)
trial(3, first="A")
