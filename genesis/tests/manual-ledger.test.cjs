// Focused integration, parity, restart, concurrency, isolation, and tamper tests for the
// opt-in combined manual-control + durable native-history ledger format
// (genesis.creature.dispatcher.manual.v2).
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original project integration test suite against d6d9d8aa742b86304ec452f801dc30b282bf98d1
//   and audited ledger commit 880b3cf3337118553655bb33ad7715d4dff521e9.
// - Fixtures adapted from genesis/tests/manual-control.test.cjs,
//   genesis/tests/durable-history.test.cjs, genesis/tests/cell-capacity.test.cjs, and
//   genesis/tests/hunger-projection.test.cjs. Built-in node:test and node:sqlite only;
//   zero third-party packages, zero network/API calls.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");
const native = require("../creature-native.cjs");

const DISPATCHER_PATH = path.join(__dirname, "..", "creature-dispatcher.cjs");
const WORKER_ENV = { SystemRoot: process.env.SystemRoot };
const EMPTY_CHAIN_DIGEST = world.sha256Hex("genesis.native_history.empty.v1");

const threeBodyScene = {
  map: Array(7).fill("......."),
  visibility: 2,
  manufacturing: true,
  hungerProjection: true,
  halfLife: 24,
  initialConflictOffset: 1,
  cellCapacityStudy: { version: "slots-v3", piles: [{ x: 3, z: 1 }] },
  bodies: [
    { id: "A", x: 2, z: 2, S: 46, E: 40 },
    { id: "B", x: 4, z: 2, S: 90, E: 40 },
    { id: "C", x: 3, z: 3, S: 90, E: 40 },
  ],
  bushes: [
    { id: "private-bush-a", x: 3, z: 2, berries: 2, regenEvery: 4 },
    { id: "private-bush-b", x: 5, z: 2, berries: 2, regenEvery: 4 },
  ],
  items: [
    { id: "a-stick", type: "stick", holder: "A" },
    { id: "a-fiber", type: "fiber", holder: "A" },
  ],
};

function makeTempDir(prefix = "genesis-manual-ledger-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeStore(t, scene = threeBodyScene, options = { manualControl: true, historyStorage: "ledger" }) {
  const dir = makeTempDir();
  const file = path.join(dir, "test.db");
  d.initStore(file, scene, options);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, file };
}

function withDb(file, fn) {
  const db = d.openStore(file);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function choice(id, code) {
  return {
    finish_reason: "tool_calls",
    message: {
      role: "assistant",
      content: null,
      reasoning_content: "discard-reasoning",
      tool_calls: [
        {
          id,
          type: "function",
          function: { name: "run", arguments: JSON.stringify({ code }) },
        },
      ],
    },
  };
}

function send(db, actor, id, code, opts = {}) {
  return d.dispatchNativeWake(db, actor, () => choice(id, code), opts);
}

function auto(db, actor, id, code, opts = {}) {
  const rec = send(db, actor, id, code, opts);
  const res = d.deliverNativeWakeReply(db, rec);
  assert.equal(res.accepted, true, JSON.stringify(res));
  return rec;
}

function rawEnvelope(db) {
  return db.prepare("SELECT envelope FROM head WHERE id = 1").get().envelope;
}

function rewriteHead(db, mutatePayload) {
  const env = JSON.parse(rawEnvelope(db));
  mutatePayload(env.payload);
  env.digest = world.sha256Hex(world.canonicalJson(env.payload));
  db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(JSON.stringify(env));
}

function normalizedTurns(turns) {
  return turns.map((turn) => ({
    runGeneration: turn.key.runGeneration,
    actorId: turn.key.actorId,
    epoch: turn.key.epoch,
    kind: turn.key.kind,
    messages: turn.messages,
  }));
}

function computeActorChainDigest(prev, actorId, actorSeq, key, toolCallId, turnDigest) {
  return world.sha256Hex(
    world.canonicalJson({
      prev,
      actorId,
      actorSeq,
      epoch: key.epoch,
      idempotencyKey: key.idempotencyKey,
      toolCallId,
      turnDigest,
    })
  );
}

function computeGlobalChainDigest(prev, seq, actorId, actorSeq, key, toolCallId, turnDigest) {
  return world.sha256Hex(
    world.canonicalJson({
      prev,
      seq,
      actorId,
      actorSeq,
      epoch: key.epoch,
      idempotencyKey: key.idempotencyKey,
      toolCallId,
      turnDigest,
    })
  );
}

function runChildExit(file, script) {
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `
      const d = require(${JSON.stringify(DISPATCHER_PATH)});
      const db = d.openStore(process.argv[1]);
      const choice = ${choice};
      const exit = () => process.exit(71);
      d.recover(db);
      ${script}
      `,
      file,
    ],
    { cwd: path.join(__dirname, ".."), encoding: "utf8", timeout: 15000, env: WORKER_ENV }
  );
  assert.equal(child.status, 71, child.stderr || child.stdout);
}

function spawnAndKill(file, script) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "-e",
        `
        const fs = require("node:fs");
        const d = require(${JSON.stringify(DISPATCHER_PATH)});
        const db = d.openStore(process.argv[1]);
        const choice = ${choice};
        const arm = () => {
          fs.writeSync(1, "ARMED\\n");
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
        };
        d.recover(db);
        ${script}
        `,
        file,
      ],
      { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: WORKER_ENV }
    );
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = setTimeout(() => {
      if (!killed) child.kill("SIGKILL");
      reject(new Error(`Timed out waiting for ARMED. stdout=${stdout} stderr=${stderr}`));
    }, 15000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      if (!killed && stdout.includes("ARMED\n")) {
        killed = true;
        child.kill("SIGKILL");
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (!killed) {
        reject(new Error(`Child exited before ARMED (code=${code}, signal=${signal}): ${stderr}`));
      } else {
        resolve({ code, signal });
      }
    });
  });
}

