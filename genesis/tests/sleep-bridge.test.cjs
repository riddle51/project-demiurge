// Original integration fixture using manual-ledger.test.cjs native run conventions.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");

function open(t, { S = 90, E = 60, halfLife = 100, hungerStrength = 2, bush = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sleep-study-"));
  const file = path.join(dir, "world.db");
  const scene = {
    map: Array(7).fill("......."), manufacturing: true, hungerProjection: true, halfLife,
    sleepStudy: { ratio: 0.8, recovery: 10, threshold: 1, hungerStrength },
    bodies: [{ id: "A", x: 1, z: 1, S, E }, { id: "B", x: 5, z: 5 }, { id: "C", x: 3, z: 3 }],
    bushes: [], items: [{ id: 'meal', type: 'berry', holder: 'A' }],
  };
  if (bush) {
    Object.assign(scene.bodies[1], { x: 3, z: 1 });
    scene.bushes.push({ id: "fruit", x: 2, z: 1, berries: 2, regenEvery: 20 });
  }
  for (const body of scene.bodies) body.grants = { sleep: true };
  d.initStore(file, scene, { manualControl: true, historyStorage: "ledger" });
  let db = d.openStore(file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { db, restart() { db.close(); db = d.openStore(file); d.recover(db); return db; } };
}

function run(db, actor, code, id = actor) {
  const r = d.dispatchNativeWake(db, actor, () => ({
    finish_reason: "tool_calls",
    message: { role: "assistant", content: null, tool_calls: [
      { id, type: "function", function: { name: "run", arguments: JSON.stringify({ code }) } },
    ] },
  }));
  assert.equal(d.deliverNativeWakeReply(db, r).accepted, true);
}

const state = db => d.inspectStore(db).runtime.state;
const body = db => state(db).bodies.get("A");
const slot = db => state(db).sleep.A;
const tick = (db, replies = [], strength = 0) => d.tick(db, {
  sleepInput: { replies, hearing: [{ actorId: "A", strength }] },
});
function begin(db) {
  run(db, "A", 'return self.sense().self.rest.sleep()');
  run(db, "B", 'self.move("west")\nself.move("west")\nreturn self.move("west")');
  d.requestControl(db, "C");
  d.submitHumanRun(db, d.inspectControl(db, "C"), { source: 'return self.move("east")' });
  d.tick(db);
  assert.equal(slot(db).phase, "light");
}

test("three actors | closed native prefix, mobile peer, human, delayed receipt, restart and replay", t => {
  const store = open(t);
  let db = store.db;
  begin(db);
  assert.equal(state(db).bodies.get("C").x, 4);
  const history = d.listNativeHistory(db, { actorId: "A" });
  assert.equal(slot(db).ticket.bytes, Buffer.byteLength(world.canonicalJson(history[0].messages)));
  const receipt = d.dispatchMockCompact(db, "A", "ok");
  tick(db, [], 1);
  assert.equal(state(db).bodies.get("B").x, 3);
  assert.equal(body(db).E, 60);
  assert.ok(body(db).S < 90);
  assert.equal(slot(db).phase, "light");
  db = store.restart();
  assert.deepEqual(d.dispatchMockCompact(db, "A", "failed"), receipt);
  assert.throws(() => run(db, "A", "return 1"), /outstanding/);
  tick(db, [receipt, receipt]);
  assert.equal(state(db).bodies.get("B").x, 2);
  assert.equal(slot(db).phase, "deep");
  assert.equal(body(db).E, 60);
  db = store.restart();
  tick(db, [receipt]);
  assert.equal(body(db).E, 70);
  tick(db);
  assert.equal(body(db).E, 80);
  assert.deepEqual({ ...slot(db).wake }, { tick: 5, reason: "normal" });
  assert.equal(state(db).ledger.totalRestoredE, 20);
  assert.equal(state(db).ledger.totalIntakeE, 0);
  assert.deepEqual(d.listNativeHistory(db, { actorId: "A" }), history);
  assert.deepEqual(d.listNativeHistory(db, { actorId: "C" }), []);
  assert.equal(world.saveCheckpoint(d.replayControl(db).state), world.saveCheckpoint(state(db)));
});

test("forced wake | late receipt releases queued human only, no retroactive restoration", t => {
  const { db } = open(t);
  begin(db);
  const rec = d.dispatchMockCompact(db, "A", "ok");
  const pending = d.requestControl(db, "A");
  assert.equal(pending.waiting, "light");
  assert.throws(() => d.submitHumanRun(db, pending, { source: "return 1" }), /light/);
  tick(db, [], 2);
  assert.equal(slot(db).wake.reason, "hearing");
  assert.equal(d.inspectControl(db, "A").waiting, "compact_pending");
  tick(db, [rec]);
  assert.equal(slot(db).phase, "awake");
  assert.equal(body(db).E, 60);
  assert.throws(() => d.submitHumanRun(db, pending, { source: "return 1" }), /stale/);
  assert.throws(() => run(db, "A", "return 1"), /manual/);
  d.submitHumanRun(db, d.inspectControl(db, "A"), { source: 'return self.move("east")' });
  tick(db);
  assert.equal(body(db).x, 2);
  assert.equal(d.listNativeHistory(db, { actorId: "A" }).length, 1);
});

test("quarantine | missing, failed or unknown cannot regenerate or silently retry", t => {
  for (const outcome of [null, "failed", "unknown"]) {
    const store = open(t);
    let db = store.db;
    begin(db);
    tick(db, outcome ? [d.dispatchMockCompact(db, "A", outcome)] : []);
    db = store.restart();
    tick(db);
    assert.equal(slot(db).phase, "light");
    assert.equal(body(db).E, 60);
    assert.equal(state(db).bodies.get("B").x, 2);
    tick(db, [], 2);
    assert.equal(slot(db).phase, "awake");
    assert.equal(d.inspectControl(db, "A").waiting, "compact_" + (outcome ?? "pending"));
    assert.throws(() => run(db, "A", "return 1"), /outstanding/);
    if (outcome) assert.throws(() => d.dispatchMockCompact(db, "A", "ok"), /pending/);
  }
});

test("signal wins ties | no deep credit on receipt, one elapsed interval on deep interruption", t => {
  for (const same of [true, false]) {
    const { db } = open(t, { E: 70 });
    begin(db);
    const rec = d.dispatchMockCompact(db, "A", "ok");
    tick(db, [rec], same ? 2 : 0);
    if (!same) tick(db, [], 2);
    assert.equal(slot(db).wake.reason, "hearing");
    assert.equal(body(db).E, same ? 70 : 80);
    run(db, "A", 'return self.sense().self.rest.sleep()', "second");
    tick(db);
    assert.equal(slot(db).ticket.wake.epoch, 2);
    assert.ok(slot(db).ticket.bytes > rec.ticket.bytes);
    tick(db, [rec]);
    assert.equal(slot(db).job, "pending");
  }
});

test("binding | foreign, fabricated, altered and rolled-back replies", t => {
  const a = open(t), b = open(t);
  begin(a.db);
  begin(b.db);
  const rec = d.dispatchMockCompact(a.db, "A", "ok");
  tick(b.db, [rec]);
  assert.equal(slot(b.db).job, "pending");
  assert.deepEqual(tick(b.db, [{ ticket: slot(b.db).ticket, outcome: "ok" }]).compact, []);
  assert.deepEqual(tick(a.db, [{ ...rec, outcome: "unknown" }]).compact, []);
  assert.throws(() => d.tick(a.db, { sleepInput: { replies: [rec] },
    onBeforeCommit() { throw Error("rollback"); } }), /rollback/);
  const db = a.restart();
  assert.equal(state(db).tick, 2);
  assert.equal(slot(db).job, "pending");
  tick(db, [rec]);
  assert.equal(slot(db).phase, "deep");
});

test("hunger | same threshold, private S, immediate real meal, no sleep conversion", t => {
  const { db } = open(t, { S: 56, halfLife: 10, E: 30 });
  begin(db);
  tick(db);
  assert.equal(slot(db).wake.reason, "hunger");
  const { view } = d.inspectCreatureView(db, "A");
  assert.equal(view.self.hungry, true);
  assert.equal(Object.hasOwn(view.self, "S"), false);
  tick(db, [d.dispatchMockCompact(db, "A", "ok")]);
  run(db, "A", "v = self.sense()\nreturn self.eat(v.self.items[0])", "meal");
  tick(db);
  assert.ok(body(db).E > 30 && body(db).S > 50);
  assert.equal(state(db).ledger.totalIntakeE, 20);
  assert.equal(state(db).ledger.totalRestoredE, 0);
});

test("death | shrinking C cannot fake target, no resurrection from a late reply", t => {
  for (const deep of [false, true]) {
    const { db } = open(t, { S: 100, E: 20, halfLife: 1, hungerStrength: 1 });
    begin(db);
    const rec = d.dispatchMockCompact(db, "A", "ok");
    tick(db, deep ? [rec] : []);
    tick(db);
    assert.equal(slot(db).wake, null);
    tick(db, [rec], 2);
    assert.equal(slot(db).phase, "dead");
    assert.equal(body(db).E, 0);
    assert.throws(() => d.requestControl(db, "A"), /inactive/);
    tick(db, [rec]);
    assert.equal(slot(db).job, "dead");
    assert.equal(world.saveCheckpoint(d.replayControl(db).state), world.saveCheckpoint(state(db)));
  }
});

test("independent sleepers | full E waits for own receipt, no forced cycle or shared signal", t => {
  const { db } = open(t, { E: 90 });
  run(db, "A", 'return self.sense().self.rest.sleep()');
  run(db, "B", 'return self.sense().self.rest.sleep()');
  tick(db);
  assert.equal(slot(db).phase, "light");
  assert.equal(state(db).sleep.B.phase, "light");
  tick(db, [d.dispatchMockCompact(db, "B", "ok")], 2);
  assert.equal(slot(db).wake.reason, "hearing");
  assert.equal(state(db).sleep.B.wake.reason, "normal");
  assert.equal(state(db).sleep.B.wake.tick, 2);
  tick(db, [d.dispatchMockCompact(db, "A", "ok")]);
  run(db, "A", "return 1", "awake");
  tick(db);
  tick(db);
  assert.equal(slot(db).wake.tick, 2);
  assert.equal(body(db).E, 90);
  assert.equal(state(db).ledger.totalRestoredE, 0);
  assert.equal(d.listMockAcceptances(db).at(-1).request.messages.length, 4);
});

test("format fences | unchanged manual ledger, no implicit sleep interpretation", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sleep-fence-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "old.db");
  const scene = { map: ["..."], bodies: [{ id: "A", x: 0, z: 0 }], manufacturing: true,
    hungerProjection: true };
  const study = { ...scene, sleepStudy: { ratio: 0.8, recovery: 10, threshold: 1, hungerStrength: 2 } };
  assert.throws(() => d.initStore(file, study), /manual ledger/);
  assert.throws(() => world.createWorld({ ...study, hungerProjection: false }), /sleep study/);
  d.initStore(file, scene, { manualControl: true, historyStorage: "ledger" });
  const db = d.openStore(file);
  try {
    run(db, "A", 'return "sleep"');
    d.tick(db);
    assert.equal(d.inspectStore(db).head.format, d.CONTROL_LEDGER_FORMAT);
    assert.equal(Object.hasOwn(state(db), "sleep"), false);
    assert.equal(Object.hasOwn(state(db).ledger, "totalRestoredE"), false);
    assert.throws(() => tick(db), /sleep input/);
    assert.equal(d.requestControl(db, "A").waiting, null);
  } finally { db.close(); }
});

