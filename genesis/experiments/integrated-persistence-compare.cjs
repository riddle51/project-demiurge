// Offline comparison harness comparing manual.v2 (ledger, unpartitioned world snapshot) vs
// manual.v3 (ledger + live-state world partitioning) across:
// - Part A: 300 ticks of 100% real single-tick DELETE/FULL commits (zero batching)
// - Part B: Long-horizon run past the old 4 MiB world-snapshot wall (explicitly distinguishing
//           real-persisted batched gaps from 3x real 1-tick DELETE/FULL endpoint windows)
// - Part C: Wide-view radius=90 stress (manual.v2 vs manual.v3) and remaining 8 MiB growth breakdown
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original project experiment uniting workloads from genesis/experiments/manual-ledger-compare.cjs
//   (83da2f2d575f65860ade324be10d2f9d1592ef08) and genesis/experiments/live-state-partition.cjs
//   (d8c5858e8f925d4eea7683318be9a1cedb1e4df3).
// - Directly drives genesis/creature-dispatcher.cjs, genesis/creature-world.cjs, and
//   genesis/creature-logos.cjs with zero third-party deps, zero live models, zero raised caps.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");

const MAX_RUNTIME_BYTES = logos.MAX_RUNTIME_BYTES;
const MAX_ENVELOPE_BYTES = 8 * 1024 * 1024;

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
const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return +s[Math.floor(s.length / 2)].toFixed(2);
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

// Execute one real single-tick step via ONLY the public single-step dispatcher APIs,
// with close+reopen timing and pre-commit rollback journal size sample.
function timedSinglePublicTick(file, ds) {
  const journalPath = file + "-journal";
  let rollbackBytes = 0;
  const r0 = performance.now();
  const db = d.openStore(file);
  try {
    d.inspectStore(db);
    const restoreMs = performance.now() - r0;

    const t0 = performance.now();
    const curTick = d.inspectStore(db).runtime.state.tick;
    const cSt = d.inspectControl(db, "C");
    if (cSt.waiting === "compiler_staged") {
      const cr = d.dispatchCompiler(db, "C", compileAccept);
      d.deliverCompilerReply(db, cr);
    } else if (!cSt.waiting) {
      ds.wakeSeq++;
      const rec = d.dispatchNativeWake(db, "C", () => choice(`C-${ds.wakeSeq}`, curTick === 0 ? HOOK_PROPOSE : smartLoop(0, 1, 10)));
      assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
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
        } else {
          ds.wakeSeq++;
          const rec = d.dispatchNativeWake(db, id, () => choice(`${id}-${ds.wakeSeq}`, src));
          assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
        }
      }
    }
    const tickRes = d.tick(db, {
      onBeforeCommit() {
        try {
          rollbackBytes = fs.statSync(journalPath).size;
        } catch {
          rollbackBytes = 0;
        }
      },
    });
    const tickMs = performance.now() - t0;
    return { tick: tickRes.tick, restoreMs, tickMs, rollbackBytes };
  } finally {
    db.close();
  }
}

function measureStore(file, partitioned) {
  const db = d.openStore(file);
  try {
    const rawEnv = db.prepare("SELECT envelope FROM head WHERE id = 1").get().envelope;
    const head = JSON.parse(rawEnv).payload;
    const runtimeBytes = Buffer.byteLength(
      partitioned ? head.liveRuntimeCheckpoint : head.runtimeCheckpoint,
      "utf8"
    );
    const nativeHistoryBytes = db
      .prepare("SELECT COALESCE(SUM(LENGTH(CAST(turn_json AS BLOB))), 0) AS b FROM native_history")
      .get().b;
    const mockServiceStoredBytes = db
      .prepare(
        "SELECT COALESCE(SUM(COALESCE(LENGTH(CAST(request AS BLOB)), 0) + COALESCE(LENGTH(CAST(request_ref AS BLOB)), 0)), 0) AS b FROM mock_service"
      )
      .get().b;
    const out = {
      tick: partitioned
        ? JSON.parse(head.liveRuntimeCheckpoint).payload.liveWorldState.payload.tick
        : JSON.parse(head.runtimeCheckpoint).payload.worldCheckpoint.payload.tick,
      headBytes: Buffer.byteLength(rawEnv, "utf8"),
      runtimeBytes,
      holdsBytes: bytes(head.holds),
      settledLogBytes: bytes(head.settledLog),
      quarantineBytes: bytes(head.quarantine),
      turns: head.historyLedger.count,
      nativeHistoryBytes,
      mockServiceStoredBytes,
      worldArchiveDataBytes: 0,
      worldArchiveDigestBytes: 0,
      worldArchiveTotalBytes: 0,
      dbBytes: fs.statSync(file).size,
    };
    if (partitioned) {
      const arch = d.inspectWorldArchive(db);
      out.worldArchiveDigestBytes = arch.logicalArchiveBytes.digests;
      out.worldArchiveTotalBytes = arch.logicalArchiveBytes.total;
      out.worldArchiveDataBytes = arch.logicalArchiveBytes.total - arch.logicalArchiveBytes.digests;
      out.archiveCounts = arch.counts;
    }
    return out;
  } finally {
    db.close();
  }
}

