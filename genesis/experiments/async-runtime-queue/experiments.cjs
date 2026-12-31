// Reproducible high-leverage experiment suite & minimal adversarial counterexamples
// for genesis/experiments/async-runtime-queue (schema v2, post Astra independent audit of c0177507).
// All runs use offline mock workers & frozen samples (isRealModel: false).
// ZERO paid model calls, ZERO network requests, ZERO credentials.
//
// Provenance (per AGENTS.md):
// - Executes against unmodified creature-bootstrap-repair/sim.cjs and
//   creature-logos-integration-audit/adapter.cjs via queue.cjs and checkpoint.cjs.
// - Original offline experiment & counterexample suite; zero external dependencies.
"use strict";

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const adapter = require("../creature-logos-integration-audit/adapter.cjs");
const {
  completeWorldDigest,
  completeRuntimeDigest,
  serializeCheckpoint,
  restoreCheckpoint,
  sha256Hex,
  canonicalJson,
} = require("./checkpoint.cjs");
const {
  createRuntime,
  processReceipt,
  reconcileUnknownJob,
  enterSleep,
  wakeCreature,
  revokeGrant,
  runDeterministic,
  runWallClockAsync,
  verifyRuntimeInvariants,
} = require("./queue.cjs");
const {
  FIXTURE_META,
  FORAGER_PY,
  CENTRAL_CONTENDER_PY,
  BROKEN_SYNTAX_PY,
  ALIASING_TEST_PY,
  exp4RepairScenario,
  centralContentionScenario,
  permissionContentionScenario,
  starvationRaceScenario,
  createScriptedMockWorker,
  createWallClockMockWorker,
} = require("./frozen_samples.cjs");

function countPeerActionsWhileDelayed(tickLog, delayedActorId, peerIds) {
  let delayedTicks = 0;
  let peerActions = 0;
  for (const row of tickLog) {
    const delayedAction = row.actors[delayedActorId];
    if (delayedAction && delayedAction.mode === "wait_awaiting_wake") {
      delayedTicks += 1;
      for (const pid of peerIds) {
        const pa = row.actors[pid];
        if (pa && (pa.mode === "vm_intent" || pa.mode === "queued_intent")) {
          peerActions += 1;
        }
      }
    }
  }
  return { delayedTicks, peerActions };
}

function digestPeerSubset(world, peerIds) {
  const subset = [...peerIds]
    .sort()
    .map((id) => {
      const b = world.bodies.get(id);
      return {
        id: b.id,
        x: b.x,
        z: b.z,
        alive: b.alive,
        E: Math.round(b.E * 1e6) / 1e6,
        S: Math.round(b.S * 1e6) / 1e6,
        held: repairSim.inventoryOf(world, id).map((it) => it.type).sort(),
      };
    });
  return sha256Hex(canonicalJson(subset));
}

function runExp0ZeroLatencyParity() {
  const cfg = exp4RepairScenario();
  const adapted = adapter.runAdapted(
    cfg,
    () => ({ source: FORAGER_PY, lang: "py" }),
    { totalTicks: 20, maxTicksPerWake: 20, fuel: 512 }
  );
  const worker = createScriptedMockWorker(() => ({
    delayTicks: 0,
    receiptOverrides: { source: FORAGER_PY, lang: "py" },
  }));
  const rt = createRuntime(cfg, {
    worker,
    timeoutTicks: 6,
    maxTicksPerWake: 20,
    fuel: 512,
  });
  runDeterministic(rt, { ticks: 20 });
  const rtFp = repairSim.fingerprint(rt.world);
  const adaptedDigest = completeWorldDigest(adapted.state);
  const rtDigest = completeWorldDigest(rt.world);

  const baseCfg = {
    map: ["ggggg", "ggggg", "ggggg"],
    visibility: 2,
    bodies: [{ id: "A", x: 1, z: 1, S: 80, E: 50 }],
  };
  const wStick = repairSim.createWorld({
    ...baseCfg,
    items: [{ id: "i1", type: "stick", holder: "A" }],
  });
  const wBerry = repairSim.createWorld({
    ...baseCfg,
    items: [{ id: "i1", type: "berry", holder: "A" }],
  });
  const simFpCollides = repairSim.fingerprint(wStick) === repairSim.fingerprint(wBerry);
  const shaDistinguishes = completeWorldDigest(wStick) !== completeWorldDigest(wBerry);

  return {
    name: "exp0_zero_latency_parity",
    ...FIXTURE_META,
    adaptedFingerprint: adapted.fp,
    runtimeFingerprint: rtFp,
    fingerprintMatch: rtFp === adapted.fp,
    completeDigestMatch: rtDigest === adaptedDigest,
    simFingerprintHeldTypeBlindSpotConfirmed: simFpCollides,
    completeDigestClosesBlindSpot: shaDistinguishes,
    alive: [...rt.world.bodies.values()].filter((b) => b.alive).length,
    berriesHarvested: rt.world.stats.berriesHarvested,
    berriesConsumed: rt.world.stats.berriesConsumed,
    invariantsOk: verifyRuntimeInvariants(rt),
  };
}

