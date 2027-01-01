// Paired, reproducible attribution and comparison harness: manual.v3 vs opt-in manual.v4.
// Separates:
// - Part 1: Paired short-horizon attribution (ticks 100, 500, 1000, 2000, 4000; batched gaps
//           explicitly disclosed) splitting head serialization, holds, settledLog, native_history
//           verification, world archive verification, and SQLite DELETE/FULL I/O commit costs;
//           measuring First Reopen (cold handle) separately from Continuous Clean Single-Writer.
// - Part 2: 100% real tick-by-tick single-tick DELETE/FULL commits (zero batching, 300 ticks)
//           measuring continuous clean AND close+reopen 3-tick medians with exact parity checks.
// - Part 3: Orthogonal wide-view stress (183x183, visibility=90, 13.45 MB native_history,
//           ~85 KB head) isolating native_history verification from head bloat.
// - Part 4 (opt-in --with-8500): Single targeted tick-8500 paired endpoint check (batched gap
//           explicitly disclosed; skips manual.v2 / tick-7350 / O(T^2) fullReplay).
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original project experiment reusing the frozen three-Creature slots-v3 + hungerProjection +
//   manufacturing schedule from genesis/experiments/integrated-persistence-compare.cjs
//   (3e24dd3314f0b41ab954b03d6d3c1ec182674953).
// - Built-in node:sqlite, node:crypto, node:fs only; zero third-party deps, zero live models,
//   zero raised 4/8 MiB caps, zero research citations in model payloads.
"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");
const liveStore = require("../creature-live-store.cjs");
const native = require("../creature-native.cjs");

const MAX_RUNTIME_BYTES = logos.MAX_RUNTIME_BYTES;
const MAX_ENVELOPE_BYTES = 8 * 1024 * 1024;
const NATIVE_TOOLS_CANONICAL = world.canonicalJson([native.tool]);
const NATIVE_REQ_PREFIX = '{"messages":[';
const NATIVE_REQ_SUFFIX = `],"tools":${NATIVE_TOOLS_CANONICAL}}`;
const EMPTY_CHAIN_DIGEST = world.sha256Hex("genesis.native_history.empty.v1");