function snapshotForParity(file) {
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
    const rep = d.replayControl(db, { mode: "full" });
    const settlements = rep.settlements.map((s) => ({
      actor: s.actor,
      tick: s.tick,
      source: s.source,
      result: s.result,
    }));
    return {
      tick: rep.state.tick,
      history,
      reqDigests,
      settlements,
      worldCheckpoint: world.canonicalJson(world.saveCheckpoint(rep.state)),
    };
  } finally {
    db.close();
  }
}

function assertParity(label, a, b) {
  assert.equal(b.tick, a.tick, `${label}: tick`);
  assert.deepEqual(b.history, a.history, `${label}: history`);
  assert.deepEqual(b.reqDigests, a.reqDigests, `${label}: mock request digests`);
  assert.deepEqual(b.settlements, a.settlements, `${label}: settlements`);
  assert.equal(b.worldCheckpoint, a.worldCheckpoint, `${label}: world checkpoint`);
}

function runPartA() {
  console.log("=== Part A: 300 ticks of 100% real single-tick DELETE/FULL commits (zero batching) ===");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "int-partA-"));
  const f2 = path.join(dir, "m2.db");
  const f3 = path.join(dir, "m3.db");
  try {
    const cfg = baseScene();
    d.initStore(f2, cfg, { manualControl: true, historyStorage: "ledger" });
    d.initStore(f3, cfg, { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" });
    const ds2 = makeDriverState();
    const ds3 = makeDriverState();
    const sampleTicks = new Set([1, 100, 200, 300]);
    const rec2 = [];
    const rec3 = [];

    for (let t = 1; t <= 300; t++) {
      const s2 = timedSinglePublicTick(f2, ds2);
      const s3 = timedSinglePublicTick(f3, ds3);
      rec2.push(s2);
      rec3.push(s3);
      if (rec2.length > 3) rec2.shift();
      if (rec3.length > 3) rec3.shift();
      if (sampleTicks.has(t)) {
        const m2 = measureStore(f2, false);
        const m3 = measureStore(f3, true);
        console.log(JSON.stringify({
          part: "A",
          format: "manual.v2",
          ...m2,
          medianTickMs: median(rec2.map((x) => x.tickMs)),
          medianRestoreMs: median(rec2.map((x) => x.restoreMs)),
          lastRollbackBytes: rec2.at(-1).rollbackBytes,
        }));
        console.log(JSON.stringify({
          part: "A",
          format: "manual.v3",
          ...m3,
          medianTickMs: median(rec3.map((x) => x.tickMs)),
          medianRestoreMs: median(rec3.map((x) => x.restoreMs)),
          lastRollbackBytes: rec3.at(-1).rollbackBytes,
        }));
      }
    }

    assertParity("partA-300", snapshotForParity(f2), snapshotForParity(f3));
    const db3 = d.openStore(f3);
    try {
      assert.equal(d.verifyWorldArchive(db3).ok, true);
      const full = d.replayControl(db3, { mode: "full" });
      const stream = d.replayControl(db3, { mode: "streaming" });
      assert.equal(stream.fingerprint, full.fingerprint);
    } finally {
      db3.close();
    }
    console.log(JSON.stringify({ part: "A", parity: "EXACT", humanRuns: ds3.humanRuns }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runPartB() {
  console.log("=== Part B: Long-horizon past the old 4 MiB world-snapshot boundary ===");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "int-partB-"));
  const f2 = path.join(dir, "m2.db");
  const f3 = path.join(dir, "m3.db");
  try {
    const cfg = baseScene();
    d.initStore(f2, cfg, { manualControl: true, historyStorage: "ledger" });
    d.initStore(f3, cfg, { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" });

    // 1. Advance manual.v2 on SQLite to tick 1000 for exact parity comparison, then locate the
    //    exact adjacent 4 MiB runtime-checkpoint crossing (T_cross-1 <= 4 MiB < T_cross) using
    //    the identical deterministic schedule via logos.stepRuntime (avoiding ~15 min of O(T^2)
    //    manual.v2 full-snapshot JSON rewrites on intermediate ticks).
    const ds2 = makeDriverState();
    let m2Snap1000 = null;
    {
      const db = d.openStore(f2);
      try {
        d.stepOfflineBatch(db, 1000, makeBatchDriver(ds2));
      } finally {
        db.close();
      }
      m2Snap1000 = snapshotForParity(f2);
      console.log(JSON.stringify({ part: "B", format: "manual.v2", ...measureStore(f2, false) }));
    }

    const rtProbe = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
    const progProbe = (id, _v, tick) => {
      if (id === "C" && tick === 0) return { source: HOOK_PROPOSE };
      const shared = id !== "C" && tick % 72 < 24;
      const dx = shared ? (id === "A" ? 1 : -1) : 0;
      const dz = shared ? 0 : id === "C" ? 1 : -1;
      return { source: smartLoop(dx, dz, 10) };
    };
    let failInfo = null;
    let lastRtCk = null;
    for (let t = 1; t <= 8000; t++) {
      logos.stepRuntime(rtProbe, progProbe, { compile: compileAccept, preserveIdle: true });
      if (t >= 7340) {
        const ck = logos.saveRuntimeCheckpoint(rtProbe);
        const ckBytes = Buffer.byteLength(ck, "utf8");
        if (ckBytes > MAX_RUNTIME_BYTES) {
          assert.ok(lastRtCk !== null && lastRtCk.bytes <= MAX_RUNTIME_BYTES);
          // Confirm unmodified reader accepts T_cross-1 and rejects T_cross.
          logos.loadRuntimeCheckpoint(lastRtCk.ck);
          let readerErr = "";
          try {
            logos.loadRuntimeCheckpoint(ck);
          } catch (err) {
            readerErr = err.message;
          }
          assert.match(readerErr, /JSON exceeds 4194304 bytes/);
          failInfo = {
            lastAcceptedTick: t - 1,
            lastAcceptedRuntimeBytes: lastRtCk.bytes,
            failTick: t,
            failRuntimeBytes: ckBytes,
            readerError: readerErr,
            method: "exact_in_memory_runtime_checkpoint_probe_matching_world_schedule",
          };
          break;
        }
        lastRtCk = { tick: t, bytes: ckBytes, ck };
      }
    }
    assert.ok(failInfo, "expected 4 MiB runtime crossing before tick 8000");
    console.log(JSON.stringify({ part: "B", unpartitionedCrossing: failInfo }));

    // 2. Run manual.v3 across endpoints using stepOfflineBatch for gaps and 3x real 1-tick DELETE/FULL
    //    commits (1 at exact failTick) through public dispatcher APIs at every endpoint.
    const rawEndpoints = [1000, 4000, failInfo.lastAcceptedTick, failInfo.failTick, 8000, 8500];
    const endpoints = [...new Set(rawEndpoints)].sort((a, b) => a - b);
    const ds3 = makeDriverState();
    let cur = 0;
    const samplesByTick = new Map();

    for (const end of endpoints) {
      const remaining = end - cur;
      const singleCount = end === failInfo.failTick ? 1 : Math.min(3, remaining);
      const gap = remaining - singleCount;
      if (gap > 0) {
        const db = d.openStore(f3);
        try {
          d.stepOfflineBatch(db, gap, makeBatchDriver(ds3));
        } finally {
          db.close();
        }
        cur += gap;
      }
      const win = [];
      for (let i = 0; i < singleCount; i++) {
        win.push(timedSinglePublicTick(f3, ds3));
        cur += 1;
      }
      const m = measureStore(f3, true);
      samplesByTick.set(end, m);
      console.log(JSON.stringify({
        part: "B",
        format: "manual.v3",
        window: gap > 0 ? `batch_${gap}_plus_${singleCount}x1tick` : `${singleCount}x1tick`,
        ...m,
        medianTickMs: median(win.map((x) => x.tickMs)),
        medianRestoreMs: median(win.map((x) => x.restoreMs)),
        lastRollbackBytes: win.at(-1).rollbackBytes,
      }));
      if (end === 1000 && m2Snap1000) {
        assertParity("partB-1000", m2Snap1000, snapshotForParity(f3));
        console.log(JSON.stringify({ part: "B", parityAt1000: "EXACT" }));
      }
      if (end === failInfo.lastAcceptedTick) {
        // Compute exact manual.v2 envelope size at T_cross-1 by substituting unpartitioned runtimeCheckpoint.
        const dbP = d.openStore(f3);
        try {
          const env = JSON.parse(dbP.prepare("SELECT envelope FROM head WHERE id = 1").get().envelope);
          const m3Payload = env.payload;
          const m2Payload = { ...m3Payload, format: d.CONTROL_LEDGER_FORMAT, runtimeCheckpoint: lastRtCk.ck };
          delete m2Payload.liveRuntimeCheckpoint;
          const m2HeadBytesAtCross = Buffer.byteLength(JSON.stringify({ payload: m2Payload, digest: "0".repeat(64) }), "utf8");
          console.log(JSON.stringify({
            part: "B_m2_at_cross",
            tick: end,
            unpartitionedRuntimeBytes: lastRtCk.bytes,
            m2EstimatedHeadBytes: m2HeadBytesAtCross,
            m2HeadFits8MiB: m2HeadBytesAtCross <= MAX_ENVELOPE_BYTES,
            m3HeadBytes: m.headBytes,
            m3LiveRuntimeBytes: m.runtimeBytes,
          }));
        } finally {
          dbP.close();
        }
      }
    }

    // 3. Terminal audit at tick 8500 on manual.v3.
    const tAud = performance.now();
    const db3 = d.openStore(f3);
    try {
      const rec0 = performance.now();
      assert.deepEqual(d.recover(db3).quarantined, []);
      const recoverMs = Math.round(performance.now() - rec0);

      const v0 = performance.now();
      const va = d.verifyWorldArchive(db3);
      assert.equal(va.ok, true);
      const verifyWorldMs = Math.round(performance.now() - v0);

      const rf0 = performance.now();
      const fullRep = d.replayControl(db3, { mode: "full" });
      const fullReplayMs = Math.round(performance.now() - rf0);

      const rs0 = performance.now();
      const streamRep = d.replayControl(db3, { mode: "streaming" });
      const streamReplayMs = Math.round(performance.now() - rs0);
      assert.equal(streamRep.fingerprint, fullRep.fingerprint);

      const lh0 = performance.now();
      const hist = d.listNativeHistory(db3);
      const listHistoryMs = Math.round(performance.now() - lh0);

      const lm0 = performance.now();
      const mocks = d.listMockAcceptances(db3);
      const listMocksMs = Math.round(performance.now() - lm0);

      console.log(JSON.stringify({
        part: "B_audit",
        tick: fullRep.state.tick,
        fingerprint: fullRep.fingerprint,
        humanRuns: ds3.humanRuns,
        nativeTurns: hist.length,
        mockRows: mocks.length,
        counts: va.counts,
        logicalArchiveBytes: va.logicalArchiveBytes,
        recoverMs,
        verifyWorldMs,
        fullReplayMs,
        streamReplayMs,
        listHistoryMs,
        listMocksMs,
        totalAuditMs: Math.round(performance.now() - tAud),
      }));
    } finally {
      db3.close();
    }

    // 4. Growth breakdown and remaining 8 MiB ceiling projection (from ticks 1000..8500).
    const s1 = samplesByTick.get(1000);
    const s2 = samplesByTick.get(8500);
    const dt = s2.tick - s1.tick;
    const slope = (key) => +((s2[key] - s1[key]) / dt).toFixed(2);
    const headSlope = slope("headBytes");
    const fixedEnvelopeOverhead = s2.headBytes - (s2.holdsBytes + s2.settledLogBytes);
    const projectedHead8MiB = Math.round(
      s2.tick + (MAX_ENVELOPE_BYTES - s2.headBytes) / headSlope
    );
    console.log(JSON.stringify({
      part: "B_growth",
      dt,
      bytesPerTick: {
        head: headSlope,
        liveRuntime: slope("runtimeBytes"),
        holds: slope("holdsBytes"),
        settledLog: slope("settledLogBytes"),
        quarantine: slope("quarantineBytes"),
        nativeHistory: slope("nativeHistoryBytes"),
        mockServiceStored: slope("mockServiceStoredBytes"),
        worldArchiveData: slope("worldArchiveDataBytes"),
        worldArchiveDigests: slope("worldArchiveDigestBytes"),
        worldArchiveTotal: slope("worldArchiveTotalBytes"),
        db: slope("dbBytes"),
      },
      fixedEnvelopeOverheadAt8500: fixedEnvelopeOverhead,
      remainingTo8MiBAt8500: MAX_ENVELOPE_BYTES - s2.headBytes,
      projectedTickTo8MiBHeadCap: projectedHead8MiB,
      maxRuntimeBytes: MAX_RUNTIME_BYTES,
      maxEnvelopeBytes: MAX_ENVELOPE_BYTES,
    }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runWideCase(storageOpts, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `int-wide-${label}-`));
  const file = path.join(dir, "wide.db");
  const cfg = wideScene(90);
  d.initStore(file, cfg, storageOpts);
  let db = d.openStore(file);
  try {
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
    const r0 = performance.now();
    db = d.openStore(file);
    assert.deepEqual(d.recover(db).quarantined, []);
    const { runtime } = d.inspectStore(db);
    const hist = d.listNativeHistory(db);
    const mocks = d.listMockAcceptances(db);
    const rep = d.replayControl(db, { mode: "full" });
    const recoverMs = Math.round(performance.now() - r0);
    if (storageOpts.worldStorage === "partitioned") {
      assert.equal(world.fingerprint(rep.state), world.fingerprint(runtime.state));
      assert.equal(d.verifyWorldArchive(db).ok, true);
      assert.equal(d.replayControl(db, { mode: "streaming" }).fingerprint, rep.fingerprint);
    } else {
      assert.deepEqual(rep.state, runtime.state);
    }
    const m = measureStore(file, storageOpts.worldStorage === "partitioned");
    console.log(JSON.stringify({ part: "C_wide90", format: label, humanRuns, recoverMs, ...m }));
    return {
      history: hist.map((turn) => ({ actor: turn.key.actorId, epoch: turn.key.epoch, messages: turn.messages })),
      reqDigests: mocks.map((r) => world.sha256Hex(world.canonicalJson(r.request))),
      worldCheckpoint: world.canonicalJson(world.saveCheckpoint(rep.state)),
      settlements: rep.settlements.map((s) => ({ actor: s.actor, tick: s.tick, source: s.source, result: s.result })),
    };
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runPartC() {
  console.log("=== Part C: Wide-view radius=90 stress (manual.v2 vs manual.v3) ===");
  const w2 = runWideCase({ manualControl: true, historyStorage: "ledger" }, "manual.v2");
  const w3 = runWideCase({ manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" }, "manual.v3");
  assert.deepEqual(w3.history, w2.history);
  assert.deepEqual(w3.reqDigests, w2.reqDigests);
  assert.deepEqual(w3.settlements, w2.settlements);
  assert.equal(w3.worldCheckpoint, w2.worldCheckpoint);
  console.log(JSON.stringify({ part: "C", parity: "EXACT" }));
}

console.log(JSON.stringify({ node: process.version, sqlite: process.versions.sqlite, maxRuntimeBytes: MAX_RUNTIME_BYTES, maxEnvelopeBytes: MAX_ENVELOPE_BYTES }));
runPartA();
runPartB();
runPartC();
console.log("INTEGRATED_PERSISTENCE_COMPARE_PASSED");