function runExp1DelayedWakeMatrix() {
  const delays = [0, 2, 4, 6];
  const scenarios = [
    {
      label: "exp4_repair",
      factory: () => exp4RepairScenario(),
      source: FORAGER_PY,
      delayedActor: "A",
      peers: ["B", "C"],
      ticks: 20,
    },
    {
      label: "central_contention",
      factory: () => centralContentionScenario(),
      source: CENTRAL_CONTENDER_PY,
      delayedActor: "N",
      peers: ["W", "E"],
      ticks: 13,
    },
  ];
  const rows = [];
  for (const s of scenarios) {
    for (const delayTicks of delays) {
      const cfg = s.factory();
      const worker = createScriptedMockWorker((req) => ({
        delayTicks: req.actorId === s.delayedActor ? delayTicks : 0,
        receiptOverrides: { source: s.source, lang: "py" },
      }));
      const rt = createRuntime(cfg, {
        worker,
        timeoutTicks: 8,
        maxTicksPerWake: s.ticks,
        fuel: 512,
      });
      runDeterministic(rt, { ticks: s.ticks });
      const { delayedTicks, peerActions } = countPeerActionsWhileDelayed(
        rt.tickLog,
        s.delayedActor,
        s.peers
      );
      rows.push({
        scenario: s.label,
        delayedActor: s.delayedActor,
        delayTicks,
        ticksRun: rt.world.tick,
        ticksAdvancedWhileDelayed: delayedTicks,
        peerActionsWhileDelayed: peerActions,
        aliveCount: [...rt.world.bodies.values()].filter((b) => b.alive).length,
        berriesHarvested: rt.world.stats.berriesHarvested,
        berriesConsumed: rt.world.stats.berriesConsumed,
        harvestConflicts: rt.world.stats.harvestConflicts,
        simFingerprint: repairSim.fingerprint(rt.world),
        completeWorldDigest: completeWorldDigest(rt.world),
        invariantsOk: verifyRuntimeInvariants(rt),
      });
    }
  }
  return { name: "exp1_delayed_wake_matrix", ...FIXTURE_META, rows };
}

async function runExp2WallClockAsync() {
  const cfg = exp4RepairScenario();
  const worker = createWallClockMockWorker({ A: 95, B: 0, C: 0 }, () => ({
    source: FORAGER_PY,
    lang: "py",
  }));
  const rt = createRuntime(cfg, {
    worker,
    dispatchMode: "deferred",
    timeoutTicks: 20,
    maxTicksPerWake: 10,
    fuel: 512,
  });
  try {
    await runWallClockAsync(rt, { ticks: 10, tickIntervalMs: 20 });
  } finally {
    worker.dispose();
  }

  const aDispatch = rt.auditLog.find((e) => e.kind === "job_dispatched" && e.actorId === "A");
  const aApplied = rt.auditLog.find((e) => e.kind === "receipt_applied" && e.actorId === "A");
  const aWorkerEvt = worker.events.find((e) => e.actorId === "A");
  const { delayedTicks, peerActions } = countPeerActionsWhileDelayed(rt.tickLog, "A", ["B", "C"]);
  const bActionsWhileAPending = rt.tickLog.filter(
    (r) =>
      r.actors.A?.mode === "wait_awaiting_wake" &&
      (r.actors.B?.mode === "vm_intent" || r.actors.B?.mode === "queued_intent")
  ).length;
  const cActionsWhileAPending = rt.tickLog.filter(
    (r) =>
      r.actors.A?.mode === "wait_awaiting_wake" &&
      (r.actors.C?.mode === "vm_intent" || r.actors.C?.mode === "queued_intent")
  ).length;
  const aActionsAfterReceipt = rt.tickLog.filter(
    (r) =>
      aApplied &&
      r.tick >= aApplied.tick &&
      (r.actors.A?.mode === "vm_intent" || r.actors.A?.mode === "queued_intent")
  ).length;
  const maxSyncSubmitsInTick = Math.max(...rt.tickLog.map((r) => r.syncSubmitsInTick));

  return {
    name: "exp2_wall_clock_async",
    ...FIXTURE_META,
    dispatchMode: "deferred",
    deferredZeroSyncSubmits: maxSyncSubmitsInTick === 0,
    tickIntervalMs: 20,
    actorADelayMs: 95,
    totalTicks: rt.world.tick,
    aDispatchedAtTick: aDispatch?.tick ?? null,
    aReceiptAppliedAtTick: aApplied?.tick ?? null,
    aWorkerElapsedMs: aWorkerEvt ? aWorkerEvt.resolvedAtMs - aWorkerEvt.submittedAtMs : null,
    ticksAdvancedWhileAPending: delayedTicks,
    bActionsWhileAPending,
    cActionsWhileAPending,
    peerActionsWhileAPending: peerActions,
    aActionsAfterReceipt,
    pendingTimersAfterDispose: worker.pendingCount(),
    invariantsOk: verifyRuntimeInvariants(rt),
  };
}

function runExp3CompactSleepIsolation() {
  const variants = [
    { key: "delay_1", directive: { delayTicks: 1 } },
    { key: "delay_3", directive: { delayTicks: 3 } },
    { key: "missing_timeout", directive: { drop: true } },
    {
      key: "malformed",
      directive: { delayTicks: 1, receiptOverrides: { valid: false, memorySummary: "" } },
    },
  ];
  const results = [];
  for (const v of variants) {
    const cfg = exp4RepairScenario();
    const worker = createScriptedMockWorker((req) => {
      if (req.kind === "compact") return v.directive;
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    });
    const rt = createRuntime(cfg, {
      worker,
      timeoutTicks: 8,
      compactTimeoutTicks: 4,
      maxTicksPerWake: 12,
      fuel: 512,
    });
    runDeterministic(rt, {
      ticks: 12,
      hooks: {
        onTickStart: (state, tick) => {
          if (tick === 1) enterSleep(state, "A", "frozen_sleep_boundary");
        },
        shouldCompact: (_state, slot) => slot.id === "A" && slot.compactStatus === "none",
      },
    });
    const slotA = rt.creatures.get("A");
    results.push({
      variant: v.key,
      ticksRun: rt.world.tick,
      aMode: slotA.mode,
      aCompactStatus: slotA.compactStatus,
      aMemoryVersion: slotA.memoryVersion,
      aCompactsDispatched: slotA.stats.compactsDispatched,
      aWaitsWhileAsync: slotA.stats.waitsWhileAsync,
      bcDigest: digestPeerSubset(rt.world, ["B", "C"]),
      berriesHarvested: rt.world.stats.berriesHarvested,
      invariantsOk: verifyRuntimeInvariants(rt),
    });
  }

  const cfgInt = exp4RepairScenario();
  const workerInt = createScriptedMockWorker((req) => {
    if (req.kind === "compact") return { delayTicks: 3 };
    return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
  });
  const rtInt = createRuntime(cfgInt, {
    worker: workerInt,
    timeoutTicks: 8,
    compactTimeoutTicks: 6,
    maxTicksPerWake: 12,
    fuel: 512,
  });
  runDeterministic(rtInt, {
    ticks: 8,
    hooks: {
      onTickStart: (state, tick) => {
        if (tick === 1) enterSleep(state, "A", "frozen_sleep_boundary");
        if (tick === 3) wakeCreature(state, "A", "external_stimulus_signal", { cancelCompact: false });
      },
      shouldCompact: (_state, slot) => slot.id === "A" && slot.compactStatus === "none",
    },
  });
  const slotInt = rtInt.creatures.get("A");

  const uniqueBcDigests = new Set(results.map((r) => r.bcDigest));
  return {
    name: "exp3_compact_sleep_isolation",
    ...FIXTURE_META,
    variants: results,
    bcDigestIdenticalAcrossAllVariants: uniqueBcDigests.size === 1,
    interruptSubcheck: {
      aModeAfter: slotInt.mode,
      aCompactStatus: slotInt.compactStatus,
      aMemoryVersion: slotInt.memoryVersion,
      aCompactsDispatched: slotInt.stats.compactsDispatched,
      invariantsOk: verifyRuntimeInvariants(rtInt),
    },
  };
}

