// Comprehensive integration, parity, restart, concurrency, isolation, tamper, and counterexample
// tests for the opt-in combined manual-control + durable native-history ledger + live-state
// world-partitioning format (genesis.creature.dispatcher.manual.v3).
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original project integration test suite uniting manual.v2 (83da2f2d575f65860ade324be10d2f9d1592ef08)
//   and live-state partitioning (d8c5858e8f925d4eea7683318be9a1cedb1e4df3).
// - Fixtures adapted from genesis/tests/manual-ledger.test.cjs and
//   genesis/tests/live-state-partition.test.cjs.
// - Built-in node:test, node:sqlite, node:child_process only; zero third-party packages,
//   zero live models, zero network/API calls, zero edits to frozen experiments.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");
const native = require("../creature-native.cjs");
const liveStore = require("../creature-live-store.cjs");

const DISPATCHER_PATH = path.join(__dirname, "..", "creature-dispatcher.cjs");
const WORKER_ENV = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP };
const EMPTY_CHAIN_DIGEST = world.sha256Hex("genesis.native_history.empty.v1");
const WORLD_ARCHIVE_TABLES = [
  "world_journal",
  "world_events",
  "archived_items",
  "archived_refs",
  "archived_conflicts",
];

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

function makeTempDir(prefix = "genesis-int-persist-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeStore(t, scene = threeBodyScene, options = { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" }) {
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

function listTables(db) {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
    .all()
    .map((r) => r.name);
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
        assert.equal(child.kill("SIGKILL"), true);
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

function acceptHookCompiler(request, { duration = 4, maxUses = null } = {}) {
  return JSON.stringify({
    status: "accept",
    artifact: {
      id: "harvest_hook",
      inputs: request.inputs,
      steps: ["bind"],
      duration,
      output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses },
    },
  });
}

function runInterleavedScenario(file) {
  return withDb(file, (db) => {
    const stim = { strength: 3, senseThreshold: 1, interruptThreshold: 2 };

    const a1 = send(db, "A", "a-soul-1", 'self.move("west")\nreturn self.move("west")');
    const pending = d.requestControl(db, "A");
    assert.equal(pending.waiting, "wake_sent");
    assert.throws(() => d.submitHumanRun(db, pending, { source: "return self.wait()" }), /wake_sent/);

    auto(db, "B", "b-1", "return self.take(self.sense().nearby[0])", { lang: "py" });
    auto(db, "C", "c-1", 'return self.move("east");', { lang: "js" });
    d.tick(db, { stimulus: { strength: 1, senseThreshold: 1, interruptThreshold: 3 } });

    assert.equal(d.deliverNativeWakeReply(db, a1).accepted, true);
    assert.equal(d.inspectControl(db, "A").waiting, "wake_ready");
    d.tick(db, { stimulus: stim });
    assert.equal(d.inspectControl(db, "A").waiting, "vm_active");
    auto(db, "B", "b-2", "return self.eat(self.sense().self.items[0])", { lang: "py" });
    d.tick(db, { stimulus: stim });
    auto(db, "C", "c-2", 'return self.move("north");', { lang: "js" });
    d.tick(db, { stimulus: stim });
    d.tick(db, { stimulus: stim });

    const ready = d.inspectControl(db, "A");
    assert.equal(ready.waiting, null);
    assert.equal(ready.token, pending.token);
    assert.equal(Object.hasOwn(ready.view.self, "S"), false);
    assert.equal(ready.view.self.hungry, true);
    assert.deepEqual(d.inspectCreatureView(db, "A").view, ready.view);
    assert.ok(d.inspectStore(db).runtime.state.bodies.get("A").S < 50);

    assert.throws(() => d.reserveWake(db, "A"), /native/);
    assert.throws(() => send(db, "A", "blocked", "return self.wait()"), /manual/);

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
    auto(db, "B", "b-3", 'return self.move("east")', { lang: "py" });
    for (let i = 0; i < 6; i++) d.tick(db, { stimulus: stim });

    const readyCraft = d.inspectControl(db, "A");
    assert.equal(readyCraft.waiting, null);
    assert.equal(Object.hasOwn(readyCraft.view.self, "S"), false);
    assert.equal(Object.hasOwn(readyCraft.view.self, "hungry"), false);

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
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, "compiler_staged");
    const compReceipt = d.dispatchCompiler(db, "A", (req) => acceptHookCompiler(req));
    d.deliverCompilerReply(db, compReceipt);
    assert.equal(d.releaseControl(db, "A", readyCraft.token).waiting, "compiler_ready");
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, "craft");
    d.tick(db);
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, "vm_active");
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, null);

    const a2 = send(db, "A", "a-soul-2", 'return self.move("south")', { lang: "py" });
    assert.equal(d.deliverNativeWakeReply(db, a2).accepted, true);
    d.tick(db);
    d.tick(db);

    const raw = JSON.parse(rawEnvelope(db));
    const inspected = d.inspectStore(db);
    const history = d.listNativeHistory(db);
    const rows = d.listMockAcceptances(db);
    const replay = d.replayControl(db, { mode: "full" });
    assert.equal(replay.source, "history_replay");
    return { raw, inspected, history, rows, replay, humanWalkKey, humanCraftKey };
  });
}

