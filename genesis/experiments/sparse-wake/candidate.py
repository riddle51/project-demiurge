"""Offline A1 -> A2 only. Provenance and trust boundary in README.md."""
import json
from pathlib import Path
import sys
from uuid import uuid4

BASE = Path(__file__).resolve().parents[1] / "multicreature-durable-wake"
sys.path.insert(0, str(BASE))
import wake
from offline import body, decode, fixture, require, wire


def same(left, right):
    # Unlike Python equality, reject bools and floats in integer fields.
    def canonical(value):
        return json.dumps(value, sort_keys=True, allow_nan=False)
    return canonical(left) == canonical(right)


def sparse_request(s, accepted):
    job = s["jobs"]["A"]
    require(job["status"] == "done" and same(job["key"], accepted)
            and same(job["receipt"]["key"], accepted), "binding")
    require(accepted["actorId"] == "A" and accepted["incarnationId"] == s["run"]
            and accepted["epoch"] == 1, "origin")
    action, assistant = decode(job["receipt"]["reply"])
    require(same(s["history"]["A"], [assistant]), "original call")
    call, = assistant["tool_calls"]
    result, = [r for r in s["settled"] if r["actor"] == "A"]
    # In this fixture A1 was issued at scene creation. A2 follows immediately
    # after settlement. Do not infer an arbitrary origin from an epoch.
    origin, current = s["views"][0][0], s["views"][-1][0]
    tick = result["tick"]
    require(type(tick) is int and origin["tick"] == 0 < tick == len(s["journal"])
            and len(s["views"]) == tick+1, "chronology")
    require(same(result, dict(actor="A", epoch=1, **current["self"]["last"]))
            and current["tick"] == tick and result["op"] == action["name"], "receipt")
    require(action["name"] == "take" and same(s["journal"][-1]["intents"]["A"],
            dict(op="harvest", bushRef=action["args"]["ref"])), "target")
    require(same(origin, wake.scene([])["local"][0])
            and same(current, wake.scene(s["journal"])["local"][0]), "local replay")
    request = json.loads(body("A", [origin], []))
    request["messages"] += [assistant, dict(role="tool", tool_call_id=call["id"],
                                           content=wire(current))]
    data = wire(request).encode()
    require(len(data) <= 24000, "size")
    return data


def submit_second(db):
    def reserve(s):
        accepted, = [json.loads(row[0]) for row in db.execute("SELECT binding FROM mock")
                     if json.loads(row[0])["actorId"] == "A"]
        data = sparse_request(s, accepted)
        key = dict(accepted, epoch=2, jobId=str(uuid4()), idempotencyKey=s["run"]+"/A/2")
        # Keep A1's binding across the existing single-slot replacement.
        s["jobs"]["A"] = dict(status="sent", key=key, previous=accepted,
                              originTick=len(s["journal"]))
        return data, key

    data, key = wake.change(db, reserve)
    local = json.loads(json.loads(data)["messages"][-1]["content"])
    ref = next(o["ref"] for o in local["nearby"]
               if o["kind"] == "bush" and o["dist"] == 1 and o["takeable"])
    reply = fixture("A-2", "take", {"ref": ref})
    receipt = dict(key=key, reply=reply)
    with db:
        db.execute("INSERT INTO mock VALUES (?)", (json.dumps(key),))
        # Independent fixture oracle, never included in the model payload.
        db.execute("CREATE TABLE a2_mock(receipt TEXT)")
        db.execute("INSERT INTO a2_mock VALUES (?)", (json.dumps(receipt),))
    return data, receipt


def deliver_second(db, receipt):
    def ready(s):
        job = wake.bound(s, receipt, "sent")
        require(job is s["jobs"]["A"] and same(job["key"], receipt["key"])
                and job["originTick"] == len(s["journal"]), "A2 binding")
        action, assistant = decode(receipt["reply"])
        call, = assistant["tool_calls"]
        require(action["name"] == "take" and all(call["id"] != m["tool_calls"][0]["id"]
                for m in s["history"]["A"]), "duplicate or wrong action")
        expected, = db.execute("SELECT receipt FROM a2_mock").fetchone()
        require(same(receipt, json.loads(expected)), "mispaired fixture")
        job.update(status="ready", receipt=receipt)
    wake.change(db, ready)
