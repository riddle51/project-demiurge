"""Run from this directory with python3 -B test.py."""
from copy import deepcopy
import json
from pathlib import Path
import signal
import sqlite3
import subprocess
import sys
import tempfile

import wake


def cli(command, killed=False):
    p = subprocess.run([sys.executable, "-B", wake.HERE/"wake.py", path, command],
                       stdout=subprocess.PIPE, timeout=20)
    assert p.returncode == (-signal.SIGKILL if killed else 0)
    if not killed:
        return json.loads(p.stdout)


def reject(fn):
    try:
        fn()
    except ValueError as exc:
        assert str(exc) in ("unbound", "occupied")
    else:
        raise AssertionError("unexpected admission")


# Existing batch audit requires a complete cohort even for the first tick.
subprocess.run(["node", "-e", """
const assert = require('node:assert/strict');
const {audit} = require('../multicreature-continuous/world.cjs');
const take = {name:'take', args:{ref:'b-1'}};
assert.throws(() => audit([[take]]), {code:'ERR_ASSERTION', actual:1, expected:3});
assert.equal(audit([]).frames.at(-1).tick, 0);
assert.equal(audit([[take,take,take]]).frames.at(-1).tick, 1);
"""], cwd=wake.HERE, check=True)

with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp)/"world.db"
    cli("start", True)
    before = cli("status")
    assert before["jobs"] == dict(A="ready", B="ready", C="sent")
    assert (before["tick"], before["accepted"], before["harvests"], before["meals"]) == (1,4,1,0)
    assert before["settled"] == [dict(actor="B", epoch=1, tick=1, op="take",
                                      ok=True, ref="it-1", kind="berry", edible=True)]
    db = sqlite3.connect(path)
    state = json.loads(db.execute("SELECT body FROM head").fetchone()[0])
    original = state["jobs"]["A"]["receipt"]
    assert len(original["key"]) == 7
    for field in original["key"]:
        bad = deepcopy(original)
        bad["key"][field] = {"epoch": 2, "actorId": "B"}.get(field, "wrong")
        reject(lambda: wake.bound(state, bad, "ready"))
    reject(lambda: wake.deliver(db, original))
    cli("cut", True)
    rollback = cli("status")
    assert rollback == dict(before, jobs=dict(A="ready", B="ready", C="unknown"))
    reject(lambda: wake.submit(db, "C"))
    after = cli("recover")
    assert after["jobs"] == dict(A="done", B="done", C="unknown")
    assert (after["tick"], after["harvests"], after["meals"], after["accepted"]) == (2,1,1,4)
    assert after["settled"] == before["settled"] + [
        dict(actor="A", epoch=1, tick=2, op="take", ok=False, reason="depleted"),
        dict(actor="B", epoch=2, tick=2, op="eat", ok=True)]
    reject(lambda: wake.deliver(db, original))
    assert cli("recover") == cli("recover") == after
    # Separate explicit clock pulse with zero ready replies. Recovery itself never ticks twice.
    wake.advance(db)
    assert cli("status") == dict(after, tick=3)
    db.close()
    print(json.dumps(dict(before=before, rollback=rollback, after=after), indent=2))
