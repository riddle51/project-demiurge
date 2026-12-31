"""Single-owner deterministic mock schedule. See README.md for provenance."""
import json
import os
from pathlib import Path
import signal
import sqlite3
import subprocess
import sys
from uuid import uuid4

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "multicreature-continuous"))
import offline
from offline import require


def scene(journal, actions=None):
    return json.loads(subprocess.check_output(
        ["node", HERE / "scene.cjs"], env={"PATH": os.environ["PATH"]},
        input=json.dumps(dict(journal=journal, actions=actions)).encode(), timeout=15))


def change(db, update, crash=False):
    with db:
        db.execute("BEGIN IMMEDIATE")
        state = json.loads(db.execute("SELECT body FROM head WHERE id=1").fetchone()[0])
        result = update(state)
        db.execute("UPDATE head SET body=? WHERE id=1", (json.dumps(state),))
        if crash:
            os.kill(os.getpid(), signal.SIGKILL)
    return result


def submit(db, actor):
    def reserve(s):
        previous = s["jobs"].get(actor)
        require(not previous or previous["status"] == "done", "occupied")
        index = "ABC".index(actor)
        views = [frame[index] for frame in s["views"]]
        history = s["history"][actor]
        request = offline.body(actor, views, history)
        epoch = len(history) + 1
        key = dict(incarnationId=s["run"], runGeneration=1, actorId=actor,
                   jobId=str(uuid4()), epoch=epoch, kind="wake_intent",
                   idempotencyKey=f'{s["run"]}/{actor}/{epoch}')
        s["jobs"][actor] = dict(key=key, status="sent")
        return key, request

    key, request = change(db, reserve)
    # Only this reservation's caller accepts. No restart scan or retransmit.
    local = json.loads(json.loads(request)["messages"][-1]["content"].splitlines()[-1])
    if key["epoch"] == 1:
        ref = next(o["ref"] for o in local["nearby"] if o["kind"] == "bush" and o["dist"] == 1)
        reply = offline.fixture(actor, "take", {"ref": ref})
    else:
        reply = offline.fixture(actor, "eat", {"ref": local["self"]["items"][0]["ref"]})
    with db:
        db.execute("INSERT INTO mock VALUES (?)", (json.dumps(key),))
    return dict(key=key, reply=reply)


def bound(s, receipt, status):
    key = receipt["key"]
    actor = key["actorId"]
    job = s["jobs"].get(actor)
    require(job and job["status"] == status and job["key"] == key and type(key["epoch"]) is int
            and type(key["runGeneration"]) is int
            and key["epoch"] == len(s["history"][actor])+1, "unbound")
    return job


def deliver(db, receipt):
    def ready(s):
        job = bound(s, receipt, "sent")
        offline.decode(receipt["reply"])
        job.update(status="ready", receipt=receipt)
    change(db, ready)


def advance(db, crash=False):
    def settle(s):
        actions = {}
        for actor, job in s["jobs"].items():
            if job["status"] != "ready":
                continue
            receipt = job["receipt"]
            require(bound(s, receipt, "ready") is job, "wrong slot")
            actions[actor], history = offline.decode(receipt["reply"])
            s["history"][actor].append(history)
            job.update(status="done")
        frame = scene(s["journal"], actions)
        s["journal"] = frame["journal"]
        s["views"].append(frame["local"])
        for actor, result in frame["results"].items():
            s["settled"].append(dict(actor=actor, epoch=len(s["history"][actor]), **result))
    change(db, settle, crash)


def start(db):
    first = scene([])
    state = dict(run=str(uuid4()), jobs={}, history={a: [] for a in "ABC"},
                 journal=[], views=[first["local"]], settled=[])
    with db:
        db.execute("CREATE TABLE head(id INTEGER PRIMARY KEY, body TEXT)")
        db.execute("CREATE TABLE mock(binding TEXT)")
        db.execute("INSERT INTO head VALUES (1,?)", (json.dumps(state),))
    a, b, _ = [submit(db, actor) for actor in "ABC"]
    deliver(db, b)
    advance(db)
    second = submit(db, "B")
    deliver(db, a)
    deliver(db, second)
    os.kill(os.getpid(), signal.SIGKILL)


def recover(db, crash):
    def quarantine(s):
        for job in s["jobs"].values():
            if job["status"] == "sent":
                job.update(status="unknown")
        return any(j["status"] == "ready" for j in s["jobs"].values())
    if change(db, quarantine):
        advance(db, crash)


def report(db):
    s = json.loads(db.execute("SELECT body FROM head").fetchone()[0])
    frame = scene(s["journal"])
    return dict(tick=len(s["journal"]), harvests=frame["harvests"], meals=frame["meals"],
                accepted=db.execute("SELECT COUNT(*) FROM mock").fetchone()[0],
                jobs={a: j["status"] for a, j in s["jobs"].items()}, settled=s["settled"])


if __name__ == "__main__":
    path, command = sys.argv[1:]
    require(command in ("start", "recover", "cut", "status"), "command")
    if command == "start":
        os.close(os.open(path, os.O_CREAT | os.O_EXCL, 0o600))
    db = sqlite3.connect(Path(path).resolve().as_uri()+"?mode=rw", uri=True)
    db.execute("PRAGMA synchronous=FULL")
    if command == "start":
        start(db)
    elif command != "status":
        recover(db, command == "cut")
    print(json.dumps(report(db)))
    db.close()