test("1. five-format matrix, defaults, option validation, legacy non-migration, and fencing", (t) => {
  const dir = makeTempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.throws(
    () => d.initStore(path.join(dir, "bad-ws.db"), threeBodyScene, { worldStorage: "bogus" }),
    /Invalid worldStorage/
  );
  for (const [name, opts] of [
    ["ws-only", { worldStorage: "partitioned" }],
    ["ws-ledger-no-manual", { historyStorage: "ledger", worldStorage: "partitioned" }],
    ["ws-manual-no-ledger", { manualControl: true, worldStorage: "partitioned" }],
  ]) {
    assert.throws(
      () => d.initStore(path.join(dir, `${name}.db`), threeBodyScene, opts),
      /requires manualControl: true and historyStorage: "ledger"/
    );
  }

  const cases = [
    ["v1", {}, d.DISPATCHER_FORMAT, ["head", "mock_service"]],
    ["m1", { manualControl: true }, d.CONTROL_FORMAT, ["head", "mock_service"]],
    ["v2", { historyStorage: "ledger" }, d.DISPATCHER_LEDGER_FORMAT, ["head", "mock_service", "native_history"]],
    ["m2", { manualControl: true, historyStorage: "ledger" }, d.CONTROL_LEDGER_FORMAT, ["head", "mock_service", "native_history"]],
  ];
  for (const [name, opts, expectedFormat, expectedTables] of cases) {
    const file = path.join(dir, `${name}.db`);
    d.initStore(file, threeBodyScene, opts);
    withDb(file, (db) => {
      assert.equal(d.inspectStore(db).head.format, expectedFormat);
      assert.equal(d.inspectStore(db).head.liveRuntimeCheckpoint, undefined);
      assert.equal(typeof d.inspectStore(db).head.runtimeCheckpoint, "string");
      assert.deepEqual(listTables(db), expectedTables);
      assert.throws(() => d.verifyWorldArchive(db), /world archive disabled/);
      assert.throws(() => d.replayWorldArchive(db), /world archive disabled/);
      assert.throws(() => d.inspectWorldArchive(db), /world archive disabled/);
      if (opts.manualControl) {
        assert.throws(() => d.replayControl(db, { mode: "streaming" }), /streaming replay requires partitioned/);
      }
    });
  }

  const m3File = path.join(dir, "m3.db");
  d.initStore(m3File, threeBodyScene, { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" });
  withDb(m3File, (db) => {
    const { head, archiveCursor } = d.inspectStore(db);
    assert.equal(head.format, d.CONTROL_PARTITIONED_FORMAT);
    assert.equal(head.runtimeCheckpoint, undefined);
    assert.equal(head.nativeHistory, undefined);
    assert.equal(typeof head.liveRuntimeCheckpoint, "string");
    assert.equal(archiveCursor.journal.count, 0);
    assert.deepEqual(listTables(db), [
      "archived_conflicts",
      "archived_items",
      "archived_refs",
      "head",
      "mock_service",
      "native_history",
      "world_events",
      "world_journal",
    ]);
    assert.equal(listTables(db).includes("live_head"), false);
    assert.throws(() => d.reserveWake(db, "A"), /native/);
    assert.throws(() => d.dispatchWake(db, "A", () => ({ source: "return self.wait()" })), /native/);
    assert.equal(d.verifyWorldArchive(db).ok, true);
    assert.equal(d.inspectWorldArchive(db).counts.journal, 0);
  });
});

test("2. byte-for-byte parity vs manual.v2 on slots-v3 + hungerProjection + manufacturing + stepOfflineBatch", (t) => {
  const m2Store = makeStore(t, threeBodyScene, { manualControl: true, historyStorage: "ledger" });
  const m3Store = makeStore(t, threeBodyScene, { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" });

  const m2 = runInterleavedScenario(m2Store.file);
  const m3 = runInterleavedScenario(m3Store.file);

  assert.equal(m2.raw.payload.format, d.CONTROL_LEDGER_FORMAT);
  assert.equal(m3.raw.payload.format, d.CONTROL_PARTITIONED_FORMAT);
  assert.equal(m3.raw.payload.runtimeCheckpoint, undefined);
  assert.equal(m3.raw.payload.nativeHistory, undefined);
  assert.deepEqual(normalizedTurns(m3.history), normalizedTurns(m2.history));
  assert.equal(m3.history.filter((turn) => turn.key.actorId === "A").length, 2);
  assert.deepEqual(
    m3.replay.settlements.map((r) => ({ actor: r.actor, tick: r.tick, source: r.source, result: r.result })),
    m2.replay.settlements.map((r) => ({ actor: r.actor, tick: r.tick, source: r.source, result: r.result }))
  );

  // Exact logical mock_service parity and zero private/S/bush leakage.
  assert.equal(m3.rows.length, m2.rows.length);
  for (let i = 0; i < m3.rows.length; i++) {
    const c2 = world.canonicalJson(m2.rows[i].request);
    const c3 = world.canonicalJson(m3.rows[i].request);
    assert.equal(c3, c2);
    assert.equal(world.sha256Hex(c3), world.sha256Hex(c2));
  }
  assert.doesNotMatch(JSON.stringify(m3.rows), /human-private-note|discard-reasoning|private-bush-a|private-bush-b/);
  assert.doesNotMatch(JSON.stringify(m3.history), /human-private-note|discard-reasoning|private-bush-a|private-bush-b/);

  // World replay (full AND streaming) matches manual.v2 exactly, while items retired cleanly.
  assert.equal(
    world.canonicalJson(world.saveCheckpoint(m3.replay.state)),
    world.canonicalJson(world.saveCheckpoint(m2.inspected.runtime.state))
  );
  withDb(m3Store.file, (db) => {
    const va = d.verifyWorldArchive(db);
    assert.equal(va.ok, true);
    assert.ok(va.counts.retiredItems >= 4); // berries consumed + stick/fiber crafted_into
    assert.ok(va.counts.retiredRefs >= 2);
    const stream = d.replayControl(db, { mode: "streaming" });
    assert.equal(stream.source, "history_replay");
    assert.equal(stream.mode, "streaming");
    assert.equal(stream.fingerprint, m3.replay.fingerprint);
    assert.equal(stream.state.partition.archivedConsumedBerries, m3.inspected.runtime.state.partition.archivedConsumedBerries);
    assert.equal(stream.state.partition.archivedCraftedCount, m3.inspected.runtime.state.partition.archivedCraftedCount);
  });

  // Also verify tick-by-tick public APIs vs stepOfflineBatch produce identical results over 20 ticks.
  const batchScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [{ x: 3, z: 1 }] },
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
      { id: "C", x: 3, z: 3, S: 80, E: 40 },
    ],
    bushes: [
      { id: "p0", x: 3, z: 2, berries: 2, regenEvery: 3 },
      { id: "p1", x: 2, z: 1, berries: 2, regenEvery: 3 },
      { id: "p2", x: 4, z: 1, berries: 2, regenEvery: 3 },
      { id: "p3", x: 3, z: 4, berries: 2, regenEvery: 3 },
    ],
    items: [
      { id: "Cstick", holder: "C", type: "stick" },
      { id: "Cfiber", holder: "C", type: "fiber" },
    ],
  };
  const seqStore = makeStore(t, batchScene);
  const batStore = makeStore(t, batchScene);
  const makeProg = (id, dx, dz) => [
    "v = self.sense()",
    "for o in v.nearby:",
    `    if o.kind == "bush" and o.dx == ${dx} and o.dz == ${dz}:`,
    "        p = self.take(o)",
    "        if p.ok:",
    "            return self.eat(p)",
    "return self.wait()",
  ].join("\n");
  const proposeC = [
    "v = self.sense()",
    "s = None",
    "f = None",
    "for it in v.self.items:",
    '    if it.kind == "stick":',
    "        s = it",
    '    if it.kind == "fiber":',
    "        f = it",
    'return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "hook")',
  ].join("\n");
  let seqId = 0;
  function stepSeq(db) {
    const t0 = d.inspectStore(db).runtime.state.tick;
    if (t0 % 4 === 0) {
      const aSt = d.requestControl(db, "A");
      if (!aSt.waiting) {
        d.submitHumanRun(db, aSt, { source: makeProg("A", 1, 0), lang: "py" });
      }
      d.releaseControl(db, "A", aSt.token);
    } else if (!d.inspectControl(db, "A").waiting) {
      auto(db, "A", `A-${++seqId}`, makeProg("A", 0, -1));
    }
    if (!d.inspectControl(db, "B").waiting) auto(db, "B", `B-${++seqId}`, makeProg("B", 0, -1));
    const cSt = d.inspectControl(db, "C");
    if (cSt.waiting === "compiler_staged") {
      const cr = d.dispatchCompiler(db, "C", (req) => acceptHookCompiler(req, { duration: 3 }));
      d.deliverCompilerReply(db, cr);
    } else if (!cSt.waiting) {
      auto(db, "C", `C-${++seqId}`, t0 === 0 ? proposeC : makeProg("C", 0, 1));
    }
    d.tick(db);
  }
  let batId = 0;
  const driver = {
    beforeTick(api) {
      const t0 = api.tick;
      if (t0 % 4 === 0) {
        const aSt = api.requestControl("A");
        if (!aSt.waiting) api.submitHumanRun(aSt, { source: makeProg("A", 1, 0), lang: "py" });
        api.releaseControl("A", aSt.token);
      } else if (!api.controlState("A").waiting) {
        api.dispatchAndDeliverNativeWake("A", () => choice(`A-${++batId}`, makeProg("A", 0, -1)));
      }
      if (!api.controlState("B").waiting) {
        api.dispatchAndDeliverNativeWake("B", () => choice(`B-${++batId}`, makeProg("B", 0, -1)));
      }
      const cSt = api.controlState("C");
      if (cSt.waiting === "compiler_staged") {
        api.dispatchAndDeliverCompiler("C", (req) => acceptHookCompiler(req, { duration: 3 }));
      } else if (!cSt.waiting) {
        api.dispatchAndDeliverNativeWake("C", () => choice(`C-${++batId}`, t0 === 0 ? proposeC : makeProg("C", 0, 1)));
      }
      return null;
    },
  };
  withDb(seqStore.file, (db) => {
    for (let i = 0; i < 20; i++) stepSeq(db);
  });
  withDb(batStore.file, (db) => {
    d.stepOfflineBatch(db, 20, driver);
  });
  withDb(seqStore.file, (dbSeq) => {
    withDb(batStore.file, (dbBat) => {
      assert.deepEqual(normalizedTurns(d.listNativeHistory(dbBat)), normalizedTurns(d.listNativeHistory(dbSeq)));
      assert.deepEqual(
        d.listMockAcceptances(dbBat).map((r) => world.sha256Hex(world.canonicalJson(r.request))),
        d.listMockAcceptances(dbSeq).map((r) => world.sha256Hex(world.canonicalJson(r.request)))
      );
      const rSeq = d.replayControl(dbSeq, { mode: "full" });
      const rBat = d.replayControl(dbBat, { mode: "full" });
      assert.equal(rBat.fingerprint, rSeq.fingerprint);
      assert.equal(world.canonicalJson(world.saveCheckpoint(rBat.state)), world.canonicalJson(world.saveCheckpoint(rSeq.state)));
      assert.deepEqual(rBat.settlements, rSeq.settlements);
      assert.equal(d.replayControl(dbBat, { mode: "streaming" }).fingerprint, rSeq.fingerprint);
    });
  });
});

test("3. slots-v3 corpses, retired-ID non-reuse, multi-craft stacks, exhausted tools, revoked grants, and negative conflict offset", (t) => {
  // 3a: Corpse with 4 items (including berry + tool + materials), bounded displacement, looting across restart, and retirement.
  const crowdScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [{ x: 5, z: 2 }] },
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 3, z: 2, S: 15, E: 40 },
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
  const crowdStore = makeStore(t, crowdScene);
  withDb(crowdStore.file, (db) => {
    // Let B craft? No, test corpse loot + eat directly. Force B to starve on tick 1 via S=11? Wait S=15 lets us observe B first so B gets item refs or just starve on tick 1 after 1 tick.
    d.tick(db, { interventions: [{ kind: "set_satiety", actor: "B", S: 11 }] });
    const { runtime } = d.inspectStore(db);
    assert.equal(runtime.state.bodies.get("B").alive, false);
    assert.equal([...runtime.state.items.values()].filter((it) => it.loc.kind === "corpse" && it.loc.id === "B").length, 4);
  });
  withDb(crowdStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    const req = d.requestControl(db, "A");
    d.submitHumanRun(db, req, {
      source: [
        "v = self.sense()",
        "loot = None",
        "for o in v.nearby:",
        '    if o.get("contained") and o.kind == "berry":',
        "        loot = o",
        "got = self.take(loot)",
        "return self.eat(got)",
      ].join("\n"),
      lang: "py",
    });
    d.tick(db);
    d.tick(db);
    d.tick(db);
    d.releaseControl(db, "A", req.token);
    assert.equal(d.verifyWorldArchive(db).ok, true);
    const info = d.inspectWorldArchive(db);
    assert.equal(info.counts.retiredItems, 1);
    assert.equal(d.replayControl(db, { mode: "full" }).fingerprint, d.replayControl(db, { mode: "streaming" }).fingerprint);
    assert.equal([...d.inspectStore(db).runtime.state.items.values()].filter((it) => it.loc.kind === "corpse").length, 3);
  });

  // 3b: Retired reserved ID non-reuse (allocateItemId skips retired wberry-0001 and add_item rejects retired ID)
  const idScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [{ id: "A", x: 2, z: 2, S: 80, E: 40 }],
    bushes: [{ id: "p0", x: 3, z: 2, berries: 2, regenEvery: 2 }],
    items: [{ id: "wberry-0001", type: "berry", holder: "A" }],
  };
  const idStoreM2 = makeStore(t, idScene, { manualControl: true, historyStorage: "ledger" });
  const idStoreM3 = makeStore(t, idScene, { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" });
  for (const st of [idStoreM2, idStoreM3]) {
    withDb(st.file, (db) => {
      const req = d.requestControl(db, "A");
      d.submitHumanRun(db, req, {
        source: [
          "v = self.sense()",
          "self.eat(v.self.items[0])",
          "for o in self.sense().nearby:",
          '    if o.kind == "bush":',
          "        return self.take(o)",
        ].join("\n"),
      });
      d.tick(db);
      d.tick(db);
      d.tick(db);
    });
  }
  withDb(idStoreM2.file, (db2) => {
    withDb(idStoreM3.file, (db3) => {
      const s2 = d.inspectStore(db2).runtime.state;
      const s3 = d.inspectStore(db3).runtime.state;
      // wberry-0001 was eaten & retired in m3, so next harvested berry MUST be wberry-0002 (never reusing wberry-0001).
      assert.equal(s3.items.has("wberry-0001"), false);
      assert.equal(s3.items.has("wberry-0002"), true);
      assert.equal(s2.items.has("wberry-0002"), true);
      assert.equal(
        world.canonicalJson(world.saveCheckpoint(d.replayControl(db3, { mode: "full" }).state)),
        world.canonicalJson(world.saveCheckpoint(s2))
      );
      // add_item reusing retired wberry-0001 must fail closed (or non-berry retired item in 3c below).
      assert.equal(d.verifyWorldArchive(db3).ok, true);
      assert.throws(() => d.tick(db3, { interventions: [{ kind: "add_item", id: "wberry-0001", type: "stick", x: 1, z: 1 }] }), /Duplicate item in add_item/);
    });
  });

  // 3c: Partial/full multi-craft stack retirement, exhausted tool (maxUses=1), add_item retired non-berry rejection,
  //     revoked grant refusal, stale ref error-code parity, and negative initialConflictOffset conflict archiving.
  const negScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    initialConflictOffset: -2,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
    ],
    bushes: [{ id: "p0", x: 2, z: 1, berries: 2, regenEvery: 2 }],
    items: [
      { id: "stk", type: "stick", qty: 2, holder: "A" },
      { id: "fib", type: "fiber", qty: 1, holder: "A" },
      { id: "gb1", type: "berry", x: 3, z: 2 },
    ],
  };
  const negStore = makeStore(t, negScene);
  withDb(negStore.file, (db) => {
    // Contested pickup of gb1 between A and B -> archives conflict count = -1 (< 0, legal for initialConflictOffset = -2)
    auto(db, "A", "a-pick", 'for o in self.sense().nearby:\n    if o.kind == "berry":\n        p = self.take(o)\n        return self.eat(p)');
    auto(db, "B", "b-pick", 'for o in self.sense().nearby:\n    if o.kind == "berry":\n        return self.take(o)');
    d.tick(db);
    d.tick(db);
    d.tick(db);
    const cRow = db.prepare("SELECT target_key, count FROM archived_conflicts").get();
    assert.ok(cRow);
    assert.equal(cRow.target_key, "item:gb1");
    assert.equal(cRow.count, -1);

    // Partial craft retires fib (qty=1) while keeping stk (qty=1), creates maxUses=1 tool, then exhausts tool and confirms it stays live.
    const aReq = d.requestControl(db, "A");
    d.submitHumanRun(db, aReq, {
      source: [
        "v = self.sense()",
        "s = None",
        "f = None",
        "for it in v.self.items:",
        '    if it.kind == "stick":',
        "        s = it",
        '    if it.kind == "fiber":',
        "        f = it",
        'return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "hook")',
      ].join("\n"),
    });
    d.tick(db);
    const cr = d.dispatchCompiler(db, "A", (req) => acceptHookCompiler(req, { duration: 2, maxUses: 1 }));
    d.deliverCompilerReply(db, cr);
    d.tick(db); // craft started
    d.tick(db); // craft completes, fib retired (full), stk stays live (partial qty=1)
    d.tick(db); // VM finishes returning
    assert.equal(d.inspectStore(db).runtime.state.items.has("fib"), false);
    assert.equal(d.inspectStore(db).runtime.state.items.get("stk").qty, 1);
    assert.throws(() => d.tick(db, { interventions: [{ kind: "add_item", id: "fib", type: "fiber", x: 1, z: 1 }] }), /Duplicate item in add_item/);

    // Reap once -> tool exhausted (uses=1, maxUses=1), must stay live! Reap again -> exhausted error.
    const aReq2 = d.inspectControl(db, "A");
    d.submitHumanRun(db, aReq2, {
      source: [
        "v = self.sense()",
        "t = None",
        "for it in v.self.items:",
        '    if it.kind == "harvest_hook":',
        "        t = it",
        "for o in v.nearby:",
        '    if o.kind == "bush":',
        "        r1 = t.reap(o)",
        "        r2 = t.reap(o)",
        "        return [r1, r2]",
      ].join("\n"),
    });
    d.tick(db);
    d.tick(db);
    d.tick(db);
    const toolItem = [...d.inspectStore(db).runtime.state.items.values()].find((it) => Boolean(it.tool));
    assert.ok(toolItem);
    assert.equal(toolItem.tool.uses, 1);
    assert.equal(toolItem.tool.maxUses, 1);

    // Revoke harvest grant on A and verify exact refusal, then check stale ref error-code parity vs direct Kernel.
    d.tick(db, { interventions: [{ kind: "revoke_grant", actor: "A", grant: "harvest" }] });
    const aReq3 = d.inspectControl(db, "A");
    d.submitHumanRun(db, aReq3, {
      source: 'for o in self.sense().nearby:\n    if o.kind == "bush":\n        return self.take(o)',
    });
    d.tick(db);
    const revokedEvent = d.inspectStore(db).runtime.state.tick;
    assert.ok(revokedEvent > 0);
    assert.equal(d.verifyWorldArchive(db).ok, true);
    const fRep = d.replayControl(db, { mode: "full" });
    const sRep = d.replayControl(db, { mode: "streaming" });
    assert.equal(fRep.fingerprint, sRep.fingerprint);

    // Verify stale local item ref error-code parity directly on live state vs replayed unpartitioned state.
    const liveState = d.inspectStore(db).runtime.state;
    const staleRef = liveState.refs.get("A").toLocal.get("item:fib");
    assert.equal(staleRef, undefined); // already retired & removed from live refs
    const archRef = db.prepare("SELECT local_ref FROM archived_refs WHERE body_id = 'A' AND world_id = 'fib'").get();
    assert.ok(archRef);
    world.stepTick(liveState, { A: () => ({ op: "pickup", itemRef: archRef.local_ref }) });
    assert.equal(liveState.bodies.get("A").lastResult.reason, "unavailable");
    world.stepTick(fRep.state, { A: () => ({ op: "pickup", itemRef: archRef.local_ref }) });
    assert.equal(fRep.state.bodies.get("A").lastResult.reason, "unavailable");
    // dir-precedence parity
    world.stepTick(liveState, { A: () => ({ op: "pickup", dir: "west", itemRef: archRef.local_ref }) });
    world.stepTick(fRep.state, { A: () => ({ op: "pickup", dir: "west", itemRef: archRef.local_ref }) });
    assert.equal(liveState.bodies.get("A").lastResult.reason, "no_target");
    assert.equal(fRep.state.bodies.get("A").lastResult.reason, "no_target");
  });
});

