"use strict";
// Original project controls. Compared against 3fc0360 §5b, see reports/genesis-return-boundary.md.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");
const fast = { finishReceiptTail: true };
const cross = {
  map: Array(5).fill("........."), visibility: 2, contact: 1, halfLife: 4,
  sliceCost: 1, moveCost: 1, baseCapacity: 4, berryNutrition: { e: 20, s: 45 },
  initialConflictOffset: 0, manufacturing: { enabled: true, proposeDuration: 2, craftDuration: 3 },
  bodies: [["A",4,2], ["B",2,4], ["C",6,4]].map(([id,x,z]) => ({ id,x,z,S:80,E:40 })),
  bushes: [["c",4,4], ["n",4,0], ["w",0,4], ["e",8,4]].map(([dir,x,z], i) =>
    ({ id: "bush-" + dir, x,z, berries:1, max:i ? 1 : 2, regenEvery:i ? 12 : 6, phase:0 })),
  items: [[3,2],[2,3],[6,3],[4,1],[1,4],[7,4]].map(([x,z], i) => {
    const type = i < 3 ? "stick" : "fiber";
    return { id: type + "-" + "ABC"[i % 3], type, qty:1, x,z };
  }),
};

function store(t, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "receipt-"));
  const file = path.join(dir, "test.db");
  d.initStore(file, cross, options);
  let db = d.openStore(file);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive:true, force:true });
  });
  return {
    file,
    get db() { return db; },
    reopen() { db.close(); db = d.openStore(file); d.recover(db); },
    read() { return d.inspectStore(db); },
  };
}

function send(db, id, code, actor = "A", options = {}) {
  return d.dispatchNativeWake(db, actor, () => ({
    finish_reason: "tool_calls", message: { role: "assistant", tool_calls: [
      { id, type: "function", function: { name: "run", arguments: JSON.stringify({ code }) } },
    ] },
  }), options);
}

const helpers = `def find_kind(objs, kind):
    for o in objs:
        if o.kind == kind:
            return o
    return None
def find_bush(v, dx, dz):
    for o in v.nearby:
        if o.kind == "bush" and o.dx == dx and o.dz == dz:
            return o
    return None
`;
const pathParts = [
  'return self.take(find_kind(self.sense().nearby, "stick"))',
  'return self.take(find_kind(self.sense().nearby, "fiber"))',
  `v = self.sense()
s = find_kind(v.self.items, "stick")
f = find_kind(v.self.items, "fiber")
return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "Bind fiber onto stick", "Reach berries two tiles away")`,
  `v = self.sense()
h = find_kind(v.self.items, "harvest_hook")
b = find_bush(v, 0, -2)
return h.reap(b)`,
  'return self.eat(find_kind(self.sense().self.items, "berry"))',
];

function results(head) {
  return head.nativeHistory.map(({ messages: [,assistant,tool] }) => {
    assert.equal(tool.tool_call_id, assistant.tool_calls[0].id);
    return JSON.parse(tool.content);
  });
}

