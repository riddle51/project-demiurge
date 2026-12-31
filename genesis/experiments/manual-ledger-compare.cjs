// Offline side-by-side storage comparison harness comparing manual.v1 (inline) vs manual.v2
// (ledger) on three-Creature interleaved human-takeover + Soul workloads and wide-view stress.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original project experiment against d6d9d8aa742b86304ec452f801dc30b282bf98d1 and audited
//   ledger commit 880b3cf3337118553655bb33ad7715d4dff521e9.
// - Adapted from genesis/experiments/durable-history-compare.cjs (same accounting triggers,
//   logical vs stored request measurement, and parity checks).
// - Directly consumes genesis/creature-dispatcher.cjs, genesis/creature-world.cjs, and
//   genesis/creature-logos.cjs. Zero third-party packages, zero model API calls.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");

const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const raw = (db) => db.prepare("SELECT envelope FROM head WHERE id = 1").get().envelope;

const choice = (id, code) => ({
  finish_reason: "tool_calls",
  message: {
    role: "assistant",
    tool_calls: [{ id, type: "function", function: { name: "run", arguments: JSON.stringify({ code }) } }],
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
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [{ x: n, z: n - 1 }] },
    bushes: fed
      ? [
          { id: "plant-a", x: n - 1, z: n - 1, berries: 2, regenEvery: 3 },
          { id: "plant-b", x: n + 1, z: n - 1, berries: 2, regenEvery: 3 },
          { id: "plant-c", x: n, z: n + 1, berries: 2, regenEvery: 3 },
        ]
      : [],
    bodies: [
      { id: "A", x: n - 1, z: n, S: 80, E: 40 },
      { id: "B", x: n + 1, z: n, S: 80, E: 40 },
      { id: "C", x: n, z: n, S: 80, E: 40 },
    ],
  };
}