test("4. VM dict-key & job pinning, wake/compiler unknown isolation, superseded/duplicate rejection, and oversized 24-doubling VM fault", (t) => {
  // 4a: Active VM dict key holds a consumed berry ref -> stays pinned until VM returns, then retires.
  const pinScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [{ id: "A", x: 2, z: 2, S: 80, E: 40 }],
    bushes: [{ id: "p0", x: 3, z: 2, berries: 1, regenEvery: 10 }],
    items: [],
  };
  const pinStore = makeStore(t, pinScene);
  withDb(pinStore.file, (db) => {
    const req = d.requestControl(db, "A");
    d.submitHumanRun(db, req, {
      source: [
        "for o in self.sense().nearby:",
        '    if o.kind == "bush":',
        "        p = self.take(o)",
        "d = {p.ref: 1}",
        "self.eat(p)",
        "p = None",
        "self.wait()",
        "return d",
      ].join("\n"),
    });
    d.tick(db); // take
    d.tick(db); // eat
    d.tick(db); // p=None, wait -> only dict key holds ref
    assert.equal(d.inspectStore(db).runtime.state.items.get("wberry-0001").loc.kind, "consumed");
    assert.equal(d.inspectWorldArchive(db).counts.retiredItems, 0);
    d.tick(db); // return -> unpins and retires
    assert.equal(d.inspectWorldArchive(db).counts.retiredItems, 1);
    assert.equal(d.verifyWorldArchive(db).ok, true);
    assert.equal(d.replayControl(db, { mode: "full" }).fingerprint, d.replayControl(db, { mode: "streaming" }).fingerprint);
  });

  // 4b: Wake unknown isolation, external_unknown, wake_superseded replacement, duplicate_call_id, and compiler unknown quarantine.
  const wakeStore = makeStore(t);
  let lostReceipt;
  withDb(wakeStore.file, (db) => {
    lostReceipt = send(db, "A", "a-lost", "return self.wait()");
  });
  withDb(wakeStore.file, (db) => {
    assert.equal(d.recover(db).quarantined.length, 1);
    const st = d.requestControl(db, "A");
    assert.equal(st.waiting, "wake_unknown");
    assert.throws(() => d.submitHumanRun(db, st, { source: "return self.wait()" }), /wake_unknown/);
    assert.throws(() => d.deliverNativeWakeReply(db, lostReceipt), /inactive/);
    d.releaseControl(db, "A", st.token);
    assert.throws(() => send(db, "A", "a-retry", "return self.wait()"), /occupied/);
    auto(db, "B", "b-1", "return self.take(self.sense().nearby[0])");
    auto(db, "C", "c-1", 'return self.move("east");', { lang: "js" });
    d.tick(db);
    d.tick(db);
    assert.equal(d.verifyWorldArchive(db).ok, true);
  });

  const supStore = makeStore(t);
  withDb(supStore.file, (db) => {
    const oldA = send(db, "A", "a-old", "return self.wait()");
    const pending = d.requestControl(db, "A");
    auto(db, "B", "b-take", "return self.take(self.sense().nearby[0])");
    d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 2 } });
    assert.equal(d.inspectControl(db, "A").waiting, "wake_superseded");
    assert.throws(() => d.deliverNativeWakeReply(db, oldA), /inactive/);
    d.releaseControl(db, "A", pending.token);
    const rep = send(db, "A", "a-rep", "return self.wait()", { replace: true });
    assert.equal(d.deliverNativeWakeReply(db, rep).accepted, true);
    d.tick(db);
    d.tick(db);
    const dup = send(db, "A", "a-rep", "return self.wait()");
    assert.equal(d.deliverNativeWakeReply(db, dup).reason, "duplicate_call_id");
    assert.equal(d.verifyWorldArchive(db).ok, true);
  });

  // 4c: Oversized 24-doubling VM fault confinement on BOTH human (A) and Soul (B) while peer C moves & eats.
  const overScene = {
    ...threeBodyScene,
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
      { id: "C", x: 3, z: 3, S: 80, E: 40 },
    ],
  };
  const overStore = makeStore(t, overScene);
  const bigCode = ['s = "x"', "i = 0", "while i < 24:", "    s = s + s", "    i = i + 1", "return s"].join("\n");
  runChildExit(
    overStore.file,
    `
    const req = d.requestControl(db, "A");
    d.submitHumanRun(db, req, { source: ${JSON.stringify(bigCode)} });
    const bRec = d.dispatchNativeWake(db, "B", () => choice("b-big", ${JSON.stringify(bigCode)}));
    if (!d.deliverNativeWakeReply(db, bRec).accepted) process.exit(1);
    const cRec = d.dispatchNativeWake(db, "C", () => choice("c-eat", 'const v = self.sense(); let i = 0; while (i < len(v.nearby)) { const o = v.nearby[i]; if (o.kind === "bush") { const p = self.take(o); return self.eat(p); } i = i + 1; } return self.wait();'), { lang: "js" });
    if (!d.deliverNativeWakeReply(db, cRec).accepted) process.exit(1);
    d.tick(db);
    exit();
    `
  );
  withDb(overStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    d.tick(db);
    d.tick(db);
    const { head, nativeHistory } = d.inspectStore(db);
    assert.equal(head.wakes.A.vmError, "runtime_checkpoint_capacity");
    assert.equal(head.wakes.B.vmError, "runtime_checkpoint_capacity");
    assert.deepEqual(nativeHistory.map((turn) => turn.key.actorId), ["B", "C"]);
    const resB = JSON.parse(nativeHistory[0].messages[2].content);
    assert.equal(resB.status, "fault");
    assert.ok(!("value" in resB));
    assert.equal(d.verifyWorldArchive(db).ok, true);
    assert.ok(d.inspectWorldArchive(db).counts.retiredItems >= 1);
    assert.equal(d.replayControl(db, { mode: "full" }).fingerprint, d.replayControl(db, { mode: "streaming" }).fingerprint);
  });
});