function runExp4SettlementReverification() {
  const rtGrant = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    worker: createScriptedMockWorker((req) => {
      if (req.actorId === "A" && req.dispatchTick === 0) {
        return { delayTicks: 1, receiptOverrides: { intent: { op: "harvest", dir: "east" } } };
      }
      return { delayTicks: 0, receiptOverrides: { intent: { op: "wait" } } };
    }),
  });
  const eBeforeGrant = rtGrant.world.bodies.get("A").E;
  runDeterministic(rtGrant, {
    ticks: 2,
    hooks: {
      onTickStart: (state, tick) => {
        if (tick === 1) revokeGrant(state, "A", "harvest");
      },
    },
  });
  const resGrant = rtGrant.world.bodies.get("A").lastResult;
  const eAfterGrant = rtGrant.world.bodies.get("A").E;

  const rtDepleted = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    worker: createScriptedMockWorker((req) => {
      if (req.actorId === "A" && req.dispatchTick === 0) {
        return { delayTicks: 1, receiptOverrides: { intent: { op: "harvest", dir: "east" } } };
      }
      if (req.actorId === "B" && req.dispatchTick === 0) {
        return { delayTicks: 0, receiptOverrides: { intent: { op: "harvest", dir: "west" } } };
      }
      return { delayTicks: 0, receiptOverrides: { intent: { op: "wait" } } };
    }),
  });
  runDeterministic(rtDepleted, { ticks: 2 });
  const resDepletedA = rtDepleted.world.bodies.get("A").lastResult;

  const rtSnatch = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    worker: createScriptedMockWorker((req) => {
      if (req.actorId === "A" && req.dispatchTick === 0) {
        const it = req.payload.view.nearby.find((o) => o.kind === "berry");
        return { delayTicks: 1, receiptOverrides: { intent: { op: "pickup", itemRef: it.ref } } };
      }
      if (req.actorId === "C" && req.dispatchTick === 0) {
        const it = req.payload.view.nearby.find((o) => o.kind === "berry");
        return { delayTicks: 0, receiptOverrides: { intent: { op: "pickup", itemRef: it.ref } } };
      }
      return { delayTicks: 0, receiptOverrides: { intent: { op: "wait" } } };
    }),
  });
  runDeterministic(rtSnatch, { ticks: 2 });
  const resSnatchA = rtSnatch.world.bodies.get("A").lastResult;

  const rtContend = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    worker: createScriptedMockWorker((req) => {
      if (req.actorId === "A" && req.dispatchTick === 0) {
        return { delayTicks: 1, receiptOverrides: { intent: { op: "harvest", dir: "east" } } };
      }
      if (req.actorId === "B" && req.dispatchTick === 1) {
        return { delayTicks: 0, receiptOverrides: { intent: { op: "harvest", dir: "west" } } };
      }
      return { delayTicks: 0, receiptOverrides: { intent: { op: "wait" } } };
    }),
  });
  runDeterministic(rtContend, { ticks: 2 });
  const rA = rtContend.world.bodies.get("A").lastResult;
  const rB = rtContend.world.bodies.get("B").lastResult;
  const winners = [rA, rB].filter((r) => r?.ok).length;
  const losers = [rA, rB].filter((r) => r && !r.ok && r.reason === "depleted").length;

  return {
    name: "exp4_settlement_reverification",
    ...FIXTURE_META,
    grantRevokedMidFlight: {
      reason: resGrant?.reason,
      energySpent: Math.round((eBeforeGrant - eAfterGrant) * 1e6) / 1e6,
      ok: resGrant?.ok === false && resGrant?.reason === "unauthorized" && eBeforeGrant === eAfterGrant,
    },
    bushDepletedMidFlight: {
      reason: resDepletedA?.reason,
      ok: resDepletedA?.ok === false && resDepletedA?.reason === "depleted",
    },
    groundItemSnatchedMidFlight: {
      reason: resSnatchA?.reason,
      ok: resSnatchA?.ok === false && resSnatchA?.reason === "unavailable",
    },
    liveContentionOnArrival: {
      winners,
      losers,
      berriesHarvested: rtContend.world.stats.berriesHarvested,
      ok: winners === 1 && losers === 1 && rtContend.world.stats.berriesHarvested === 1,
    },
  };
}

