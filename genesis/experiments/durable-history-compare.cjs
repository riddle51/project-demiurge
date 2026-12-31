// Offline side-by-side comparison harness comparing inline (v1) vs opt-in ledger (v2)
// storage on the exact frozen workloads from genesis/experiments/storage-growth.cjs.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original project experiment against bdbbccc6ec640b1cbdc744f365c48f346807abbe.
// - Adapted from genesis/experiments/storage-growth.cjs (same two-body configs, mock calls,
//   sampling cadence, DELETE/WAL modes, wide-view stress, and idle checkpoint boundary).
// - Directly consumes genesis/creature-dispatcher.cjs, genesis/creature-logos.cjs, and
//   genesis/creature-world.cjs. Zero external code or third-party packages; zero model API calls.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const logos = require("../creature-logos.cjs");
const world = require("../creature-world.cjs");

const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const raw = (db) => db.prepare("SELECT envelope FROM head WHERE id = 1").get().envelope;
const mock = (_, key, fed) => ({
  finish_reason: "tool_calls",
  message: {
    role: "assistant",
    tool_calls: [
      {
        id: key.actorId + key.epoch,
        type: "function",
        function: {
          name: "run",
          arguments: JSON.stringify({
            code: fed ? "picked = self.take(self.sense().nearby[0])\nreturn self.eat(picked)" : "return self.wait()",
          }),
        },
      },
    ],
  },
});

function normalizedHistory(turns) {
  return turns.map((turn) => ({
    runGeneration: turn.key.runGeneration,
    actorId: turn.key.actorId,
    epoch: turn.key.epoch,
    kind: turn.key.kind,
    messages: turn.messages,
  }));
}

function summarizeRequests(rows) {
  let logicalMockRequestBytes = 0;
  let largestLogicalMockRequest = 0;
  const requestDigests = [];
  const requestCanon = [];
  for (const row of rows) {
    const canon = world.canonicalJson(row.request);
    const size = Buffer.byteLength(canon);
    logicalMockRequestBytes += size;
    if (size > largestLogicalMockRequest) largestLogicalMockRequest = size;
    requestCanon.push(canon);
    requestDigests.push(world.sha256Hex(canon));
  }
  return { logicalMockRequestBytes, largestLogicalMockRequest, requestDigests, requestCanon };
}

function makeConfig(radius, fed) {
  const n = radius + 1;
  return {
    map: Array(2 * n + 1).fill(".".repeat(2 * n + 1)),
    visibility: radius,
    manufacturing: true,
    bushes: fed ? [2, 4].map((x) => ({ id: "plant" + x, x, z: 2, berries: 1, regenEvery: 3 })) : [],
    bodies: ["A", "B"].map((id, i) => ({ id, x: n - 1 + 2 * i, z: n, S: 80, E: 40 })),
  };
}