const M3_OPTS = { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" };
const M4_OPTS = { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned", metadataStorage: "partitioned" };

function baseScene() {
  return {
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
      { id: "plant0", x: 3, z: 2, berries: 1, regenEvery: 3 },
      { id: "plant1", x: 2, z: 1, berries: 1, regenEvery: 3 },
      { id: "plant2", x: 4, z: 1, berries: 1, regenEvery: 3 },
      { id: "plant3", x: 3, z: 4, berries: 1, regenEvery: 3 },
    ],
    items: ["stick", "fiber"].map((type) => ({ id: "C" + type, holder: "C", type })),
  };
}

function wideScene(radius = 90) {
  const n = radius + 1;
  return {
    map: Array(2 * n + 1).fill(".".repeat(2 * n + 1)),
    visibility: radius,
    manufacturing: true,
    hungerProjection: true,
    cellCapacityStudy: { version: "slots-v3", piles: [{ x: n, z: n - 1 }] },
    bushes: [],
    bodies: [
      { id: "A", x: n - 1, z: n, S: 80, E: 40 },
      { id: "B", x: n + 1, z: n, S: 80, E: 40 },
      { id: "C", x: n, z: n, S: 80, E: 40 },
    ],
  };
}

const HOOK_PROPOSE = [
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

const compileAccept = ({ inputs }) =>
  JSON.stringify({
    status: "accept",
    artifact: {
      id: "harvest_hook",
      inputs,
      steps: ["bind"],
      duration: 3,
      output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
    },
  });

const smartLoop = (dx, dz, iters) =>
  [
    "i = 0",
    `while i < ${iters}:`,
    "    v = self.sense()",
    "    for o in v.nearby:",
    `        if o.kind == "bush" and o.dx == ${dx} and o.dz == ${dz}:`,
    "            if o.count > 0:",
    "                p = self.take(o)",
    "                if p.ok:",
    "                    self.eat(p)",
    "            else:",
    "                self.wait()",
    "    i = i + 1",
    "return i",
  ].join("\n");

const choice = (id, code) => ({
  finish_reason: "tool_calls",
  message: {
    role: "assistant",
    content: null,
    tool_calls: [{ id, type: "function", function: { name: "run", arguments: JSON.stringify({ code }) } }],
  },
});

const bytes = (v) => Buffer.byteLength(JSON.stringify(v), "utf8");
const r2 = (n) => +n.toFixed(2);
const med = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return r2(s[Math.floor(s.length / 2)]);
};

function makeDriverState() {
  return { wakeSeq: 0, aWakeCount: 0, humanRuns: 0 };
}

function makeBatchDriver(ds) {
  return {
    beforeTick(api) {
      const tick = api.tick;
      const cSt = api.controlState("C");
      if (cSt.waiting === "compiler_staged") {
        api.dispatchAndDeliverCompiler("C", compileAccept);
      } else if (!cSt.waiting) {
        ds.wakeSeq++;
        api.dispatchAndDeliverNativeWake("C", () => choice(`C-${ds.wakeSeq}`, tick === 0 ? HOOK_PROPOSE : smartLoop(0, 1, 10)));
      }
      for (const id of ["A", "B"]) {
        const st = api.controlState(id);
        if (!st.waiting) {
          const shared = tick % 72 < 24;
          const dx = shared ? (id === "A" ? 1 : -1) : 0;
          const dz = shared ? 0 : -1;
          const src = smartLoop(dx, dz, 10);
          if (id === "A" && ++ds.aWakeCount % 4 === 0) {
            const req = api.requestControl("A");
            api.submitHumanRun(req, { source: src, lang: "py" });
            api.releaseControl("A", req.token);
            ds.humanRuns++;
          } else {
            ds.wakeSeq++;
            api.dispatchAndDeliverNativeWake(id, () => choice(`${id}-${ds.wakeSeq}`, src));
          }
        }
      }
      return null;
    },
  };
}

// Public-API single tick using the exact legacy loop shape (inspectStore + 3x inspectControl + dispatch + tick)
// OR the lighter live-control loop shape (3x inspectControl + dispatch + tick).
function stepPublicLoop(db, ds, { useInspectStore = true, rollbackPath = null } = {}) {
  let rollbackBytes = 0;
  const t0 = performance.now();
  let curTick = null;
  if (useInspectStore) {
    curTick = d.inspectStore(db).runtime.state.tick;
  }
  let wakes = 0;
  let humans = 0;
  let compilers = 0;
  const cSt = d.inspectControl(db, "C");
  if (curTick === null) curTick = cSt.tick;
  if (cSt.waiting === "compiler_staged") {
    const cr = d.dispatchCompiler(db, "C", compileAccept);
    d.deliverCompilerReply(db, cr);
    compilers++;
  } else if (!cSt.waiting) {
    ds.wakeSeq++;
    const rec = d.dispatchNativeWake(db, "C", () => choice(`C-${ds.wakeSeq}`, curTick === 0 ? HOOK_PROPOSE : smartLoop(0, 1, 10)));
    assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
    wakes++;
  }
  for (const id of ["A", "B"]) {
    const st = d.inspectControl(db, id);
    if (!st.waiting) {
      const shared = curTick % 72 < 24;
      const dx = shared ? (id === "A" ? 1 : -1) : 0;
      const dz = shared ? 0 : -1;
      const src = smartLoop(dx, dz, 10);
      if (id === "A" && ++ds.aWakeCount % 4 === 0) {
        const req = d.requestControl(db, "A");
        d.submitHumanRun(db, req, { source: src, lang: "py" });
        d.releaseControl(db, "A", req.token);
        ds.humanRuns++;
        humans++;
      } else {
        ds.wakeSeq++;
        const rec = d.dispatchNativeWake(db, id, () => choice(`${id}-${ds.wakeSeq}`, src));
        assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
        wakes++;
      }
    }
  }
  const tTick = performance.now();
  const res = d.tick(db, rollbackPath ? {
    onBeforeCommit() {
      try { rollbackBytes = fs.statSync(rollbackPath).size; } catch { rollbackBytes = 0; }
    },
  } : undefined);
  const tickOnlyMs = performance.now() - tTick;
  const loopMs = performance.now() - t0;
  return { tick: res.tick, loopMs, tickOnlyMs, wakes, humans, compilers, rollbackBytes };
}

function measureSizes(file, isV4) {
  const db = d.openStore(file);
  try {
    const rawEnv = db.prepare("SELECT envelope FROM head WHERE id = 1").get().envelope;
    const head = JSON.parse(rawEnv).payload;
    const activeTokens = new Set();
    for (const s of Object.values(head.wakes)) if (s) activeTokens.add(s.key.idempotencyKey);
    for (const s of Object.values(head.compilers)) if (s) activeTokens.add(s.key.idempotencyKey);
    for (const k of Object.keys(head.quarantine)) activeTokens.add(k);
    const totalHeadHolds = Object.keys(head.holds).length;
    const archivedHoldsStats = isV4
      ? db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(CAST(hold_json AS BLOB))), 0) AS b, COALESCE(SUM(LENGTH(CAST(chain_digest AS BLOB))), 0) AS db FROM archived_holds").get()
      : { n: 0, b: 0, db: 0 };
    const settledLogStats = isV4
      ? db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(CAST(entry_json AS BLOB))), 0) AS b, COALESCE(SUM(LENGTH(CAST(chain_digest AS BLOB))), 0) AS db FROM settled_log").get()
      : { n: head.settledLog.length, b: bytes(head.settledLog), db: 0 };
    const nativeHistoryBytes = db
      .prepare("SELECT COALESCE(SUM(LENGTH(CAST(turn_json AS BLOB))), 0) AS b FROM native_history")
      .get().b;
    const mockServiceStoredBytes = db
      .prepare("SELECT COALESCE(SUM(COALESCE(LENGTH(CAST(request AS BLOB)), 0) + COALESCE(LENGTH(CAST(request_ref AS BLOB)), 0)), 0) AS b FROM mock_service")
      .get().b;
    const arch = liveStore.getArchiveStats(db);
    return {
      tick: JSON.parse(head.liveRuntimeCheckpoint).payload.liveWorldState.payload.tick,
      headBytes: Buffer.byteLength(rawEnv, "utf8"),
      liveRtBytes: Buffer.byteLength(head.liveRuntimeCheckpoint, "utf8"),
      headHoldsBytes: bytes(head.holds),
      headHoldsCount: totalHeadHolds,
      activeHeadHolds: activeTokens.size,
      coldHeadHolds: totalHeadHolds - activeTokens.size,
      settledLogInHeadBytes: isV4 ? 0 : bytes(head.settledLog),
      archivedHoldsCount: archivedHoldsStats.n,
      archivedHoldsBytes: archivedHoldsStats.b,
      archivedHoldsDigestBytes: archivedHoldsStats.db,
      settledLogCount: settledLogStats.n,
      settledLogTableBytes: isV4 ? settledLogStats.b : 0,
      settledLogDigestBytes: settledLogStats.db,
      nativeTurns: head.historyLedger.count,
      nativeHistoryBytes,
      mockServiceStoredBytes,
      worldArchiveTotalBytes: arch.logicalArchiveBytes.total,
      worldArchiveDigestsBytes: arch.logicalArchiveBytes.digests,
      dbBytes: fs.statSync(file).size,
    };
  } finally {
    db.close();
  }
}