function runCE1Stale() {
  const rtEpochDirect = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker(() => ({ drop: true })),
    timeoutTicks: 6,
  });
  runDeterministic(rtEpochDirect, { ticks: 1 });
  const activeJob = [...rtEpochDirect.queue.jobs.values()].find((j) => j.actorId === "A");
  const epochReject = processReceipt(rtEpochDirect, {
    receiptId: "rcpt-wrong-epoch",
    incarnationId: activeJob.incarnationId,
    runGeneration: activeJob.runGeneration,
    jobId: activeJob.jobId,
    idempotencyKey: activeJob.idempotencyKey,
    actorId: "A",
    epoch: activeJob.epoch + 99,
    ok: true,
    lang: "py",
    source: FORAGER_PY,
  });
  const missingIdReject = processReceipt(rtEpochDirect, {
    receiptId: "rcpt-no-incarnation",
    jobId: activeJob.jobId,
    actorId: "A",
    epoch: activeJob.epoch,
    ok: true,
    lang: "py",
    source: FORAGER_PY,
  });

  const rtLag = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((req) => ({
      delayTicks: req.actorId === "A" && req.dispatchTick === 0 ? 2 : 0,
      receiptOverrides: { source: FORAGER_PY, lang: "py" },
    })),
    timeoutTicks: 6,
    stalePolicy: { maxTickLag: 1 },
  });
  runDeterministic(rtLag, { ticks: 4 });
  const lagRejected = rtLag.creatures.get("A").stats.receiptsRejected.stale_snapshot_lag || 0;

  const rtDead = createRuntime(starvationRaceScenario(), {
    worker: createScriptedMockWorker((req) => ({
      delayTicks: req.actorId === "A" ? 3 : 0,
      receiptOverrides: { source: FORAGER_PY, lang: "py" },
    })),
    timeoutTicks: 6,
  });
  runDeterministic(rtDead, { ticks: 4 });
  const deadRejected = rtDead.creatures.get("A").stats.receiptsRejected.stale_dead || 0;
  const deadJobStatus = [...rtDead.queue.jobs.values()].find((j) => j.actorId === "A")?.status;

  return {
    id: "CE-1_stale",
    staleEpochRejected: epochReject.reason === "stale_epoch",
    missingIdentityRejected: missingIdReject.reason === "missing_identity",
    staleSnapshotLagRejected: lagRejected >= 1,
    staleDeadRejected: deadRejected >= 1 && deadJobStatus === "cancelled_dead",
    ok:
      epochReject.reason === "stale_epoch" &&
      missingIdReject.reason === "missing_identity" &&
      lagRejected >= 1 &&
      deadRejected >= 1 &&
      deadJobStatus === "cancelled_dead",
  };
}

function runCE2Late() {
  const rt = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((req) => {
      if (req.actorId === "A" && req.dispatchTick === 0) {
        return { delayTicks: 3, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
      }
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    }),
    timeoutTicks: 2,
    retryBackoffTicks: 1,
  });
  runDeterministic(rt, { ticks: 5 });
  const job0 = [...rt.queue.jobs.values()].find((j) => j.actorId === "A" && j.dispatchTick === 0);
  const lateCount = rt.creatures.get("A").stats.receiptsRejected.late_expired || 0;
  return {
    id: "CE-2_late",
    initialJobStatus: job0?.status,
    quarantinedAfterTimeout: rt.creatures.get("A").unresolvedWake !== null,
    lateExpiredRejections: lateCount,
    peersAlive: rt.world.bodies.get("B").alive && rt.world.bodies.get("C").alive,
    ok:
      job0?.status === "expired_unknown" &&
      rt.creatures.get("A").unresolvedWake !== null &&
      lateCount >= 1 &&
      rt.world.bodies.get("B").alive,
  };
}

function runCE3FailedMissing() {
  const rtErr = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((req) => {
      if (req.actorId === "A" && req.epoch === 1) {
        return { delayTicks: 1, receiptOverrides: { ok: false, error: "mock_503" } };
      }
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    }),
    timeoutTicks: 6,
    retryBackoffTicks: 1,
  });
  runDeterministic(rtErr, { ticks: 6 });

  const rtComp = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((req) => {
      if (req.actorId === "A" && req.epoch === 1) {
        return { delayTicks: 0, receiptOverrides: { source: BROKEN_SYNTAX_PY, lang: "py" } };
      }
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    }),
    timeoutTicks: 6,
    retryBackoffTicks: 1,
  });
  runDeterministic(rtComp, { ticks: 6 });

  const rtCompact = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((req) => {
      if (req.kind === "compact") {
        return { delayTicks: 0, receiptOverrides: { valid: true, memorySummary: "   " } };
      }
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    }),
    compactTimeoutTicks: 4,
  });
  runDeterministic(rtCompact, {
    ticks: 4,
    hooks: {
      onTickStart: (state, tick) => {
        if (tick === 0) enterSleep(state, "A", "test");
      },
    },
  });

  // Unknown-outcome timeout: MUST NOT auto-resend until explicit reconcileUnknownJob().
  const rtDrop = createRuntime(exp4RepairScenario(), {
    wakeKind: "wake_intent",
    worker: createScriptedMockWorker((req) => {
      if (req.actorId === "A" && req.epoch === 1) return { drop: true };
      return { delayTicks: 0, receiptOverrides: { intent: { op: "wait" } } };
    }),
    timeoutTicks: 2,
    autoRetryOnUnknown: false,
  });
  runDeterministic(rtDrop, { ticks: 6 });
  const dispatchedBeforeReconcile = rtDrop.creatures.get("A").stats.wakesDispatched;
  const quarantinedBefore = rtDrop.creatures.get("A").unresolvedWake !== null;
  const rec = reconcileUnknownJob(rtDrop, "A", "wake", { outcome: "confirmed_absent" });
  runDeterministic(rtDrop, { ticks: 2 });
  const aDrop = rtDrop.creatures.get("A").stats;

  const aErr = rtErr.creatures.get("A").stats;
  const aComp = rtComp.creatures.get("A").stats;
  const aCmp = rtCompact.creatures.get("A");
  return {
    id: "CE-3_failed_missing",
    transportErrorRecovered: aErr.wakesFailed === 1 && aErr.wakesAccepted >= 1,
    compileErrorRecovered: aComp.wakesFailed === 1 && aComp.wakesAccepted >= 1,
    malformedCompactPreservedMemory:
      aCmp.compactStatus === "failed" && aCmp.memoryVersion === 0 && aCmp.memorySummary === "",
    silentDropNoAutoResend: dispatchedBeforeReconcile === 1 && quarantinedBefore,
    reconciledAndRecovered:
      rec.ok === true &&
      aDrop.wakesDispatched >= 2 &&
      aDrop.wakesAccepted >= 1 &&
      rtDrop.world.bodies.get("B").alive &&
      rtDrop.world.bodies.get("C").alive,
    ok:
      aErr.wakesFailed === 1 &&
      aErr.wakesAccepted >= 1 &&
      aComp.wakesFailed === 1 &&
      aComp.wakesAccepted >= 1 &&
      aCmp.compactStatus === "failed" &&
      aCmp.memoryVersion === 0 &&
      dispatchedBeforeReconcile === 1 &&
      quarantinedBefore &&
      rec.ok === true &&
      aDrop.wakesDispatched >= 2 &&
      aDrop.wakesAccepted >= 1,
  };
}