for (const single of [true,false]) for (const mode of [{},fast]) {
  test(`native hook +2, single=${single}, tail=${!!mode.finishReceiptTail}`, t => {
    const s = store(t);
    const alive = () => s.read().runtime.state.bodies.get("A").alive;
    const programs = single ? pathParts : [pathParts.map((src,i) =>
      i === 4 ? src : src.replace("return ", "")).join("\n")];
    const openings = [];
    let compiler;
    for (const [i,src] of programs.entries()) {
      if (!alive()) break;
      const prior = s.read().head.nativeHistory || [];
      const rec = send(s.db, "run-" + i, helpers + src);
      const row = d.listMockAcceptances(s.db).find(r => r.receipt.key.idempotencyKey === rec.key.idempotencyKey);
      assert.deepEqual(structuredClone(row.request.messages.slice(0,-1)), prior.flatMap(p => p.messages));
      assert.ok(d.deliverNativeWakeReply(s.db, rec).accepted);
      do {
        const { runtime } = s.read();
        const tick = runtime.state.tick;
        assert.ok(tick < 15);
        if (compiler && tick === openings[2] + 4) {
          d.deliverCompilerReply(s.db, compiler, { verifyMockService:true });
          if (mode === fast) {
            const before = s.read().head;
            assert.throws(() => d.tick(s.db, { ...mode, onBeforeCommit() { throw Error("cut"); } }), /cut/);
            s.reopen();
            assert.deepEqual(s.read().head, before);
          }
        }
        if (tick === 5) send(s.db, "pending", "return 1", "B");
        const out = d.tick(s.db, { ...mode, stimulus:{ strength:3, senseThreshold:1, interruptThreshold:3 } });
        if (tick === 5) {
          assert.ok(out.sensedNow.some(e => e.actor === "A"));
          assert.equal(s.read().head.wakes.B.superseded, true);
          assert.equal(s.read().runtime.procs.get("A").status, "awaiting_settlement");
        }
        const after = s.read().runtime;
        const delta = after.actions.get("A") - runtime.actions.get("A");
        assert.ok(delta === 0 || delta === 1);
        if (delta) openings.push(tick);
        if (delta && openings.length === 3) {
          compiler = d.dispatchCompiler(s.db, "A", req => JSON.stringify({
            status:"accept", artifact:{ id:"harvest_hook", inputs:req.inputs, steps:["bind"], duration:3,
              output:{ type:"harvest_hook", method:"reap", target:"bush", reach:2, maxUses:null } },
          }));
        }
      } while (alive() && d.isVmActive(s.read().runtime, "A"));
    }
    s.reopen();
    const { head, runtime:{ state } } = s.read();
    const dead = single && mode !== fast;
    assert.deepEqual(openings, dead ? [0,2,4,10] : [0,1,2,7,8]);
    assert.equal(state.tick, dead ? 12 : mode === fast ? 9 : 10);
    assert.equal(alive(), !dead);
    assert.equal(state.stats.craftsCompleted, 1);
    assert.deepEqual(head.settledLog.map(e => e.tick), dead ? [1,3,5,9,11] : [1,2,3,7,8,9]);
    assert.equal(head.settledLog[2].result.status, "compiling");
    assert.equal(head.settledLog[3].result.ok, true);
    assert.deepEqual(world.replay(cross, state.journal), state);
    const pairs = results(head);
    assert.deepEqual(pairs.map(p => p.completedTick), single ?
      dead ? [2,4,10,12] : [1,2,7,8,9] : [state.tick]);
    for (const [i,p] of pairs.entries()) {
      assert.equal(p.observedTick, openings[i]);
      assert.equal(p.startedTick, openings[i]);
      assert.equal(p.status, "return");
      assert.ok(p.value.ok);
      assert.equal(p.value.tick, single ? (dead ? [1,3,9,11] : [1,2,7,8,9])[i] : 9);
    }
    if (!dead) assert.equal(pairs.at(-1).value.op, "eat");
  });
}

for (const mode of [{}, fast]) {
  test(`native boundaries, tail=${!!mode.finishReceiptTail}`, t => {
    const s = store(t);
    const run = (id,code) => d.deliverNativeWakeReply(s.db, send(s.db,id,code));
    assert.equal(run("bad","break").reason, "compile_error");
    assert.equal(s.read().runtime.state.tick, 0);
    for (const src of ["return 1", "return missing", "self.wait()\nreturn self.sense()"]) {
      assert.ok(run(src,src).accepted);
      d.tick(s.db, mode);
    }
    assert.equal(s.read().head.settledLog.length, 1);
    assert.throws(() => send(s.db,"early","return 1"), /vm active/);
    s.reopen();
    d.tick(s.db, mode);
    const pairs = results(s.read().head);
    assert.deepEqual(pairs.map(p => [p.status,p.completedTick]),
      [["compile_error",undefined],["return",1],["fault",2],["return",4]]);
    assert.equal(pairs.at(-1).value.tick, 3);
    assert.equal(pairs.at(-1).value.self.last.op, "wait");
    assert.ok(run("fail", 'x = self.take("absent")\nreturn x').accepted);
    d.tick(s.db, mode);
    if (mode !== fast) d.tick(s.db);
    const failed = results(s.read().head).at(-1);
    assert.equal(failed.value.ok, false);
    assert.equal(failed.value.tick, 5);
    assert.equal(failed.completedTick, mode === fast ? 5 : 6);
    assert.equal(s.read().head.settledLog.length, 2);
    assert.ok(run("invalid", "self.wait()\nreturn self").accepted);
    d.tick(s.db, mode);
    if (mode !== fast) d.tick(s.db);
    s.reopen();
    assert.equal(results(s.read().head).at(-1).status, "fault");
    assert.equal(s.read().head.settledLog.length, 3);
  });
}