function acceptHookCompiler(request) {
  return JSON.stringify({
    status: "accept",
    artifact: {
      id: "harvest_hook",
      inputs: request.inputs,
      steps: ["bind"],
      duration: 4,
      output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
    },
  });
}

function runInterleavedScenario(file) {
  return withDb(file, (db) => {
    const stim = { strength: 3, senseThreshold: 1, interruptThreshold: 2 };

    // A starts a two-step Soul Wake; human requests takeover while wake_sent.
    const a1 = send(db, "A", "a-soul-1", 'self.move("west")\nreturn self.move("west")');
    const pending = d.requestControl(db, "A");
    assert.equal(pending.waiting, "wake_sent");
    assert.throws(() => d.submitHumanRun(db, pending, { source: "return self.wait()" }), /wake_sent/);

    // Deliver A's in-flight Soul Wake after a sub-interrupt edge stimulus while B/C proceed.
    auto(db, "B", "b-1", "return self.take(self.sense().nearby[0])", { lang: "py" });
    auto(db, "C", "c-1", 'return self.move("east");', { lang: "js" });
    d.tick(db, { stimulus: { strength: 1, senseThreshold: 1, interruptThreshold: 3 } });

    // Deliver A's in-flight Soul Wake -> wake_ready -> vm_active while B/C proceed.
    assert.equal(d.deliverNativeWakeReply(db, a1).accepted, true);
    assert.equal(d.inspectControl(db, "A").waiting, "wake_ready");
    d.tick(db, { stimulus: stim });
    assert.equal(d.inspectControl(db, "A").waiting, "vm_active");
    // Strong stimulus while A's VM is active must queue sensed edge without interrupting VM.
    auto(db, "B", "b-2", "return self.eat(self.sense().self.items[0])", { lang: "py" });
    d.tick(db, { stimulus: stim });
    auto(db, "C", "c-2", 'return self.move("north");', { lang: "js" });
    d.tick(db, { stimulus: stim });
    d.tick(db, { stimulus: stim });

    // A is now ready for human takeover; verify hungerProjection hides S and exposes hungry: true.
    const ready = d.inspectControl(db, "A");
    assert.equal(ready.waiting, null);
    assert.equal(ready.token, pending.token);
    assert.equal(Object.hasOwn(ready.view.self, "S"), false);
    assert.equal(ready.view.self.hungry, true);
    assert.deepEqual(d.inspectCreatureView(db, "A").view, ready.view);
    assert.ok(d.inspectStore(db).runtime.state.bodies.get("A").S < 50);

    // Legacy reserveWake and Soul dispatch while under manual control are blocked.
    assert.throws(() => d.reserveWake(db, "A"), /native/);
    assert.throws(() => send(db, "A", "blocked", "return self.wait()"), /manual/);

    // Human moves A back next to bush (3,2) -> (2,2), takes & eats a berry (clearing hungry),
    // proposes harvest_hook, and returns a private note that must never leak to Soul history.
    const humanWalkKey = d.submitHumanRun(db, ready, {
      source: [
        'self.move("east")',
        'self.move("east")',
        "v = self.sense()",
        "b = None",
        "for o in v.nearby:",
        '    if o.kind == "bush":',
        "        b = o",
        "berry = self.take(b)",
        "self.eat(berry)",
        'return "human-private-note"',
      ].join("\n"),
      lang: "py",
    });
    assert.equal(d.inspectStore(db).head.holds[humanWalkKey.idempotencyKey].source, "human");
    assert.equal(d.inspectStore(db).head.holds[humanWalkKey.idempotencyKey].mockUnits, 0);
    // Tick through the 5 actions (2 moves, take, eat, return) while B moves east.
    auto(db, "B", "b-3", 'return self.move("east")', { lang: "py" });
    for (let i = 0; i < 6; i++) d.tick(db, { stimulus: stim });

    const readyCraft = d.inspectControl(db, "A");
    assert.equal(readyCraft.waiting, null);
    assert.equal(readyCraft.view.self.x, 0);
    assert.equal(readyCraft.view.self.z, 0);
    assert.equal(Object.hasOwn(readyCraft.view.self, "S"), false);
    assert.equal(Object.hasOwn(readyCraft.view.self, "hungry"), false);
    assert.ok(d.inspectStore(db).runtime.state.bodies.get("A").S >= 50);

    const proposeSource = [
      "v = self.sense()",
      "stick = None",
      "fiber = None",
      "for it in v.self.items:",
      '    if it.kind == "stick":',
      "        stick = it",
      '    if it.kind == "fiber":',
      "        fiber = it",
      'return v.self.workshop.propose([{"item": stick, "qty": 1}, {"item": fiber, "qty": 1}], "bind", "hook")',
    ].join("\n");
    const humanCraftKey = d.submitHumanRun(db, readyCraft, { source: proposeSource, lang: "py" });
    assert.equal(d.inspectStore(db).head.holds[humanCraftKey.idempotencyKey].source, "human");
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, "compiler_staged");
    const compReceipt = d.dispatchCompiler(db, "A", acceptHookCompiler);
    assert.equal(d.inspectControl(db, "A").waiting, "compiler_sent");
    d.deliverCompilerReply(db, compReceipt);
    // Hand control back while crafting is pending; job must still complete safely.
    assert.equal(d.releaseControl(db, "A", readyCraft.token).waiting, "compiler_ready");
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, "craft");
    d.tick(db);
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, "vm_active");
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, null);

    // Soul resumes on A and sees legal updated local observation with zero synthetic human turn.
    const a2 = send(db, "A", "a-soul-2", 'return self.move("south")', { lang: "py" });
    assert.equal(d.deliverNativeWakeReply(db, a2).accepted, true);
    d.tick(db);
    d.tick(db);

    const raw = JSON.parse(rawEnvelope(db));
    const inspected = d.inspectStore(db);
    const history = d.listNativeHistory(db);
    const historyA = d.listNativeHistory(db, { actorId: "A" });
    const rows = d.listMockAcceptances(db);
    const replay = d.replayControl(db);
    assert.equal(replay.source, "history_replay");
    assert.deepEqual(replay.state, inspected.runtime.state);
    const mockRaw =
      raw.payload.format === d.CONTROL_LEDGER_FORMAT
        ? db.prepare("SELECT kind, request, request_ref FROM mock_service ORDER BY seq ASC").all()
        : db.prepare("SELECT kind, request, NULL AS request_ref FROM mock_service ORDER BY seq ASC").all();

    return { raw, inspected, history, historyA, rows, replay, mockRaw, humanWalkKey, humanCraftKey };
  });
}