function measureMicroBreakdown(file, isV4) {
  const db = d.openStore(file);
  try {
    let t = performance.now();
    const row = db.prepare("SELECT envelope FROM head WHERE id = 1").get();
    const headSqlReadMs = performance.now() - t;

    t = performance.now();
    const env = world.parseStrictJson(row.envelope, MAX_ENVELOPE_BYTES);
    const headParseMs = performance.now() - t;

    t = performance.now();
    const headCanon = world.canonicalJson(env.payload);
    world.sha256Hex(headCanon);
    const headCanonHashMs = performance.now() - t;

    t = performance.now();
    const head = JSON.parse(JSON.stringify(env.payload));
    const headCloneMs = performance.now() - t;

    t = performance.now();
    const oracle = liveStore.makeRetiredItemOracle(db);
    const { runtime, archiveCursor } = logos.loadLiveRuntimeCheckpoint(head.liveRuntimeCheckpoint, { hasRetiredItemId: oracle });
    const loadLiveRtMs = performance.now() - t;

    t = performance.now();
    liveStore.verifyFastBoundaries(db, archiveCursor, runtime.state.config.startTick ?? 0);
    const fastBoundMs = performance.now() - t;

    let archivedHoldsVerifyMs = 0;
    let settledLogVerifyMs = 0;
    if (isV4) {
      t = performance.now();
      const hr = db.prepare("SELECT seq, idempotency_key, actor_id, kind, epoch, hold_json, chain_digest FROM archived_holds ORDER BY seq ASC").all();
      for (const h of hr) {
        const parsed = world.parseStrictJson(h.hold_json, MAX_ENVELOPE_BYTES);
        world.sha256Hex(world.canonicalJson(parsed));
      }
      archivedHoldsVerifyMs = performance.now() - t;

      t = performance.now();
      const sr = db.prepare("SELECT seq, tick, actor_id, wake_epoch, source, entry_json, chain_digest FROM settled_log ORDER BY seq ASC").all();
      for (const s of sr) {
        const parsed = world.parseStrictJson(s.entry_json, MAX_ENVELOPE_BYTES);
        world.sha256Hex(world.canonicalJson(parsed));
      }
      settledLogVerifyMs = performance.now() - t;
    }

    t = performance.now();
    const rows = db.prepare(
      "SELECT seq, actor_id, actor_seq, epoch, idempotency_key, tool_call_id, turn_json, turn_digest, actor_chain_digest, global_chain_digest FROM native_history ORDER BY seq ASC"
    ).all();
    const ledgerSqlMs = performance.now() - t;

    t = performance.now();
    const actorIds = [...runtime.state.bodies.keys()].sort();
    const actorReqHash = new Map(actorIds.map((id) => [id, crypto.createHash("sha256").update(NATIVE_REQ_PREFIX, "utf8")]));
    const prevActorDigest = new Map(actorIds.map((id) => [id, EMPTY_CHAIN_DIGEST]));
    let prevGlobal = EMPTY_CHAIN_DIGEST;
    for (const r of rows) {
      const turn = world.parseStrictJson(r.turn_json, MAX_ENVELOPE_BYTES);
      const [user, assistant, tool] = turn.messages;
      world.canonicalJson(turn.key);
      const userCanon = world.canonicalJson(user);
      const assistantCanon = world.canonicalJson(assistant);
      const toolCanon = world.canonicalJson(tool);
      const inner = `${userCanon},${assistantCanon},${toolCanon}`;
      const td = world.sha256Hex(r.turn_json);
      const rh = actorReqHash.get(r.actor_id);
      rh.copy().update(userCanon, "utf8").update(NATIVE_REQ_SUFFIX, "utf8").digest("hex");
      const ac = world.sha256Hex(world.canonicalJson({
        prev: prevActorDigest.get(r.actor_id), actorId: r.actor_id, actorSeq: r.actor_seq,
        epoch: r.epoch, idempotencyKey: r.idempotency_key, toolCallId: r.tool_call_id, turnDigest: td,
      }));
      prevGlobal = world.sha256Hex(world.canonicalJson({
        prev: prevGlobal, seq: r.seq, actorId: r.actor_id, actorSeq: r.actor_seq,
        epoch: r.epoch, idempotencyKey: r.idempotency_key, toolCallId: r.tool_call_id, turnDigest: td,
      }));
      prevActorDigest.set(r.actor_id, ac);
      rh.update(inner, "utf8").update(",", "utf8");
    }
    const ledgerVerifyLoopMs = performance.now() - t;

    t = performance.now();
    liveStore.verifyWorldArchiveInTx(db, runtime, archiveCursor);
    const verifyWorldArchiveMs = performance.now() - t;

    // Exact no-op SQLite UPDATE + COMMIT (DELETE/FULL) I/O cost
    t = performance.now();
    db.exec("BEGIN IMMEDIATE");
    db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(row.envelope);
    db.exec("COMMIT");
    const headUpdateCommitMs = performance.now() - t;

    return {
      headSqlReadMs: r2(headSqlReadMs),
      headParseMs: r2(headParseMs),
      headCanonHashMs: r2(headCanonHashMs),
      headCloneMs: r2(headCloneMs),
      headReadTotalMs: r2(headSqlReadMs + headParseMs + headCanonHashMs + headCloneMs),
      loadLiveRtMs: r2(loadLiveRtMs),
      fastBoundMs: r2(fastBoundMs),
      archivedHoldsVerifyMs: r2(archivedHoldsVerifyMs),
      settledLogVerifyMs: r2(settledLogVerifyMs),
      ledgerSqlMs: r2(ledgerSqlMs),
      ledgerVerifyLoopMs: r2(ledgerVerifyLoopMs),
      ledgerTotalMs: r2(ledgerSqlMs + ledgerVerifyLoopMs),
      verifyWorldArchiveMs: r2(verifyWorldArchiveMs),
      headUpdateCommitMs: r2(headUpdateCommitMs),
    };
  } finally {
    db.close();
  }
}

