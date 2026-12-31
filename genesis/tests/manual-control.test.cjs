// Original handoff tests. Fixtures adapted from native-run and persistent-runtime at cf6a3e3.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const d = require("../creature-dispatcher.cjs");

const scene = {
  map: Array(7).fill("......."), visibility: 2, manufacturing: true, initialConflictOffset: 1,
  bodies: [{ id: "A", x: 2, z: 2 }, { id: "B", x: 4, z: 2 }, { id: "C", x: 3, z: 3 }]
    .map(b => ({ ...b, S: 80, E: 40 })),
  bushes: [{ id: "private-name", x: 3, z: 2, berries: 1 }],
};
const pick = "return self.take(self.sense().nearby[0])";
const move = 'return self.move("east")';
const materials = ["stick", "fiber"].map(type => ({ id: type, type, holder: "A" }));
const propose = [
  "v = self.sense()",
  'return v.self.workshop.propose([{"item": v.self.items[0], "qty": 1}, {"item": v.self.items[1], "qty": 1}], "bind", "hook")',
].join("\n");

function fixture(t, config = scene, options = { manualControl: true }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-control-"));
  const file = path.join(dir, "test.db");
  d.initStore(file, config, options);
  const f = { db: d.openStore(file), file };
  t.after(() => {
    f.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return f;
}

function send(db, actor, code) {
  return d.dispatchNativeWake(db, actor, (_, key) => ({
    finish_reason: "tool_calls", message: { role: "assistant", tool_calls: [
      { id: key.jobId, type: "function", function: { name: "run", arguments: JSON.stringify({ code }) } },
    ] },
  }));
}

function auto(db, actor, code) {
  assert.ok(d.deliverNativeWakeReply(db, send(db, actor, code)).accepted);
}

function replay(db) {
  const before = d.inspectStore(db);
  const result = d.replayControl(db);
  assert.equal(result.source, "history_replay");
  assert.deepEqual(result.state, before.runtime.state);
  assert.deepEqual(d.inspectStore(db).head, before.head);
  return result;
}

test("default v1 remains unchanged and closed to control", t => {
  const { db } = fixture(t, scene, {});
  const { head } = d.inspectStore(db);
  assert.equal(head.format, d.DISPATCHER_FORMAT);
  assert.equal(head.control, undefined);
  assert.throws(() => d.requestControl(db, "A"), /disabled/);
  assert.deepEqual(d.inspectStore(db).head, head);
});

test("drain sent, ready and running Soul while B/C progress, then hand back without a synthetic pair", t => {
  const { db } = fixture(t);
  const old = send(db, "A", 'self.move("west")\nreturn self.move("west")');
  const pending = d.requestControl(db, "A");
  assert.equal(pending.waiting, "wake_sent");
  assert.throws(() => d.submitHumanRun(db, pending, { source: pick }), /wake_sent/);
  auto(db, "B", move);
  auto(db, "C", move);
  d.tick(db);
  const { runtime } = d.inspectStore(db);
  assert.deepEqual(["A", "B", "C"].map(a => runtime.actions.get(a)), [0, 1, 1]);
  d.deliverNativeWakeReply(db, old);
  assert.equal(d.inspectControl(db, "A").waiting, "wake_ready");
  d.tick(db);
  assert.equal(d.requestControl(db, "A").waiting, "vm_active");
  d.tick(db);
  d.tick(db);
  const ready = d.inspectControl(db, "A");
  assert.equal(ready.waiting, null);
  assert.equal(ready.token, pending.token);
  assert.equal(d.inspectStore(db).runtime.state.bodies.get("A").x, 0);
  assert.throws(() => send(db, "A", move), /manual/);
  assert.throws(() => d.reserveWake(db, "A"), /native/);
  assert.throws(() => d.submitHumanRun(db, pending, { source: move }), /stale/);
  assert.throws(() => d.submitHumanRun(db, ready, { source: "return (" }));
  const key = d.submitHumanRun(db, ready, { source: 'self.move("east")\nreturn "private-thought"' });
  assert.equal(key.epoch, 2);
  assert.throws(() => d.submitHumanRun(db, ready, { source: move }), /wake_ready/);
  assert.throws(() => d.deliverNativeWakeReply(db, old), /inactive/);
  assert.equal(d.releaseControl(db, "A", ready.token).waiting, "wake_ready");
  assert.throws(() => send(db, "A", move), /occupied/);
  d.tick(db);
  assert.throws(() => send(db, "A", move), /vm active/);
  d.tick(db);
  const next = send(db, "A", move);
  const rows = d.listMockAcceptances(db).filter(r => r.binding.actorId === "A");
  assert.equal(rows.length, 2);
  assert.doesNotMatch(JSON.stringify(rows), /private-thought|private-name/);
  assert.deepEqual(rows[1].request.messages.map(m => m.role), ["user", "assistant", "tool", "user"]);
  assert.equal(rows[1].request.messages[2].tool_call_id, old.key.jobId);
  assert.throws(() => d.deliverNativeWakeReply(db, old), /inactive/);
  d.deliverNativeWakeReply(db, next);
  d.tick(db);
  assert.deepEqual(replay(db).settlements.filter(r => r.actor === "A").map(r => r.source),
    ["mock_model", "mock_model", "human", "mock_model"]);
});

test("uncertain recovery never resends, installs or releases the old ticket", t => {
  const f = fixture(t);
  const old = send(f.db, "A", pick);
  const { token } = d.requestControl(f.db, "A");
  f.db.close();
  const db = f.db = d.openStore(f.file);
  assert.equal(d.recover(db).quarantined.length, 1);
  assert.equal(d.recover(db).quarantined.length, 0);
  assert.throws(() => d.deliverNativeWakeReply(db, old), /inactive/);
  auto(db, "B", move);
  auto(db, "C", pick);
  d.tick(db);
  const state = d.inspectControl(db, "A");
  assert.equal(state.waiting, "wake_unknown");
  assert.throws(() => d.submitHumanRun(db, state, { source: pick }), /wake_unknown/);
  d.releaseControl(db, "A", token);
  assert.throws(() => send(db, "A", pick), /occupied/);
  assert.equal(d.listMockAcceptances(db).length, 3);
  assert.deepEqual(replay(db).settlements.map(r => r.actor), ["B", "C"]);
});

test("rollback then committed child exit, one contested harvest and no stale takeover", t => {
  const f = fixture(t);
  const old = d.requestControl(f.db, "A");
  d.releaseControl(f.db, "A", old.token);
  const current = d.requestControl(f.db, "A");
  assert.throws(() => d.submitHumanRun(f.db, old, { source: pick }), /stale/);
  assert.throws(() => d.releaseControl(f.db, "A", old.token), /stale/);
  d.submitHumanRun(f.db, current, { source: pick });
  auto(f.db, "B", pick);
  f.db.close();
  for (const script of ["d.tick(db, { onBeforeCommit: exit })", "d.tick(db); exit()"]) {
    const child = spawnSync(process.execPath, ["-e", [
      'const d = require("./creature-dispatcher.cjs");',
      "const db = d.openStore(process.argv[1]); d.recover(db);",
      "const exit = () => process.exit(71);",
      'if (d.inspectControl(db, "A").waiting !== "wake_ready") process.exit(1);',
      script,
    ].join("\n"), f.file], { cwd: path.join(__dirname, ".."), encoding: "utf8", timeout: 15000,
      env: { SystemRoot: process.env.SystemRoot } });
    assert.equal(child.status, 71, child.stderr);
  }
  const db = f.db = d.openStore(f.file);
  d.recover(db);
  assert.throws(() => d.submitHumanRun(db, current, { source: pick }), /stale/);
  auto(db, "C", move);
  d.tick(db);
  d.tick(db);
  const { state, settlements } = replay(db);
  assert.equal(state.stats.berriesHarvested, 1);
  assert.equal(state.stats.harvestConflicts, 1);
  assert.equal(state.bodies.get("A").energyLedger.spent, 1);
  assert.equal(state.bodies.get("C").x, 4);
  assert.equal(settlements.filter(r => r.source === "human").length, 1);
  assert.equal(settlements.find(r => r.actor === "A").result.reason, "depleted");
});

test("request during compiler and physical craft preserves the job and resumes the original VM", t => {
  const { db } = fixture(t, { ...scene, items: materials });
  auto(db, "A", propose);
  d.tick(db);
  const pending = d.requestControl(db, "A");
  assert.equal(pending.waiting, "compiler_staged");
  const receipt = d.dispatchCompiler(db, "A", request => JSON.stringify({
    status: "accept", artifact: {
      id: "harvest_hook", inputs: request.inputs, steps: ["bind"], duration: 4,
      output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
    },
  }));
  assert.equal(d.inspectControl(db, "A").waiting, "compiler_sent");
  assert.throws(() => d.deliverCompilerReply(db, { ...receipt, raw: '{"status":"reject"}' }), /mock mismatch/);
  d.deliverCompilerReply(db, receipt);
  d.releaseControl(db, "A", pending.token);
  d.tick(db);
  const busy = d.requestControl(db, "A");
  assert.equal(busy.waiting, "craft");
  assert.throws(() => d.submitHumanRun(db, busy, { source: move }), /craft/);
  auto(db, "B", move);
  auto(db, "C", move);
  d.tick(db);
  d.tick(db);
  assert.equal(d.inspectControl(db, "A").waiting, "vm_active");
  d.tick(db);
  const ready = d.inspectControl(db, "A");
  assert.equal(ready.waiting, null);
  assert.equal(ready.view.self.items[0].kind, "harvest_hook");
  d.submitHumanRun(db, ready, { source: "return self.sense().self.items[0].reap(self.sense().nearby[0])" });
  d.tick(db);
  assert.throws(() => d.deliverCompilerReply(db, receipt), /inactive/);
  const { state } = replay(db);
  assert.equal(state.stats.craftsCompleted, 1);
  assert.equal(state.stats.toolUses, 1);
  assert.equal(state.bodies.get("A").energyLedger.spent, 2);
  assert.equal(state.bodies.get("B").x, 5);
  assert.equal(state.bodies.get("C").x, 4);
});

for (const [reason, code, changes, cost] of [
  ["unauthorized", move, { grants: { move: false } }, 0],
  ["inaccessible", pick, { x: 1 }, 1],
  ["no_energy", move, { E: 0 }, 0],
  ["missing_materials", propose.replace(', {"item": v.self.items[1], "qty": 1}', ""), {}, 1],
]) {
  test("human and native yield identical Kernel state for " + reason, t => {
    const config = { ...scene, items: materials.slice(0, 1), bodies: [{ ...scene.bodies[0], ...changes }, ...scene.bodies.slice(1)] };
    const { db } = fixture(t, config);
    const { db: baseline } = fixture(t, config);
    auto(baseline, "A", code);
    d.submitHumanRun(db, d.requestControl(db, "A"), { source: code });
    for (let i = 0; i < 3; i++) {
      d.tick(db);
      d.tick(baseline);
    }
    const { state } = replay(db);
    const body = state.bodies.get("A");
    assert.equal(body.lastResult.reason, reason);
    assert.equal(body.energyLedger.spent, cost);
    assert.equal(state.stats.craftsCompleted, 0);
    assert.deepEqual(state, d.inspectStore(baseline).runtime.state);
    assert.deepEqual(d.listMockAcceptances(db), []);
    assert.equal(d.inspectStore(db).head.nativeHistory, undefined);
  });
}

test("strong sensing cannot secretly replace a Wake while control is requested", t => {
  const { db } = fixture(t);
  const old = send(db, "A", pick);
  const { token } = d.requestControl(db, "A");
  auto(db, "B", pick);
  d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 2 } });
  const status = d.inspectControl(db, "A");
  assert.equal(status.waiting, "wake_superseded");
  assert.throws(() => d.submitHumanRun(db, status, { source: move }), /superseded/);
  assert.throws(() => d.dispatchNativeWake(db, "A", () => null, { replace: true }), /manual/);
  assert.throws(() => d.deliverNativeWakeReply(db, old), /inactive/);
  assert.equal(d.listMockAcceptances(db).length, 2);
  d.releaseControl(db, "A", token);
  assert.equal(d.inspectStore(db).head.sensedEdges.A.length, 1);
});