function runCase({ storage, mode, radius, fed, rounds, expectBlockedRound = false, runIdle = false }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `dh-${storage}-`));
  const file = path.join(dir, "run.db");
  const config = makeConfig(radius, fed);
  d.initStore(file, config, { historyStorage: storage });
  let db = d.openStore(file);
  let journalSample = 0;
  let phase = "";
  let updates = 0;
  let rewrittenHead = 0;
  let repeatedHistoryInHead = 0;
  let ledgerInserts = 0;
  let ledgerInsertedBytes = 0;
  const samples = [];

  function sample() {
    const envelope = raw(db);
    const h = JSON.parse(envelope).payload;
    const p = JSON.parse(h.runtimeCheckpoint).payload;
    const historyInHead = h.nativeHistory ? bytes(h.nativeHistory) : 0;
    const ledgerStats =
      storage === "ledger"
        ? db.prepare("SELECT count(*) turns, coalesce(sum(length(CAST(turn_json AS BLOB))),0) ledgerBytes FROM native_history").get()
        : { turns: h.nativeHistory ? h.nativeHistory.length : 0, ledgerBytes: 0 };
    const storedStats =
      storage === "ledger"
        ? db
            .prepare(
              "SELECT count(*) calls, " +
                "coalesce(sum(coalesce(length(CAST(request AS BLOB)),0) + coalesce(length(CAST(request_ref AS BLOB)),0)),0) storedMockRequestBytes, " +
                "coalesce(max(coalesce(length(CAST(request AS BLOB)),0) + coalesce(length(CAST(request_ref AS BLOB)),0)),0) largestStoredMockRequest " +
                "FROM mock_service"
            )
            .get()
        : db
            .prepare(
              "SELECT count(*) calls, coalesce(sum(length(CAST(request AS BLOB))),0) storedMockRequestBytes, " +
                "coalesce(max(length(CAST(request AS BLOB))),0) largestStoredMockRequest FROM mock_service"
            )
            .get();
    const { logicalMockRequestBytes, largestLogicalMockRequest } = summarizeRequests(d.listMockAcceptances(db));
    const entry = {
      storage,
      mode,
      radius,
      fed,
      tick: p.worldCheckpoint.payload.tick,
      turns: ledgerStats.turns,
      head: Buffer.byteLength(envelope),
      runtime: Buffer.byteLength(h.runtimeCheckpoint),
      journal: bytes(p.worldCheckpoint.payload.journal),
      nativeHistoryInHead: historyInHead,
      ledgerBytes: ledgerStats.ledgerBytes,
      storedMockRequestBytes: storedStats.storedMockRequestBytes,
      largestStoredMockRequest: storedStats.largestStoredMockRequest,
      logicalMockRequestBytes,
      largestLogicalMockRequest,
      updates,
      rewrittenHead,
      repeatedHistoryInHead,
      ledgerInserts,
      ledgerInsertedBytes,
      journalSample,
      db: fs.statSync(file).size,
      wal: fs.existsSync(file + "-wal") ? fs.statSync(file + "-wal").size : 0,
    };
    samples.push(entry);
    console.log(JSON.stringify(entry));
  }

  try {
    if (mode === "wal") db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
    db.function("account_head", (size, historySize) => {
      if (fs.existsSync(file + "-journal")) journalSample += fs.statSync(file + "-journal").size;
      updates++;
      rewrittenHead += size;
      repeatedHistoryInHead += historySize ?? 0;
      return 0;
    });
    db.exec(
      "CREATE TEMP TRIGGER measure_head AFTER UPDATE ON head BEGIN " +
        "SELECT account_head(length(CAST(new.envelope AS BLOB)), " +
        "coalesce(length(CAST(json_extract(new.envelope,'$.payload.nativeHistory') AS BLOB)),0)); END"
    );
    if (storage === "ledger") {
      db.function("account_turn", (size) => {
        ledgerInserts++;
        ledgerInsertedBytes += size;
        return 0;
      });
      db.exec(
        "CREATE TEMP TRIGGER measure_turn AFTER INSERT ON native_history BEGIN " +
          "SELECT account_turn(length(CAST(new.turn_json AS BLOB))); END"
      );
    }

    sample();
    let blocked = null;
    let round4Snapshot = null;

    for (let round = 1; round <= rounds; round++) {
      try {
        for (const id of ["A", "B"]) {
          phase = "reserve " + id;
          const receipt = d.dispatchNativeWake(db, id, (req, key) => mock(req, key, fed));
          phase = "deliver " + id;
          assert.ok(d.deliverNativeWakeReply(db, receipt).accepted);
        }
        phase = "install";
        d.tick(db);
        if (fed) d.tick(db);
        phase = "complete";
        d.tick(db);
      } catch (err) {
        if (!expectBlockedRound || !/storage capacity exhausted|JSON exceeds 8388608 bytes/.test(err.message)) throw err;
        blocked = { round, phase, error: err.message };
        console.log(JSON.stringify({ storage, mode, radius, blocked }));
        sample();
        break;
      }
      if (!fed || round % 6 === 0) sample();
      const history = d.listNativeHistory(db);
      assert.equal(history.length, 2 * round);
      if (radius > 2 && round === 4) {
        const snap = d.inspectStore(db);
        round4Snapshot = {
          history: normalizedHistory(history),
          requests: summarizeRequests(d.listMockAcceptances(db)),
          worldState: world.canonicalJson(world.saveCheckpoint(snap.runtime.state)),
        };
      }
    }

    assert.equal(Boolean(blocked), expectBlockedRound);
    const saved = raw(db);
    const walBeforeClose = fs.existsSync(file + "-wal") ? fs.statSync(file + "-wal").size : 0;
    db.close();
    const start = performance.now();
    db = d.openStore(file);
    assert.deepEqual(d.recover(db).quarantined, []);
    const { runtime, nativeHistory } = d.inspectStore(db);
    const recoverMs = Math.round(performance.now() - start);
    const reopenedDb = fs.statSync(file).size;
    console.log(JSON.stringify({ storage, mode, radius, fed, recoverMs, walBeforeClose, reopenedDb }));
    assert.equal(raw(db), saved);
    assert.deepEqual(world.replay(config, runtime.state.journal), runtime.state);

    const rows = d.listMockAcceptances(db);
    for (const actor of ["A", "B"]) {
      const turns = nativeHistory.filter((t) => t.key.actorId === actor);
      const requests = rows.filter((r) => r.binding.actorId === actor);
      assert.equal(requests.length, turns.length);
      const messages = [];
      for (const [i, turn] of turns.entries()) {
        assert.deepEqual(structuredClone(requests[i].binding), turn.key);
        const [user, assistant, tool] = turn.messages;
        assert.deepEqual(structuredClone(requests[i].request.messages), [...messages, user]);
        assert.equal(tool.tool_call_id, assistant.tool_calls[0].id);
        assert.equal(JSON.parse(tool.content).status, "return");
        if (fed) assert.equal(JSON.parse(tool.content).value.ok, true);
        messages.push(...turn.messages);
      }
    }

    if (blocked) {
      assert.equal(phase, "reserve A");
      assert.throws(() => d.dispatchNativeWake(db, "B", mock), /JSON exceeds 8388608 bytes/);
      assert.equal(raw(db), saved);
      assert.equal(d.tick(db).tick, runtime.state.tick + 1);
    }

    const result = {
      samples,
      blocked,
      round4Snapshot,
      history: normalizedHistory(nativeHistory),
      requests: summarizeRequests(rows),
      worldState: world.canonicalJson(world.saveCheckpoint(runtime.state)),
      recoverMs,
      walBeforeClose,
      reopenedDb,
      idle: null,
    };

    if (fed && !blocked) {
      const pending = d.dispatchNativeWake(db, "A", mock);
      db.close();
      db = d.openStore(file);
      assert.equal(d.recover(db).quarantined[0].idempotencyKey, pending.key.idempotencyKey);
      assert.deepEqual(d.recover(db).quarantined, []);
      assert.throws(() => d.dispatchNativeWake(db, "A", mock), /occupied/);
      assert.equal(d.listMockAcceptances(db).length, rows.length + 1);
      assert.deepEqual(d.listNativeHistory(db), nativeHistory);
    } else if (runIdle) {
      result.idle = checkIdleBoundary(db, config);
    }
    return result;
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function checkIdleBoundary(db, config) {
  d.tick(db);
  d.tick(db);
  const { head, runtime } = d.inspectStore(db);
  assert.ok([...runtime.state.bodies.values()].every((body) => !body.alive));
  const step = (r = runtime) => logos.stepRuntime(r, () => null, { preserveIdle: true });
  const state = runtime.state;
  const checkpoint = () => logos.saveRuntimeCheckpoint(runtime);
  const size = () => Buffer.byteLength(checkpoint());
  while (state.tick < 1000) step();
  let estimate = size();
  while (estimate < logos.MAX_RUNTIME_BYTES - 256) {
    step();
    estimate += 1 + bytes(state.journal.at(-1));
  }
  let previous;
  while (size() <= logos.MAX_RUNTIME_BYTES) {
    previous = checkpoint();
    step();
  }
  assert.ok(previous);
  assert.deepEqual(world.replay(config, state.journal), state);
  const next = checkpoint();
  assert.throws(() => logos.loadRuntimeCheckpoint(next), /JSON exceeds 4194304 bytes/);
  head.runtimeCheckpoint = previous;
  const envelope = JSON.stringify({ payload: head, digest: world.sha256Hex(world.canonicalJson(head)) });
  db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(envelope);
  const start = performance.now();
  d.recover(db);
  const restored = d.inspectStore(db);
  const idleSummary = {
    recoverInspectMs: Math.round(performance.now() - start),
    tick: restored.runtime.state.tick,
    runtime: Buffer.byteLength(previous),
    journal: bytes(restored.runtime.state.journal),
    world: bytes(JSON.parse(previous).payload.worldCheckpoint),
    head: Buffer.byteLength(envelope),
    rejected: Buffer.byteLength(next),
  };
  console.log(JSON.stringify({ idleBoundary: idleSummary }));
  assert.equal(raw(db), envelope);
  step(restored.runtime);
  assert.equal(logos.saveRuntimeCheckpoint(restored.runtime), next);
  assert.throws(() => d.tick(db), /storage capacity exhausted/);
  assert.equal(raw(db), envelope);
  return idleSummary;
}

function assertParity(label, a, b) {
  assert.deepEqual(b.history, a.history, `${label}: history`);
  assert.deepEqual(b.requests.requestDigests, a.requests.requestDigests, `${label}: request digests`);
  assert.deepEqual(b.requests.requestCanon, a.requests.requestCanon, `${label}: canonical requests`);
  assert.equal(b.requests.logicalMockRequestBytes, a.requests.logicalMockRequestBytes, `${label}: logical request bytes`);
  assert.equal(b.worldState, a.worldState, `${label}: world state`);
}

console.log("=== 48-Wake Living Baseline (DELETE) ===");
const fedInlineDel = runCase({ storage: "inline", mode: "delete", radius: 2, fed: true, rounds: 24 });
const fedLedgerDel = runCase({ storage: "ledger", mode: "delete", radius: 2, fed: true, rounds: 24 });
assertParity("fed-delete", fedInlineDel, fedLedgerDel);

console.log("=== 48-Wake Living Baseline (WAL, wal_autocheckpoint=0) ===");
const fedInlineWal = runCase({ storage: "inline", mode: "wal", radius: 2, fed: true, rounds: 24 });
const fedLedgerWal = runCase({ storage: "ledger", mode: "wal", radius: 2, fed: true, rounds: 24 });
assertParity("fed-wal", fedInlineWal, fedLedgerWal);

console.log("=== Small Unfed Control (12 turns / 12 ticks) + Idle 4 MiB Cap ===");
const ctrlInline = runCase({ storage: "inline", mode: "delete", radius: 2, fed: false, rounds: 6 });
const ctrlLedger = runCase({ storage: "ledger", mode: "delete", radius: 2, fed: false, rounds: 6, runIdle: true });
assertParity("control-delete", ctrlInline, ctrlLedger);

console.log("=== Wide-View Stress (radius=90) ===");
const wideInline = runCase({ storage: "inline", mode: "delete", radius: 90, fed: false, rounds: 6, expectBlockedRound: true });
const wideLedger = runCase({ storage: "ledger", mode: "delete", radius: 90, fed: false, rounds: 6, expectBlockedRound: false });
assert.ok(wideInline.blocked && wideInline.blocked.round === 5 && wideInline.blocked.phase === "reserve A");
assert.equal(wideLedger.blocked, null);
assertParity("wide-round-4", wideInline.round4Snapshot, wideLedger.round4Snapshot);
assert.equal(wideLedger.history.length, 12);
console.log("ALL_COMPARISONS_AND_PARITY_CHECKS_PASSED");