test("receipt tail respects exhausted fuel and horizon", t => {
  for (const options of [{ fuel:2 }, { maxTicksPerWake:1 }]) {
    const s = store(t, options);
    d.deliverNativeWakeReply(s.db, send(s.db,"wait","return self.wait()"));
    d.tick(s.db,fast);
    assert.equal(s.read().runtime.actions.get("A"), 1);
    if (options.fuel) {
      assert.equal(s.read().head.nativeHistory.length, 0);
      d.tick(s.db,fast);
      assert.equal(results(s.read().head)[0].value.tick, 1);
    } else assert.equal(results(s.read().head)[0].status, "horizon");
  }
});

// General pure computation, compared against the unmodified default schedule.
function admit(s, code, actor = "A", id = actor) {
  const rec = send(s.db, id, code, actor);
  assert.equal(d.deliverNativeWakeReply(s.db, rec).accepted, true);
  return rec;
}

const nested = `def report(r):
    values = []
    for n in range(3):
        values.append(n + r.get("tick"))
    if r.ok and values[2] == 3:
        return r
    return None
def act():
    return report(self.wait())
return act()`;

test("equivalent receipt expressions and nested returns have one physical cost", t => {
  for (const mode of [{}, fast]) {
    for (const code of ["return self.wait()", "r = self.wait()\nif r.tick + 1 == 2:\n    return r", nested]) {
      const s = store(t);
      admit(s, code);
      d.tick(s.db, mode);
      if (mode !== fast) d.tick(s.db);
      const { head, runtime } = s.read();
      assert.equal(runtime.actions.get("A"), 1);
      assert.equal(head.settledLog.length, 1);
      assert.equal(results(head)[0].completedTick, mode === fast ? 1 : 2);
      assert.deepEqual(results(head)[0].value, { ok:true, op:"wait", tick:1 });
    }
  }
});

test("exact fuel fits, one less defers the full continuation without an implicit wait", t => {
  const code = "r = self.wait()\nreturn r.tick + 1";
  const probe = store(t);
  admit(probe, code);
  d.tick(probe.db, fast);
  const steps = probe.read().runtime.procs.get("A").steps;
  for (const fuel of [steps, steps - 1]) {
    const s = store(t, { fuel });
    admit(s, code);
    d.tick(s.db, fast);
    if (fuel < steps) {
      const p = s.read().runtime.procs.get("A");
      assert.equal(p.status, "ready");
      assert.equal(p.steps, 2);
      s.reopen();
      d.tick(s.db, fast);
    }
    const { head, runtime } = s.read();
    assert.equal(runtime.actions.get("A"), 1);
    assert.equal(runtime.procs.get("A").steps, steps);
    assert.equal(results(head)[0].value, 2);
    assert.equal(results(head)[0].completedTick, fuel === steps ? 1 : 2);
  }
});

test("no speculative append, snapshot, target or second intent survives the boundary", t => {
  const s = store(t);
  admit(s, helpers + `xs = []
old = self.wait()
xs.append(old.tick)
v = self.sense()
r = self.take(find_kind(v.nearby, "stick"))
return [xs, old.tick, v.tick, r.tick, r.ok]`);
  d.tick(s.db, fast);
  const first = s.read().runtime.procs.get("A");
  assert.deepEqual(first.frames[0].locals.xs, []);
  assert.equal(first.pendingIntent, null);
  assert.equal(first.yields, 1);
  s.reopen();
  d.tick(s.db, fast);
  assert.deepEqual(results(s.read().head)[0].value, [[1],1,1,2,true]);
  assert.deepEqual(s.read().head.settledLog.map(row => row.tick), [1,2]);

  const direct = store(t);
  admit(direct, "self.wait()\nreturn self.move('east')");
  d.tick(direct.db, fast);
  assert.equal(direct.read().runtime.state.bodies.get("A").x, 4);
  assert.equal(direct.read().runtime.procs.get("A").pendingIntent, null);
  d.tick(direct.db, fast);
  assert.equal(direct.read().runtime.state.bodies.get("A").x, 5);
  assert.equal(results(direct.read().head)[0].value.tick, 2);
});