function runCE4Duplicate() {
  const rt = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((req) => {
      if (req.kind === "compact" && req.actorId === "A") {
        return {
          delayTicks: 0,
          receiptOverrides: { receiptId: "dup-compact-1" },
          duplicateAtTick: req.dispatchTick + 1,
        };
      }
      if (req.actorId === "B" && req.dispatchTick === 0) {
        return {
          delayTicks: 0,
          receiptOverrides: { receiptId: "dup-wake-1", source: FORAGER_PY, lang: "py" },
          duplicateAtTick: 1,
        };
      }
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    }),
    compactTimeoutTicks: 6,
    timeoutTicks: 6,
  });
  runDeterministic(rt, {
    ticks: 4,
    hooks: {
      onTickStart: (state, tick) => {
        if (tick === 0) enterSleep(state, "A", "test");
      },
    },
  });

  const appliedWakeJob = [...rt.queue.jobs.values()].find(
    (j) => j.actorId === "B" && j.status === "applied"
  );
  const appliedCompactJob = [...rt.queue.jobs.values()].find(
    (j) => j.actorId === "A" && j.kind === "compact" && j.status === "applied"
  );
  const wakeTermRes = processReceipt(rt, {
    receiptId: "new-id-terminal-wake",
    incarnationId: appliedWakeJob.incarnationId,
    runGeneration: appliedWakeJob.runGeneration,
    jobId: appliedWakeJob.jobId,
    idempotencyKey: appliedWakeJob.idempotencyKey,
    actorId: "B",
    epoch: appliedWakeJob.epoch,
    ok: true,
    lang: "py",
    source: FORAGER_PY,
  });
  const cmpTermRes = processReceipt(rt, {
    receiptId: "new-id-terminal-compact",
    incarnationId: appliedCompactJob.incarnationId,
    runGeneration: appliedCompactJob.runGeneration,
    jobId: appliedCompactJob.jobId,
    idempotencyKey: appliedCompactJob.idempotencyKey,
    actorId: "A",
    epoch: appliedCompactJob.epoch,
    valid: true,
    memorySummary: "should-not-overwrite",
  });

  const rejA = rt.creatures.get("A").stats.receiptsRejected;
  const rejB = rt.creatures.get("B").stats.receiptsRejected;
  return {
    id: "CE-4_duplicate",
    compactDupRejected: rejA.duplicate === 1 && cmpTermRes.reason === "duplicate_job_terminal",
    compactMemoryVersion: rt.creatures.get("A").memoryVersion,
    wakeDupRejected: rejB.duplicate === 1 && wakeTermRes.reason === "duplicate_job_terminal",
    wakeAcceptedCountB: rt.creatures.get("B").stats.wakesAccepted,
    ok:
      rejA.duplicate === 1 &&
      rejB.duplicate === 1 &&
      wakeTermRes.reason === "duplicate_job_terminal" &&
      cmpTermRes.reason === "duplicate_job_terminal" &&
      rt.creatures.get("A").memoryVersion === 1 &&
      rt.creatures.get("B").stats.wakesAccepted === 1,
  };
}