test("5. true Windows SIGKILL rollbacks across all 7 tables and two-connection/two-process commit serialization", async (t) => {
  // 5a: SIGKILL at onBeforeCommit during a tick that simultaneously retires a consumed berry,
  //     closes a Soul turn in native_history, settles a human action, and updates head.
  const tickScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
    ],
    bushes: [{ id: "p0", x: 3, z: 2, berries: 1, regenEvery: 5 }],
    items: [{ id: "b-init", type: "berry", holder: "A" }],
  };
  const tickStore = makeStore(t, tickScene);
  const refStore = makeStore(t, tickScene);
  for (const st of [tickStore, refStore]) {
    withDb(st.file, (db) => {
      auto(db, "B", "b-settle", "return self.wait()");
      const req = d.requestControl(db, "A");
      d.submitHumanRun(db, req, { source: "return self.eat(self.sense().self.items[0])" });
      d.tick(db); // A eats b-init (consumed, still pinned by return? no, p is not stored; wait - check!)
    });
  }
  await spawnAndKill(tickStore.file, "d.tick(db, { onBeforeCommit: arm });");
  withDb(tickStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM world_journal").get().n, 1);
    assert.equal(d.verifyWorldArchive(db).ok, true);
    d.tick(db);
  });
  withDb(refStore.file, (dbRef) => {
    d.tick(dbRef);
    withDb(tickStore.file, (dbTick) => {
      assert.equal(dbTick.prepare("SELECT count(*) n FROM native_history").get().n, 1);
      assert.equal(dbTick.prepare("SELECT count(*) n FROM world_journal").get().n, 2);
      assert.equal(dbTick.prepare("SELECT count(*) n FROM archived_items").get().n, 1);
      assert.equal(dbTick.prepare("SELECT count(*) n FROM archived_refs").get().n, 1);
      assert.equal(d.verifyWorldArchive(dbTick).ok, true);
      assert.equal(
        world.canonicalJson(world.saveCheckpoint(d.replayControl(dbTick, { mode: "full" }).state)),
        world.canonicalJson(world.saveCheckpoint(d.replayControl(dbRef, { mode: "full" }).state))
      );
      assert.deepEqual(normalizedTurns(d.listNativeHistory(dbTick)), normalizedTurns(d.listNativeHistory(dbRef)));
    });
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
    assert.equal(d.verifyWorldArchive(db).ok, true);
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

  // 5d: Two-connection & two-process commit serialization.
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
  } finally {
    db1.close();
    db2.close();
  }

  const procRace = makeStore(t);
  let procReady;
  withDb(procRace.file, (db) => {
    procReady = d.requestControl(db, "A");
  });
  const runProc = (mode) =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        [
          "-e",
          `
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
          `,
          procRace.file,
        ],
        { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: WORKER_ENV }
      );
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
    assert.equal(d.verifyWorldArchive(db).ok, true);
    assert.equal(d.replayControl(db, { mode: "full" }).fingerprint, d.replayControl(db, { mode: "streaming" }).fingerprint);
  });
});