test("faults before or after tail projection preserve prior return and peer settlement", t => {
  const big = `x = "x"
for i in range(22):
    x = x + x
`;
  for (const code of ["self.wait()\nreturn 1 / 0", "self.wait()\nreturn [self]",
    "self.wait()\nx = [1]\nfor i in range(26):\n    x = [x,x]\nreturn x",
    big + "self.wait()\nreturn 1", "self.wait()\n" + big + "return x"]) {
    const s = store(t);
    admit(s, "return 42", "A", "prior");
    d.tick(s.db, fast);
    admit(s, code);
    admit(s, nested.replace("== 3", "== 4"), "B");
    d.tick(s.db, fast);
    s.reopen();
    const { head, runtime } = s.read();
    assert.equal(runtime.returns.get("A"), 42);
    assert.deepEqual(results(head).map(r => r.status), ["return","fault","return"]);
    assert.equal(results(head)[2].value.tick, 2);
    assert.equal(head.settledLog.length, 2);
    assert.deepEqual(world.replay(cross, runtime.state.journal), runtime.state);
  }
});

test("newly sent Wake is interruptible, with a single replacement and no stale delivery", t => {
  const s = store(t);
  const first = admit(s, nested);
  admit(s, helpers + 'self.move("east")\nreturn self.take(find_bush(self.sense(), 1, 0))', "B");
  d.tick(s.db, fast);
  const pending = send(s.db, "pending", "return 99");
  assert.throws(() => send(s.db, "duplicate", "return 0"), /occupied/);
  const out = d.tick(s.db, { ...fast, stimulus:{ strength:3, senseThreshold:1, interruptThreshold:3 } });
  assert.ok(out.sensedNow.some(e => e.actor === "A" && e.count === 0));
  s.reopen();
  assert.equal(s.read().head.wakes.A.superseded, true);
  const replacement = send(s.db, "replacement", "return self.sense().tick", "A", { replace:true });
  for (const stale of [first,pending]) assert.throws(() => d.deliverNativeWakeReply(s.db, stale), /inactive/);
  assert.throws(() => send(s.db, "again", "return 1", "A", { replace:true }), /interruption/);
  assert.ok(d.deliverNativeWakeReply(s.db, replacement).accepted);
  d.tick(s.db, fast);
  const { head, runtime } = s.read();
  assert.equal(runtime.wakes.get("A"), 2);
  assert.equal(runtime.actions.get("A"), 1);
  assert.equal(results(head).at(-1).value, 2);
  assert.deepEqual(head.nativeHistory.map(h => h.messages[2].tool_call_id), ["A","B","replacement"]);
});

// Same Windows cut technique as persistent-runtime.test.cjs, applied to the
// actual native tick transaction on both sides of the SQLite commit.
async function killAt(file, side) {
  const { spawn } = require("node:child_process");
  const { once } = require("node:events");
  const child = spawn(process.execPath, ["-e", `
    const d = require("./creature-dispatcher.cjs");
    const db = d.openStore(process.argv[1]);
    d.recover(db);
    function arm() {
      require("node:fs").writeSync(1, "ARMED");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    }
    const before = process.argv[2] === "before";
    d.tick(db, { finishReceiptTail:true, onBeforeCommit: before ? arm : null });
    if (!before) arm();
  `, file, side], { cwd:path.join(__dirname,".."), env:{ SystemRoot:process.env.SystemRoot },
    stdio:["ignore","pipe","inherit"] });
  const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
  let output = "";
  let killed = false;
  child.stdout.on("data", chunk => {
    output += chunk;
    if (!killed && output.includes("ARMED")) killed = child.kill("SIGKILL");
  });
  try {
    const [,signal] = await once(child, "close");
    assert.equal(killed, true);
    assert.equal(signal, "SIGKILL");
  } finally {
    clearTimeout(timer);
  }
}