function runCase({ label, storage, radius, fed, rounds, humanEvery = 3, expectBlockedRound = false }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ml-${storage}-`));
  const file = path.join(dir, "run.db");
  const config = makeConfig(radius, fed);
  d.initStore(file, config, { manualControl: true, historyStorage: storage });
  let db = d.openStore(file);
  let updates = 0;
  let rewrittenHead = 0;
  let repeatedHistoryInHead = 0;
  let ledgerInserts = 0;
  let ledgerInsertedBytes = 0;
  let phase = "";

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
      label,
      storage,
      tick: p.worldCheckpoint.payload.tick,
      turns: ledgerStats.turns,
      head: Buffer.byteLength(envelope),
      historyInHead,
      ledgerBytes: ledgerStats.ledgerBytes,
      holds: bytes(h.holds),
      settledLog: bytes(h.settledLog),
      calls: storedStats.calls,
      storedMockRequestBytes: storedStats.storedMockRequestBytes,
      largestStoredMockRequest: storedStats.largestStoredMockRequest,
      logicalMockRequestBytes,
      largestLogicalMockRequest,
      updates,
      rewrittenHead,
      repeatedHistoryInHead,
      ledgerInserts,
      ledgerInsertedBytes,
      dbBytes: fs.statSync(file).size,
    };
    console.log(JSON.stringify(entry));
    return entry;
  }

  try {
    db.function("account_head", (size, historySize) => {
      updates++;
      rewrittenHead += size;
      repeatedHistoryInHead += historySize ?? 0;
      return 0;
    });
    db.exec(
      "CREATE TEMP TRIGGER measure_head AFTER UPDATE ON head BEGIN " +
        "SELECT account_head(length(CAST(new.envelope AS BLOB)), " +
        "length(CAST(json_extract(new.envelope,'$.payload.nativeHistory') AS BLOB))); END"
    );
    if (storage === "ledger") {
      db.function("account_ledger", (turnBytes) => {
        ledgerInserts++;
        ledgerInsertedBytes += turnBytes;
        return 0;
      });
      db.exec(
        "CREATE TEMP TRIGGER measure_ledger AFTER INSERT ON native_history BEGIN " +
          "SELECT account_ledger(length(CAST(new.turn_json AS BLOB))); END"
      );
    }

    let blocked = null;
    let earlySnapshot = null;
    let humanRuns = 0;

    for (let round = 1; round <= rounds; round++) {
      const aHuman = round % humanEvery === 0;
      try {
        if (aHuman) {
          phase = `human A round ${round}`;
          const st = d.requestControl(db, "A");
          assert.equal(st.waiting, null);
          const code = fed
            ? [
                "v = self.sense()",
                "target = None",
                "for o in v.nearby:",
                '    if o.kind == "bush" and o.dist == 1:',
                "        target = o",
                "picked = self.take(target)",
                "return self.eat(picked)",
              ].join("\n")
            : "return self.wait()";
          d.submitHumanRun(db, st, { source: code, lang: "py" });
          d.releaseControl(db, "A", st.token);
          humanRuns++;
        } else {
          phase = `reserve A round ${round}`;
          const code = fed
            ? [
                "v = self.sense()",
                "target = None",
                "for o in v.nearby:",
                '    if o.kind == "bush" and o.dist == 1:',
                "        target = o",
                "picked = self.take(target)",
                "return self.eat(picked)",
              ].join("\n")
            : "return self.wait()";
          const rec = d.dispatchNativeWake(db, "A", () => choice(`A-${round}`, code), { lang: "py" });
          phase = `deliver A round ${round}`;
          assert.ok(d.deliverNativeWakeReply(db, rec).accepted);
        }

        for (const id of ["B", "C"]) {
          phase = `reserve ${id} round ${round}`;
          const code = fed
            ? id === "B"
              ? [
                  "v = self.sense()",
                  "target = None",
                  "for o in v.nearby:",
                  '    if o.kind == "bush" and o.dist == 1:',
                  "        target = o",
                  "picked = self.take(target)",
                  "return self.eat(picked)",
                ].join("\n")
              : [
                  "const v = self.sense();",
                  "let target = null;",
                  "let i = 0;",
                  "while (i < len(v.nearby)) {",
                  "  const o = v.nearby[i];",
                  '  if (o.kind === "bush" && o.dist === 1) { target = o; }',
                  "  i = i + 1;",
                  "}",
                  "const picked = self.take(target);",
                  "return self.eat(picked);",
                ].join("\n")
            : "return self.wait()";
          const rec = d.dispatchNativeWake(db, id, () => choice(`${id}-${round}`, code), { lang: id === "C" ? "js" : "py" });
          phase = `deliver ${id} round ${round}`;
          assert.ok(d.deliverNativeWakeReply(db, rec).accepted);
        }

        phase = `tick round ${round}`;
        d.tick(db);
        if (fed) d.tick(db);
        d.tick(db);
      } catch (err) {
        if (!expectBlockedRound || !/storage capacity exhausted|JSON exceeds 8388608 bytes/.test(err.message)) {
          throw err;
        }
        blocked = { round, phase, error: err.message };
        console.log(JSON.stringify({ label, storage, blocked }));
        sample();
        break;
      }

      if (radius === 90 && round === 3) {
        earlySnapshot = {
          history: normalizedHistory(d.listNativeHistory(db)),
          requests: summarizeRequests(d.listMockAcceptances(db)),
          worldState: world.canonicalJson(world.saveCheckpoint(d.inspectStore(db).runtime.state)),
          settlements: d.replayControl(db).settlements.map((r) => ({ actor: r.actor, tick: r.tick, source: r.source, result: r.result })),
        };
      }
      if (!fed || round % 6 === 0 || round === rounds) sample();
    }

    if (expectBlockedRound && storage === "inline") assert.ok(blocked, "expected inline wide-view block");
    if (!expectBlockedRound) assert.equal(blocked, null, "unexpected block");

    const saved = raw(db);
    db.close();
    const start = performance.now();
    db = d.openStore(file);
    assert.deepEqual(d.recover(db).quarantined, []);
    const { runtime } = d.inspectStore(db);
    const nativeHistory = d.listNativeHistory(db);
    const rows = d.listMockAcceptances(db);
    const replay = d.replayControl(db);
    const recoverMs = Math.round(performance.now() - start);
    assert.equal(raw(db), saved);
    assert.deepEqual(replay.state, runtime.state);
    assert.deepEqual(world.replay(config, runtime.state.journal), runtime.state);

    const finalSample = {
      label,
      storage,
      humanRuns,
      recoverMs,
      reopenedDb: fs.statSync(file).size,
    };
    console.log(JSON.stringify(finalSample));

    return {
      history: normalizedHistory(nativeHistory),
      requests: summarizeRequests(rows),
      worldState: world.canonicalJson(world.saveCheckpoint(runtime.state)),
      settlements: replay.settlements.map((r) => ({ actor: r.actor, tick: r.tick, source: r.source, result: r.result })),
      blocked,
      earlySnapshot,
      humanRuns,
      recoverMs,
      reopenedDb: finalSample.reopenedDb,
    };
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function assertParity(label, a, b) {
  assert.deepEqual(b.history, a.history, `${label}: history`);
  assert.deepEqual(b.requests.requestDigests, a.requests.requestDigests, `${label}: request digests`);
  assert.deepEqual(b.requests.requestCanon, a.requests.requestCanon, `${label}: canonical requests`);
  assert.equal(b.requests.logicalMockRequestBytes, a.requests.logicalMockRequestBytes, `${label}: logical request bytes`);
  assert.equal(b.worldState, a.worldState, `${label}: world state`);
  assert.deepEqual(b.settlements, a.settlements, `${label}: settlements`);
}

console.log("=== 3-Creature Interleaved (18 rounds, human A every 3rd round, slots-v3 + hungerProjection) ===");
const fedM1 = runCase({ label: "interleaved-18", storage: "inline", radius: 2, fed: true, rounds: 18, humanEvery: 3 });
const fedM2 = runCase({ label: "interleaved-18", storage: "ledger", radius: 2, fed: true, rounds: 18, humanEvery: 3 });
assertParity("interleaved-18", fedM1, fedM2);
assert.equal(fedM2.humanRuns, 6);

console.log("=== Wide-View 3-Creature Stress (radius=90, human A every 3rd round) ===");
const wideM1 = runCase({ label: "wide-90", storage: "inline", radius: 90, fed: false, rounds: 5, humanEvery: 3, expectBlockedRound: true });
const wideM2 = runCase({ label: "wide-90", storage: "ledger", radius: 90, fed: false, rounds: 5, humanEvery: 3, expectBlockedRound: false });
assert.ok(wideM1.blocked);
assert.equal(wideM2.blocked, null);
assertParity("wide-90-round-3", wideM1.earlySnapshot, wideM2.earlySnapshot);
assert.equal(wideM2.humanRuns, 1);
assert.equal(wideM2.history.length, 14);
console.log("MANUAL_LEDGER_COMPARE_PASSED");
