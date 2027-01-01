// Adversarial, parity, crash-rollback, tamper, counterexample, and locked-stamp cache tests for
// opt-in cold-metadata partitioning + single-writer verified handle cache
// (genesis.creature.dispatcher.manual.v4).
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original project test suite extending genesis/tests/integrated-persistence.test.cjs
//   (3e24dd3314f0b41ab954b03d6d3c1ec182674953) to cover manual.v4 cold tables (archived_holds,
//   settled_log), verified handle cache (WeakMap + locked pre-COMMIT PRAGMA data_version /
//   total_changes() / schema_version), and cross-format fencing for all six formats.
// - Built-in node:test, node:sqlite, node:child_process only; zero third-party deps, zero live
//   models, zero network/API calls, zero edits to frozen experiments or legacy test files.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");
const liveStore = require("../creature-live-store.cjs");

const DISPATCHER_PATH = path.join(__dirname, "..", "creature-dispatcher.cjs");
const WORKER_ENV = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP };
const M3_OPTS = { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" };
const M4_OPTS = { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned", metadataStorage: "partitioned" };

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

function makeTempDir(prefix = "genesis-scale-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeStore(t, scene = threeBodyScene, opts = M4_OPTS) {
  const dir = makeTempDir();
  const file = path.join(dir, "test.db");
  d.initStore(file, scene, opts);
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
      tool_calls: [{ id, type: "function", function: { name: "run", arguments: JSON.stringify({ code }) } }],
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

function acceptHookCompiler(request, { duration = 3, maxUses = null } = {}) {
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
      if (!killed) reject(new Error(`Child exited before ARMED (code=${code}, signal=${signal}): ${stderr}`));
      else resolve({ code, signal });
    });
  });
}

test("1. six-format matrix, option validation, legacy non-migration, and cross-format fencing", (t) => {
  const dir = makeTempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.throws(
    () => d.initStore(path.join(dir, "bad-ms.db"), threeBodyScene, { metadataStorage: "bogus" }),
    /Invalid metadataStorage/
  );
  for (const [name, opts] of [
    ["ms-only", { metadataStorage: "partitioned" }],
    ["ms-no-world", { manualControl: true, historyStorage: "ledger", metadataStorage: "partitioned" }],
    ["ms-no-manual", { historyStorage: "ledger", worldStorage: "partitioned", metadataStorage: "partitioned" }],
  ]) {
    assert.throws(
      () => d.initStore(path.join(dir, `${name}.db`), threeBodyScene, opts),
      /requires/
    );
  }

  const legacyCases = [
    ["v1", {}, d.DISPATCHER_FORMAT, ["head", "mock_service"]],
    ["m1", { manualControl: true }, d.CONTROL_FORMAT, ["head", "mock_service"]],
    ["v2", { historyStorage: "ledger" }, d.DISPATCHER_LEDGER_FORMAT, ["head", "mock_service", "native_history"]],
    ["m2", { manualControl: true, historyStorage: "ledger" }, d.CONTROL_LEDGER_FORMAT, ["head", "mock_service", "native_history"]],
    ["m3", M3_OPTS, d.CONTROL_PARTITIONED_FORMAT, [
      "archived_conflicts", "archived_items", "archived_refs", "head",
      "mock_service", "native_history", "world_events", "world_journal",
    ]],
  ];
  for (const [name, opts, expectedFormat, expectedTables] of legacyCases) {
    const file = path.join(dir, `${name}.db`);
    d.initStore(file, threeBodyScene, opts);
    withDb(file, (db) => {
      const info = d.inspectStore(db);
      assert.equal(info.head.format, expectedFormat);
      assert.equal(Array.isArray(info.head.settledLog), true);
      assert.equal(info.head.holdsLedger, undefined);
      assert.equal(info.head.settledLogLedger, undefined);
      assert.equal(info.head.liveHoldSeqs, undefined);
      assert.deepEqual(listTables(db), expectedTables);
    });
    // Reject injected archived_holds, holdsLedger, or liveHoldSeqs on legacy formats
    const injTable = path.join(dir, `${name}-inj-t.db`);
    fs.copyFileSync(file, injTable);
    withDb(injTable, (db) => {
      db.exec("CREATE TABLE archived_holds (seq INTEGER PRIMARY KEY, alloc_seq INTEGER NOT NULL UNIQUE, idempotency_key TEXT, actor_id TEXT, kind TEXT, epoch INTEGER, hold_json TEXT, chain_digest TEXT)");
      assert.throws(() => d.inspectStore(db), /Unexpected dispatcher cold table archived_holds/);
    });
    const injField = path.join(dir, `${name}-inj-f.db`);
    fs.copyFileSync(file, injField);
    withDb(injField, (db) => {
      rewriteHead(db, (p) => { p.holdsLedger = { count: 0, nextSeq: 0, digest: world.sha256Hex("genesis.archived_holds.empty.v1") }; });
      assert.throws(() => d.inspectStore(db), /Inline metadata head must not contain holdsLedger/);
    });
    const injSeqs = path.join(dir, `${name}-inj-s.db`);
    fs.copyFileSync(file, injSeqs);
    withDb(injSeqs, (db) => {
      rewriteHead(db, (p) => { p.liveHoldSeqs = {}; });
      assert.throws(() => d.inspectStore(db), /Inline metadata head must not contain liveHoldSeqs/);
    });
  }

  const m4File = path.join(dir, "m4.db");
  d.initStore(m4File, threeBodyScene, M4_OPTS);
  withDb(m4File, (db) => {
    const { head } = d.inspectStore(db);
    assert.equal(head.format, d.CONTROL_SCALED_FORMAT);
    assert.equal(head.settledLog, undefined);
    assert.deepEqual(head.holds, {});
    assert.deepEqual(head.liveHoldSeqs, {});
    assert.equal(head.holdsLedger.count, 0);
    assert.equal(head.holdsLedger.nextSeq, 0);
    assert.equal(head.settledLogLedger.count, 0);
    assert.equal(head.settledLogLedger.lastTick, null);
    assert.deepEqual(listTables(db), [
      "archived_conflicts", "archived_holds", "archived_items", "archived_refs",
      "head", "mock_service", "native_history", "settled_log", "world_events", "world_journal",
    ]);
    assert.deepEqual(d.listHolds(db), {});
    assert.deepEqual(d.listSettledLog(db), []);
    assert.equal(d.inspectStore(db, { includeHistory: false }).nativeHistory, undefined);
  });

  // Downgrading manual.v4 to manual.v3 fails closed.
  const down = path.join(dir, "m4-down.db");
  fs.copyFileSync(m4File, down);
  withDb(down, (db) => {
    rewriteHead(db, (p) => { p.format = d.CONTROL_PARTITIONED_FORMAT; });
    assert.throws(() => d.inspectStore(db), /Unexpected dispatcher cold table/);
  });
});