test("1. format matrix, defaults, option validation, and legacy boundaries", (t) => {
  const dir = makeTempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.throws(
    () => d.initStore(path.join(dir, "bad-storage.db"), threeBodyScene, { historyStorage: "bogus" }),
    /Invalid historyStorage/
  );
  assert.throws(
    () => d.initStore(path.join(dir, "bad-manual.db"), threeBodyScene, { manualControl: "yes" }),
    /Invalid manualControl/
  );

  // Default v1: unchanged, no control, no ledger table.
  const v1File = path.join(dir, "v1.db");
  d.initStore(v1File, threeBodyScene);
  withDb(v1File, (db) => {
    const { head } = d.inspectStore(db);
    assert.equal(head.format, d.DISPATCHER_FORMAT);
    assert.equal(head.control, undefined);
    assert.equal(head.historyLedger, undefined);
    assert.throws(() => d.requestControl(db, "A"), /disabled/);
    assert.equal(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'native_history'").get(),
      undefined
    );
  });

  // manual.v1: control enabled, inline history, no ledger table.
  const m1File = path.join(dir, "m1.db");
  d.initStore(m1File, threeBodyScene, { manualControl: true });
  withDb(m1File, (db) => {
    const { head } = d.inspectStore(db);
    assert.equal(head.format, d.CONTROL_FORMAT);
    assert.equal(head.historyLedger, undefined);
    assert.ok(head.control && head.control.A === null);
    assert.throws(() => d.reserveWake(db, "A"), /native/);
    assert.equal(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'native_history'").get(),
      undefined
    );
  });

  // v2: ledger enabled, control disabled.
  const v2File = path.join(dir, "v2.db");
  d.initStore(v2File, threeBodyScene, { historyStorage: "ledger" });
  withDb(v2File, (db) => {
    const { head } = d.inspectStore(db);
    assert.equal(head.format, d.DISPATCHER_LEDGER_FORMAT);
    assert.equal(head.control, undefined);
    assert.equal(head.nativeHistory, undefined);
    assert.equal(head.historyLedger.count, 0);
    assert.throws(() => d.requestControl(db, "A"), /disabled/);
  });

  // manual.v2: both enabled, legacy reserveWake/dispatchWake rejected.
  const m2File = path.join(dir, "m2.db");
  d.initStore(m2File, threeBodyScene, { manualControl: true, historyStorage: "ledger" });
  withDb(m2File, (db) => {
    const { head } = d.inspectStore(db);
    assert.equal(head.format, d.CONTROL_LEDGER_FORMAT);
    assert.equal(head.nativeHistory, undefined);
    assert.equal(head.historyLedger.count, 0);
    assert.ok(head.control && head.control.A === null);
    assert.throws(() => d.reserveWake(db, "A"), /native/);
    assert.throws(() => d.dispatchWake(db, "A", () => ({ source: "return self.wait()" })), /native/);
  });
});

