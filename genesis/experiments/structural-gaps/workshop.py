"""Offline LOGOS -> G21 vertical slice. Original project work, provenance in SLICE.md."""
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "g21"))
from materials import Denied, Link, ROLES, World, need, wire
from study import CASES, PAPER, RULES
from test_g21 import mock

DEMO = (HERE / "demo.logos").read_text(encoding="utf-8")


def frozen_reply(prompt):
    """Only six known G21 requests. No inference, remote calls or default acceptance."""
    for index, (stock, process, goal) in enumerate(CASES):
        expected = dict(inputs={r: p.public() for r, p in zip(ROLES, stock, strict=True)},
                        build=process, put=goal, take="Return an item from storage.")
        if prompt == RULES + "\n" + wire(expected):
            return [mock(), mock("RL", "blue"), {"status": "clarify"},
                    mock("RL", "red"), {"status": "reject"}, mock("RL")][index]
    return {"status": "clarify"}


class Workshop:
    """One actor, one G21 ledger. Refs are names in this session, never grants."""
    def __init__(self, stock=PAPER, compiler=frozen_reply):
        self.w = World()
        self.actor = "a"
        self.ids = self.w.supply(self.actor, stock)
        self.link = Link(self.w)
        self.compiler = compiler
        self.requests = 0
        self.refs = {f"m{i}": key for i, key in enumerate(self.ids)}
        self.refs.update({f"i{i}": key for i, key in enumerate(self.w.marks)})

    def view(self):
        w, a = self.w, self.actor
        materials, items, tools = [], [], []
        for ref, key in self.refs.items():
            if w.loc[key] != a:
                continue
            if key in w.instances:
                tools.append(dict(ref=ref, methods=["put", "take"]))
            elif key in w.stock:
                materials.append(dict(ref=ref, **w.stock[key].public()))
            elif (a, key) in w.read:
                items.append(dict(ref=ref, mark=w.marks[key]))
        return dict(workshop=dict(ref="bench", methods=["make"]), materials=materials,
                    items=items, tools=tools)

    def make(self, goal, process, sheet, x, y):
        need(all(s.strip() and len(s.encode("utf-8")) <= 512 for s in (goal, process)))
        w, a = self.w, self.actor
        ids = tuple(self.refs.get(r) for r in (sheet, x, y))
        ticket = str(self.requests + 1)
        stock = w.declare(a, ids)
        self.link.start(ticket, a, ids)
        # The prompt contains role-bound public stock, never the resolution table.
        payload = dict(inputs={r: p.public() for r, p in zip(ROLES, stock, strict=True)},
                       build=process, put=goal, take="Return an item from storage.")
        self.requests += 1
        reply = self.compiler(RULES + "\n" + wire(payload))
        definition = self.link.finish(ticket, reply)
        if definition is None:
            return dict(ok=False, status=reply["status"])
        w.construct(a, ids, definition, ticket)
        while ticket in w.jobs:
            w.advance()
        need(w.instances.get(ids[0]) == definition)
        return dict(ok=True, status="built", tool=dict(ref=sheet, methods=["put", "take"]))

    def settle(self, intent):
        try:
            need(intent.get("op") == "invoke")
            carrier, name, args = intent["carrier"], intent["method"], intent["args"]
            need(type(carrier) is str and type(args) is list and all(type(x) is str for x in args))
            if carrier == "bench":
                need(name == "make" and len(args) == 5)
                return self.make(*args)
            need(name in ("put", "take") and len(args) == 1)
            sheet, item = self.refs.get(carrier), self.refs.get(args[0])
            need(sheet in self.w.instances and item in self.w.marks)
            status = self.w.call(self.actor, sheet, name, item)
            return dict(ok=status == "committed", status=status)
        except Denied:
            return dict(ok=False, status="unavailable")

    def run(self, source=DEMO, before=None):
        # Trusted fixture driver only. The optional intervention runs AFTER a VM yield.
        with subprocess.Popen(["node", str(HERE / "workshop.cjs")], text=True,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
            packet = dict(source=source)
            try:
                while True:
                    child.stdin.write(wire(dict(packet, view=self.view())) + "\n")
                    child.stdin.flush()
                    step = json.loads(child.stdout.readline())
                    if step["status"] == "return":
                        return step["result"]
                    if step["status"] != "awaiting_settlement":
                        raise RuntimeError(step["error"] or step["status"])
                    intent = step["intent"]
                    if before:
                        before(intent)
                    packet = dict(receipt=self.settle(intent))
            finally:
                child.stdin.close()


if __name__ == "__main__":
    demo = Workshop()
    print(wire(dict(receipts=demo.run(), ticks=demo.w.t, energy=demo.w.energy["a"],
                    instances=len(demo.w.instances), compiler_fixtures=demo.requests)))