const rest = "return self.sense().self.rest.sleep()";

test("ordinary computed labels are data, including after movement", t => {
  const { db } = open(t);
  run(db, "A", 'self.move("east")\nreturn "sl" + "eep"');
  run(db, "B", 'labels = ["work","sleep"]\nreturn labels[1]');
  d.tick(db);
  d.tick(db);
  const { runtime } = d.inspectStore(db);
  for (const id of ["A", "B"]) assert.equal(runtime.returns.get(id), "sleep");
  assert.deepEqual(Object.keys(runtime.state.sleep), []);
});

test("explicit grant | same settlement, revocation and terminal receipt for human and native", t => {
  for (const revoke of [false, true]) {
    const { db } = open(t);
    const code = 'self.sense().self.rest.sleep()\nreturn self.move("east")';
    run(db, "A", code);
    d.submitHumanRun(db, d.requestControl(db, "B"), { source: code });
    d.tick(db, { interventions: revoke ? ["A", "B"].map(actor =>
      ({ kind: "revoke_grant", actor, grant: "sleep" })) : [] });
    for (const id of ["A", "B"]) {
      const b = state(db).bodies.get(id);
      assert.equal(b.lastResult.op, "sleep");
      assert.equal(b.lastResult.ok, !revoke);
      if (revoke) {
        assert.equal(b.lastResult.reason, "unauthorized");
        assert.equal(state(db).sleep[id], undefined);
      } else {
        assert.equal(state(db).sleep[id].phase, "light");
        assert.equal(d.inspectStore(db).runtime.returns.get(id).op, "sleep");
      }
    }
    if (!revoke) {
      const reply = d.dispatchMockCompact(db, "B", "ok");
      assert.equal(reply.ticket.bytes, 2);
      tick(db, [reply]);
      assert.equal(state(db).sleep.B.wake.reason, "normal");
      assert.equal(state(db).bodies.get("B").x, 5);
      assert.deepEqual(d.listNativeHistory(db, { actorId: "B" }), []);
      assert.equal(world.saveCheckpoint(d.replayControl(db).state), world.saveCheckpoint(state(db)));
    }
  }
});