test("2. three-Creature interleaved scenario (slots-v3 + hungerProjection + manufacturing) matches manual.v1 byte-for-byte", (t) => {
  const m1Store = makeStore(t, threeBodyScene, { manualControl: true, historyStorage: "inline" });
  const m2Store = makeStore(t, threeBodyScene, { manualControl: true, historyStorage: "ledger" });

  const m1 = runInterleavedScenario(m1Store.file);
  const m2 = runInterleavedScenario(m2Store.file);

  assert.equal(m1.raw.payload.format, d.CONTROL_FORMAT);
  assert.equal(m2.raw.payload.format, d.CONTROL_LEDGER_FORMAT);
  assert.equal(m2.raw.payload.nativeHistory, undefined);
  assert.equal(m2.inspected.head.nativeHistory, undefined);
  assert.equal(m2.raw.payload.historyLedger.count, m2.history.length);

  // Exact normalized history parity; zero synthetic human turns for A.
  assert.deepEqual(normalizedTurns(m2.history), normalizedTurns(m1.history));
  assert.equal(m2.historyA.length, 2);
  assert.deepEqual(
    m2.historyA.map((turn) => turn.messages[1].tool_calls[0].id),
    ["a-soul-1", "a-soul-2"]
  );
  assert.deepEqual(
    m2.replay.settlements.filter((r) => r.actor === "A").map((r) => r.source),
    ["mock_model", "mock_model", "human", "human", "human", "human", "human", "human", "mock_model"]
  );
  assert.deepEqual(
    m2.replay.settlements.map((r) => ({ actor: r.actor, tick: r.tick, source: r.source, result: r.result })),
    m1.replay.settlements.map((r) => ({ actor: r.actor, tick: r.tick, source: r.source, result: r.result }))
  );

  // Exact mock_service logical request parity and raw storage shape.
  assert.equal(m2.rows.length, m1.rows.length);
  for (let i = 0; i < m2.rows.length; i++) {
    assert.equal(m2.rows[i].kind, m1.rows[i].kind);
    assert.equal(m2.rows[i].binding.actorId, m1.rows[i].binding.actorId);
    assert.equal(m2.rows[i].binding.epoch, m1.rows[i].binding.epoch);
    const c1 = world.canonicalJson(m1.rows[i].request);
    const c2 = world.canonicalJson(m2.rows[i].request);
    assert.equal(c2, c1);
    assert.equal(world.sha256Hex(c2), world.sha256Hex(c1));
    if (m2.rows[i].kind === "wake_intent") {
      assert.equal(m2.mockRaw[i].request, null);
      assert.notEqual(m2.mockRaw[i].request_ref, null);
    } else {
      assert.notEqual(m2.mockRaw[i].request, null);
      assert.equal(m2.mockRaw[i].request_ref, null);
    }
  }

  // Human wakes have zero mock_service rows and zero native_history entries.
  const mockKeys = new Set(m2.rows.map((r) => r.idempotencyKey));
  const ledgerKeys = new Set(m2.history.map((turn) => turn.key.idempotencyKey));
  for (const hk of [m2.humanWalkKey.idempotencyKey, m2.humanCraftKey.idempotencyKey]) {
    assert.equal(mockKeys.has(hk), false);
    assert.equal(ledgerKeys.has(hk), false);
    assert.equal(m2.inspected.head.holds[hk].source, "human");
    assert.equal(m2.inspected.head.holds[hk].mockUnits, 0);
  }

  // Next Soul request for A sees exact prior native pair, updated legal physical state,
  // cleared hungry flag, crafted harvest_hook, and zero private thought/S/bush name.
  const aRows = m2.rows.filter((r) => r.kind === "wake_intent" && r.binding.actorId === "A");
  assert.equal(aRows.length, 2);
  assert.deepEqual(aRows[1].request.messages.map((m) => m.role), ["user", "assistant", "tool", "user"]);
  assert.equal(aRows[1].request.messages[2].tool_call_id, "a-soul-1");
  const nextUser = JSON.parse(aRows[1].request.messages[3].content);
  assert.equal(Object.hasOwn(nextUser.view.self, "S"), false);
  assert.equal(Object.hasOwn(nextUser.view.self, "hungry"), false);
  assert.equal(nextUser.view.self.x, 0);
  assert.equal(nextUser.view.self.z, 0);
  assert.ok(nextUser.view.self.items.some((it) => it.kind === "harvest_hook"));
  assert.doesNotMatch(JSON.stringify(m2.rows), /human-private-note|discard-reasoning|private-bush-a|private-bush-b/);
  assert.doesNotMatch(JSON.stringify(m2.history), /human-private-note|discard-reasoning|private-bush-a|private-bush-b/);

  // Exact world checkpoint parity and full Kernel replay.
  assert.equal(
    world.canonicalJson(world.saveCheckpoint(m2.inspected.runtime.state)),
    world.canonicalJson(world.saveCheckpoint(m1.inspected.runtime.state))
  );
  assert.deepEqual(
    world.replay(threeBodyScene, m2.inspected.runtime.state.journal),
    m2.inspected.runtime.state
  );
});

test("3. slots-v3 crowding, starvation corpse, bounded displacement, and human/Soul looting across restart", (t) => {
  const crowdScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [{ x: 5, z: 2 }] },
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 3, z: 2, S: 11, E: 40 },
      { id: "C", x: 4, z: 2, S: 80, E: 40 },
    ],
    bushes: [],
    items: [
      ...[[3, 2], [3, 1], [3, 3], [2, 2], [4, 2]].map(([x, z], i) => ({ id: `wood-${i}`, type: "stick", x, z })),
      { id: "store-fiber", type: "fiber", qty: 2, x: 5, z: 2 },
      { id: "corpse-fiber", type: "fiber", qty: 3, holder: "B" },
      { id: "corpse-stick", type: "stick", holder: "B" },
      { id: "corpse-berry", type: "berry", holder: "B" },
      { id: "corpse-stone", type: "stone", holder: "B" },
    ],
  };

  const store = makeStore(t, crowdScene);
  withDb(store.file, (db) => {
    // B starves on tick 1; items displace under slots-v3 and B becomes a 4-slot corpse.
    d.tick(db);
    const { runtime } = d.inspectStore(db);
    assert.equal(runtime.state.bodies.get("B").alive, false);
    const corpseItems = [...runtime.state.items.values()].filter(
      (it) => it.loc.kind === "corpse" && it.loc.id === "B"
    );
    assert.equal(corpseItems.length, 4);
    assert.ok(runtime.state.events.some((e) => e.kind === "displaced"));
  });

  // Restart and recover; human A takes a contained item from B's corpse, then hands back to Soul.
  withDb(store.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    const req = d.requestControl(db, "A");
    assert.equal(req.waiting, null);
    assert.ok(req.view.nearby.some((o) => o.kind === "corpse"));
    assert.ok(req.view.nearby.some((o) => o.contained === true && o.kind === "berry"));
    assert.equal(Object.hasOwn(req.view.self, "S"), false);

    d.submitHumanRun(db, req, {
      source: [
        "v = self.sense()",
        "loot = None",
        "for o in v.nearby:",
        '    if o.get("contained") and o.kind == "berry":',
        "        loot = o",
        "return self.take(loot)",
      ].join("\n"),
      lang: "py",
    });
    d.tick(db);
    d.tick(db);
    d.releaseControl(db, "A", req.token);

    // Soul C moves west/south or waits; Soul A observes the looted berry in inventory without synthetic human history.
    auto(db, "C", "c-wait", "return self.wait()", { lang: "js" });
    const aNext = send(db, "A", "a-after-loot", "return self.wait()", { lang: "py" });
    assert.equal(d.deliverNativeWakeReply(db, aNext).accepted, true);
    d.tick(db);
    d.tick(db);

    const { runtime, head, nativeHistory } = d.inspectStore(db);
    assert.deepEqual(nativeHistory.map((turn) => turn.messages[1].tool_calls[0].id), ["a-after-loot", "c-wait"]);
    assert.equal(head.historyLedger.count, 2);
    const aRow = d.listMockAcceptances(db).find((r) => r.binding.actorId === "A");
    const aObs = JSON.parse(aRow.request.messages[0].content);
    assert.ok(aObs.view.self.items.some((it) => it.kind === "berry"));
    const remaining = [...runtime.state.items.values()].filter(
      (it) => it.loc.kind === "corpse" && it.loc.id === "B"
    );
    assert.equal(remaining.length, 3);
    assert.deepEqual(d.replayControl(db).state, runtime.state);
    assert.deepEqual(world.replay(crowdScene, runtime.state.journal), runtime.state);
  });
});