test("native nested receipt survives real SIGKILL before and after commit once", async t => {
  const s = store(t);
  const rec = admit(s, nested);
  const before = s.read().head;
  await killAt(s.file, "before");
  s.reopen();
  assert.deepEqual(s.read().head, before);
  await killAt(s.file, "after");
  s.reopen();
  d.recover(s.db);
  assert.throws(() => d.deliverNativeWakeReply(s.db, rec), /inactive/);
  const { head, runtime } = s.read();
  assert.equal(runtime.state.tick, 1);
  assert.equal(runtime.wakes.get("A"), 1);
  assert.equal(runtime.actions.get("A"), 1);
  assert.equal(head.settledLog.length, 1);
  assert.equal(d.listMockAcceptances(s.db).length, 1);
  assert.deepEqual(results(head).map(r => [r.status,r.value.tick,r.completedTick]), [["return",1,1]]);
  assert.deepEqual(world.replay(cross, runtime.state.journal), runtime.state);
  admit(s, "return 0", "A", "next");
  const next = d.listMockAcceptances(s.db).find(row => row.receipt.key.epoch === 2);
  assert.deepEqual(structuredClone(next.request.messages.slice(0,-1)), head.nativeHistory[0].messages);
});

test("JS arithmetic, implicit HALT, alias preservation and frozen observations", t => {
  for (const [lang, code, status, value] of [
    ["js", "let r = self.wait(); return r.tick * 3;", "return", 3],
    ["py", "self.wait()\nx = 2 + 3", "done", undefined],
    ["py", "a = []\nb = a\nself.wait()\nb.append(1)\nreturn len(a)", "return", 1],
    ["py", "v = self.sense()\nself.wait()\nv.nearby.append(1)\nreturn 0", "fault", undefined],
  ]) {
    const s = store(t);
    const rec = send(s.db, "shape", code, "A", { lang });
    assert.ok(d.deliverNativeWakeReply(s.db, rec).accepted);
    d.tick(s.db, fast);
    const [result] = results(s.read().head);
    assert.deepEqual([result.status, result.value, result.completedTick], [status, value, 1]);
  }
});

const logos = require("../creature-logos.cjs");
const identityCases = [
  ["a = []\nb = a\nself.wait()\nb.append(1)\nreturn len(a)", 15, "return", 1],
  ["v = self.sense()\nself.wait()\nv.nearby.append(1)\nreturn 0", 10, "fault", undefined],
];

test("v2 matches live guest semantics across normal saves, fuel cuts and committed SIGKILL", async t => {
  for (const [code, steps, status, value] of identityCases) {
    for (const [mode, fuel, kill] of [[fast,steps,false], [{},steps,false], [fast,steps-1,true]]) {
      const s = store(t, { preserveIdentity:true, fuel });
      const old = admit(s, code);
      admit(s, 'return self.move("east")', "B");
      if (kill) await killAt(s.file, "after");
      else d.tick(s.db, mode);
      s.reopen();
      const first = s.read();
      assert.equal(JSON.parse(first.head.runtimeCheckpoint).payload.format, logos.IDENTITY_FORMAT);
      assert.equal(first.runtime.state.bodies.get("B").x, 3);
      const deferred = mode !== fast || fuel < steps;
      if (deferred) {
        const p = first.runtime.procs.get("A");
        assert.equal(p.status, "ready");
        assert.ok(Object.isFrozen(p.stack.at(-1)));
        const locals = p.frames[0].locals;
        if (status === "fault") assert.ok(Object.isFrozen(locals.v.nearby));
        else assert.equal(locals.a, locals.b);
        d.tick(s.db, mode);
        s.reopen();
      }
      assert.throws(() => d.deliverNativeWakeReply(s.db, old), /inactive/);
      const { runtime, head } = s.read();
      const byActor = new Map(head.nativeHistory.map((turn,i) => [turn.key.actorId, results(head)[i]]));
      const a = byActor.get("A");
      assert.deepEqual([a.status, a.value, a.completedTick], [status,value,deferred ? 2 : 1]);
      assert.equal(byActor.get("B").value.ok, true);
      assert.equal(head.nativeHistory.length, 2);
      assert.equal(head.settledLog.length, 2);
      assert.equal(runtime.procs.get("A").steps, steps);
      assert.equal(runtime.actions.get("A"), 1);
      assert.equal(runtime.actions.get("B"), 1);
      assert.deepEqual(world.replay(cross, runtime.state.journal), runtime.state);
    }
  }
});