function runCE5StopResume({ includeSubprocessTest = true } = {}) {
  // 5a: Astra P0-1 exact repro — restoring the SAME snapshot twice must produce distinct identities
  // and reject Run #1's harvest east receipt inside Run #2.
  const baseRt = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    timeoutTicks: 8,
    worker: createScriptedMockWorker((req) =>
      req.actorId === "A"
        ? { drop: true }
        : { delayTicks: 0, receiptOverrides: { intent: { op: "wait" } } }
    ),
  });
  runDeterministic(baseRt, { ticks: 1 });
  const baseCkpt = JSON.parse(JSON.stringify(serializeCheckpoint(baseRt)));

  let run1Receipt = null;
  const w1 = createScriptedMockWorker((req) => {
    if (req.actorId === "A") {
      run1Receipt = {
        receiptId: `rcpt-${req.jobId}-1`,
        incarnationId: req.incarnationId,
        runGeneration: req.runGeneration,
        jobId: req.jobId,
        idempotencyKey: req.idempotencyKey,
        actorId: "A",
        epoch: req.epoch,
        ok: true,
        intent: { op: "harvest", dir: "east" },
      };
    }
    return { drop: true };
  });
  const rt1 = restoreCheckpoint(baseCkpt, {
    recoveryPolicy: "fail_inflight_and_requeue",
    confirmUnresolvedCancelled: true,
    worker: w1,
  });
  runDeterministic(rt1, { ticks: 1 });
  const job1 = w1.submittedJobs.find((j) => j.actorId === "A");

  let run2WaitReceipt = null;
  const w2 = createScriptedMockWorker((req) => {
    if (req.actorId === "A") {
      run2WaitReceipt = {
        receiptId: `rcpt-${req.jobId}-1`,
        incarnationId: req.incarnationId,
        runGeneration: req.runGeneration,
        jobId: req.jobId,
        idempotencyKey: req.idempotencyKey,
        actorId: "A",
        epoch: req.epoch,
        ok: true,
        intent: { op: "wait" },
      };
    }
    return { drop: true };
  });
  const rt2 = restoreCheckpoint(baseCkpt, {
    recoveryPolicy: "fail_inflight_and_requeue",
    confirmUnresolvedCancelled: true,
    worker: w2,
  });
  runDeterministic(rt2, { ticks: 1 });
  const job2 = w2.submittedJobs.find((j) => j.actorId === "A");

  const crossRunHarvestRes = processReceipt(rt2, run1Receipt);
  const run2OwnWaitRes = processReceipt(rt2, run2WaitReceipt);
  runDeterministic(rt2, { ticks: 1 });
  const p0RepeatedCrashOk =
    rt1.incarnationId !== rt2.incarnationId &&
    job1.jobId !== job2.jobId &&
    job1.idempotencyKey !== job2.idempotencyKey &&
    crossRunHarvestRes.reason === "stale_incarnation" &&
    run2OwnWaitRes.accepted === true &&
    rt2.world.stats.berriesHarvested === 0;

  // 5b: Astra P0-2 exact repro — naive fresh worker resetting rcpt-1/2/3 counter after recovery
  // must NOT collide with prior jobs, while replaying old job-1 receipt still fails as duplicate.
  let seqBefore = 1;
  let oldJob1Receipt = null;
  const naiveWorker1 = {
    submit(req, deliver) {
      const r = {
        receiptId: `rcpt-${seqBefore++}`,
        incarnationId: req.incarnationId,
        runGeneration: req.runGeneration,
        jobId: req.jobId,
        idempotencyKey: req.idempotencyKey,
        actorId: req.actorId,
        epoch: req.epoch,
        ok: true,
        intent: { op: "wait" },
      };
      if (!oldJob1Receipt) oldJob1Receipt = r;
      deliver(r);
    },
  };
  const rtP2 = createRuntime(exp4RepairScenario(), {
    wakeKind: "wake_intent",
    worker: naiveWorker1,
  });
  runDeterministic(rtP2, { ticks: 1 });
  const ckptP2 = JSON.parse(JSON.stringify(serializeCheckpoint(rtP2)));

  let seqAfter = 1;
  const naiveWorker2 = {
    submit(req, deliver) {
      deliver({
        receiptId: `rcpt-${seqAfter++}`,
        incarnationId: req.incarnationId,
        runGeneration: req.runGeneration,
        jobId: req.jobId,
        idempotencyKey: req.idempotencyKey,
        actorId: req.actorId,
        epoch: req.epoch,
        ok: true,
        intent: { op: "wait" },
      });
    },
  };
  const rtP2After = restoreCheckpoint(ckptP2, {
    recoveryPolicy: "quarantine_unknown",
    worker: naiveWorker2,
  });
  runDeterministic(rtP2After, { ticks: 1 });
  const oldReplayRes = processReceipt(rtP2After, oldJob1Receipt);
  const dupRejectionsAfter = Object.values(
    [...rtP2After.creatures.values()].reduce((acc, c) => {
      acc[c.id] = c.stats.receiptsRejected.duplicate || 0;
      return acc;
    }, {})
  );
  const acceptedAfter = [...rtP2After.creatures.values()].reduce(
    (sum, c) => sum + c.stats.wakesAccepted,
    0
  );
  const p0NaiveWorkerCounterOk =
    acceptedAfter === 6 &&
    oldReplayRes.reason === "duplicate" &&
    dupRejectionsAfter.reduce((a, b) => a + b, 0) === 1;

  // 5c: Default crash recovery quarantines unknown in-flight job without auto-resend until reconciled.
  const workerQ = createScriptedMockWorker((req) => ({
    delayTicks: 0,
    receiptOverrides: { intent: { op: "wait" } },
  }));
  const rtQ = restoreCheckpoint(baseCkpt, {
    recoveryPolicy: "quarantine_unknown",
    worker: workerQ,
  });
  const orphanJob = [...rtQ.queue.jobs.values()].find((j) => j.actorId === "A");
  runDeterministic(rtQ, { ticks: 4 });
  const aDispatchedWhileQuarantined = rtQ.creatures.get("A").stats.wakesDispatched;
  const zombieQRes = processReceipt(rtQ, {
    receiptId: "zombie-q",
    incarnationId: baseCkpt.incarnationId,
    runGeneration: 1,
    jobId: orphanJob.jobId,
    idempotencyKey: orphanJob.idempotencyKey,
    actorId: "A",
    epoch: orphanJob.epoch,
    ok: true,
    intent: { op: "harvest", dir: "east" },
  });
  const qRec = reconcileUnknownJob(rtQ, "A", "wake", { outcome: "confirmed_absent" });
  runDeterministic(rtQ, { ticks: 1 });
  const quarantineOk =
    rtQ.runGeneration === 2 &&
    rtQ.incarnationId !== baseCkpt.incarnationId &&
    orphanJob.status === "unknown_outcome_stopped" &&
    aDispatchedWhileQuarantined === 1 &&
    zombieQRes.reason === "stale_incarnation" &&
    qRec.ok === true &&
    rtQ.creatures.get("A").stats.wakesDispatched === 2 &&
    verifyRuntimeInvariants(rtQ);

  // 5d: Real two-OS-process graceful pause/resume parity on quiescent wake_intent boundary
  let gracefulOk = false;
  let gracefulWorldDigestMatch = false;
  let gracefulRuntimeDigestMatch = false;
  if (includeSubprocessTest) {
    const cliPath = path.join(__dirname, "cli.cjs");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "demiurge-async-rt-"));
    const ckptPath = path.join(tmpDir, "pause-t1.json");
    try {
      const common = [
        cliPath,
        "run",
        "--scenario",
        "permission",
        "--wake-kind",
        "wake_intent",
        "--delay-a",
        "2",
        "--incarnation-id",
        "fixed-graceful-parity",
      ];
      const fullRes = spawnSync(process.execPath, [...common, "--ticks", "8"], {
        encoding: "utf8",
      });
      const p1Res = spawnSync(
        process.execPath,
        [...common, "--ticks", "8", "--stop-at-tick", "1", "--checkpoint", ckptPath],
        { encoding: "utf8" }
      );
      const p2Res = spawnSync(
        process.execPath,
        [
          cliPath,
          "run",
          "--scenario",
          "permission",
          "--wake-kind",
          "wake_intent",
          "--delay-a",
          "2",
          "--ticks",
          "7",
          "--resume-from",
          ckptPath,
          "--recovery",
          "preserve",
        ],
        { encoding: "utf8" }
      );
      if (fullRes.status !== 0 || p1Res.status !== 0 || p2Res.status !== 0) {
        throw new Error(
          `Subprocess stop/resume failed: full=${fullRes.status} p1=${p1Res.status} p2=${p2Res.status}`
        );
      }
      const fullJson = JSON.parse(fullRes.stdout);
      const p2Json = JSON.parse(p2Res.stdout);
      gracefulWorldDigestMatch = fullJson.worldDigest === p2Json.worldDigest;
      gracefulRuntimeDigestMatch = fullJson.runtimeDigest === p2Json.runtimeDigest;
      gracefulOk = gracefulWorldDigestMatch && gracefulRuntimeDigestMatch;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } else {
    const mk = () =>
      createScriptedMockWorker((req) => ({
        delayTicks: req.actorId === "A" ? 2 : 0,
        receiptOverrides: { intent: { op: "wait" } },
      }));
    const fullRt = createRuntime(permissionContentionScenario(), {
      incarnationId: "fixed-graceful-parity",
      wakeKind: "wake_intent",
      worker: mk(),
      timeoutTicks: 8,
    });
    runDeterministic(fullRt, { ticks: 8 });
    const partRt = createRuntime(permissionContentionScenario(), {
      incarnationId: "fixed-graceful-parity",
      wakeKind: "wake_intent",
      worker: mk(),
      timeoutTicks: 8,
    });
    runDeterministic(partRt, { ticks: 1 });
    const ckpt = JSON.parse(JSON.stringify(serializeCheckpoint(partRt)));
    const resumedRt = restoreCheckpoint(ckpt, {
      recoveryPolicy: "preserve_inflight",
      worker: mk(),
    });
    runDeterministic(resumedRt, { ticks: 7 });
    gracefulWorldDigestMatch =
      completeWorldDigest(fullRt.world) === completeWorldDigest(resumedRt.world);
    gracefulRuntimeDigestMatch =
      completeRuntimeDigest(fullRt) === completeRuntimeDigest(resumedRt);
    gracefulOk = gracefulWorldDigestMatch && gracefulRuntimeDigestMatch;
  }

  return {
    id: "CE-5_stop_resume",
    usedSubprocesses: includeSubprocessTest,
    p0RepeatedCrashOk,
    run1JobId: job1.jobId,
    run2JobId: job2.jobId,
    crossRunHarvestRejectedReason: crossRunHarvestRes.reason,
    run2BerriesHarvested: rt2.world.stats.berriesHarvested,
    p0NaiveWorkerCounterOk,
    acceptedAfterResetCounter: acceptedAfter,
    oldReplayRejectedReason: oldReplayRes.reason,
    quarantineOk,
    zombieRejectedReason: zombieQRes.reason,
    gracefulWorldDigestMatch,
    gracefulRuntimeDigestMatch,
    ok: p0RepeatedCrashOk && p0NaiveWorkerCounterOk && quarantineOk && gracefulOk,
  };
}