test("4. wake/compiler unknown isolation, wake_superseded replacement, and stale reply rejection", (t) => {
  // 4a: Lost Wake admission -> recover -> wake_unknown; peers B/C keep advancing in ledger.
  const wakeStore = makeStore(t);
  let lostReceipt;
  withDb(wakeStore.file, (db) => {
    lostReceipt = send(db, "A", "a-lost", "return self.wait()");
  });
  withDb(wakeStore.file, (db) => {
    const q1 = d.recover(db);
    assert.equal(q1.quarantined.length, 1);
    assert.equal(q1.quarantined[0].actorId, "A");
    assert.deepEqual(d.recover(db).quarantined, []);
    const pending = d.requestControl(db, "A");
    assert.equal(pending.waiting, "wake_unknown");
    assert.throws(() => d.submitHumanRun(db, pending, { source: "return self.wait()" }), /wake_unknown/);
    assert.throws(() => d.deliverNativeWakeReply(db, lostReceipt), /inactive/);
    d.releaseControl(db, "A", pending.token);
    assert.throws(() => send(db, "A", "a-retry", "return self.wait()"), /occupied/);

    auto(db, "B", "b-1", 'return self.move("east")');
    auto(db, "C", "c-1", 'return self.move("east");', { lang: "js" });
    d.tick(db);
    d.tick(db);
    assert.deepEqual(d.listNativeHistory(db).map((turn) => turn.key.actorId), ["B", "C"]);
    assert.equal(d.listMockAcceptances(db).length, 3);
  });

  // 4b: external_unknown native reply -> wake_unknown isolated.
  const extStore = makeStore(t);
  withDb(extStore.file, (db) => {
    const ext = d.dispatchNativeWake(db, "A", () => null);
    assert.equal(d.deliverNativeWakeReply(db, ext).reason, "external_unknown");
    const st = d.requestControl(db, "A");
    assert.equal(st.waiting, "wake_unknown");
    assert.equal(d.listNativeHistory(db).length, 0);
    assert.equal(d.listMockAcceptances(db).length, 1);
  });

  // 4c: Strong stimulus supersedes in-flight Wake while control requested; release allows explicit Soul replace.
  const supStore = makeStore(t);
  withDb(supStore.file, (db) => {
    const oldA = send(db, "A", "a-old", "return self.wait()");
    const pending = d.requestControl(db, "A");
    auto(db, "B", "b-take", "return self.take(self.sense().nearby[0])");
    d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 2 } });
    const st = d.inspectControl(db, "A");
    assert.equal(st.waiting, "wake_superseded");
    assert.throws(() => d.submitHumanRun(db, st, { source: "return self.wait()" }), /superseded/);
    assert.throws(() => send(db, "A", "a-rep-blocked", "return self.wait()", { replace: true }), /manual/);
    assert.throws(() => d.deliverNativeWakeReply(db, oldA), /inactive/);

    d.releaseControl(db, "A", pending.token);
    const rep = send(db, "A", "a-rep", "return self.wait()", { replace: true });
    assert.equal(d.deliverNativeWakeReply(db, rep).accepted, true);
    d.tick(db);
    d.tick(db);
    assert.equal(d.listMockAcceptances(db).length, 3);
    // Duplicate tool_call_id from a prior turn is rejected after completion.
    const dup = send(db, "A", "a-rep", "return self.wait()");
    assert.equal(d.deliverNativeWakeReply(db, dup).reason, "duplicate_call_id");
    assert.deepEqual(d.listNativeHistory(db).map((turn) => turn.key.actorId), ["B", "A"]);
  });

  // 4d: Human-proposed compiler uncertainty stays quarantined across release; peers progress.
  const compStore = makeStore(t);
  const proposeSource = [
    "v = self.sense()",
    "stick = None",
    "fiber = None",
    "for it in v.self.items:",
    '    if it.kind == "stick":',
    "        stick = it",
    '    if it.kind == "fiber":',
    "        fiber = it",
    'return v.self.workshop.propose([{"item": stick, "qty": 1}, {"item": fiber, "qty": 1}], "bind", "hook")',
  ].join("\n");
  let humanKey;
  let oldComp;
  withDb(compStore.file, (db) => {
    const req = d.requestControl(db, "A");
    humanKey = d.submitHumanRun(db, req, { source: proposeSource, lang: "py" });
    d.tick(db);
    oldComp = d.dispatchCompiler(db, "A", () => '{"status":"reject"}');
    assert.throws(
      () => d.deliverCompilerReply(db, { ...oldComp, raw: '{"status":"accept"}' }),
      /mock mismatch/
    );
    // Save token before closing to simulate crash while compiler_sent.
    assert.ok(req.token);
  });
  withDb(compStore.file, (db) => {
    const q = d.recover(db);
    assert.equal(q.quarantined.length, 1);
    assert.equal(q.quarantined[0].kind, "compiler_proposal");
    const st = d.inspectControl(db, "A");
    assert.equal(st.waiting, "compiler_unknown");
    assert.throws(() => d.deliverCompilerReply(db, oldComp), /inactive/);
    assert.throws(() => d.dispatchCompiler(db, "A", () => null), /not staged/);
    d.releaseControl(db, "A", st.token);
    assert.throws(() => send(db, "A", "a-busy", "return self.wait()"), /busy/);
    auto(db, "B", "b-ok", 'return self.move("east")');
    auto(db, "C", "c-ok", 'return self.move("east");', { lang: "js" });
    d.tick(db);
    d.tick(db);
    assert.equal(d.inspectStore(db).head.holds[humanKey.idempotencyKey].source, "human");
    assert.equal(d.listNativeHistory(db).filter((turn) => turn.key.actorId === "A").length, 0);
    assert.equal(d.listNativeHistory(db).length, 2);
    assert.equal(d.listMockAcceptances(db).filter((r) => r.kind === "compiler_proposal").length, 1);
  });
});

