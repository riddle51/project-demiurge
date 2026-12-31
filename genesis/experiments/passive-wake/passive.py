"""Awake-only fixture. See README.md for provenance and ordering."""
import json
from pathlib import Path
import sys
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sparse-wake"))
from candidate import fixture, require, sparse_request, wake, wire


def edge(before, after):
    """Only A's already projected east bush count, no actor or cause."""
    require(after["tick"] == before["tick"] + 1, "boundary")
    def east(view):
        return {o["ref"]: o["count"] for o in view["nearby"]
                if o["kind"] == "bush" and (o["dx"], o["dz"]) == (1, 0)}
    prior, current = east(before), east(after)
    for ref, count in current.items():
        if ref in prior and prior[ref] != count:
            return dict(tick=after["tick"], ref=ref, count=count)


def tick(db, strength, sense, interrupt):
    require(sense < interrupt, "threshold order")

    def settle(s):
        # Same ready cohort and kernel as wake.advance. The sensing transition
        # shares the world commit so there is no window for a stale settlement.
        actions = {}
        for actor, job in s["jobs"].items():
            if job["status"] != "ready":
                continue
            receipt = job["receipt"]
            require(wake.bound(s, receipt, "ready") is job, "wrong slot")
            actions[actor], history = wake.offline.decode(receipt["reply"])
            s["history"][actor].append(history)
            job["status"] = "done"
        frame = wake.scene(s["journal"], actions)
        previous = s["views"][-1][0]
        s["journal"] = frame["journal"]
        s["views"].append(frame["local"])
        for actor, result in frame["results"].items():
            s["settled"].append(dict(actor=actor, epoch=len(s["history"][actor]), **result))

        event = edge(previous, frame["local"][0])
        if not event or strength < sense:
            return
        job = s["jobs"]["A"]
        # Exactly one falling edge is possible here (fixed bush, no regrowth).
        require("pending" not in job, "unexpected second edge")
        job["pending"] = event
        if strength >= interrupt and job["status"] == "sent":
            # End cognitive eligibility. Preserve the uncertain provider identity.
            job.update(status="unknown", superseded=True)

    wake.change(db, settle)


def next_mock(db):
    """Only the ordinary A1 -> A2 continuation. No fallback for unknown jobs."""
    def reserve(s):
        prior = s["jobs"]["A"]
        require(prior["status"] == "done" and prior["key"]["epoch"] == 1, "ineligible")
        accepted, = [key for (row,) in db.execute("SELECT binding FROM mock")
                     if (key := json.loads(row))["actorId"] == "A"]
        request = json.loads(sparse_request(s, accepted))
        event = prior.pop("pending", None)
        if event:
            request["messages"].append(dict(role="user", content=wire({"sensed": [event]})))
        data = wire(request).encode()
        require(len(data) <= 24000, "size")
        key = dict(accepted, epoch=2, jobId=str(uuid4()), idempotencyKey=s["run"]+"/A/2")
        s["jobs"]["A"] = dict(key=key, previous=accepted, originTick=len(s["journal"]),
                              status="sent")
        return data, key

    data, key = wake.change(db, reserve)
    messages = json.loads(data)["messages"]
    local = json.loads(messages[2]["content"])
    sensed = json.loads(messages[3]["content"])["sensed"] if len(messages) == 4 else []
    ref = next(o["ref"] for o in local["nearby"]
               if o["kind"] == "bush" and o["dist"] == 1 and o["takeable"])
    with db:
        db.execute("INSERT INTO mock VALUES (?)", (json.dumps(key),))
    return sensed, dict(key=key, reply=fixture("A-2", "take", {"ref": ref}))