test("v1 remains readable and does not infer missing identity or frozen flags", t => {
  // Historical observations from a861876, confined to legacy stores.
  for (const [code] of identityCases) {
    const s = store(t);
    admit(s, code);
    d.tick(s.db);
    s.reopen();
    const { runtime, head } = s.read();
    assert.equal(JSON.parse(head.runtimeCheckpoint).payload.format, logos.RUNTIME_CHECKPOINT_FORMAT);
    assert.equal(logos.saveRuntimeCheckpoint(runtime), head.runtimeCheckpoint);
    d.tick(s.db);
    assert.equal(results(s.read().head)[0].value, 0);
  }
});

test("v2 keeps aliases across call frames, iterator items, stack and result without interning", t => {
  const s = store(t, { preserveIdentity:true });
  admit(s, [
    "def helper(arg):",
    "    for x in [arg, arg]:",
    "        self.wait()",
    "        x.append(7)",
    "    return arg",
    "a = []",
    "b = []",
    "return [a, helper(a), b]",
  ].join("\n"));
  d.tick(s.db);
  const checkpoint = s.read().head.runtimeCheckpoint;
  const restored = logos.loadRuntimeCheckpoint(checkpoint);
  assert.equal(logos.saveRuntimeCheckpoint(restored), checkpoint);
  const p = restored.procs.get("A");
  const [outer,inner] = p.frames;
  const a = outer.locals.a;
  assert.notEqual(a, outer.locals.b);
  for (const ref of [p.stack[0], inner.locals.arg, inner.locals.x, ...inner.iters[0].items]) {
    assert.equal(a, ref);
  }
  d.tick(s.db, fast);
  s.reopen();
  const { runtime, head } = s.read();
  const value = runtime.returns.get("A");
  assert.equal(value, runtime.procs.get("A").returnValue);
  assert.equal(value[0], value[1]);
  assert.notEqual(value[0], value[2]);
  assert.deepEqual(results(head)[0].value, [[7,7],[7,7],[]]);
});

test("v2 rejects invalid references, inconsistent freezing, forbidden values and surplus data", t => {
  const s = store(t, { preserveIdentity:true });
  admit(s, "a = [[]]\nb = [1]\nself.wait()\nreturn a");
  d.tick(s.db);
  const checkpoint = s.read().head.runtimeCheckpoint;
  const invalid = change => {
    const raw = JSON.parse(checkpoint);
    change(raw.payload.identities[0][1], raw.payload);
    raw.digest = world.sha256Hex(world.canonicalJson(raw.payload));
    assert.throws(() => logos.loadRuntimeCheckpoint(JSON.stringify(raw)), /identity|Sentinel|format/);
  };
  invalid(tokens => { tokens[1] = 1; }); // cycle
  invalid(tokens => { tokens[0] = 2; }); // forward
  invalid(tokens => { tokens[2] = 1; }); // unequal trees
  invalid(tokens => { tokens[0] = -1; }); // mutable child
  invalid(tokens => tokens.pop());
  invalid(tokens => tokens.push(0));
  invalid((_, payload) => { payload.identities[0][0] = "B"; });
  invalid((_, payload) => { payload.procs[0].frames[0].locals.a = { __logos_self__:true }; });
  invalid((_, payload) => { payload.format = logos.RUNTIME_CHECKPOINT_FORMAT; });
});

test("v2 expanded aliases still pay the runtime checkpoint limit with peer progress", t => {
  const s = store(t, { preserveIdentity:true });
  admit(s, 'x = "x"\nfor i in range(19):\n    x = x + x\na = [x]\nreturn [a,a,a,a]');
  admit(s, 'return self.move("east")', "B");
  d.tick(s.db, fast);
  s.reopen();
  const { head, runtime } = s.read();
  assert.equal(head.wakes.A.vmError, "runtime_checkpoint_capacity");
  assert.equal(runtime.state.bodies.get("B").x, 3);
  assert.deepEqual(results(head).map(r => r.status), ["fault","return"]);
});