function measureReopenAndContinuous(dir, srcFile, tag, dsTemplate) {
  const cloneRun = (label, fn) => {
    const tmp = path.join(dir, `${tag}-${label}.db`);
    fs.copyFileSync(srcFile, tmp);
    try {
      return fn(tmp);
    } finally {
      try { fs.unlinkSync(tmp); } catch {}
    }
  };

  const reopenRecoverMs = cloneRun("rec", (tmp) => {
    const t0 = performance.now();
    const db = d.openStore(tmp);
    try {
      assert.deepEqual(d.recover(db).quarantined, []);
      return r2(performance.now() - t0);
    } finally {
      db.close();
    }
  });

  const reopenInspectStoreMs = cloneRun("insp", (tmp) => {
    const t0 = performance.now();
    const db = d.openStore(tmp);
    try {
      d.inspectStore(db);
      return r2(performance.now() - t0);
    } finally {
      db.close();
    }
  });

  const reopenInspectControlMs = cloneRun("ctrl", (tmp) => {
    const t0 = performance.now();
    const db = d.openStore(tmp);
    try {
      d.inspectControl(db, "A");
      return r2(performance.now() - t0);
    } finally {
      db.close();
    }
  });

  const reopenFirstTickOnlyMs = cloneRun("ftick", (tmp) => {
    const t0 = performance.now();
    const db = d.openStore(tmp);
    try {
      d.tick(db);
      return r2(performance.now() - t0);
    } finally {
      db.close();
    }
  });

  // Continuous clean single-writer measurements on one open handle after recover()
  const cont = cloneRun("cont", (tmp) => {
    const db = d.openStore(tmp);
    const dsA = { ...dsTemplate };
    const dsB = { ...dsTemplate };
    try {
      assert.deepEqual(d.recover(db).quarantined, []);

      let t0 = performance.now();
      d.inspectControl(db, "A");
      const warmInspectControlMs = r2(performance.now() - t0);

      t0 = performance.now();
      d.inspectStore(db, { includeHistory: false });
      const warmInspectStoreNoHistMs = r2(performance.now() - t0);

      t0 = performance.now();
      d.inspectStore(db);
      const warmInspectStoreFullMs = r2(performance.now() - t0);

      const quietTickOnly = [];
      const quietFullLoop = [];
      const wakeTickOnly = [];
      const wakeFullLoop = [];
      const wakeDispatchOnly = [];
      let rollbackBytes = 0;

      for (let i = 0; i < 9; i++) {
        const s = stepPublicLoop(db, dsA, { useInspectStore: true });
        if (s.wakes === 0 && s.humans === 0 && s.compilers === 0) {
          quietTickOnly.push(s.tickOnlyMs);
          quietFullLoop.push(s.loopMs);
        } else if (s.wakes > 0 && s.humans === 0 && s.compilers === 0) {
          wakeTickOnly.push(s.tickOnlyMs);
          wakeFullLoop.push(s.loopMs);
          wakeDispatchOnly.push(s.loopMs - s.tickOnlyMs);
        }
      }

      // Measure rollback journal size in one isolated call (without polluting the clean cache loop above!)
      rollbackBytes = cloneRun("rb", (rbTmp) => {
        const dbRb = d.openStore(rbTmp);
        try {
          let rb = 0;
          d.tick(dbRb, {
            onBeforeCommit() {
              try { rb = fs.statSync(rbTmp + "-journal").size; } catch { rb = 0; }
            },
          });
          return rb;
        } finally {
          dbRb.close();
        }
      });

      // Also measure live-control loop (3x inspectControl + dispatch + tick, skipping inspectStore)
      const quietLiveLoop = [];
      const wakeLiveLoop = [];
      let humanStepMs = null;
      for (let i = 0; i < 9; i++) {
        const s = stepPublicLoop(db, dsA, { useInspectStore: false });
        if (s.wakes === 0 && s.humans === 0 && s.compilers === 0) quietLiveLoop.push(s.loopMs);
        else if (s.wakes > 0 && s.humans === 0 && s.compilers === 0) wakeLiveLoop.push(s.loopMs);
        else if (s.humans > 0 && humanStepMs === null) humanStepMs = r2(s.loopMs);
      }

      // If no human tick landed in the 20-tick window, measure one direct human handoff cycle
      if (humanStepMs === null) {
        const hTmp = path.join(dir, `${tag}-human.db`);
        fs.copyFileSync(srcFile, hTmp);
        const dbH = d.openStore(hTmp);
        try {
          assert.deepEqual(d.recover(dbH).quarantined, []);
          for (let k = 0; k < 30; k++) {
            const st = d.inspectControl(dbH, "A");
            if (!st.waiting) {
              const tH = performance.now();
              const req = d.requestControl(dbH, "A");
              d.submitHumanRun(dbH, req, { source: smartLoop(0, -1, 10), lang: "py" });
              d.releaseControl(dbH, "A", req.token);
              d.tick(dbH);
              humanStepMs = r2(performance.now() - tH);
              break;
            }
            d.tick(dbH);
          }
        } finally {
          dbH.close();
          try { fs.unlinkSync(hTmp); } catch {}
        }
      }

      // Measure a fresh single-tick wake + deliver + tick (no loops) on a cloned handle
      let isolatedWakeMs = null;
      for (let k = 0; k < 30; k++) {
        const st = d.inspectControl(db, "B");
        if (!st.waiting) {
          const tW = performance.now();
          dsB.wakeSeq += 10000;
          const rec = d.dispatchNativeWake(db, "B", () => choice(`B-iso-${dsB.wakeSeq}`, smartLoop(0, -1, 10)));
          assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
          d.tick(db);
          isolatedWakeMs = r2(performance.now() - tW);
          break;
        }
        d.tick(db);
      }

      return {
        warmInspectControlMs,
        warmInspectStoreNoHistMs,
        warmInspectStoreFullMs,
        quietTickOnlyMedMs: med(quietTickOnly),
        quietFullLoopMedMs: med(quietFullLoop),
        quietLiveLoopMedMs: med(quietLiveLoop),
        wakeTickOnlyMedMs: med(wakeTickOnly),
        wakeFullLoopMedMs: med(wakeFullLoop),
        wakeLiveLoopMedMs: med(wakeLiveLoop),
        wakeDispatchOnlyMedMs: med(wakeDispatchOnly),
        isolatedWakeDispatchTickMs: isolatedWakeMs,
        humanCycleTickMs: humanStepMs,
        rollbackBytes,
      };
    } finally {
      db.close();
    }
  });

  return {
    firstReopen: {
      recoverMs: reopenRecoverMs,
      inspectStoreMs: reopenInspectStoreMs,
      inspectControlMs: reopenInspectControlMs,
      firstTickOnlyMs: reopenFirstTickOnlyMs,
    },
    continuousClean: cont,
  };
}

