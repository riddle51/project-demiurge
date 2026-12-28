"""Offline LOGOS linking probe. Original design and references in README.md.
The trusted host owns World, Linker and the registry. Only text and data cross
the guest boundary. Never execute Python source or hydrate executable objects.
"""
import ast
import hashlib
import json
from pathlib import Path
from secrets import token_hex

VERSION = "label/1"
PARAMS = ("signal", "a", "b", "ink")
KINDS = ("sensor", "tag", "tag", "ink")
HEADER = "def label(a, b, ink):\n"
ENTRY = "def main(signal, a, b, ink):\n    if signal.lit:\n        label(a, b, ink)\n"
AB = "Mark a with ink, then mark b with ink."
BA = "Mark b with ink, then mark a with ink."
VAGUE = "Mark both with ink in the required order."


class Denied(ValueError):
    pass


def check(ok, code="unavailable"):
    if not ok:
        raise Denied(code)


def encode(x):
    return json.dumps(x, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(x):
    return hashlib.sha256(encode(x).encode()).hexdigest()


def source(text):
    return HEADER + "    " + repr(text) + "\n\n" + ENTRY


def parse(src):
    check(type(src) is str and 0 < len(src.encode()) <= 1024, "source")
    try:
        nodes = ast.parse(src).body
    except (SyntaxError, ValueError, RecursionError):
        raise Denied("syntax") from None
    check(len(nodes) in (1, 2), "module")
    main = nodes[-1]
    # Tiny closed grammar. Match the guard and call completely, including arguments.
    guards = {ast.dump(ast.parse(ENTRY).body[0]): True,
              ast.dump(ast.parse(ENTRY.replace("if signal", "if not signal")).body[0]): False}
    guard = guards.get(ast.dump(main))
    check(guard is not None, "entry")
    if len(nodes) == 1:
        return guard, "import", None
    fn = nodes[0]
    check(isinstance(fn, ast.FunctionDef), "definition")
    shape = ast.parse(HEADER + "    pass").body[0]
    shape.body = fn.body
    check(ast.dump(shape) == ast.dump(fn), "signature")
    stmt = fn.body[0]
    if len(fn.body) == 1 and isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant):
        text = stmt.value.value
        check(type(text) is str and text.strip() and len(text.encode()) <= 300, "description")
        return guard, "semantic", text
    known = {ast.dump(ast.parse(f"{k}.mark(ink)").body[0]): k for k in ("a", "b")}
    targets = [known.get(ast.dump(line)) for line in fn.body]
    check(len(targets) == 2 and set(targets) == {"a", "b"}, "unknown_call")
    return guard, "direct", [["mark", k, "ink"] for k in targets]


def verify(body):
    # Each formal tag exactly once. No constants, extra operands or ambient names.
    check(type(body) is list and len(body) == 2, "arity")
    for step in body:
        check(type(step) is list and len(step) == 3 and all(type(x) is str for x in step), "shape")
        check(step[0] == "mark" and step[1] in ("a", "b") and step[2] == "ink", "effect")
    check(body[0][1] != body[1][1], "duplicate")
    return tuple(tuple(step) for step in body)


def artifact(src, body):
    guard, mode, value = parse(src)
    steps = verify(body)
    check(mode != "import" and (mode != "direct" or steps == verify(value)), "mismatch")
    ref = "recipe-" + digest([VERSION, steps])
    return dict(version=VERSION, source=src, guard=guard, program=body, ref=ref)