test("human proposal stays quarantined across compiler uncertainty and handback", t => {
  const f = fixture(t, { ...scene, items: materials });
  const state = d.requestControl(f.db, "A");
  const key = d.submitHumanRun(f.db, state, { source: propose });
  d.tick(f.db);
  const old = d.dispatchCompiler(f.db, "A", () => '{"status":"reject"}');
  f.db.close();
  const db = f.db = d.openStore(f.file);
  d.recover(db);
  assert.equal(d.releaseControl(db, "A", state.token).waiting, "compiler_unknown");
  assert.throws(() => d.deliverCompilerReply(db, old), /inactive/);
  assert.throws(() => d.dispatchCompiler(db, "A", () => null), /not staged/);
  assert.throws(() => send(db, "A", move), /busy/);
  auto(db, "B", move);
  auto(db, "C", move);
  d.tick(db);
  const { head } = d.inspectStore(db);
  assert.equal(head.holds[key.idempotencyKey].source, "human");
  assert.equal(head.holds[key.idempotencyKey].mockUnits, 0);
  assert.equal(head.nativeHistory.length, 0);
  assert.equal(d.listMockAcceptances(db).filter(r => r.kind === "compiler_proposal").length, 1);
  const { state: world } = replay(db);
  assert.equal(world.stats.craftsCompleted, 0);
  assert.equal(world.bodies.get("A").job.kind, "compiling");
  assert.equal(world.bodies.get("B").x, 5);
  assert.equal(world.bodies.get("C").x, 4);
});