test("5. true SIGKILL rollbacks, concurrent atomic commit contention, and oversized VM fault isolation", async (t) => {
  // 5a: SIGKILL before tick closing Soul turn alongside human action rolls back head AND native_history.
  const tickStore = makeStore(t);
  withDb(tickStore.file, (db) => {
    auto(db, "B", "b-settle", "return self.wait()");
    const req = d.requestControl(db, "A");
    d.submitHumanRun(db, req, { source: 'return self.move("west")' });
    d.tick(db);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
  });
  await spawnAndKill(tickStore.file, "d.tick(db, { onBeforeCommit: arm });");
  withDb(tickStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
    assert.equal(d.inspectStore(db).head.historyLedger.count, 0);
    d.tick(db);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 1);
    assert.equal(d.inspectStore(db).head.historyLedger.count, 1);
    assert.deepEqual(d.replayControl(db).state, d.inspectStore(db).runtime.state);
  });

  // 5b: SIGKILL before compile_error admission commit rolls back head AND native_history.
  const ceStore = makeStore(t);
  const badReply = choice("ce-bad", "break");
  await spawnAndKill(
    ceStore.file,
    `
    const rec = d.dispatchNativeWake(db, "B", () => (${JSON.stringify(badReply)}));
    d.deliverNativeWakeReply(db, rec, { onBeforeCommit: arm });
    `
  );
  withDb(ceStore.file, (db) => {
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
    assert.equal(d.recover(db).quarantined.length, 1);
    assert.equal(d.inspectStore(db).head.wakes.B.status, "unknown");
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
  });

  // 5c: SIGKILL before submitHumanRun commit leaves waiting: null and wakeEpochs unchanged.
  const humanStore = makeStore(t);
  let hToken;
  withDb(humanStore.file, (db) => {
    hToken = d.requestControl(db, "A").token;
  });
  await spawnAndKill(
    humanStore.file,
    `
    const ready = d.inspectControl(db, "A");
    d.submitHumanRun(db, ready, { source: "return self.wait()" }, { onBeforeCommit: arm });
    `
  );
  withDb(humanStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    const after = d.inspectControl(db, "A");
    assert.equal(after.token, hToken);
    assert.equal(after.waiting, null);
    assert.equal(d.inspectStore(db).head.wakeEpochs.A, 0);
  });

  // 5d: Concurrent atomic commits across two connections & two child processes serialize cleanly.
  const raceStore = makeStore(t);
  let raceReady;
  withDb(raceStore.file, (db) => {
    raceReady = d.requestControl(db, "A");
  });
  const db1 = d.openStore(raceStore.file);
  const db2 = d.openStore(raceStore.file);
  try {
    let won = 0;
    let lost = 0;
    for (const conn of [db1, db2]) {
      try {
        d.submitHumanRun(conn, raceReady, { source: 'return self.move("west")' });
        won++;
      } catch (err) {
        assert.match(err.message, /wake_ready|stale/);
        lost++;
      }
    }
    assert.equal(won, 1);
    assert.equal(lost, 1);
    assert.equal(d.inspectStore(db1).head.wakeEpochs.A, 1);
  } finally {
    db1.close();
    db2.close();
  }

  // Two-process race between submitHumanRun and releaseControl on the same token.
  const procRace = makeStore(t);
  let procReady;
  withDb(procRace.file, (db) => {
    procReady = d.requestControl(db, "A");
  });
  const workerScript = (mode) => `
    const d = require(${JSON.stringify(DISPATCHER_PATH)});
    const db = d.openStore(process.argv[1]);
    const ready = ${JSON.stringify(procReady)};
    try {
      if (${JSON.stringify(mode)} === "submit") d.submitHumanRun(db, ready, { source: "return self.wait()" });
      else d.releaseControl(db, "A", ready.token);
      process.stdout.write("OK");
    } catch (err) {
      process.stdout.write("ERR:" + err.message);
    } finally {
      db.close();
    }
  `;
  const runProc = (mode) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ["-e", workerScript(mode), procRace.file], {
        cwd: path.join(__dirname, ".."),
        stdio: ["ignore", "pipe", "pipe"],
        env: WORKER_ENV,
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (c) => (out += c.toString("utf8")));
      child.stderr.on("data", (c) => (err += c.toString("utf8")));
      child.on("close", (code) => resolve({ code, out, err }));
    });
  const [rSub, rRel] = await Promise.all([runProc("submit"), runProc("release")]);
  assert.equal(rSub.code, 0, rSub.err);
  assert.equal(rRel.code, 0, rRel.err);
  assert.ok(rSub.out === "OK" || rRel.out === "OK");
  withDb(procRace.file, (db) => {
    const st = d.inspectControl(db, "A");
    if (rSub.out === "OK" && rRel.out === "OK") {
      // Serialized submit then release, OR release then submit (impossible because release clears token).
      assert.equal(st.token, null);
      assert.equal(st.waiting, "wake_ready");
    } else if (rSub.out === "OK") {
      assert.equal(st.waiting, "wake_ready");
    } else {
      assert.match(rSub.out, /stale control/);
      assert.equal(st.token, null);
      assert.equal(st.waiting, null);
    }
    assert.deepEqual(d.replayControl(db).state, d.inspectStore(db).runtime.state);
  });

  // 5e: Oversized 24-doubling VM state faults cleanly on BOTH human and Soul VMs while peer C progresses.
  const overStore = makeStore(t);
  const bigCode = ['s = "x"', "i = 0", "while i < 24:", "    s = s + s", "    i = i + 1", "return s"].join("\n");
  runChildExit(
    overStore.file,
    `
    const req = d.requestControl(db, "A");
    d.submitHumanRun(db, req, { source: ${JSON.stringify(bigCode)} });
    const bRec = d.dispatchNativeWake(db, "B", () => choice("b-big", ${JSON.stringify(bigCode)}));
    if (!d.deliverNativeWakeReply(db, bRec).accepted) process.exit(1);
    const cRec = d.dispatchNativeWake(db, "C", () => choice("c-ok", 'return self.move("east");'), { lang: "js" });
    if (!d.deliverNativeWakeReply(db, cRec).accepted) process.exit(1);
    d.tick(db);
    exit();
    `
  );
  withDb(overStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    d.tick(db);
    d.tick(db);
    const { head, runtime, nativeHistory } = d.inspectStore(db);
    assert.equal(head.wakes.A.vmError, "runtime_checkpoint_capacity");
    assert.equal(head.wakes.B.vmError, "runtime_checkpoint_capacity");
    assert.equal(runtime.state.bodies.get("C").x, 4);
    assert.deepEqual(nativeHistory.map((turn) => turn.key.actorId), ["B", "C"]);
    const resB = JSON.parse(nativeHistory[0].messages[2].content);
    assert.equal(resB.status, "fault");
    assert.ok(!("value" in resB));
    assert.deepEqual(d.replayControl(db).state, runtime.state);
  });
});