function snapshotParity(file) {
  const db = d.openStore(file);
  try {
    const history = d.listNativeHistory(db).map((turn) => ({
      runGeneration: turn.key.runGeneration,
      actorId: turn.key.actorId,
      epoch: turn.key.epoch,
      kind: turn.key.kind,
      messages: turn.messages,
    }));
    const reqDigests = d.listMockAcceptances(db).map((r) => world.sha256Hex(world.canonicalJson(r.request)));
    const holds = Object.fromEntries(
      Object.entries(d.listHolds(db))
        .map(([k, v]) => {
          const normKey = k.replace(v.key.incarnationId, "<INC>");
          const normVal = { ...v, key: { ...v.key, incarnationId: "<INC>", jobId: "<JOB>", idempotencyKey: normKey } };
          return [normKey, { kind: normVal.kind, actorId: normVal.key.actorId, epoch: normVal.key.epoch, source: normVal.source ?? null, mockUnits: normVal.mockUnits, reservedAtTick: normVal.reservedAtTick, requestMode: normVal.requestMode ?? null }];
        })
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    );
    const settled = d.listSettledLog(db);
    const repFull = d.replayControl(db, { mode: "full" });
    const repStream = d.replayControl(db, { mode: "streaming" });
    assert.equal(repStream.fingerprint, repFull.fingerprint);
    assert.deepEqual(repFull.settlements, settled);
    return {
      tick: repFull.state.tick,
      fingerprint: repFull.fingerprint,
      history,
      reqDigests,
      holds,
      settled,
      worldCheckpoint: world.canonicalJson(world.saveCheckpoint(repFull.state)),
    };
  } finally {
    db.close();
  }
}

