"""Single strong edge, single owner, local fixture service only."""
import json
from pathlib import Path
import sqlite3
import sys
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "passive-wake"))
from passive import edge, fixture, require, tick, wake, wire
from candidate import same


def init(db):
    s = dict(run=str(uuid4()), jobs={}, history={a: [] for a in "ABC"},
             journal=[], views=[wake.scene([])["local"]], settled=[], holds={})
    with db:
        db.execute("CREATE TABLE head(id INTEGER PRIMARY KEY, body TEXT)")
        db.execute("CREATE TABLE mock(binding TEXT, request TEXT, receipt TEXT)")
        db.execute("INSERT INTO head VALUES (1,?)", (json.dumps(s),))


def reserve(s, actor, epoch):
    key = dict(incarnationId=s["run"], runGeneration=1, actorId=actor,
               jobId=str(uuid4()), epoch=epoch, kind="wake_intent",
               idempotencyKey=f'{s["run"]}/{actor}/{epoch}')
    token = key["idempotencyKey"]
    require(token not in s["holds"], "already reserved")
    s["holds"][token] = dict(key=key, mockUnits=1)
    s["jobs"][actor] = dict(status="sent", key=key)
    return key


def submit(db, actor, replace=False):
    def prepare(s):
        old = s["jobs"].get(actor)
        if replace:
            require(old and old["status"] == "unknown" and old.get("superseded")
                    and "pending" in old, "no deliberate interruption")
            require(actor == "A" and old["key"]["epoch"] == 1 and not s["history"][actor]
                    and len(s["journal"]) == 1, "outside fixture")
            prior = old["key"]
            require(same(s["holds"][prior["idempotencyKey"]]["key"], prior), "old hold")
            view = wake.scene(s["journal"])["local"][0]
            require(same(edge(s["views"][0][0], view), old["pending"]), "local edge")
            # Simulator fallback wait is not a cognitive action or tool result.
            view["self"]["last"] = None
            request = json.loads(wake.offline.body(actor, [s["views"][0][0]], []))
            request["messages"].append(dict(role="user", content=wire(
                dict(sensed=[old.pop("pending")], current=view))))
            s["quarantine"] = old
            return reserve(s, actor, 2), wire(request)
        require(not old or (actor == "B" and old["status"] == "done"
                             and old["key"]["epoch"] == 1), "occupied")
        views = [frame["ABC".index(actor)] for frame in s["views"]]
        data = wake.offline.body(actor, views, s["history"][actor])
        return reserve(s, actor, 2 if old else 1), data.decode()

    key, data = wake.change(db, prepare)
    # Only the successful reservation owner can submit. No drain on restart.
    message = json.loads(data)["messages"][-1]["content"]
    local = json.loads(message.splitlines()[-1])
    if replace:
        event, = local["sensed"]
        local = local["current"]
        excluded = event["ref"]
    else:
        excluded = None
    if local["self"]["items"]:
        name, ref = "eat", local["self"]["items"][0]["ref"]
    else:
        name = "take"
        ref = next(o["ref"] for o in local["nearby"] if o["kind"] == "bush"
                   and o["dist"] == 1 and o["takeable"] and o["ref"] != excluded)
    receipt = dict(key=key, reply=fixture(actor+str(key["epoch"]), name, {"ref": ref}))
    with db:
        db.execute("INSERT INTO mock VALUES (?,?,?)", (wire(key), data, wire(receipt)))
    return receipt


def validate(db, s, receipt, status):
    key = receipt["key"]
    job = s["jobs"][key["actorId"]]
    require(job["status"] == status and same(job["key"], key)
            and same(s["holds"][key["idempotencyKey"]]["key"], key), "inactive")
    row = db.execute("SELECT receipt FROM mock WHERE binding=?", (wire(key),)).fetchone()
    require(row and same(receipt, json.loads(row[0])), "mock mismatch")
    return job


def deliver(db, receipt):
    def ready(s):
        job = validate(db, s, receipt, "sent")
        wake.offline.decode(receipt["reply"])
        job.update(status="ready", receipt=receipt)
    wake.change(db, ready)


def recover(db, crash=False):
    def resume(s):
        for job in s["jobs"].values():
            if job["status"] == "sent":
                job["status"] = "unknown"
        job = s["jobs"]["A"]
        if job["status"] != "ready":
            return
        require(validate(db, s, job["receipt"], "ready") is job
                and job["key"]["epoch"] == 2 and not s["history"]["A"], "epoch")
        action, history = wake.offline.decode(job["receipt"]["reply"])
        frame = wake.scene(s["journal"], {"A": action})
        s["journal"] = frame["journal"]
        s["views"].append(frame["local"])
        s["history"]["A"].append(history)
        s["settled"].append(dict(actor="A", epoch=job["key"]["epoch"], **frame["results"]["A"]))
        job["status"] = "done"
    wake.change(db, resume, crash)


if __name__ == "__main__":
    path, phase = sys.argv[1:]
    db = sqlite3.connect(Path(path).resolve().as_uri()+"?mode=rw", uri=True)
    db.execute("PRAGMA synchronous=FULL")
    require(phase in ("cut", "recover"), "phase")
    recover(db, phase == "cut")
    db.close()