test("v2 retains values through real VM fuel preemption before the wait", t => {
  for (const [code,, status, value] of identityCases) {
    const s = store(t, { preserveIdentity:true, fuel:status === "fault" ? 3 : 4 });
    admit(s, code);
    d.tick(s.db, fast);
    const p = s.read().runtime.procs.get("A");
    assert.equal(p.ticksRun, 1);
    assert.equal(p.status, "ready");
    assert.equal(p.stack.length, 0);
    assert.equal(s.read().head.nativeHistory.length, 0);
    s.reopen();
    for (let i = 0; i < 8 && d.isVmActive(s.read().runtime, "A"); i++) d.tick(s.db, fast);
    const { head, runtime } = s.read();
    const [out] = results(head);
    assert.deepEqual([out.status, out.value], [status,value]);
    assert.deepEqual(world.replay(cross, runtime.state.journal), runtime.state);
  }
});

test("v2.1 str retains live receipt, view, literal dict and list semantics after reopening", async t => {
  for (const [code, steps, expected, proto] of [
    ["r = self.wait()\nreturn str(r)", 7, "[object Object]", Object.prototype],
    ["v = self.sense()\nself.wait()\nreturn str(v)", 10, "[object Object]", Object.prototype],
    ['v = {"ref":"self"}\nself.wait()\nreturn str(v)', 10, undefined, null],
    ["v = [1,2]\nself.wait()\nreturn str(v)", 11, "1,2", Array.prototype],
  ]) {
    for (const [mode, fuel] of [[fast,steps], [{},steps], [fast,steps-1]]) {
      const s = store(t, { preserveIdentity:true, fuel });
      admit(s, code);
      admit(s, 'return self.move("east")', "B");
      if (fuel < steps) await killAt(s.file, "after");
      else d.tick(s.db, mode);
      s.reopen();
      const deferred = mode !== fast || fuel < steps;
      if (deferred) {
        const { head, runtime } = s.read();
        assert.equal(logos.saveRuntimeCheckpoint(runtime), head.runtimeCheckpoint);
        const p = runtime.procs.get("A");
        const item = p.frames[0].locals.v ?? p.stack.at(-1);
        assert.equal(Object.getPrototypeOf(item), proto);
        assert.equal(Object.isFrozen(item), proto === Object.prototype);
        d.tick(s.db, mode);
        s.reopen();
      }
      const { head, runtime } = s.read();
      const pairs = results(head);
      const a = pairs[head.nativeHistory.findIndex(turn => turn.key.actorId === "A")];
      assert.equal(a.completedTick, deferred ? 2 : 1);
      assert.equal(a.status, expected === undefined ? "fault" : "return");
      assert.equal(a.value, expected);
      if (!expected) assert.equal(a.error.line, 3);
      assert.equal(runtime.procs.get("A").steps, steps);
      assert.equal(runtime.state.bodies.get("B").x, 3);
      assert.equal(head.settledLog.length, 2);
      assert.deepEqual(world.replay(cross, runtime.state.journal), runtime.state);
    }
  }
});

test("v2.1 rejects unknown kinds, mismatched shapes, forbidden keys and pre-kind v2", t => {
  const s = store(t, { preserveIdentity:true });
  admit(s, 'a = []\nb = {"ref":"self"}\nself.wait()\nreturn 1');
  d.tick(s.db);
  const { head, runtime } = s.read();
  const invalid = change => {
    const raw = JSON.parse(head.runtimeCheckpoint);
    change(raw.payload.identities[0][1], raw.payload);
    raw.digest = world.sha256Hex(world.canonicalJson(raw.payload));
    assert.throws(() => logos.loadRuntimeCheckpoint(raw), /identity|format|Forbidden/);
  };
  for (const token of [-6, -2, -4, "Object", { prototype:"Array" }]) {
    invalid(tokens => { tokens[0] = token; });
  }
  invalid(tokens => { tokens[1] = 0; });
  invalid((_, payload) => { payload.format = "genesis.creature.runtime_checkpoint.v2"; });
  for (const key of ["__proto__", "constructor", "prototype"]) {
    invalid((tokens, payload) => {
      tokens[1] = -4;
      payload.procs[0].frames[0].locals.b = { [key]:1 };
    });
  }
  runtime.procs.get("A").frames[0].locals.b = new Date(0);
  assert.throws(() => logos.saveRuntimeCheckpoint(runtime), /Unsupported VM object kind/);
});