function assertExactParity(label, a, b) {
  assert.equal(b.tick, a.tick, `${label}: tick`);
  assert.equal(b.fingerprint, a.fingerprint, `${label}: fingerprint`);
  assert.deepEqual(b.history, a.history, `${label}: history`);
  assert.deepEqual(b.reqDigests, a.reqDigests, `${label}: mock request digests`);
  assert.deepEqual(b.holds, a.holds, `${label}: holds`);
  assert.deepEqual(b.settled, a.settled, `${label}: settledLog`);
  assert.equal(b.worldCheckpoint, a.worldCheckpoint, `${label}: world checkpoint`);
}

function runPart1() {
  console.log("=== Part 1: Paired short-horizon attribution (ticks 100..4000; batched gaps between endpoints) ===");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-part1-"));
  const f3 = path.join(dir, "m3.db");
  const f4 = path.join(dir, "m4.db");
  try {
    const cfg = baseScene();
    d.initStore(f3, cfg, M3_OPTS);
    d.initStore(f4, cfg, M4_OPTS);
    const ds3 = makeDriverState();
    const ds4 = makeDriverState();
    let cur = 0;

    for (const target of [100, 500, 1000, 2000, 4000]) {
      const gap = target - cur;
      const db3 = d.openStore(f3);
      try { d.stepOfflineBatch(db3, gap, makeBatchDriver(ds3)); } finally { db3.close(); }
      const db4 = d.openStore(f4);
      try { d.stepOfflineBatch(db4, gap, makeBatchDriver(ds4)); } finally { db4.close(); }
      cur = target;

      for (const [label, file, isV4, ds] of [
        ["manual.v3", f3, false, ds3],
        ["manual.v4", f4, true, ds4],
      ]) {
        const sizes = measureSizes(file, isV4);
        const microMs = measureMicroBreakdown(file, isV4);
        const timing = measureReopenAndContinuous(dir, file, `${label}-${target}`, ds);
        console.log(JSON.stringify({
          part: "1_attribution",
          gapMode: "batched_offline_gap",
          format: label,
          tick: target,
          sizes,
          microMs,
          ...timing,
        }));
      }

      if (target === 1000) {
        assertExactParity("part1-1000", snapshotParity(f3), snapshotParity(f4));
        console.log(JSON.stringify({ part: "1_parity", tick: 1000, status: "EXACT" }));
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runPart2() {
  console.log("=== Part 2: 100% real tick-by-tick single-tick DELETE/FULL commits (zero batching, 300 ticks) ===");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-part2-"));
  const f3 = path.join(dir, "m3.db");
  const f4 = path.join(dir, "m4.db");
  try {
    const cfg = baseScene();
    d.initStore(f3, cfg, M3_OPTS);
    d.initStore(f4, cfg, M4_OPTS);
    const ds3 = makeDriverState();
    const ds4 = makeDriverState();
    const db3 = d.openStore(f3);
    const db4 = d.openStore(f4);
    const win3 = [];
    const win4 = [];
    const samples = new Set([1, 100, 200, 300]);

    try {
      for (let t = 1; t <= 300; t++) {
        const s3 = stepPublicLoop(db3, ds3, { useInspectStore: true });
        const s4 = stepPublicLoop(db4, ds4, { useInspectStore: true });
        win3.push(s3);
        win4.push(s4);
        if (win3.length > 3) win3.shift();
        if (win4.length > 3) win4.shift();
        if (samples.has(t)) {
          const sz3 = measureSizes(f3, false);
          const sz4 = measureSizes(f4, true);
          console.log(JSON.stringify({
            part: "2_real_tick_by_tick",
            format: "manual.v3",
            tick: t,
            headBytes: sz3.headBytes,
            dbBytes: sz3.dbBytes,
            contFullLoopMedMs: med(win3.map((x) => x.loopMs)),
            contTickOnlyMedMs: med(win3.map((x) => x.tickOnlyMs)),
          }));
          console.log(JSON.stringify({
            part: "2_real_tick_by_tick",
            format: "manual.v4",
            tick: t,
            headBytes: sz4.headBytes,
            dbBytes: sz4.dbBytes,
            contFullLoopMedMs: med(win4.map((x) => x.loopMs)),
            contTickOnlyMedMs: med(win4.map((x) => x.tickOnlyMs)),
          }));
        }
      }
    } finally {
      db3.close();
      db4.close();
    }

    assertExactParity("part2-300", snapshotParity(f3), snapshotParity(f4));
    console.log(JSON.stringify({ part: "2_parity", tick: 300, status: "EXACT", humanRuns: ds4.humanRuns }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runWideCase(opts, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ds-wide-${label}-`));
  const file = path.join(dir, "wide.db");
  const isV4 = label === "manual.v4";
  try {
    d.initStore(file, wideScene(90), opts);
    let db = d.openStore(file);
    let humanRuns = 0;
    for (let round = 1; round <= 5; round++) {
      if (round % 3 === 0) {
        const st = d.requestControl(db, "A");
        d.submitHumanRun(db, st, { source: "return self.wait()", lang: "py" });
        d.releaseControl(db, "A", st.token);
        humanRuns++;
      } else {
        const rec = d.dispatchNativeWake(db, "A", () => choice(`A-${round}`, "return self.wait()"), { lang: "py" });
        assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
      }
      for (const id of ["B", "C"]) {
        const rec = d.dispatchNativeWake(db, id, () => choice(`${id}-${round}`, "return self.wait()"), { lang: id === "C" ? "js" : "py" });
        assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
      }
      d.tick(db);
      d.tick(db);
    }
    db.close();

    // First reopen timings
    let t0 = performance.now();
    db = d.openStore(file);
    assert.deepEqual(d.recover(db).quarantined, []);
    const reopenRecoverMs = r2(performance.now() - t0);

    // Continuous clean single-writer timings on the same open handle
    t0 = performance.now();
    d.inspectControl(db, "A");
    const warmInspectControlMs = r2(performance.now() - t0);

    t0 = performance.now();
    d.inspectStore(db, { includeHistory: false });
    const warmInspectStoreNoHistMs = r2(performance.now() - t0);

    t0 = performance.now();
    d.tick(db);
    const warmTickOnlyMs = r2(performance.now() - t0);

    // Also measure first-reopen inspectControl on fresh handle
    db.close();
    t0 = performance.now();
    db = d.openStore(file);
    d.inspectControl(db, "A");
    const reopenInspectControlMs = r2(performance.now() - t0);

    const sizes = measureSizes(file, isV4);
    const parity = snapshotParity(file);
    db.close();

    console.log(JSON.stringify({
      part: "3_wide90",
      format: label,
      humanRuns,
      sizes: {
        tick: sizes.tick,
        headBytes: sizes.headBytes,
        liveRtBytes: sizes.liveRtBytes,
        nativeTurns: sizes.nativeTurns,
        nativeHistoryBytes: sizes.nativeHistoryBytes,
        mockServiceStoredBytes: sizes.mockServiceStoredBytes,
        archivedHoldsBytes: sizes.archivedHoldsBytes,
        settledLogTableBytes: sizes.settledLogTableBytes,
        dbBytes: sizes.dbBytes,
      },
      firstReopen: { recoverMs: reopenRecoverMs, inspectControlMs: reopenInspectControlMs },
      continuousClean: { warmInspectControlMs, warmInspectStoreNoHistMs, warmTickOnlyMs },
    }));
    return parity;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runPart3() {
  console.log("=== Part 3: Wide-view radius=90 stress (13.45 MB native_history, ~85 KB head) ===");
  const p3 = runWideCase(M3_OPTS, "manual.v3");
  const p4 = runWideCase(M4_OPTS, "manual.v4");
  assertExactParity("part3-wide90", p3, p4);
  console.log(JSON.stringify({ part: "3_parity", status: "EXACT" }));
}

function runPart4_8500() {
  console.log("=== Part 4: Single targeted tick-8500 paired endpoint (batched offline gap, no fullReplay) ===");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-part4-8500-"));
  const f3 = path.join(dir, "m3.db");
  const f4 = path.join(dir, "m4.db");
  try {
    const cfg = baseScene();
    d.initStore(f3, cfg, M3_OPTS);
    d.initStore(f4, cfg, M4_OPTS);
    const ds3 = makeDriverState();
    const ds4 = makeDriverState();

    const db3 = d.openStore(f3);
    try { d.stepOfflineBatch(db3, 8500, makeBatchDriver(ds3)); } finally { db3.close(); }
    const db4 = d.openStore(f4);
    try { d.stepOfflineBatch(db4, 8500, makeBatchDriver(ds4)); } finally { db4.close(); }

    const s3 = measureSizes(f3, false);
    const s4 = measureSizes(f4, true);
    const m3 = measureMicroBreakdown(f3, false);
    const m4 = measureMicroBreakdown(f4, true);
    const t3 = measureReopenAndContinuous(dir, f3, "m3-8500", ds3);
    const t4 = measureReopenAndContinuous(dir, f4, "m4-8500", ds4);

    console.log(JSON.stringify({ part: "4_endpoint_8500", gapMode: "batched_8500", format: "manual.v3", sizes: s3, microMs: m3, ...t3 }));
    console.log(JSON.stringify({ part: "4_endpoint_8500", gapMode: "batched_8500", format: "manual.v4", sizes: s4, microMs: m4, ...t4 }));

    // Streaming replay & settled/holds/history fingerprint parity at tick 8500 (avoiding O(T^2) fullReplay)
    const d3 = d.openStore(f3);
    const d4 = d.openStore(f4);
    try {
      const r3 = d.replayControl(d3, { mode: "streaming" });
      const r4 = d.replayControl(d4, { mode: "streaming" });
      assert.equal(r4.fingerprint, r3.fingerprint);
      assert.deepEqual(r4.settlements, r3.settlements);
      assert.equal(d.listNativeHistory(d4).length, d.listNativeHistory(d3).length);
      const normHoldKeys = (db) =>
        Object.values(d.listHolds(db))
          .map((v) => `${v.kind}/${v.key.actorId}/${v.key.epoch}/${v.source ?? ""}/${v.mockUnits}/${v.reservedAtTick}/${v.requestMode ?? ""}`)
          .sort();
      assert.deepEqual(normHoldKeys(d4), normHoldKeys(d3));
      console.log(JSON.stringify({ part: "4_parity_8500", fingerprint: r4.fingerprint, status: "EXACT_STREAMING_AND_METADATA" }));
    } finally {
      d3.close();
      d4.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(JSON.stringify({
  node: process.version,
  sqlite: process.versions.sqlite,
  maxRuntimeBytes: MAX_RUNTIME_BYTES,
  maxEnvelopeBytes: MAX_ENVELOPE_BYTES,
  with8500: process.argv.includes("--with-8500"),
}));
runPart1();
runPart2();
runPart3();
if (process.argv.includes("--with-8500")) runPart4_8500();
console.log("DISPATCHER_SCALE_ATTRIBUTION_PASSED");