test("recovery | sent gap quarantines once while unsent stays pending", t => {
  const store = open(t);
  run(store.db, "A", rest);
  run(store.db, "B", rest);
  d.tick(store.db);
  assert.throws(() => d.dispatchMockCompact(store.db, "A", "ok", {
    afterReserve() { throw Error("cut"); },
  }), /cut/);
  assert.throws(() => d.dispatchMockCompact(store.db, "A", "ok"), /already sent/);
  const db = store.restart();
  assert.deepEqual(d.recover(db).quarantined, []);
  const job = Object.values(d.inspectStore(db).head.compactMock)[0];
  assert.equal(job.recovered, true);
  assert.equal(job.receipt.outcome, "unknown");
  d.tick(db);
  assert.equal(slot(db).job, "unknown");
  assert.equal(state(db).sleep.B.job, "pending");
  assert.throws(() => d.dispatchMockCompact(db, "A", "ok"), /pending/);
  assert.equal(d.dispatchMockCompact(db, "B", "ok").outcome, "ok");
});

test("local senses | no visual edge during rest, strong hearing reaches only next actor view", t => {
  const { db } = open(t, { bush: true });
  run(db, "A", rest);
  d.tick(db);
  const reply = d.dispatchMockCompact(db, "A", "ok");
  run(db, "B", "return self.take(self.sense().nearby[0])");
  d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 2 },
    sleepInput: { hearing: [{ actorId: "A", strength: 1 }] } });
  assert.equal(state(db).bodies.get("B").lastResult.op, "harvest");
  assert.deepEqual(d.inspectCreatureView(db, "A").sensed, []);
  assert.equal(state(db).journal.at(-1).sleep.hearing.length, 0);
  tick(db, [reply], 2);
  assert.equal(d.inspectCreatureView(db, "B").view.self.lastWake, undefined);
  run(db, "A", "return self.sense().self.lastWake", "after");
  const user = d.listMockAcceptances(db).at(-1).request.messages.at(-1);
  assert.deepEqual(JSON.parse(user.content).view.self.lastWake, { tick: 3, reason: "hearing" });
});