class World:
    def __init__(self):
        self.tick = 0
        self.things = {}
        self.read = set()
        self.write = set()
        self.energy = {}
        self.positions = {}
        self.trace = []
        self.running = {}
        self.seen = set()

    def station(self, actor, site, lit=True):
        check(actor not in self.energy)
        self.energy[actor] = 4
        self.positions[actor] = site
        ids = tuple(actor + "." + key for key in PARAMS)
        for ident, kind, state in zip(ids, KINDS, (lit, False, False, 2)):
            self.things[ident] = dict(kind=kind, site=site, state=state, generation=1)
        self.read.add((actor, ids[0]))
        self.write.update((actor, i) for i in ids[1:])
        return site, ids

    def authorize(self, actor, binding, remaining=("a", "b"), stamp=None):
        site, ids = binding
        check(self.positions.get(actor) == site)
        check(type(ids) is tuple and len(ids) == 4 and len(set(ids)) == 4)
        check((actor, ids[0]) in self.read and all((actor,i) in self.write for i in ids[1:]))
        check(all(i in self.things for i in ids))
        rows = [self.things[i] for i in ids]
        check(all(r["site"] == site and r["kind"] == k for r,k in zip(rows,KINDS)))
        version = tuple(r["generation"] for r in rows)
        check(stamp is None or version == stamp)
        check(self.energy[actor] >= len(remaining) and rows[3]["state"] >= len(remaining))
        return version

    def launch(self, nonce, actor, binding, stamp, guard, steps, ref):
        check(nonce not in self.running and nonce not in self.seen, "duplicate")
        self.authorize(actor, binding, stamp=stamp)
        self.seen.add(nonce)
        self.running[nonce] = (actor, binding, stamp, guard, steps, ref, 0)

    def advance(self):
        # Read the start-of-tick state. Each process can emit at most one effect.
        plans = []
        for key,(who,binding,stamp,guard,steps,ref,pc) in list(self.running.items()):
            try:
                self.authorize(who, binding, [op[1] for op in steps[pc:]], stamp)
            except Denied:
                plans.append((key, "unavailable"))
                continue
            if pc == 0 and self.things[binding[1][0]]["state"] != guard:
                plans.append((key, "skipped"))
                continue
            plans.append((key, "ready"))
        start = self.tick % max(1,len(plans))
        self.tick += 1
        claimed = set()
        for key,state in plans[start:] + plans[:start]:
            who,binding,stamp,guard,steps,ref,pc = self.running.pop(key)
            row = dict(tick=self.tick,actor=who,nonce=key,pc=pc,ref=ref)
            if state == "ready":
                try:
                    self.authorize(who,binding,[op[1] for op in steps[pc:]],stamp)
                    op,target,material = steps[pc]
                    env = dict(zip(PARAMS,binding[1]))
                    tag,ink = env[target],env[material]
                    ports = {tag,ink,("energy",who)}
                    check(not claimed.intersection(ports) and not self.things[tag]["state"])
                    claimed.update(ports)
                    self.things[tag]["state"] = True
                    self.things[ink]["state"] -= 1
                    self.energy[who] -= 1
                    row.update(effect=op,target=target,units=1,energy_paid=1)
                    state = "committed"
                    if pc+1 < len(steps):
                        self.running[key]=(who,binding,stamp,guard,steps,ref,pc+1)
                except Denied:
                    state = "unavailable"
            self.trace.append(dict(row,status=state))


class Linker:
    def __init__(self, world):
        self.world = world
        self.pending = {}
        self.registry = {}
        self.used = set()

    def request(self, nonce, actor, binding, src, ref=None):
        check(nonce not in self.used and nonce not in self.world.seen, "duplicate")
        self.used.add(nonce)
        stamp = self.world.authorize(actor,binding)
        guard, mode, value = parse(src)
        if mode == "import":
            check(type(ref) is str and ref in self.registry, "unknown")
            steps = self.registry[ref]
            self.world.launch(nonce,actor,binding,stamp,guard,steps,ref)
            return dict(status="linked",ref=ref)
        check(ref is None, "unexpected_reference")
        if mode == "direct":
            return self.install(nonce,actor,binding,stamp,artifact(src,value))
        ticket = token_hex(16)
        self.pending[ticket]=(nonce,actor,binding,stamp,src)
        return dict(status="pending",ticket=ticket,description=value,
                    parameters={"a":"tag","b":"tag","ink":"ink[2]"},
                    target=VERSION)

    def resolve(self, ticket, reply):
        check(ticket in self.pending,"ticket")
        args = self.pending.pop(ticket)
        check(type(reply) is dict, "reply")
        if reply in ({"status":"clarify"},{"status":"reject"}):
            return dict(reply)
        check(set(reply)=={"status","body"} and reply["status"]=="accept","reply")
        return self.install(*args[:4],artifact(args[4],reply["body"]))

    def install(self, nonce, actor, binding, stamp, obj):
        steps = verify(obj["program"])
        ref = obj["ref"]
        check(self.registry.get(ref,steps)==steps,"collision")
        self.world.launch(nonce,actor,binding,stamp,obj["guard"],steps,ref)
        self.registry[ref]=steps
        return dict(status="linked",ref=ref,artifact=obj)

    def restore(self, path, trusted_digest):
        # A digest from the host's committed manifest, never supplied by a guest.
        with Path(path).open('rb') as stream:
            data=stream.read(4097)
        check(len(data)<=4096 and hashlib.sha256(data).hexdigest()==trusted_digest,"untrusted")
        obj=json.loads(data)
        check(encode(artifact(obj["source"],obj["program"]))==data.decode(),"artifact")
        ref=obj["ref"]
        steps=verify(obj["program"])
        check(self.registry.get(ref,steps)==steps,"collision")
        self.registry[ref]=steps
        return ref


def persist(path, obj):
    data=encode(obj).encode()
    Path(path).write_bytes(data)
    return hashlib.sha256(data).hexdigest()