test("2. exact parity vs manual.v3 (interleaved human/Soul/compiler + stepOfflineBatch) and flat head.holds", (t) => {
  const m3 = makeStore(t, threeBodyScene, M3_OPTS);
  const m4 = makeStore(t, threeBodyScene, M4_OPTS);
  const makeProg = (dx, dz) => [
    "v = self.sense()",
    "for o in v.nearby:",
    `    if o.kind == "bush" and o.dx == ${dx} and o.dz == ${dz}:`,
    "        p = self.take(o)",
    "        if p.ok:",
    "            return self.eat(p)",
    "return self.wait()",
  ].join("\n");
  const proposeA = [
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

  const runSeq = (file) => withDb(file, (db) => {
    let seq = 0;
    for (let i = 0; i < 25; i++) {
      const t0 = d.inspectStore(db).runtime.state.tick;
      const aSt = d.inspectControl(db, "A");
      if (aSt.waiting === "compiler_staged") {
        const cr = d.dispatchCompiler(db, "A", (req) => acceptHookCompiler(req));
        d.deliverCompilerReply(db, cr);
      } else if (t0 >= 8 && t0 % 4 === 0 && !aSt.waiting) {
        const req = d.requestControl(db, "A");
        d.submitHumanRun(db, req, { source: makeProg(1, 0), lang: "py" });
        d.releaseControl(db, "A", req.token);
      } else if (!aSt.waiting) {
        auto(db, "A", `A-${++seq}`, t0 === 0 ? proposeA : makeProg(1, 0));
      }
      if (!d.inspectControl(db, "B").waiting) auto(db, "B", `B-${++seq}`, makeProg(-1, 0));
      if (!d.inspectControl(db, "C").waiting) auto(db, "C", `C-${++seq}`, makeProg(0, -1));
      d.tick(db);
    }
  });
  runSeq(m3.file);
  runSeq(m4.file);

  withDb(m3.file, (db3) => withDb(m4.file, (db4) => {
    const h3 = d.inspectStore(db3).head;
    const h4 = d.inspectStore(db4).head;
    assert.ok(Object.keys(h3.holds).length > 10);
    assert.equal(Object.keys(h4.holds).length, 4); // 3 live wake slots + 1 settled compiler slot for A
    // Actually A also has 1 settled compiler slot -> 3 wakes + 1 compiler = 4
    assert.ok(db4.prepare("SELECT count(*) n FROM archived_holds").get().n > 5);
    assert.ok(db4.prepare("SELECT count(*) n FROM settled_log").get().n === h3.settledLog.length);

    assert.deepEqual(normalizedTurns(d.listNativeHistory(db4)), normalizedTurns(d.listNativeHistory(db3)));
    assert.deepEqual(d.listSettledLog(db4), d.listSettledLog(db3));
    assert.deepEqual(d.listSettledLog(db4, { actorId: "A" }), d.listSettledLog(db3, { actorId: "A" }));
    const holds3 = d.listHolds(db3);
    const holds4 = d.listHolds(db4);
    const holdTuple = (v) => [v.kind, v.key.actorId, v.key.epoch, v.source ?? null];
    const stripInc = (k) => k.slice(k.indexOf("/"));
    assert.deepEqual(Object.keys(holds4).map(stripInc), Object.keys(holds3).map(stripInc));
    assert.deepEqual(Object.values(holds4).map(holdTuple), Object.values(holds3).map(holdTuple));

    const mocks3 = d.listMockAcceptances(db3);
    const mocks4 = d.listMockAcceptances(db4);
    assert.equal(mocks4.length, mocks3.length);
    for (let i = 0; i < mocks3.length; i++) {
      assert.equal(world.sha256Hex(world.canonicalJson(mocks4[i].request)), world.sha256Hex(world.canonicalJson(mocks3[i].request)));
    }
    const r3 = d.replayControl(db3, { mode: "full" });
    const r4 = d.replayControl(db4, { mode: "full" });
    assert.equal(r4.fingerprint, r3.fingerprint);
    assert.equal(d.replayControl(db4, { mode: "streaming" }).fingerprint, r3.fingerprint);
    assert.deepEqual(r4.settlements, r3.settlements);
    assert.equal(d.verifyWorldArchive(db4).ok, true);
  }));

  // Also confirm stepOfflineBatch on manual.v4 matches single-step public APIs identically.
  const bSeq = makeStore(t, threeBodyScene, M4_OPTS);
  const bBat = makeStore(t, threeBodyScene, M4_OPTS);
  runSeq(bSeq.file);
  withDb(bBat.file, (db) => {
    let seq = 0;
    d.stepOfflineBatch(db, 25, {
      beforeTick(api) {
        const t0 = api.tick;
        const aSt = api.controlState("A");
        if (aSt.waiting === "compiler_staged") {
          api.dispatchAndDeliverCompiler("A", (req) => acceptHookCompiler(req));
        } else if (t0 >= 8 && t0 % 4 === 0 && !aSt.waiting) {
          const req = api.requestControl("A");
          api.submitHumanRun(req, { source: makeProg(1, 0), lang: "py" });
          api.releaseControl("A", req.token);
        } else if (!aSt.waiting) {
          api.dispatchAndDeliverNativeWake("A", () => choice(`A-${++seq}`, t0 === 0 ? proposeA : makeProg(1, 0)));
        }
        if (!api.controlState("B").waiting) api.dispatchAndDeliverNativeWake("B", () => choice(`B-${++seq}`, makeProg(-1, 0)));
        if (!api.controlState("C").waiting) api.dispatchAndDeliverNativeWake("C", () => choice(`C-${++seq}`, makeProg(0, -1)));
        return null;
      },
    });
  });
  withDb(bSeq.file, (dbS) => withDb(bBat.file, (dbB) => {
    assert.deepEqual(normalizedTurns(d.listNativeHistory(dbB)), normalizedTurns(d.listNativeHistory(dbS)));
    assert.deepEqual(d.listSettledLog(dbB), d.listSettledLog(dbS));
    assert.equal(
      d.replayControl(dbB, { mode: "streaming" }).fingerprint,
      d.replayControl(dbS, { mode: "streaming" }).fingerprint
    );
  }));
});

test("3. identity, late/duplicate/unknown/superseded holds, failed-wake archiving, and lone UTF-16 surrogates", (t) => {
  // 3a: Quarantined holds stay in head.holds; late/duplicate replies & duplicate_call_id fail closed.
  const st = makeStore(t);
  let oldA;
  withDb(st.file, (db) => {
    oldA = send(db, "A", "a-old", "return self.wait()");
    auto(db, "B", "b-take", "return self.take(self.sense().nearby[0])");
    d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 2 } });
    assert.equal(d.inspectControl(db, "A").waiting, "wake_superseded");
    // Late reply for quarantined superseded hold fails closed
    assert.throws(() => d.deliverNativeWakeReply(db, oldA), /inactive/);
    const rep = send(db, "A", "a-rep", "return self.wait()", { replace: true });
    assert.equal(d.deliverNativeWakeReply(db, rep).accepted, true);
    // Superseded hold remains in head.holds and is NOT moved to archived_holds
    const h = d.inspectStore(db).head;
    assert.ok(Object.hasOwn(h.quarantine, oldA.key.idempotencyKey));
    assert.ok(Object.hasOwn(h.holds, oldA.key.idempotencyKey));
    assert.equal(db.prepare("SELECT count(*) n FROM archived_holds WHERE idempotency_key = ?").get(oldA.key.idempotencyKey).n, 0);
    d.tick(db);
    d.tick(db);
    // compile_error failed wake archives on the next wake while still validating in listMockAcceptances
    const bad = send(db, "A", "a-bad-syntax", "break");
    assert.equal(d.deliverNativeWakeReply(db, bad).reason, "compile_error");
    const nextA = send(db, "A", "a-after-bad", "return self.wait()");
    assert.equal(d.deliverNativeWakeReply(db, nextA).accepted, true);
    // Prior a-rep hold AND bad hold are now archived; duplicate_call_id against archived turn fails closed!
    assert.equal(db.prepare("SELECT count(*) n FROM archived_holds").get().n, 2);
    assert.ok(d.listMockAcceptances(db).length >= 4);
    d.tick(db);
    d.tick(db);
    const dup = send(db, "A", "a-rep", "return self.wait()");
    assert.equal(d.deliverNativeWakeReply(db, dup).reason, "duplicate_call_id");
    // Late replay of an archived hold receipt fails closed
    assert.throws(() => d.deliverNativeWakeReply(db, rep), /inactive/);
    assert.equal(d.verifyWorldArchive(db).ok, true);
  });

  // 3b: Unpaired UTF-16 surrogates & literal "\x1bjson:" prefix round-trip through archived_holds and settled_log.
  const loneHigh = String.fromCharCode(55296);
  const actorA = `A${loneHigh}`;
  const actorEsc = `\x1bjson:"p"`;
  const surrScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [] },
    bodies: [
      { id: actorA, x: 2, z: 2, S: 80, E: 40 },
      { id: actorEsc, x: 4, z: 2, S: 80, E: 40 },
    ],
    bushes: [],
    items: [],
  };
  const sStore = makeStore(t, surrScene);
  withDb(sStore.file, (db) => {
    auto(db, actorA, `c-${loneHigh}-1`, "return self.wait()");
    auto(db, actorEsc, `c-esc-1`, "return self.wait()");
    d.tick(db);
    d.tick(db);
    auto(db, actorA, `c-${loneHigh}-2`, "return self.wait()");
    auto(db, actorEsc, `c-esc-2`, "return self.wait()");
    d.tick(db);
    d.tick(db);
  });
  withDb(sStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    const allHolds = d.listHolds(db);
    assert.equal(Object.keys(allHolds).length, 4);
    assert.ok(d.listSettledLog(db, { actorId: actorA }).length >= 2);
    assert.ok(d.listSettledLog(db, { actorId: actorEsc }).length >= 2);
    const rawHold = db.prepare("SELECT idempotency_key, actor_id FROM archived_holds WHERE seq = 1").get();
    assert.equal(liveStore.decodeSqliteTextKey(rawHold.actor_id), actorA);
    // Non-canonical wrapped normal string in archived_holds or settled_log fails closed
    db.prepare("UPDATE settled_log SET actor_id = ? WHERE seq = 1").run('\x1bjson:"normal"');
    assert.throws(() => d.listSettledLog(db), /Non-canonical/);
  });

  // 3c: Two compiler proposals by the same actor archive the first compiler_proposal hold into archived_holds.
  const twoCompScene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [{ x: 3, z: 1 }] },
    bodies: [{ id: "A", x: 2, z: 2, S: 90, E: 40 }],
    bushes: [],
    items: [
      { id: "stk-1", type: "stick", holder: "A" },
      { id: "fib-1", type: "fiber", holder: "A" },
      { id: "stk-2", type: "stick", holder: "A" },
      { id: "fib-2", type: "fiber", holder: "A" },
    ],
  };
  const proposeFirst = [
    "v = self.sense()",
    "s = None",
    "f = None",
    "for it in v.self.items:",
    '    if it.kind == "stick" and s == None:',
    "        s = it",
    '    if it.kind == "fiber" and f == None:',
    "        f = it",
    'return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "hook")',
  ].join("\n");
  const cStore = makeStore(t, twoCompScene);
  withDb(cStore.file, (db) => {
    auto(db, "A", "a-comp-1", proposeFirst);
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, "compiler_staged");
    const cr1 = d.dispatchCompiler(db, "A", (req) => acceptHookCompiler(req, { duration: 2 }));
    d.deliverCompilerReply(db, cr1);
    d.tick(db); // craft started
    d.tick(db); // craft completes
    d.tick(db); // VM finishes returning

    auto(db, "A", "a-comp-2", proposeFirst);
    d.tick(db);
    assert.equal(d.inspectControl(db, "A").waiting, "compiler_staged");
    const cr2 = d.dispatchCompiler(db, "A", () => JSON.stringify({ status: "refuse", reason: "provider_rejected" }));
    d.deliverCompilerReply(db, cr2);
    d.tick(db);

    const archivedComp = db.prepare("SELECT idempotency_key, kind, epoch FROM archived_holds WHERE kind = 'compiler_proposal'").all();
    assert.equal(archivedComp.length, 1);
    assert.equal(archivedComp[0].epoch, 1);
    assert.equal(Object.values(d.listHolds(db)).filter((h) => h.kind === "compiler_proposal").length, 2);
    assert.equal(Object.values(d.inspectStore(db).head.holds).filter((h) => h.kind === "compiler_proposal").length, 1);
    assert.equal(d.listMockAcceptances(db).filter((m) => m.kind === "compiler_proposal").length, 2);
    assert.equal(d.verifyWorldArchive(db).ok, true);
    assert.deepEqual(d.recover(db).quarantined, []);
  });
});