test("6. fail-closed tamper and cross-format boundaries on manual.v2", (t) => {
  const base = makeStore(t);
  let humanKey;
  withDb(base.file, (db) => {
    const req = d.requestControl(db, "A");
    humanKey = d.submitHumanRun(db, req, { source: 'return self.move("west")' });
    auto(db, "B", "b-1", "return self.wait()");
    d.tick(db);
    d.tick(db);
  });

  function cloneAndCheckAllClosed(label, mutate) {
    const copy = path.join(base.dir, `${label}.db`);
    fs.copyFileSync(base.file, copy);
    withDb(copy, (db) => {
      mutate(db);
      assert.throws(() => d.inspectStore(db), /./, `${label}: inspectStore`);
      assert.throws(() => d.inspectControl(db, "A"), /./, `${label}: inspectControl`);
      assert.throws(() => d.inspectCreatureView(db, "A"), /./, `${label}: inspectCreatureView`);
      assert.throws(() => d.replayControl(db), /./, `${label}: replayControl`);
      assert.throws(() => d.listNativeHistory(db), /./, `${label}: listNativeHistory`);
      assert.throws(() => d.listMockAcceptances(db), /./, `${label}: listMockAcceptances`);
      assert.throws(() => d.recover(db), /./, `${label}: recover`);
      assert.throws(() => d.tick(db), /./, `${label}: tick`);
    });
  }

  // 6a: Injecting a re-chained native_history turn for a human hold fails closed.
  cloneAndCheckAllClosed("inject-human-ledger", (db) => {
    const prev = db.prepare("SELECT * FROM native_history WHERE seq = 1").get();
    const user = { role: "user", content: world.canonicalJson({ lang: "py", sensed: [], view: { tick: 0 } }) };
    const assistant = {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "fake-human-id", type: "function", function: { name: "run", arguments: '{"code":"return 1"}' } }],
    };
    const tool = { role: "tool", tool_call_id: "fake-human-id", content: '{"wake":1,"observedTick":0,"status":"done"}' };
    const turn = { key: humanKey, messages: [user, assistant, tool] };
    const turnJson = world.canonicalJson(turn);
    const turnDigest = world.sha256Hex(turnJson);
    const actorChain = computeActorChainDigest(EMPTY_CHAIN_DIGEST, "A", 1, humanKey, "fake-human-id", turnDigest);
    const globalChain = computeGlobalChainDigest(prev.global_chain_digest, 2, "A", 1, humanKey, "fake-human-id", turnDigest);
    db.prepare(
      "INSERT INTO native_history(seq, actor_id, actor_seq, epoch, idempotency_key, tool_call_id, turn_json, turn_digest, actor_chain_digest, global_chain_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(2, "A", 1, 1, humanKey.idempotencyKey, "fake-human-id", turnJson, turnDigest, actorChain, globalChain);
    rewriteHead(db, (payload) => {
      payload.historyLedger.count = 2;
      payload.historyLedger.digest = globalChain;
      payload.historyLedger.actors.A = { count: 1, lastEpoch: 1, digest: actorChain };
    });
  });

  // 6b: Forging mock_service rows (request_ref or inline) referencing a human hold fails closed.
  const humanRefCopy = path.join(base.dir, "mock-human-ref.db");
  fs.copyFileSync(base.file, humanRefCopy);
  withDb(humanRefCopy, (db) => {
    const user = { role: "user", content: world.canonicalJson({ lang: "py", sensed: [], view: { tick: 0 } }) };
    const reqDigest = world.sha256Hex(world.canonicalJson({ tools: [native.tool], messages: [user] }));
    const ref = {
      format: "genesis.creature.mock_request_ref.v1",
      actorId: "A",
      prefixCount: 0,
      prefixDigest: EMPTY_CHAIN_DIGEST,
      toolsVersion: "genesis.native.run_tool.v1",
      toolsDigest: world.sha256Hex(world.canonicalJson([native.tool])),
      user,
      requestDigest: reqDigest,
    };
    db.prepare(
      "INSERT INTO mock_service(idempotency_key, kind, binding, request_ref, receipt) VALUES (?, ?, ?, ?, ?)"
    ).run(
      humanKey.idempotencyKey,
      "wake_intent",
      world.canonicalJson(humanKey),
      world.canonicalJson(ref),
      world.canonicalJson({ key: humanKey, reply: { status: "external_unknown" } })
    );
    assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service binding/);
  });

  const humanInlineCopy = path.join(base.dir, "mock-human-inline.db");
  fs.copyFileSync(base.file, humanInlineCopy);
  withDb(humanInlineCopy, (db) => {
    const req = { actorId: "A", tick: 0, view: {}, sensed: [] };
    db.prepare(
      "INSERT INTO mock_service(idempotency_key, kind, binding, request, receipt) VALUES (?, ?, ?, ?, ?)"
    ).run(
      humanKey.idempotencyKey,
      "wake_intent",
      world.canonicalJson(humanKey),
      world.canonicalJson(req),
      world.canonicalJson({ key: humanKey, program: { source: "return self.wait()", lang: "py" } })
    );
    assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service binding/);
  });

  // 6c: Flipping source, adding ledger fields to human wake, downgrading mock_model requestMode,
  // quarantining a human hold, and cross-format schema/metadata mismatches all fail closed.
  cloneAndCheckAllClosed("flip-source", (db) => {
    rewriteHead(db, (payload) => {
      payload.holds[humanKey.idempotencyKey].source = "mock_model";
    });
  });

  cloneAndCheckAllClosed("human-with-digest", (db) => {
    rewriteHead(db, (payload) => {
      payload.wakes.A.requestDigest = "a".repeat(64);
    });
  });

  cloneAndCheckAllClosed("human-quarantined", (db) => {
    rewriteHead(db, (payload) => {
      payload.quarantine[humanKey.idempotencyKey] = {
        status: "unknown",
        key: humanKey,
        superseded: false,
        reason: "forged",
        quarantinedAtTick: 0,
      };
    });
  });

  cloneAndCheckAllClosed("downgrade-mock-mode", (db) => {
    rewriteHead(db, (payload) => {
      const bHold = Object.values(payload.holds).find((h) => h.source === "mock_model");
      bHold.requestMode = "inline";
    });
  });

  cloneAndCheckAllClosed("remove-control-from-m2", (db) => {
    rewriteHead(db, (payload) => {
      delete payload.control;
    });
  });

  cloneAndCheckAllClosed("inject-nativeHistory-in-m2", (db) => {
    rewriteHead(db, (payload) => {
      payload.nativeHistory = [];
    });
  });

  cloneAndCheckAllClosed("drop-native-history-table", (db) => {
    db.exec("DROP TABLE native_history");
  });

  // Injecting control into v2 or historyLedger into manual.v1 fails closed.
  const v2Store = makeStore(t, threeBodyScene, { historyStorage: "ledger" });
  withDb(v2Store.file, (db) => {
    rewriteHead(db, (payload) => {
      payload.control = { A: null, B: null, C: null };
    });
    assert.throws(() => d.inspectStore(db), /Unexpected control/);
  });

  const m1Store = makeStore(t, threeBodyScene, { manualControl: true });
  withDb(m1Store.file, (db) => {
    rewriteHead(db, (payload) => {
      payload.historyLedger = { count: 0, digest: EMPTY_CHAIN_DIGEST, actors: {} };
    });
    assert.throws(() => d.inspectStore(db), /historyLedger/);
  });
  withDb(m1Store.file, (db) => {
    // Reload clean manual.v1 to test stray native_history table.
    const clean = makeStore(t, threeBodyScene, { manualControl: true });
    withDb(clean.file, (c) => {
      c.exec("CREATE TABLE native_history (seq INTEGER PRIMARY KEY)");
      assert.throws(() => d.inspectStore(c), /Unexpected native_history/);
    });
  });
});