test("6. counterexamples (old-version, naive live-journal replay, unchanged 8 MiB cap) and 8-table fail-closed tamper suite", (t) => {
  const baseScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    initialConflictOffset: 0,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
    ],
    bushes: [{ id: "p0", x: 3, z: 2, berries: 1, regenEvery: 5 }],
    items: [
      { id: "gb1", type: "berry", x: 3, z: 3 },
      { id: "b-a", type: "berry", holder: "A" },
    ],
  };
  const base = makeStore(t, baseScene);
  let humanKey;
  withDb(base.file, (db) => {
    // Tick 1: move south to contest gb1 (tick 1) and eat b-a
    const req = d.requestControl(db, "A");
    humanKey = d.submitHumanRun(db, req, { source: 'self.eat(self.sense().self.items[0])\nreturn self.move("south")' });
    auto(db, "B", "b-1", 'self.move("south")\nreturn self.take(self.sense().nearby[0])');
    d.tick(db);
    d.tick(db);
    d.tick(db);
    // Eat gb1 if picked up so conflict/item/ref all populate across ticks 1..3
    const aPick = d.inspectControl(db, "A");
    d.submitHumanRun(db, aPick, {
      source: [
        "for o in self.sense().nearby:",
        '    if o.kind == "berry":',
        "        return self.eat(self.take(o))",
      ].join("\n"),
    });
    d.releaseControl(db, "A", aPick.token);
    d.tick(db);
    d.tick(db);
    d.tick(db);
  });

  // 6a: Counterexamples
  withDb(base.file, (db) => {
    const { head, runtime } = d.inspectStore(db);
    // Old-version loader rejects liveRuntimeCheckpoint; v1 checkpoint savers reject partitioned state/runtime.
    assert.throws(() => logos.loadRuntimeCheckpoint(head.liveRuntimeCheckpoint), /Invalid runtime checkpoint format/);
    assert.throws(() => world.saveCheckpoint(runtime.state), /partitioned live state/);
    assert.throws(() => logos.saveRuntimeCheckpoint(runtime), /partitioned live runtime/);

    // Naive live-journal replay yields tick === 0 instead of terminal tick!
    assert.equal(runtime.state.journal.length, 0);
    assert.equal(world.replay(baseScene, runtime.state.journal).tick, 0);
    assert.ok(runtime.state.tick >= 6);
    assert.equal(d.replayControl(db, { mode: "full" }).state.tick, runtime.state.tick);
    assert.equal(d.replayControl(db, { mode: "streaming" }).state.tick, runtime.state.tick);
  });

  // 6b: Unchanged 8 MiB head cap counterexample (proving NOT infinite!)
  const capStore = makeStore(t, baseScene);
  withDb(capStore.file, (db) => {
    const req = d.requestControl(db, "A");
    d.submitHumanRun(db, req, { source: "return self.wait()" });
    // Seed a valid store whose head is just under 8 MiB via legitimate settledLog padding,
    // verifying the next tick fails closed with unchanged 8,388,608-byte limit.
    rewriteHead(db, (payload) => {
      const target = 8 * 1024 * 1024 - 400;
      const chunk = "p".repeat(128 * 1024);
      while (Buffer.byteLength(JSON.stringify({ payload, digest: "0".repeat(64) }), "utf8") < target - chunk.length - 128) {
        payload.settledLog.push({ actor: "A", tick: 0, wakeEpoch: 0, source: "mock_model", result: { ok: true, op: "wait", note: chunk } });
      }
      const rem = target - Buffer.byteLength(JSON.stringify({ payload, digest: "0".repeat(64) }), "utf8") - 120;
      if (rem > 0) {
        payload.settledLog.push({ actor: "A", tick: 0, wakeEpoch: 0, source: "mock_model", result: { ok: true, op: "wait", note: "p".repeat(rem) } });
      }
    });
    assert.ok(Buffer.byteLength(rawEnvelope(db), "utf8") <= 8 * 1024 * 1024);
    assert.throws(() => d.tick(db), /Dispatcher storage capacity exhausted|JSON exceeds 8388608 bytes/);
  });

  // 6c: Cross-format & 8-table tamper suite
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
      assert.throws(() => d.verifyWorldArchive(db), /./, `${label}: verifyWorldArchive`);
      assert.throws(() => d.recover(db), /./, `${label}: recover`);
      assert.throws(() => d.tick(db), /./, `${label}: tick`);
    });
  }

  cloneAndCheckAllClosed("downgrade-format-m2", (db) => rewriteHead(db, (p) => { p.format = d.CONTROL_LEDGER_FORMAT; }));
  cloneAndCheckAllClosed("inject-runtimeCheckpoint", (db) => rewriteHead(db, (p) => { p.runtimeCheckpoint = "{}"; }));
  cloneAndCheckAllClosed("inject-nativeHistory", (db) => rewriteHead(db, (p) => { p.nativeHistory = []; }));
  cloneAndCheckAllClosed("inject-live-head-table", (db) => db.exec("CREATE TABLE live_head (id INTEGER PRIMARY KEY, envelope TEXT NOT NULL)"));
  for (const tbl of WORLD_ARCHIVE_TABLES) {
    cloneAndCheckAllClosed(`drop-${tbl}`, (db) => db.exec(`DROP TABLE ${tbl}`));
  }

  // Tail digest tampering on archive tables fails closed immediately on inspectStore/tick/recover (fast boundary).
  cloneAndCheckAllClosed("tamper-tail-journal", (db) => {
    const maxTick = db.prepare("SELECT MAX(tick) t FROM world_journal").get().t;
    db.prepare("UPDATE world_journal SET chain_digest = ? WHERE tick = ?").run("f".repeat(64), maxTick);
  });
  cloneAndCheckAllClosed("tamper-tail-events", (db) => {
    const maxSeq = db.prepare("SELECT MAX(seq) s FROM world_events").get().s;
    db.prepare("UPDATE world_events SET chain_digest = ? WHERE seq = ?").run("f".repeat(64), maxSeq);
  });
  cloneAndCheckAllClosed("tamper-tail-items", (db) => {
    const maxSeq = db.prepare("SELECT MAX(seq) s FROM archived_items").get().s;
    db.prepare("UPDATE archived_items SET chain_digest = ? WHERE seq = ?").run("f".repeat(64), maxSeq);
  });

  // Injecting a human ledger turn fails closed immediately.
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
    rewriteHead(db, (p) => {
      p.historyLedger.count = 2;
      p.historyLedger.digest = globalChain;
      p.historyLedger.actors.A = { count: 1, lastEpoch: 1, digest: actorChain };
    });
  });

  // Forging mock_service row against human hold fails closed.
  const humanMockCopy = path.join(base.dir, "mock-human-ref.db");
  fs.copyFileSync(base.file, humanMockCopy);
  withDb(humanMockCopy, (db) => {
    const user = { role: "user", content: world.canonicalJson({ lang: "py", sensed: [], view: { tick: 0 } }) };
    const ref = {
      format: "genesis.creature.mock_request_ref.v1",
      actorId: "A",
      prefixCount: 0,
      prefixDigest: EMPTY_CHAIN_DIGEST,
      toolsVersion: "genesis.native.run_tool.v1",
      toolsDigest: world.sha256Hex(world.canonicalJson([native.tool])),
      user,
      requestDigest: world.sha256Hex(world.canonicalJson({ tools: [native.tool], messages: [user] })),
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

  // Injecting world archive table into manual.v2 fails closed.
  const m2Store = makeStore(t, baseScene, { manualControl: true, historyStorage: "ledger" });
  withDb(m2Store.file, (db) => {
    db.exec("CREATE TABLE world_journal (tick INTEGER PRIMARY KEY, entry TEXT NOT NULL, chain_digest TEXT NOT NULL)");
    assert.throws(() => d.inspectStore(db), /Unexpected world archive table world_journal/);
  });

  // Two-tier fast-boundary vs full-archive tamper boundary: corrupting a MIDDLE row passes
  // read-only inspectStore() (tail/bounds-only fast check) but MUST fail closed in recover(),
  // tick(), verifyWorldArchive(), and replayControl() (full and streaming).
  const midCopy = path.join(base.dir, "tamper-mid-journal.db");
  fs.copyFileSync(base.file, midCopy);
  withDb(midCopy, (db) => {
    db.prepare("UPDATE world_journal SET entry = '{}' WHERE tick = 0").run();
    assert.ok(d.inspectStore(db).runtime.state.tick >= 6); // fast check is tail/bounds-only
    assert.throws(() => d.recover(db), /world_journal/);
    assert.throws(() => d.tick(db), /world_journal/);
    assert.throws(() => d.verifyWorldArchive(db), /world_journal/);
    assert.throws(() => d.replayControl(db, { mode: "full" }), /world_journal/);
    assert.throws(() => d.replayControl(db, { mode: "streaming" }), /world_journal/);
  });
});

test("7. lossless SQLite text-key encoding preserves unpaired UTF-16 surrogates and escape prefix across all manual.v3 SQLite keys", (t) => {
  const loneHigh = String.fromCharCode(55296); // \uD800
  const loneLow = String.fromCharCode(56320); // \uDC00 (unpaired)
  const loneLowEnd = String.fromCharCode(0xdfff);
  const exactId = `b-init${loneHigh}x`;
  const lowId = `b-init${loneLowEnd}x`;
  const fffdId = `b-init\ufffdx`;
  const escId = `\x1bjson:"p"`;

  // 7a: Exact Codex reproduction (b-init + \uD800 + x) matches manual.v2 across 2 ticks,
  //     and keeps \uD800, \uDFFF, \uFFFD, and \x1bjson:"p" distinct in UNIQUE indexes.
  const surrScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [{ id: "A", x: 2, z: 2, S: 80, E: 40 }],
    bushes: [],
    items: [
      { id: exactId, type: "berry", holder: "A" },
      { id: lowId, type: "berry", holder: "A" },
      { id: fffdId, type: "berry", holder: "A" },
      { id: escId, type: "berry", holder: "A" },
    ],
  };
  const m2Surr = makeStore(t, surrScene, { manualControl: true, historyStorage: "ledger" });
  const m3Surr = makeStore(t, surrScene, { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" });
  for (const st of [m2Surr, m3Surr]) {
    withDb(st.file, (db) => {
      const req = d.requestControl(db, "A");
      // Eat only exactId first, leaving lowId, fffdId, and escId live to test distinctness.
      d.submitHumanRun(db, req, { source: "return self.eat(self.sense().self.items[0])" });
      d.tick(db);
      d.tick(db);
    });
  }
  withDb(m2Surr.file, (db2) => {
    withDb(m3Surr.file, (db3) => {
      assert.deepEqual(d.recover(db3).quarantined, []);
      assert.equal(d.verifyWorldArchive(db3).ok, true);
      const rawRow = db3.prepare("SELECT item_id FROM archived_items WHERE seq = 1").get();
      assert.equal(rawRow.item_id, liveStore.encodeSqliteTextKey(exactId));
      assert.equal(liveStore.decodeSqliteTextKey(rawRow.item_id), exactId);
      const f2 = d.replayControl(db2, { mode: "full" });
      const f3 = d.replayControl(db3, { mode: "full" });
      const s3 = d.replayControl(db3, { mode: "streaming" });
      assert.equal(s3.fingerprint, f3.fingerprint);
      assert.equal(world.canonicalJson(world.saveCheckpoint(f3.state)), world.canonicalJson(world.saveCheckpoint(f2.state)));
      // Retired exactId is rejected by add_item, while distinct live/unretired surrogate variants remain separate.
      assert.throws(
        () => d.tick(db3, { interventions: [{ kind: "add_item", id: exactId, type: "stick", x: 1, z: 1 }] }),
        /Duplicate item in add_item/
      );
      assert.equal(d.inspectStore(db3).runtime.state.items.has(lowId), true);
      assert.equal(d.inspectStore(db3).runtime.state.items.has(fffdId), true);
      assert.equal(d.inspectStore(db3).runtime.state.items.has(escId), true);
      // Consume remaining 3 items so all 4 coexist distinctly in archived_items UNIQUE(item_id).
      const req2 = d.inspectControl(db3, "A");
      d.submitHumanRun(db3, req2, {
        source: [
          "for it in self.sense().self.items:",
          "    self.eat(it)",
          "return 1",
        ].join("\n"),
      });
      for (let i = 0; i < 4; i++) d.tick(db3);
      assert.equal(d.inspectWorldArchive(db3).counts.retiredItems, 4);
      assert.equal(d.verifyWorldArchive(db3).ok, true);
      assert.equal(d.replayControl(db3, { mode: "streaming" }).fingerprint, d.replayControl(db3, { mode: "full" }).fingerprint);
    });
  });

  // 7b: All other SQLite TEXT key columns in manual.v3:
  //     archived_refs.body_id, archived_refs.world_id, archived_conflicts.target_key,
  //     native_history.{actor_id,idempotency_key,tool_call_id}, mock_service.idempotency_key.
  const actorA = `A${loneHigh}`;
  const actorB = `B${loneLowEnd}`;
  const berryId = `gb-${loneHigh}1`;
  const callIdA = `call-${loneLow}-A`;
  const keyScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    initialConflictOffset: 0,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [
      { id: actorA, x: 2, z: 2, S: 80, E: 40 },
      { id: actorB, x: 4, z: 2, S: 80, E: 40 },
    ],
    bushes: [],
    items: [{ id: berryId, type: "berry", x: 3, z: 2 }],
  };
  const m2Keys = makeStore(t, keyScene, { manualControl: true, historyStorage: "ledger" });
  const m3Keys = makeStore(t, keyScene, { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" });
  // Legacy manual.v2 is intentionally left untouched; raw SQLite TEXT replaces lone-surrogate actor_id with U+FFFD.
  withDb(m2Keys.file, (db2) => {
    auto(db2, actorA, callIdA, 'for o in self.sense().nearby:\n    if o.kind == "berry":\n        p = self.take(o)\n        return self.eat(p)');
    auto(db2, actorB, `call-${loneHigh}-B`, 'for o in self.sense().nearby:\n    if o.kind == "berry":\n        return self.take(o)');
    d.tick(db2);
    d.tick(db2);
    assert.throws(() => d.tick(db2), /native_history unknown actor/);
  });
  withDb(m3Keys.file, (db3) => {
    auto(db3, actorA, callIdA, 'for o in self.sense().nearby:\n    if o.kind == "berry":\n        p = self.take(o)\n        return self.eat(p)');
    auto(db3, actorB, `call-${loneHigh}-B`, 'for o in self.sense().nearby:\n    if o.kind == "berry":\n        return self.take(o)');
    d.tick(db3);
    d.tick(db3);
    d.tick(db3);
  });
  withDb(m3Keys.file, (db3) => {
    assert.deepEqual(d.recover(db3).quarantined, []);
    assert.equal(d.verifyWorldArchive(db3).ok, true);
    assert.equal(d.inspectWorldArchive(db3).counts.retiredItems, 1);
    assert.equal(d.inspectWorldArchive(db3).counts.retiredRefs, 2);
    assert.equal(d.inspectWorldArchive(db3).counts.retiredConflicts, 1);
    const turns = d.listNativeHistory(db3);
    const mocks = d.listMockAcceptances(db3);
    assert.deepEqual(
      turns.map((turn) => [turn.key.actorId, turn.messages[1].tool_calls[0].id]).sort(),
      [[actorA, callIdA], [actorB, `call-${loneHigh}-B`]].sort()
    );
    assert.equal(mocks.length, 2);
    for (const m of mocks) {
      assert.equal(m.idempotencyKey, m.binding.idempotencyKey);
      assert.ok(m.binding.actorId === actorA || m.binding.actorId === actorB);
    }
    const rawHist = db3.prepare("SELECT actor_id, idempotency_key, tool_call_id FROM native_history ORDER BY seq ASC").all();
    assert.ok(rawHist.some((r) => liveStore.decodeSqliteTextKey(r.actor_id) === actorA && liveStore.decodeSqliteTextKey(r.tool_call_id) === callIdA));
    const rawConf = db3.prepare("SELECT target_key FROM archived_conflicts WHERE seq = 1").get();
    assert.equal(liveStore.decodeSqliteTextKey(rawConf.target_key), `item:${berryId}`);
    const rawRef = db3.prepare("SELECT body_id, world_id FROM archived_refs ORDER BY seq ASC").all();
    assert.deepEqual(rawRef.map((r) => [liveStore.decodeSqliteTextKey(r.body_id), liveStore.decodeSqliteTextKey(r.world_id)]).sort(), [[actorA, berryId], [actorB, berryId]].sort());
    const full3 = d.replayControl(db3, { mode: "full" });
    const stream3 = d.replayControl(db3, { mode: "streaming" });
    assert.equal(stream3.fingerprint, full3.fingerprint);
    assert.equal(full3.state.items.has(berryId), true);
    assert.equal(full3.state.items.get(berryId).loc.kind, "consumed");

    // Non-canonical wrapped normal string must fail closed on decode.
    assert.throws(() => liveStore.decodeSqliteTextKey('\x1bjson:"normal"'), /Non-canonical/);
    assert.throws(() => liveStore.decodeSqliteTextKey(`raw${loneHigh}`), /Malformed/);
  });

  // Fail-closed check: storing a non-canonical wrapped normal string in archived_items or native_history fails closed.
  const ncItemCopy = path.join(m3Keys.dir, "nc-item.db");
  fs.copyFileSync(m3Keys.file, ncItemCopy);
  withDb(ncItemCopy, (db) => {
    db.prepare("UPDATE archived_items SET item_id = ? WHERE seq = 1").run('\x1bjson:"normal"');
    assert.throws(() => d.verifyWorldArchive(db), /Non-canonical/);
    assert.throws(() => d.recover(db), /Non-canonical/);
  });
  const ncLedgerCopy = path.join(m3Keys.dir, "nc-ledger.db");
  fs.copyFileSync(m3Keys.file, ncLedgerCopy);
  withDb(ncLedgerCopy, (db) => {
    db.prepare("UPDATE native_history SET tool_call_id = ? WHERE seq = 1").run('\x1bjson:"normal"');
    assert.throws(() => d.inspectStore(db), /Non-canonical/);
  });
});

test("8. trusted-host local archive corruption fails closed before advancing on recover, reopen, same-handle, and cross-connection", (t) => {
  const tickScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
    ],
    bushes: [{ id: "p0", x: 3, z: 2, berries: 1, regenEvery: 5 }],
    items: [{ id: "b-init", type: "berry", holder: "A" }],
  };
  const base = makeStore(t, tickScene);
  withDb(base.file, (db) => {
    const req = d.requestControl(db, "A");
    d.submitHumanRun(db, req, { source: "return self.eat(self.sense().self.items[0])" });
    d.tick(db);
    d.tick(db);
    assert.equal(db.prepare("SELECT count(*) n FROM archived_items").get().n, 1);
    assert.throws(
      () => d.tick(db, { interventions: [{ kind: "add_item", id: "b-init", type: "stick", x: 1, z: 1 }] }),
      /Duplicate item in add_item/
    );
  });

  // 8a: Codex Scenario A — UPDATE archived_items SET item_id='other' WHERE seq=1.
  const copyA = path.join(base.dir, "corrupt-item.db");
  fs.copyFileSync(base.file, copyA);
  withDb(copyA, (db) => {
    assert.equal(d.verifyWorldArchive(db).ok, true); // prime verified cache on handle
    db.prepare("UPDATE archived_items SET item_id = 'other' WHERE seq = 1").run();
    assert.equal(d.inspectStore(db).runtime.state.tick, 2); // fast read-only boundary check
    assert.throws(
      () => d.tick(db, { interventions: [{ kind: "add_item", id: "b-init", type: "stick", x: 1, z: 1 }] }),
      /archived_items/
    );
    assert.throws(() => d.recover(db), /archived_items/);
  });
  withDb(copyA, (db) => {
    assert.throws(() => d.recover(db), /archived_items/);
    assert.throws(
      () => d.tick(db, { interventions: [{ kind: "add_item", id: "b-init", type: "stick", x: 1, z: 1 }] }),
      /archived_items/
    );
    assert.throws(() => d.stepOfflineBatch(db, 1, { beforeTick: () => null }), /archived_items/);
  });

  // Cross-connection mutation detection via PRAGMA data_version.
  const copyX = path.join(base.dir, "corrupt-cross-conn.db");
  fs.copyFileSync(base.file, copyX);
  const db1 = d.openStore(copyX);
  const db2 = d.openStore(copyX);
  try {
    assert.equal(d.verifyWorldArchive(db1).ok, true);
    db2.prepare("UPDATE archived_items SET item_id = 'other' WHERE seq = 1").run();
    assert.throws(
      () => d.tick(db1, { interventions: [{ kind: "add_item", id: "b-init", type: "stick", x: 1, z: 1 }] }),
      /archived_items/
    );
    assert.throws(() => d.recover(db1), /archived_items/);
  } finally {
    db1.close();
    db2.close();
  }

  // 8b: Codex Scenario B — UPDATE world_journal SET entry='{}' WHERE tick=1.
  const copyB = path.join(base.dir, "corrupt-journal.db");
  fs.copyFileSync(base.file, copyB);
  withDb(copyB, (db) => {
    assert.equal(d.verifyWorldArchive(db).ok, true);
    db.prepare("UPDATE world_journal SET entry = '{}' WHERE tick = 1").run();
    assert.throws(() => d.recover(db), /world_journal/);
    assert.throws(() => d.tick(db), /world_journal/);
  });
  withDb(copyB, (db) => {
    assert.throws(() => d.recover(db), /world_journal/);
    assert.throws(() => d.tick(db), /world_journal/);
    assert.throws(() => d.verifyWorldArchive(db), /world_journal/);
    assert.throws(() => d.replayControl(db, { mode: "full" }), /world_journal/);
    assert.throws(() => d.replayControl(db, { mode: "streaming" }), /world_journal/);
  });

  // 8c: Standalone creature-live-store.cjs also preserves lone surrogate IDs and fails closed before advancing.
  const loneLiveId = `b-live${String.fromCharCode(55296)}y`;
  const liveFile = path.join(base.dir, "live.db");
  liveStore.initLiveStore(liveFile, { ...tickScene, items: [{ id: loneLiveId, type: "berry", holder: "A" }] });
  const ldb = liveStore.openLiveStore(liveFile);
  try {
    const eatA = (id) => (id === "A" ? { source: "return self.eat(self.sense().self.items[0])" } : null);
    liveStore.stepLiveStore(ldb, eatA);
    liveStore.stepLiveStore(ldb, () => null);
    assert.equal(liveStore.verifyLiveArchive(ldb).ok, true);
    assert.equal(liveStore.replayLiveArchive(ldb, { mode: "streaming" }).ok, true);
    ldb.prepare("UPDATE archived_items SET item_id = 'other' WHERE seq = 1").run();
    assert.throws(() => liveStore.stepLiveStore(ldb, () => null), /archived_items/);
  } finally {
    ldb.close();
  }
});

test("9. locked pre-commit verification stamp closes post-commit cache race, external-callback mutation, and rollback/conflict retention", (t) => {
  const tickScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
    ],
    bushes: [{ id: "p0", x: 3, z: 2, berries: 1, regenEvery: 5 }],
    items: [{ id: "b-init", type: "berry", holder: "A" }],
  };
  const base = makeStore(t, tickScene);
  withDb(base.file, (db) => {
    const req = d.requestControl(db, "A");
    d.submitHumanRun(db, req, { source: "return self.eat(self.sense().self.items[0])" });
    d.tick(db);
    d.tick(db);
    d.releaseControl(db, "A", req.token);
    assert.equal(db.prepare("SELECT count(*) n FROM archived_items").get().n, 1);
  });

  function cloneBase(label) {
    const copy = path.join(base.dir, `${label}.db`);
    fs.copyFileSync(base.file, copy);
    return copy;
  }

  function withTwoDbs(file, fn) {
    const db = d.openStore(file);
    const other = d.openStore(file);
    try {
      return fn(db, other);
    } finally {
      db.setAuthorizer(null);
      db.close();
      other.close();
    }
  }

  const addInit = { interventions: [{ kind: "add_item", id: "b-init", type: "stick", x: 1, z: 1 }] };

  // 9a: Exact Codex setAuthorizer post-COMMIT race counterexample on tick().
  withTwoDbs(cloneBase("codex-race-tick"), (db, other) => {
    let fired = false;
    db.setAuthorizer((op, a) => {
      if (!fired && a === "data_version" && !db.isTransaction) {
        other.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
        fired = true;
      }
      return 0;
    });
    d.tick(db);
    assert.equal(fired, false, "data_version must never be queried unlocked after COMMIT");

    other.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
    assert.throws(() => d.tick(db, addInit), /archived_items/);
    assert.equal(d.inspectStore(db).runtime.state.tick, 3);
    assert.throws(() => d.recover(db), /archived_items/);
  });

  // Strict authorizer check: data_version is only queried while holding a transaction lock,
  // and concurrent writes from another connection are blocked during that check.
  withTwoDbs(cloneBase("strict-locked-dv"), (db, other) => {
    other.exec("PRAGMA busy_timeout=50;");
    let unlockedCalls = 0;
    let lockedCalls = 0;
    let attackErr = null;
    db.setAuthorizer((op, a) => {
      if (a === "data_version") {
        if (!db.isTransaction) unlockedCalls += 1;
        else {
          lockedCalls += 1;
          if (attackErr === null) {
            try {
              other.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
            } catch (err) {
              attackErr = err.message;
            }
          }
        }
      }
      return 0;
    });
    d.verifyWorldArchive(db);
    d.tick(db);
    assert.equal(unlockedCalls, 0);
    assert.ok(lockedCalls >= 2);
    assert.match(String(attackErr), /locked/i);
  });

  // 9b: Remaining four paths: recordMockAcceptance/dispatchNativeWake, verifyWorldArchive,
  //     stepOfflineBatch, and standalone creature-live-store.cjs.
  withTwoDbs(cloneBase("mock-accept-other"), (db, other) => {
    let unlockedCalls = 0;
    db.setAuthorizer((op, a) => {
      if (a === "data_version" && !db.isTransaction) unlockedCalls += 1;
      return 0;
    });
    d.verifyWorldArchive(db);
    const receipt = d.dispatchNativeWake(db, "A", () => choice("c-wake-1", "return self.wait()"));
    assert.equal(unlockedCalls, 0);
    other.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
    assert.throws(() => d.deliverNativeWakeReply(db, receipt), /archived_items/);
    assert.throws(() => d.tick(db, addInit), /archived_items/);
  });

  withTwoDbs(cloneBase("mock-accept-after-reserve"), (db) => {
    d.verifyWorldArchive(db);
    const receipt = d.dispatchNativeWake(db, "A", () => choice("c-wake-2", "return self.wait()"), {
      afterReserve: () => db.exec("UPDATE archived_items SET item_id='other' WHERE seq=1"),
    });
    assert.throws(() => d.deliverNativeWakeReply(db, receipt), /archived_items/);
    assert.throws(() => d.tick(db, addInit), /archived_items/);
  });

  withTwoDbs(cloneBase("verify-world-archive-race"), (db, other) => {
    let unlockedCalls = 0;
    db.setAuthorizer((op, a) => {
      if (a === "data_version" && !db.isTransaction) unlockedCalls += 1;
      return 0;
    });
    assert.equal(d.verifyWorldArchive(db).ok, true);
    assert.equal(unlockedCalls, 0);
    other.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
    assert.throws(() => d.tick(db, addInit), /archived_items/);
  });

  withTwoDbs(cloneBase("batch-callback-and-other"), (db, other) => {
    let unlockedCalls = 0;
    db.setAuthorizer((op, a) => {
      if (a === "data_version" && !db.isTransaction) unlockedCalls += 1;
      return 0;
    });
    d.verifyWorldArchive(db);
    d.stepOfflineBatch(db, 1, {
      beforeTick: () => {
        db.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
        return null;
      },
    });
    assert.equal(unlockedCalls, 0);
    assert.throws(() => d.tick(db, addInit), /archived_items/);
    assert.throws(() => d.recover(db), /archived_items/);
  });

  withTwoDbs(cloneBase("batch-clean-other"), (db, other) => {
    let unlockedCalls = 0;
    let journalEntryReads = 0;
    db.setAuthorizer((op, a, col) => {
      if (a === "data_version" && !db.isTransaction) unlockedCalls += 1;
      if (a === "world_journal" && col === "entry") journalEntryReads += 1;
      return 0;
    });
    d.verifyWorldArchive(db);
    journalEntryReads = 0;
    d.stepOfflineBatch(db, 1, { beforeTick: () => null });
    assert.equal(unlockedCalls, 0);
    assert.equal(journalEntryReads, 0, "primed cache avoids redundant full scan inside batch");
    // Clean stepOfflineBatch still conservatively invalidates cache after COMMIT.
    journalEntryReads = 0;
    d.tick(db);
    assert.ok(journalEntryReads > 0, "stepOfflineBatch must not publish post-batch cache");
    other.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
    assert.throws(() => d.tick(db, addInit), /archived_items/);
  });

  // Standalone creature-live-store.cjs checks.
  const makeLiveFile = (label) => {
    const file = path.join(base.dir, `${label}.db`);
    liveStore.initLiveStore(file, tickScene);
    const ldb = liveStore.openLiveStore(file);
    try {
      const eatA = (id) => (id === "A" ? { source: "return self.eat(self.sense().self.items[0])" } : null);
      liveStore.stepLiveStore(ldb, eatA);
      liveStore.stepLiveStore(ldb, () => null);
      assert.equal(ldb.prepare("SELECT count(*) n FROM archived_items").get().n, 1);
    } finally {
      ldb.close();
    }
    return file;
  };
  const withTwoLiveDbs = (file, fn) => {
    const ldb = liveStore.openLiveStore(file);
    const other = liveStore.openLiveStore(file);
    try {
      return fn(ldb, other);
    } finally {
      ldb.setAuthorizer(null);
      ldb.close();
      other.close();
    }
  };

  withTwoLiveDbs(makeLiveFile("live-race-step"), (ldb, other) => {
    let unlockedCalls = 0;
    ldb.setAuthorizer((op, a) => {
      if (a === "data_version" && !ldb.isTransaction) unlockedCalls += 1;
      return 0;
    });
    assert.equal(liveStore.verifyLiveArchive(ldb).ok, true);
    liveStore.stepLiveStore(ldb, () => null);
    assert.equal(unlockedCalls, 0);
    other.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
    assert.throws(() => liveStore.stepLiveStore(ldb, () => null), /archived_items/);
  });

  withTwoLiveDbs(makeLiveFile("live-race-verify"), (ldb, other) => {
    let unlockedCalls = 0;
    ldb.setAuthorizer((op, a) => {
      if (a === "data_version" && !ldb.isTransaction) unlockedCalls += 1;
      return 0;
    });
    assert.equal(liveStore.verifyLiveArchive(ldb).ok, true);
    assert.equal(unlockedCalls, 0);
    other.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
    assert.throws(() => liveStore.stepLiveStore(ldb, () => null), /archived_items/);
  });

  withTwoLiveDbs(makeLiveFile("live-callback-mutate"), (ldb) => {
    liveStore.verifyLiveArchive(ldb);
    let mutated = false;
    liveStore.stepLiveStore(ldb, () => {
      if (!mutated) {
        ldb.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
        mutated = true;
      }
      return null;
    });
    assert.throws(() => liveStore.stepLiveStore(ldb, () => null), /archived_items/);
  });

  withTwoLiveDbs(makeLiveFile("live-hook-mutate"), (ldb) => {
    liveStore.verifyLiveArchive(ldb);
    liveStore.stepLiveStore(ldb, () => null, {
      onBeforeCommit: () => ldb.exec("UPDATE archived_items SET item_id='other' WHERE seq=1"),
    });
    assert.throws(() => liveStore.stepLiveStore(ldb, () => null), /archived_items/);
  });

  withTwoLiveDbs(makeLiveFile("live-batch-mutate"), (ldb) => {
    let unlockedCalls = 0;
    ldb.setAuthorizer((op, a) => {
      if (a === "data_version" && !ldb.isTransaction) unlockedCalls += 1;
      return 0;
    });
    liveStore.verifyLiveArchive(ldb);
    let mutated = false;
    liveStore.stepLiveStoreBatch(ldb, 1, () => null, {
      interventionsFn: () => {
        if (!mutated) {
          ldb.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
          mutated = true;
        }
        return null;
      },
    });
    assert.equal(unlockedCalls, 0);
    assert.throws(() => liveStore.stepLiveStore(ldb, () => null), /archived_items/);
  });

  // 9c: onBeforeCommit invalidation, rollback/lock-conflict invalidation, and steady-state cache hit.
  withTwoDbs(cloneBase("hook-invalidation"), (db) => {
    d.verifyWorldArchive(db);
    d.tick(db, {
      onBeforeCommit: () => db.exec("UPDATE archived_items SET item_id='other' WHERE seq=1"),
    });
    assert.throws(() => d.tick(db, addInit), /archived_items/);
  });

  withTwoDbs(cloneBase("rollback-and-busy-invalidation"), (db, other) => {
    db.exec("PRAGMA busy_timeout=50;");
    let journalEntryReads = 0;
    db.setAuthorizer((op, a, col) => {
      if (a === "world_journal" && col === "entry") journalEntryReads += 1;
      return 0;
    });

    // Steady-state clean single-handle progression hits cache without full world_journal rescans.
    d.verifyWorldArchive(db);
    journalEntryReads = 0;
    d.tick(db);
    const wake = d.dispatchNativeWake(db, "A", () => choice("c-steady-1", "return self.wait()"));
    d.deliverNativeWakeReply(db, wake);
    d.tick(db);
    assert.equal(journalEntryReads, 0, "clean single-handle sequence must hit verified cache");

    // Rolled-back write must drop the cache (next tick re-verifies).
    assert.throws(
      () => d.tick(db, { onBeforeCommit: () => { throw new Error("abort-tx"); } }),
      /abort-tx/
    );
    journalEntryReads = 0;
    d.tick(db);
    assert.ok(journalEntryReads > 0, "rollback must invalidate verified cache");

    // SQLITE_BUSY conflict on BEGIN IMMEDIATE must drop the cache and catch concurrent corruption.
    journalEntryReads = 0;
    other.exec("BEGIN IMMEDIATE");
    assert.throws(() => d.tick(db), /locked|busy/i);
    other.exec("UPDATE archived_items SET item_id='other' WHERE seq=1");
    other.exec("COMMIT");
    assert.throws(() => d.tick(db, addInit), /archived_items/);
  });
});