test("4. true Windows SIGKILL rollbacks across all 9 tables (tick, reserve, submitHumanRun, compile_error)", async (t) => {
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

  // 4a: SIGKILL at onBeforeCommit during tick (world archive + native_history + settled_log + head)
  const tickStore = makeStore(t, tickScene);
  const refStore = makeStore(t, tickScene);
  for (const s of [tickStore, refStore]) {
    withDb(s.file, (db) => {
      auto(db, "B", "b-settle", "return self.wait()");
      const req = d.requestControl(db, "A");
      d.submitHumanRun(db, req, { source: "return self.eat(self.sense().self.items[0])" });
      d.tick(db);
    });
  }
  await spawnAndKill(tickStore.file, "d.tick(db, { onBeforeCommit: arm });");
  withDb(tickStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM world_journal").get().n, 1);
    assert.equal(db.prepare("SELECT count(*) n FROM settled_log").get().n, 2);
    d.tick(db);
  });
  withDb(refStore.file, (dbRef) => {
    d.tick(dbRef);
    withDb(tickStore.file, (dbTick) => {
      assert.equal(dbTick.prepare("SELECT count(*) n FROM native_history").get().n, 1);
      assert.equal(dbTick.prepare("SELECT count(*) n FROM settled_log").get().n, dbRef.prepare("SELECT count(*) n FROM settled_log").get().n);
      assert.deepEqual(d.listSettledLog(dbTick), d.listSettledLog(dbRef));
      assert.equal(
        d.replayControl(dbTick, { mode: "streaming" }).fingerprint,
        d.replayControl(dbRef, { mode: "streaming" }).fingerprint
      );
    });
  });

  // 4b: SIGKILL at onBeforeCommit during reserve retiring a prior hold into archived_holds
  const resStore = makeStore(t, tickScene);
  withDb(resStore.file, (db) => {
    auto(db, "B", "b-1", "return self.wait()");
    d.tick(db);
    d.tick(db);
    assert.equal(db.prepare("SELECT count(*) n FROM archived_holds").get().n, 0);
  });
  await spawnAndKill(resStore.file, 'd.dispatchNativeWake(db, "B", () => choice("b-2", "return self.wait()"), { onBeforeCommit: arm });');
  withDb(resStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    assert.equal(db.prepare("SELECT count(*) n FROM archived_holds").get().n, 0);
    assert.equal(d.inspectStore(db).head.wakeEpochs.B, 1);
    assert.equal(d.verifyWorldArchive(db).ok, true);
  });

  // 4c: SIGKILL at onBeforeCommit during submitHumanRun retiring a prior hold into archived_holds
  const humStore = makeStore(t, tickScene);
  withDb(humStore.file, (db) => {
    const r = d.requestControl(db, "A");
    d.submitHumanRun(db, r, { source: "return self.wait()" });
    d.tick(db);
    d.tick(db);
    assert.equal(db.prepare("SELECT count(*) n FROM archived_holds").get().n, 0);
  });
  await spawnAndKill(
    humStore.file,
    'const r = d.inspectControl(db, "A"); d.submitHumanRun(db, r, { source: "return self.wait()" }, { onBeforeCommit: arm });'
  );
  withDb(humStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    assert.equal(db.prepare("SELECT count(*) n FROM archived_holds").get().n, 0);
    assert.equal(d.inspectStore(db).head.wakeEpochs.A, 1);
  });

  // 4d: SIGKILL during compile_error admission rolls back head AND native_history
  const ceStore = makeStore(t, tickScene);
  await spawnAndKill(
    ceStore.file,
    `const rec = d.dispatchNativeWake(db, "B", () => choice("ce-bad", "break")); d.deliverNativeWakeReply(db, rec, { onBeforeCommit: arm });`
  );
  withDb(ceStore.file, (db) => {
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
    assert.equal(d.recover(db).quarantined.length, 1);
    assert.equal(d.verifyWorldArchive(db).ok, true);
  });
});