test("capacity | combined sleep checkpoint overflow confines growing peer", t => {
  const { db } = open(t);
  run(db, "A", rest);
  const code = ['s = "x"', ...[...(4189100).toString(2).slice(1)].map(bit =>
    's = s + s' + (bit === "1" ? ' + "x"' : "")), "self.wait()"].join("\n");
  run(db, "B", code);
  // Recreate the old pre-sleep size check without touching the durable state.
  const logos = require("../creature-logos.cjs");
  const before = d.inspectStore(db);
  logos.stepRuntime(before.runtime, id => before.head.wakes[id]?.receipt.program ?? null, { preserveIdle: true });
  const bytes = Buffer.byteLength(logos.saveRuntimeCheckpoint(before.runtime));
  assert.ok(bytes <= logos.MAX_RUNTIME_BYTES && bytes > logos.MAX_RUNTIME_BYTES - 700, String(bytes));
  d.tick(db);
  const { head, runtime } = d.inspectStore(db);
  assert.equal(runtime.state.tick, 1);
  assert.equal(runtime.state.sleep.A.phase, "light");
  assert.equal(head.wakes.B.vmError, "runtime_checkpoint_capacity",
    String(Buffer.byteLength(head.runtimeCheckpoint)));
  assert.equal(d.listNativeHistory(db).length, 2);
});

test("replay | reject malformed tickets, receipts, actions while sleeping and inconsistent snapshots", t => {
  const { db } = open(t);
  run(db, "A", rest);
  d.tick(db);
  tick(db, [d.dispatchMockCompact(db, "A", "ok")]);
  const w = state(db);
  for (const mutate of [
    j => { delete j[0].sleep.starts[0].wake.epoch; },
    j => { j[1].sleep.replies[0].outcome = "forged"; },
    j => { j[1].intents.A = { op: "move", dir: "east" }; },
  ]) {
    const j = structuredClone(w.journal);
    mutate(j);
    assert.throws(() => world.replay(w.config, j), /sleep/i);
  }
  w.sleep.A.phase = "awake";
  assert.throws(() => world.loadCheckpoint(world.saveCheckpoint(w)), /replay mismatch/);
});
