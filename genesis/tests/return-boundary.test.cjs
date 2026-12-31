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
    get db() { return db; },
    reopen() { db.close(); db = d.openStore(file); d.recover(db); },
    read() { return d.inspectStore(db); },
  };
}

function send(db, id, code, actor = "A") {
  return d.dispatchNativeWake(db, actor, () => ({
    finish_reason: "tool_calls", message: { role: "assistant", tool_calls: [
      { id, type: "function", function: { name: "run", arguments: JSON.stringify({ code }) } },
    ] },
  }));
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