test("5. counterexamples (unchanged 8 MiB cap, naive head.settledLog/holds) and middle-row corruption across all cold tables", (t) => {
  const scene = {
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
  const base = makeStore(t, scene);
  let archivedToken;
  withDb(base.file, (db) => {
    auto(db, "A", "a-1", "return self.eat(self.sense().self.items[0])");
    auto(db, "B", "b-1", "return self.wait()");
    d.tick(db);
    d.tick(db);
    auto(db, "A", "a-2", "return self.wait()");
    auto(db, "B", "b-2", "return self.wait()");
    d.tick(db);
    d.tick(db);
    archivedToken = db.prepare("SELECT idempotency_key FROM archived_holds WHERE seq = 1").get().idempotency_key;
    assert.ok(db.prepare("SELECT count(*) n FROM archived_holds").get().n >= 2);
    assert.ok(db.prepare("SELECT count(*) n FROM settled_log").get().n >= 2);
    assert.ok(db.prepare("SELECT count(*) n FROM native_history").get().n >= 2);
    // Naive head.settledLog / head.holds counterexample
    const head = d.inspectStore(db).head;
    assert.equal(head.settledLog, undefined);
    assert.equal(Object.keys(head.holds).length, 2);
    assert.ok(Object.keys(d.listHolds(db)).length >= 4);
    assert.ok(d.listSettledLog(db).length >= 2);
  });

  // 5a: Unchanged 8 MiB head cap counterexample (proving NOT infinite even on manual.v4!)
  const capStore = makeStore(t, scene);
  withDb(capStore.file, (db) => {
    const req = d.requestControl(db, "A");
    d.submitHumanRun(db, req, { source: "return self.wait()" });
    rewriteHead(db, (payload) => {
      const target = 8 * 1024 * 1024 - 400;
      const chunk = "q".repeat(128 * 1024);
      let idx = 0;
      let nextSeq = payload.holdsLedger.nextSeq;
      while (Buffer.byteLength(JSON.stringify({ payload, digest: "0".repeat(64) }), "utf8") < target - chunk.length - 400) {
        const epoch = ++idx;
        const token = `${payload.incarnationId}/B/wake/${epoch}`;
        const key = {
          incarnationId: payload.incarnationId, runGeneration: payload.runGeneration,
          actorId: "B", jobId: `j-${epoch}`, epoch, kind: "wake_intent", idempotencyKey: token,
        };
        payload.wakeEpochs.B = epoch;
        payload.holds[token] = {
          key, kind: "wake_intent", source: "mock_model", mockUnits: 1, reservedAtTick: 0,
          requestDigest: "0".repeat(64), requestMode: "ref",
        };
        payload.liveHoldSeqs[token] = ++nextSeq;
        payload.quarantine[token] = { status: "unknown", key, superseded: false, reason: chunk, quarantinedAtTick: 0 };
      }
      const epoch = ++idx;
      const token = `${payload.incarnationId}/B/wake/${epoch}`;
      const key = {
        incarnationId: payload.incarnationId, runGeneration: payload.runGeneration,
        actorId: "B", jobId: `j-${epoch}`, epoch, kind: "wake_intent", idempotencyKey: token,
      };
      payload.wakeEpochs.B = epoch;
      payload.holds[token] = {
        key, kind: "wake_intent", source: "mock_model", mockUnits: 1, reservedAtTick: 0,
        requestDigest: "0".repeat(64), requestMode: "ref",
      };
      payload.liveHoldSeqs[token] = ++nextSeq;
      payload.holdsLedger.nextSeq = nextSeq;
      payload.quarantine[token] = { status: "unknown", key, superseded: false, reason: "", quarantinedAtTick: 0 };
      const curLen = Buffer.byteLength(JSON.stringify({ payload, digest: "0".repeat(64) }), "utf8");
      const rem = 8 * 1024 * 1024 - 100 - curLen;
      if (rem > 0) payload.quarantine[token].reason = "q".repeat(rem);
    });
    assert.ok(Buffer.byteLength(rawEnvelope(db), "utf8") <= 8 * 1024 * 1024);
    assert.throws(() => d.tick(db), /Dispatcher storage capacity exhausted|JSON exceeds 8388608 bytes/);
  });

  // 5b: Middle-row corruption across archived_holds, settled_log, native_history fails closed on ALL entry points
  //     (reopen, same-handle raw SQL, AND cross-connection raw SQL).
  const checkAllClosed = (db, label) => {
    assert.throws(() => d.inspectStore(db), /./, `${label}: inspectStore`);
    assert.throws(() => d.inspectControl(db, "A"), /./, `${label}: inspectControl`);
    assert.throws(() => d.inspectCreatureView(db, "A"), /./, `${label}: inspectCreatureView`);
    assert.throws(() => d.listNativeHistory(db), /./, `${label}: listNativeHistory`);
    assert.throws(() => d.listSettledLog(db), /./, `${label}: listSettledLog`);
    assert.throws(() => d.listHolds(db), /./, `${label}: listHolds`);
    assert.throws(() => d.listMockAcceptances(db), /./, `${label}: listMockAcceptances`);
    assert.throws(() => d.verifyWorldArchive(db), /./, `${label}: verifyWorldArchive`);
    assert.throws(() => d.replayControl(db, { mode: "streaming" }), /./, `${label}: replayControl`);
    assert.throws(() => d.recover(db), /./, `${label}: recover`);
    assert.throws(() => d.tick(db), /./, `${label}: tick`);
  };

  for (const [label, sql] of [
    ["tamper-archived-holds-json", `UPDATE archived_holds SET hold_json = '{}' WHERE seq = 1`],
    ["tamper-archived-holds-delete", `DELETE FROM archived_holds WHERE seq = 1`],
    ["tamper-settled-log-json", `UPDATE settled_log SET entry_json = '{}' WHERE seq = 1`],
    ["tamper-settled-log-delete", `DELETE FROM settled_log WHERE seq = 1`],
    ["tamper-settled-log-tick", `UPDATE settled_log SET tick = 0 WHERE seq = 2`],
    ["tamper-native-history-json", `UPDATE native_history SET turn_json = '{}' WHERE seq = 1`],
  ]) {
    // Reopen
    const copyR = path.join(base.dir, `${label}-reopen.db`);
    fs.copyFileSync(base.file, copyR);
    withDb(copyR, (db) => { db.exec(sql); });
    withDb(copyR, (db) => checkAllClosed(db, `${label}-reopen`));

    // Same-handle raw SQL after priming verified cache
    const copyS = path.join(base.dir, `${label}-same.db`);
    fs.copyFileSync(base.file, copyS);
    withDb(copyS, (db) => {
      assert.equal(d.verifyWorldArchive(db).ok, true);
      db.exec(sql);
      checkAllClosed(db, `${label}-same`);
    });

    // Cross-connection raw SQL after priming verified cache
    const copyX = path.join(base.dir, `${label}-xconn.db`);
    fs.copyFileSync(base.file, copyX);
    const db1 = d.openStore(copyX);
    const db2 = d.openStore(copyX);
    try {
      assert.equal(d.verifyWorldArchive(db1).ok, true);
      db2.exec(sql);
      checkAllClosed(db1, `${label}-xconn`);
    } finally {
      db1.close();
      db2.close();
    }
  }

  // Overlap between head.holds and archived_holds fails closed
  const overlapCopy = path.join(base.dir, "overlap-hold.db");
  fs.copyFileSync(base.file, overlapCopy);
  withDb(overlapCopy, (db) => {
    const rawHold = JSON.parse(db.prepare("SELECT hold_json FROM archived_holds WHERE idempotency_key = ?").get(archivedToken).hold_json);
    rewriteHead(db, (p) => { p.holds[archivedToken] = rawHold; });
    assert.throws(() => d.inspectStore(db), /head\.holds must exactly match/);
  });

  // Middle-row world archive corruption fails closed on recover, tick, verifyWorldArchive, replayControl, stepOfflineBatch
  const wCopy = path.join(base.dir, "mid-world.db");
  fs.copyFileSync(base.file, wCopy);
  withDb(wCopy, (db) => {
    assert.equal(d.verifyWorldArchive(db).ok, true);
    db.exec("UPDATE world_journal SET entry = '{}' WHERE tick = 1");
    assert.throws(() => d.recover(db), /world_journal/);
    assert.throws(() => d.tick(db), /world_journal/);
    assert.throws(() => d.verifyWorldArchive(db), /world_journal/);
    assert.throws(() => d.replayControl(db, { mode: "streaming" }), /world_journal/);
    assert.throws(() => d.stepOfflineBatch(db, 1, { beforeTick: () => null }), /world_journal/);
  });
});

test("6. locked pre-commit stamp race, zero unlocked data_version, steady-state cache hits, and invalidation", (t) => {
  const scene = {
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
  const base = makeStore(t, scene);
  withDb(base.file, (db) => {
    auto(db, "A", "a-1", "return self.eat(self.sense().self.items[0])");
    d.tick(db);
    d.tick(db);
    auto(db, "A", "a-2", "return self.wait()");
    d.tick(db);
    d.tick(db);
    assert.ok(db.prepare("SELECT count(*) n FROM archived_holds").get().n >= 1);
    assert.ok(db.prepare("SELECT count(*) n FROM settled_log").get().n >= 1);
    assert.ok(db.prepare("SELECT count(*) n FROM native_history").get().n >= 2);
  });

  const clone = (label) => {
    const file = path.join(base.dir, `${label}.db`);
    fs.copyFileSync(base.file, file);
    return file;
  };
  const withTwo = (file, fn) => {
    const db = d.openStore(file);
    const other = d.openStore(file);
    try {
      return fn(db, other);
    } finally {
      db.setAuthorizer(null);
      db.close();
      other.close();
    }
  };

  // 6a: ZERO unlocked PRAGMA data_version calls across all public entry points + blocked concurrent writer
  withTwo(clone("locked-dv"), (db, other) => {
    other.exec("PRAGMA busy_timeout=50;");
    let unlocked = 0;
    let locked = 0;
    let attackErr = null;
    db.setAuthorizer((_op, a) => {
      if (a === "data_version") {
        if (!db.isTransaction) unlocked += 1;
        else {
          locked += 1;
          if (attackErr === null) {
            try { other.exec("UPDATE settled_log SET entry_json='{}' WHERE seq=1"); }
            catch (err) { attackErr = err.message; }
          }
        }
      }
      return 0;
    });
    assert.equal(d.verifyWorldArchive(db).ok, true);
    d.inspectControl(db, "A");
    d.inspectStore(db, { includeHistory: false });
    const rec = d.dispatchNativeWake(db, "A", () => choice("a-3", "return self.wait()"));
    assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
    d.tick(db);
    const req = d.requestControl(db, "B");
    d.submitHumanRun(db, req, { source: "return self.wait()" });
    d.releaseControl(db, "B", req.token);
    d.tick(db);
    assert.deepEqual(d.recover(db).quarantined, []);
    d.stepOfflineBatch(db, 1, { beforeTick: () => null });
    assert.equal(unlocked, 0, "PRAGMA data_version must never run unlocked");
    assert.ok(locked >= 4);
    assert.match(String(attackErr), /locked/i);
  });

  // 6b: Steady-state clean single-writer cache hit performs ZERO cold-table/world rescans,
  //     while explicit recover(db) unconditionally re-verifies ALL cold tables + world archive.
  withTwo(clone("steady-hit"), (db) => {
    const reads = { archivedHolds: 0, settledLog: 0, nativeHistory: 0, worldJournal: 0 };
    db.setAuthorizer((_op, tbl, col) => {
      if (tbl === "archived_holds" && col === "hold_json") reads.archivedHolds += 1;
      if (tbl === "settled_log" && col === "entry_json") reads.settledLog += 1;
      if (tbl === "native_history" && col === "turn_digest") reads.nativeHistory += 1;
      if (tbl === "world_journal" && col === "entry") reads.worldJournal += 1;
      return 0;
    });
    assert.deepEqual(d.recover(db).quarantined, []);
    reads.archivedHolds = reads.settledLog = reads.nativeHistory = reads.worldJournal = 0;
    d.inspectControl(db, "A");
    d.inspectControl(db, "B");
    d.tick(db);
    const rec = d.dispatchNativeWake(db, "A", () => choice("a-hit", "return self.wait()"));
    assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
    d.tick(db);
    assert.deepEqual(reads, { archivedHolds: 0, settledLog: 0, nativeHistory: 0, worldJournal: 0 },
      "clean single-writer sequence must hit verifiedV4Db without rescanning cold tables");

    assert.deepEqual(d.recover(db).quarantined, []);
    assert.ok(reads.archivedHolds > 0, "recover must unconditionally rescan archived_holds");
    assert.ok(reads.settledLog > 0, "recover must unconditionally rescan settled_log");
    assert.ok(reads.nativeHistory > 0, "recover must unconditionally rescan native_history");
    assert.ok(reads.worldJournal > 0, "recover must unconditionally rescan world_journal");
  });

  // 6c: onBeforeCommit, afterReserve, stepOfflineBatch callback, rollback, SQLITE_BUSY ALL invalidate cache
  withTwo(clone("inv-hook"), (db) => {
    d.recover(db);
    d.tick(db, { onBeforeCommit: () => db.exec("UPDATE settled_log SET entry_json='{}' WHERE seq=1") });
    assert.throws(() => d.tick(db), /settled_log/);
  });

  withTwo(clone("inv-after-reserve"), (db) => {
    d.recover(db);
    const rec = d.dispatchNativeWake(db, "A", () => choice("a-ar", "return self.wait()"), {
      afterReserve: () => db.exec("UPDATE archived_holds SET hold_json='{}' WHERE seq=1"),
    });
    assert.throws(() => d.deliverNativeWakeReply(db, rec), /Invalid hold|archived_holds/);
    assert.throws(() => d.tick(db), /Invalid hold|archived_holds/);
  });

  withTwo(clone("inv-batch-cb"), (db) => {
    d.recover(db);
    d.stepOfflineBatch(db, 1, {
      beforeTick: () => {
        db.exec("UPDATE archived_holds SET hold_json='{}' WHERE seq=1");
        return null;
      },
    });
    assert.throws(() => d.tick(db), /Invalid hold|archived_holds/);
    assert.throws(() => d.recover(db), /Invalid hold|archived_holds/);
  });

  withTwo(clone("inv-rollback-busy"), (db, other) => {
    db.exec("PRAGMA busy_timeout=50;");
    let coldReads = 0;
    db.setAuthorizer((_op, tbl, col) => {
      if (tbl === "settled_log" && col === "entry_json") coldReads += 1;
      return 0;
    });
    d.recover(db);
    coldReads = 0;
    d.tick(db);
    assert.equal(coldReads, 0);

    // Rollback invalidates cache
    assert.throws(() => d.tick(db, { onBeforeCommit: () => { throw new Error("abort"); } }), /abort/);
    coldReads = 0;
    d.tick(db);
    assert.ok(coldReads > 0, "rollback must invalidate verifiedV4Db");

    // SQLITE_BUSY invalidates cache and catches concurrent mutation
    other.exec("BEGIN IMMEDIATE");
    assert.throws(() => d.tick(db), /locked|busy/i);
    other.exec("UPDATE settled_log SET entry_json='{}' WHERE seq=1");
    other.exec("COMMIT");
    assert.throws(() => d.tick(db), /settled_log/);
  });
});

test("7. QA P0 counterexamples: CE2a/b/c temp & main auxiliary objects, CE3 getter mutations, CE6 hold key order", (t) => {
  const scene = {
    map: Array(7).fill("......."),
    visibility: 2,
    manufacturing: true,
    hungerProjection: true,
    halfLife: 24,
    cellCapacityStudy: { version: "slots-v3", piles: [{ x: 3, z: 1 }] },
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
      { id: "C", x: 3, z: 3, S: 80, E: 40 },
    ],
    bushes: [{ id: "bush-a", x: 3, z: 2, berries: 2, regenEvery: 4 }],
    items: [
      { id: "a-stick", type: "stick", holder: "A" },
      { id: "a-fiber", type: "fiber", holder: "A" },
    ],
  };

  // Seed a clean store with settled_log, native_history, world_journal, and archived_holds.
  const seed = makeStore(t, scene);
  withDb(seed.file, (db) => {
    auto(db, "A", "a-1", "return self.wait()");
    auto(db, "B", "b-1", "return self.wait()");
    d.tick(db);
    d.tick(db);
    auto(db, "A", "a-2", "return self.wait()");
    d.tick(db);
    d.tick(db);
    assert.ok(db.prepare("SELECT count(*) n FROM archived_holds").get().n >= 1);
    assert.ok(db.prepare("SELECT count(*) n FROM settled_log").get().n >= 2);
    assert.ok(db.prepare("SELECT count(*) n FROM native_history").get().n >= 3);
  });

  const clone = (label) => {
    const file = path.join(seed.dir, `${label}.db`);
    fs.copyFileSync(seed.file, file);
    return file;
  };

  // 7a (CE2a): Same-connection TEMP VIEW native_history cannot bypass duplicate_call_id.
  withDb(clone("ce2a"), (db) => {
    let coldReads = 0;
    db.setAuthorizer((_op, tbl, col) => {
      if (tbl === "native_history" && col === "turn_digest") coldReads += 1;
      return 0;
    });
    assert.deepEqual(d.recover(db).quarantined, []);
    const dupRec = send(db, "A", "a-1", "return self.wait()");
    db.exec("CREATE TEMP VIEW native_history AS SELECT * FROM main.native_history WHERE 0");
    assert.throws(() => d.deliverNativeWakeReply(db, dupRec), /Unexpected temporary SQLite object/);
    assert.throws(() => d.inspectControl(db, "A"), /Unexpected temporary SQLite object/);
    assert.throws(() => d.tick(db), /Unexpected temporary SQLite object/);
    assert.throws(() => d.recover(db), /Unexpected temporary SQLite object/);
    assert.throws(() => d.dispatchNativeWake(db, "B", () => choice("b-shadow", "return self.wait()")), /Unexpected temporary SQLite object/);
    db.exec("DROP VIEW temp.native_history");
    coldReads = 0;
    const outcome = d.deliverNativeWakeReply(db, dupRec);
    assert.equal(outcome.accepted, false);
    assert.equal(outcome.reason, "duplicate_call_id");
    assert.ok(coldReads > 0, "create+drop temp view must invalidate warm cache via temp.schema_version");
    assert.equal(d.verifyWorldArchive(db).ok, true);
  });

  // 7b (CE2b): Same-connection TEMP TABLE settled_log cannot drop history or corrupt main head.
  withDb(clone("ce2b"), (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    const beforeLedger = d.inspectStore(db, { includeHistory: false }).head.settledLogLedger;
    const beforeCount = db.prepare("SELECT count(*) n FROM main.settled_log").get().n;
    auto(db, "A", "a-3", "return self.wait()");
    db.exec("CREATE TEMP TABLE settled_log (seq INTEGER PRIMARY KEY, tick INTEGER, actor_id TEXT, wake_epoch INTEGER, source TEXT, entry_json TEXT, chain_digest TEXT)");
    assert.throws(() => d.tick(db), /Unexpected temporary SQLite object/);
    assert.throws(() => d.listSettledLog(db), /Unexpected temporary SQLite object/);
    db.exec("DROP TABLE temp.settled_log");
    assert.deepEqual(d.inspectStore(db, { includeHistory: false }).head.settledLogLedger, beforeLedger);
    assert.equal(db.prepare("SELECT count(*) n FROM main.settled_log").get().n, beforeCount);
    assert.equal(d.verifyWorldArchive(db).ok, true);
    assert.deepEqual(d.recover(db).quarantined, []);
  });

  // 7c (CE2c): Same-connection TEMP TRIGGER, main TRIGGER, and TEMP VIEW head fail closed with zero poisoning.
  withDb(clone("ce2c-temp-trig"), (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    const origEntry = db.prepare("SELECT entry_json FROM main.settled_log WHERE seq = 1").get().entry_json;
    db.exec("CREATE TEMP TRIGGER evil_trig AFTER UPDATE ON head BEGIN UPDATE settled_log SET entry_json = '{}' WHERE seq = 1; END");
    assert.throws(() => d.tick(db), /Unexpected temporary SQLite object/);
    assert.equal(db.prepare("SELECT entry_json FROM main.settled_log WHERE seq = 1").get().entry_json, origEntry);
    db.exec("DROP TRIGGER temp.evil_trig");
    assert.equal(d.verifyWorldArchive(db).ok, true);
    assert.equal(db.prepare("SELECT entry_json FROM main.settled_log WHERE seq = 1").get().entry_json, origEntry);
  });

  withDb(clone("ce2c-main-trig"), (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    db.exec("CREATE TRIGGER main_evil AFTER UPDATE ON head BEGIN UPDATE settled_log SET entry_json = '{}' WHERE seq = 1; END");
    assert.throws(() => d.tick(db), /Unexpected SQLite trigger main_evil/);
    assert.throws(() => d.inspectStore(db), /Unexpected SQLite trigger main_evil/);
    db.exec("DROP TRIGGER main.main_evil");
    assert.equal(d.verifyWorldArchive(db).ok, true);
  });

  withDb(clone("ce2c-temp-head"), (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    db.exec("CREATE TEMP VIEW head AS SELECT 1 AS id, '{}' AS envelope");
    assert.throws(() => d.inspectStore(db), /Unexpected temporary SQLite object/);
    assert.throws(() => d.tick(db), /Unexpected temporary SQLite object/);
    db.exec("DROP VIEW temp.head");
    assert.equal(d.verifyWorldArchive(db).ok, true);
  });

  // 7d (CE3): Side-effecting getters inside updater (submitHumanRun & tick) roll back and invalidate cache.
  for (const [label, sql] of [
    ["settled_log", "UPDATE main.settled_log SET entry_json = '{}' WHERE seq = 1"],
    ["world_journal", "UPDATE main.world_journal SET entry = '{}' WHERE tick = 0"],
    ["native_history", "UPDATE main.native_history SET turn_json = '{}' WHERE seq = 1"],
    ["temp_view", "CREATE TEMP VIEW sneak AS SELECT 1 AS x"],
  ]) {
    withDb(clone(`ce3-${label}`), (db) => {
      let coldReads = 0;
      db.setAuthorizer((_op, tbl, col) => {
        if (tbl === "settled_log" && col === "entry_json") coldReads += 1;
        return 0;
      });
      assert.deepEqual(d.recover(db).quarantined, []);
      const req = d.requestControl(db, "A");
      let fired = false;
      const evilProg = {
        get source() {
          if (!fired) {
            fired = true;
            db.exec(sql);
          }
          return "return self.wait()";
        },
      };
      const expectedErr = label === "temp_view" ? /Unexpected temporary SQLite object/ : /Unmanaged database mutation/;
      assert.throws(() => d.submitHumanRun(db, req, evilProg), expectedErr);
      // Rollback left DB clean and cache invalidated; next op rescans, then warm cache hits again.
      coldReads = 0;
      assert.equal(d.verifyWorldArchive(db).ok, true);
      assert.ok(coldReads > 0, `${label}: failed getter mutation must invalidate verifiedV4Db`);
      coldReads = 0;
      d.tick(db);
      assert.equal(coldReads, 0, `${label}: warm cache must hit on subsequent clean tick`);
    });
  }

  withDb(clone("ce3-interventions"), (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    const origEntry = db.prepare("SELECT entry_json FROM main.settled_log WHERE seq = 1").get().entry_json;
    let fired = false;
    const evilInterventions = [{
      get kind() {
        if (!fired) {
          fired = true;
          db.exec("UPDATE main.settled_log SET entry_json = '{}' WHERE seq = 1");
        }
        return "set_satiety";
      },
      actor: "A",
      S: 80,
    }];
    assert.throws(() => d.tick(db, { interventions: evilInterventions }), /Unmanaged database mutation/);
    assert.equal(db.prepare("SELECT entry_json FROM main.settled_log WHERE seq = 1").get().entry_json, origEntry);
    assert.equal(d.verifyWorldArchive(db).ok, true);
  });

  // 7e (CE6): Explicit interleaved human + Soul + quarantined superseded + replacement + compiler order parity.
  const m3 = makeStore(t, scene, M3_OPTS);
  const m4 = makeStore(t, scene, M4_OPTS);
  const proposeA = [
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
  const runInterleaved = (file) => withDb(file, (db) => {
    // Order: A#1 (will be quarantined/superseded), C#1, B#1 (take bush triggers edge on A)
    send(db, "A", "a-sup", "return self.wait()");
    auto(db, "C", "c-1", "return self.wait()");
    auto(db, "B", "b-take", "return self.take(self.sense().nearby[0])");
    d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 2 } });
    // Replace A (A#2), retire C#1 before B#1 by waking C#2 now while B still waiting
    d.tick(db);
    auto(db, "C", "c-2", "return self.wait()");
    auto(db, "A", "a-rep", proposeA, { replace: true });
    d.tick(db);
    // Compiler staged for A; dispatch & deliver compiler (compiler#1), retire B#1 (B#2)
    const cr = d.dispatchCompiler(db, "A", (req) => acceptHookCompiler(req, { duration: 2 }));
    d.deliverCompilerReply(db, cr);
    auto(db, "B", "b-2", "return self.wait()");
    d.tick(db);
    d.tick(db);
    // Human wake for C (C#3), Soul wake for B (B#3)
    const reqC = d.requestControl(db, "C");
    d.submitHumanRun(db, reqC, { source: "return self.wait()", lang: "py" });
    d.releaseControl(db, "C", reqC.token);
    auto(db, "B", "b-3", "return self.wait()");
    d.tick(db);
    d.tick(db);
  });
  runInterleaved(m3.file);
  runInterleaved(m4.file);

  withDb(m3.file, (db3) => withDb(m4.file, (db4) => {
    const h3 = d.listHolds(db3);
    const h4 = d.listHolds(db4);
    const stripInc = (k) => k.slice(k.indexOf("/"));
    const tuple = (v) => [v.kind, v.key.actorId, v.key.epoch, v.source ?? null];
    assert.ok(Object.keys(h4).length >= 8);
    assert.ok(db4.prepare("SELECT count(*) n FROM archived_holds").get().n >= 3);
    assert.deepEqual(Object.keys(h4).map(stripInc), Object.keys(h3).map(stripInc));
    assert.deepEqual(Object.values(h4).map(tuple), Object.values(h3).map(tuple));
  }));
});