function runCE6MidVmAliasingBoundary() {
  const worker = createScriptedMockWorker((req) => ({
    delayTicks: 0,
    receiptOverrides: {
      source: req.actorId === "A" ? ALIASING_TEST_PY : FORAGER_PY,
      lang: "py",
    },
  }));
  const rt = createRuntime(exp4RepairScenario(), { worker, timeoutTicks: 6 });
  runDeterministic(rt, { ticks: 1 });

  let rejectedMidVm = false;
  try {
    serializeCheckpoint(rt);
  } catch (err) {
    rejectedMidVm = /^UNSUPPORTED_MID_VM_CHECKPOINT:/.test(err.message);
  }

  const droppedCkpt = JSON.parse(
    JSON.stringify(serializeCheckpoint(rt, { allowDropLiveVms: true }))
  );
  let preserveRefusedDropped = false;
  try {
    restoreCheckpoint(droppedCkpt, { recoveryPolicy: "preserve_inflight" });
  } catch {
    preserveRefusedDropped = true;
  }

  const recovered = restoreCheckpoint(droppedCkpt, {
    recoveryPolicy: "quarantine_unknown",
    worker: createScriptedMockWorker(() => ({ drop: true })),
  });
  const vmDroppedEvents = recovered.auditLog.filter((e) => e.kind === "vm_dropped_on_stop").length;

  return {
    id: "CE-6_mid_vm_aliasing_boundary",
    rejectedMidVm,
    hasDroppedLiveVms: droppedCkpt.hasDroppedLiveVms,
    droppedLiveVmActors: droppedCkpt.droppedLiveVmActors,
    preserveRefusedDropped,
    vmClearedOnStop: recovered.creatures.get("A").vm === null,
    vmDroppedEvents,
    ok:
      rejectedMidVm &&
      droppedCkpt.hasDroppedLiveVms === true &&
      preserveRefusedDropped &&
      recovered.creatures.get("A").vm === null &&
      vmDroppedEvents === 3,
  };
}

function runCE7WorldDigestConfigSensitivity() {
  const baseCfg = exp4RepairScenario();
  const wBase = repairSim.createWorld(baseCfg);
  const dBase = completeWorldDigest(wBase);

  const wHalfLife = repairSim.createWorld({ ...baseCfg, halfLife: 8 });
  const wSliceCost = repairSim.createWorld({ ...baseCfg, sliceCost: 2 });
  const wNutrition = repairSim.createWorld({ ...baseCfg, berryNutrition: { e: 30, s: 50 } });
  const wConflict = repairSim.createWorld(baseCfg);
  wConflict.conflictCounts.set("bush:bush-1", 1);

  const smallBase = {
    map: ["ggggg", "ggggg", "ggggg"],
    visibility: 2,
    bodies: [{ id: "A", x: 1, z: 1, S: 80, E: 50 }],
  };
  const wStick = repairSim.createWorld({
    ...smallBase,
    items: [{ id: "i1", type: "stick", holder: "A" }],
  });
  const wBerry = repairSim.createWorld({
    ...smallBase,
    items: [{ id: "i1", type: "berry", holder: "A" }],
  });

  const checks = {
    halfLifeSensitive: completeWorldDigest(wHalfLife) !== dBase,
    sliceCostSensitive: completeWorldDigest(wSliceCost) !== dBase,
    berryNutritionSensitive: completeWorldDigest(wNutrition) !== dBase,
    conflictCountsSensitive: completeWorldDigest(wConflict) !== dBase,
    heldItemTypeSensitive:
      repairSim.fingerprint(wStick) === repairSim.fingerprint(wBerry) &&
      completeWorldDigest(wStick) !== completeWorldDigest(wBerry),
  };
  return {
    id: "CE-7_world_digest_config_sensitivity",
    ...checks,
    ok: Object.values(checks).every(Boolean),
  };
}

function runCE8WorkerIsolationAndSyncBoundary() {
  let sawArgCount = -1;
  let requestFrozen = false;
  let payloadFrozen = false;
  let leakedPrivilegedKeys = [];
  let mutationThrew = false;

  const probeWorker = {
    submit(request, deliver) {
      sawArgCount = arguments.length;
      requestFrozen = Object.isFrozen(request);
      payloadFrozen = Object.isFrozen(request.payload);
      const forbidden = ["world", "creatures", "queue", "snapshotGrants", "auditLog"];
      leakedPrivilegedKeys = forbidden.filter((k) => Object.hasOwn(request, k));
      try {
        request.actorId = "hijacked";
      } catch {
        mutationThrew = true;
      }
      if (request.actorId === "A" && request.dispatchTick === 0) {
        throw new Error("simulated_sync_throw");
      }
      if (request.actorId === "B" && request.dispatchTick === 0) {
        const until = performance.now() + 12;
        while (performance.now() < until) {
          // intentional tiny busy-wait to trigger sync-block warning
        }
      }
      deliver({
        receiptId: `probe-${request.jobId}`,
        incarnationId: request.incarnationId,
        runGeneration: request.runGeneration,
        jobId: request.jobId,
        idempotencyKey: request.idempotencyKey,
        actorId: request.actorId,
        epoch: request.epoch,
        ok: true,
        intent: { op: "wait" },
      });
    },
  };

  const rt = createRuntime(exp4RepairScenario(), {
    wakeKind: "wake_intent",
    worker: probeWorker,
    maxSyncSubmitMs: 3,
    retryBackoffTicks: 0,
  });
  runDeterministic(rt, { ticks: 2 });

  const submitErrLogged = rt.auditLog.some(
    (e) => e.kind === "worker_submit_error" && e.actorId === "A"
  );
  const syncWarnLogged = rt.auditLog.some((e) => e.kind === "worker_sync_block_warning");

  return {
    id: "CE-8_worker_isolation_and_sync_boundary",
    argCountStrictlyTwo: sawArgCount === 2,
    requestFrozen,
    payloadFrozen,
    leakedPrivilegedKeys,
    mutationThrew,
    submitErrorContained: submitErrLogged && rt.world.bodies.get("B").alive && rt.world.bodies.get("C").alive,
    syncBlockWarningCount: rt.queue.syncBlockWarnings,
    syncWarnLogged,
    ok:
      sawArgCount === 2 &&
      requestFrozen &&
      payloadFrozen &&
      leakedPrivilegedKeys.length === 0 &&
      mutationThrew &&
      submitErrLogged &&
      syncWarnLogged &&
      rt.queue.syncBlockWarnings >= 1,
  };
}

async function runAllExperiments({ includeSubprocessTest = true } = {}) {
  const exp0 = runExp0ZeroLatencyParity();
  const exp1 = runExp1DelayedWakeMatrix();
  const exp2 = await runExp2WallClockAsync();
  const exp3 = runExp3CompactSleepIsolation();
  const exp4 = runExp4SettlementReverification();
  const exp5 = {
    name: "exp5_adversarial_counterexamples",
    ...FIXTURE_META,
    cases: [
      runCE1Stale(),
      runCE2Late(),
      runCE3FailedMissing(),
      runCE4Duplicate(),
      runCE5StopResume({ includeSubprocessTest }),
      runCE6MidVmAliasingBoundary(),
      runCE7WorldDigestConfigSensitivity(),
      runCE8WorkerIsolationAndSyncBoundary(),
    ],
  };

  return {
    schemaVersion: 2,
    ...FIXTURE_META,
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
    },
    frozenConditions: {
      baseCommit: "f63fd713e8e7454d7b9c19773f81bf3fd04b5253",
      priorAuditedCommit: "c0177507df1eb8a5c2b5be73f40d12be1ab3f5bd",
      worldEngine: "genesis/experiments/creature-bootstrap-repair/sim.cjs",
      adapterLayer: "genesis/experiments/creature-logos-integration-audit/adapter.cjs",
      logosVm: "genesis/experiments/logos-creature-boundary/vm.cjs",
      paidModelRequests: 0,
      credentialsAccessed: false,
    },
    exp0,
    exp1,
    exp2,
    exp3,
    exp4,
    exp5,
    allCounterexamplesPassed: exp5.cases.every((c) => c.ok),
  };
}

module.exports = {
  runExp0ZeroLatencyParity,
  runExp1DelayedWakeMatrix,
  runExp2WallClockAsync,
  runExp3CompactSleepIsolation,
  runExp4SettlementReverification,
  runCE1Stale,
  runCE2Late,
  runCE3FailedMissing,
  runCE4Duplicate,
  runCE5StopResume,
  runCE6MidVmAliasingBoundary,
  runCE7WorldDigestConfigSensitivity,
  runCE8WorkerIsolationAndSyncBoundary,
  runAllExperiments,
};
