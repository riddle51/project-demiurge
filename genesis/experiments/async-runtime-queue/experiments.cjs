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
  createDispatchLedger,
  processReceipt,
  reconcileUnknownJob,
  enterSleep,
  wakeCreature,
  revokeGrant,
  stepRuntimeTick,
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
  // Explicit pre-send refusal (definiteNotSent: true) is proven unstarted and may retry.
  const rtErr = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((req) => {
      if (req.actorId === "A" && req.epoch === 1) {
        return {
          delayTicks: 1,
          receiptOverrides: { ok: false, error: "mock_503", definiteNotSent: true },
        };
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
  });
  runDeterministic(rtDrop, { ticks: 6 });
  const dispatchedBeforeReconcile = rtDrop.creatures.get("A").stats.wakesDispatched;
  const unresolvedDrop = rtDrop.creatures.get("A").unresolvedWake;
  const quarantinedBefore = unresolvedDrop !== null;
  const rec = reconcileUnknownJob(rtDrop, "A", "wake", {
    outcome: "confirmed_absent",
    jobId: unresolvedDrop.jobId,
    idempotencyKey: unresolvedDrop.idempotencyKey,
  });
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
    job1.idempotencyKey === job2.idempotencyKey &&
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
  const qRec = reconcileUnknownJob(rtQ, "A", "wake", {
    outcome: "confirmed_absent",
    jobId: orphanJob.jobId,
    idempotencyKey: orphanJob.idempotencyKey,
  });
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
    logicalIdempotencyKeyStable: job1.idempotencyKey === job2.idempotencyKey,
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
  const aQuarantinedOnSyncThrow = rt.creatures.get("A").unresolvedWake !== null;
  const syncWarnLogged = rt.auditLog.some((e) => e.kind === "worker_sync_block_warning");

  return {
    id: "CE-8_worker_isolation_and_sync_boundary",
    argCountStrictlyTwo: sawArgCount === 2,
    requestFrozen,
    payloadFrozen,
    leakedPrivilegedKeys,
    mutationThrew,
    submitErrorContained:
      submitErrLogged &&
      aQuarantinedOnSyncThrow &&
      rt.world.bodies.get("B").alive &&
      rt.world.bodies.get("C").alive,
    aQuarantinedOnSyncThrow,
    syncBlockWarningCount: rt.queue.syncBlockWarnings,
    syncWarnLogged,
    ok:
      sawArgCount === 2 &&
      requestFrozen &&
      payloadFrozen &&
      leakedPrivilegedKeys.length === 0 &&
      mutationThrew &&
      submitErrLogged &&
      aQuarantinedOnSyncThrow &&
      syncWarnLogged &&
      rt.queue.syncBlockWarnings >= 1,
  };
}

// Rewritten inverted acceptance checks matching Astra's audit commit 2b4bfa24 README spec.
// Compared against genesis/experiments/async-runtime-audit/reproduce.cjs @ 2b4bfa244ad7d3f1767be70697d56a713be70393.
function runAudit2b4bfa24InvertedChecks() {
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const cfg = exp4RepairScenario();

  // Audit 01 (inverted): exact tick-0 snapshot restored twice via fail_inflight_and_requeue.
  // Carries FULL identity fields to prove old is rejected as stale_incarnation and current is accepted.
  const raw01 = copy(
    serializeCheckpoint(
      createRuntime(permissionContentionScenario(), { wakeKind: "wake_intent" })
    )
  );
  const calls01 = [];
  function recover01() {
    const rt = restoreCheckpoint(copy(raw01), {
      recoveryPolicy: "fail_inflight_and_requeue",
      confirmUnresolvedCancelled: true,
      worker: {
        submit(req) {
          if (req.actorId === "A") {
            calls01.push({
              incarnationId: req.incarnationId,
              runGeneration: req.runGeneration,
              jobId: req.jobId,
              idempotencyKey: req.idempotencyKey,
              actorId: req.actorId,
              epoch: req.epoch,
            });
          }
        },
      },
    });
    runDeterministic(rt, { ticks: 1 });
    return rt;
  }
  recover01();
  const rt01 = recover01();
  const old01 = processReceipt(rt01, {
    ...calls01[0],
    receiptId: "old",
    ok: true,
    intent: { op: "harvest", dir: "east" },
  });
  const current01 = processReceipt(rt01, {
    ...calls01[1],
    receiptId: "current",
    ok: true,
    intent: { op: "wait" },
  });
  const legacyNoInc01 = processReceipt(rt01, {
    jobId: calls01[0].jobId,
    actorId: calls01[0].actorId,
    epoch: calls01[0].epoch,
    runGeneration: calls01[0].runGeneration,
    receiptId: "legacy-missing-inc",
    ok: true,
    intent: { op: "harvest", dir: "east" },
  });
  const settled01 = runDeterministic(rt01, { ticks: 1 })[0].actors.A.lastResult;
  const audit01 = {
    oldRejectedReason: old01.reason,
    currentAccepted: current01.accepted,
    legacyMissingIdentityReason: legacyNoInc01.reason,
    settledOp: settled01.op,
    settledOk: settled01.ok,
    berriesHarvested: rt01.world.stats.berriesHarvested,
    attemptIdsDistinct:
      calls01[0].incarnationId !== calls01[1].incarnationId &&
      calls01[0].jobId !== calls01[1].jobId,
    logicalIdempotencyKeyStable: calls01[0].idempotencyKey === calls01[1].idempotencyKey,
    ok:
      old01.accepted === false &&
      old01.reason === "stale_incarnation" &&
      current01.accepted === true &&
      legacyNoInc01.reason === "missing_identity" &&
      settled01.op === "wait" &&
      settled01.ok === true &&
      rt01.world.stats.berriesHarvested === 0 &&
      calls01[0].incarnationId !== calls01[1].incarnationId &&
      calls01[0].jobId !== calls01[1].jobId &&
      calls01[0].idempotencyKey === calls01[1].idempotencyKey,
  };

  // Audit 02 (inverted): smooth preserve_inflight recovery with BOTH scripted worker and naive rcpt-1/2/3 reset.
  const mkScripted = () => createScriptedMockWorker(() => ({ delayTicks: 0 }));
  const a02 = createRuntime(cfg, { wakeKind: "wake_intent", worker: mkScripted() });
  runDeterministic(a02, { ticks: 1 });
  const b02 = restoreCheckpoint(copy(serializeCheckpoint(a02)), {
    recoveryPolicy: "preserve_inflight",
    worker: mkScripted(),
  });
  const tickA02 = runDeterministic(a02, { ticks: 1 })[0];
  const tickB02 = runDeterministic(b02, { ticks: 1 })[0];
  const dupsB02 = b02.auditLog.filter((x) => x.reason === "duplicate").length;

  let seqN1 = 1;
  let firstReceipt02 = null;
  const nWorker1 = {
    submit(req, deliver) {
      const r = {
        receiptId: `rcpt-${seqN1++}`,
        incarnationId: req.incarnationId,
        runGeneration: req.runGeneration,
        jobId: req.jobId,
        idempotencyKey: req.idempotencyKey,
        actorId: req.actorId,
        epoch: req.epoch,
        ok: true,
        intent: { op: "wait" },
      };
      if (!firstReceipt02) firstReceipt02 = r;
      deliver(r);
    },
  };
  const na02 = createRuntime(cfg, { wakeKind: "wake_intent", worker: nWorker1 });
  runDeterministic(na02, { ticks: 1 });
  let seqN2 = 1;
  const nWorker2 = {
    submit(req, deliver) {
      deliver({
        receiptId: `rcpt-${seqN2++}`,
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
  const nb02 = restoreCheckpoint(copy(serializeCheckpoint(na02)), {
    recoveryPolicy: "preserve_inflight",
    worker: nWorker2,
  });
  const tickNb02 = runDeterministic(nb02, { ticks: 1 })[0];
  const replaySameJob02 = processReceipt(nb02, firstReceipt02);
  const audit02 = {
    scriptedModeA: tickA02.actors.A.mode,
    scriptedModeB: tickB02.actors.A.mode,
    scriptedDuplicatesOnPreserve: dupsB02,
    naiveResetModeA: tickNb02.actors.A.mode,
    naiveResetAcceptedTotal: [...nb02.creatures.values()].reduce(
      (s, c) => s + c.stats.wakesAccepted,
      0
    ),
    sameJobReplayReason: replaySameJob02.reason,
    ok:
      tickA02.actors.A.mode === "queued_intent" &&
      tickB02.actors.A.mode === "queued_intent" &&
      dupsB02 === 0 &&
      tickNb02.actors.A.mode === "queued_intent" &&
      [...nb02.creatures.values()].reduce((s, c) => s + c.stats.wakesAccepted, 0) === 6 &&
      replaySameJob02.reason === "duplicate",
  };

  // Audit 03 (inverted): exact alias program rejected fail-closed; quiescent wake_intent round-trip matches.
  const aliasSource = `a = self.sense()\nb = a\nself.wait()\nif a == b:\n    self.move("north")\nelse:\n    self.wait()\n`;
  const a03 = createRuntime(cfg, {
    worker: createScriptedMockWorker(() => ({
      delayTicks: 0,
      receiptOverrides: { source: aliasSource, lang: "py" },
    })),
  });
  runDeterministic(a03, { ticks: 1 });
  let aliasRejected = false;
  try {
    serializeCheckpoint(a03);
  } catch (err) {
    aliasRejected = /^UNSUPPORTED_MID_VM_CHECKPOINT:/.test(err.message);
  }
  const qA03 = createRuntime(cfg, {
    wakeKind: "wake_intent",
    worker: mkScripted(),
  });
  runDeterministic(qA03, { ticks: 1 });
  const qB03 = restoreCheckpoint(copy(serializeCheckpoint(qA03)), {
    recoveryPolicy: "preserve_inflight",
    worker: mkScripted(),
  });
  const actA03 = runDeterministic(qA03, { ticks: 1 })[0].actors.A;
  const actB03 = runDeterministic(qB03, { ticks: 1 })[0].actors.A;
  const audit03 = {
    aliasCheckpointRejected: aliasRejected,
    quiescentActionMatch:
      JSON.stringify(actA03.intent) === JSON.stringify(actB03.intent) &&
      JSON.stringify(actA03.lastResult) === JSON.stringify(actB03.lastResult),
    ok:
      aliasRejected &&
      JSON.stringify(actA03.intent) === JSON.stringify(actB03.intent) &&
      JSON.stringify(actA03.lastResult) === JSON.stringify(actB03.lastResult),
  };

  // Audit 04 (inverted): halfLife 4 vs 8 produce distinct initial world digests and future S.
  const worlds04 = [4, 8].map((halfLife) => createRuntime({ ...cfg, halfLife }));
  const digests04 = worlds04.map((r) => completeWorldDigest(r.world));
  const sValues04 = worlds04.map((r) => {
    runDeterministic(r, { ticks: 2 });
    return Math.round(r.world.bodies.get("A").S * 1e6) / 1e6;
  });
  const audit04 = {
    digestHalf4: digests04[0],
    digestHalf8: digests04[1],
    digestsDistinct: digests04[0] !== digests04[1],
    sAfter2TicksHalf4: sValues04[0],
    sAfter2TicksHalf8: sValues04[1],
    ok: digests04[0] !== digests04[1] && sValues04[0] !== sValues04[1],
  };

  // Audit 05 (inverted): worker receives strictly 2 frozen args; runtime is undefined.
  let argLen05 = -1;
  let thirdArgUndefined05 = false;
  let reqFrozen05 = false;
  let payloadFrozen05 = false;
  const rt05 = createRuntime(cfg, {
    worker: {
      submit(job, deliver, runtime) {
        if (job.actorId !== "A") return;
        argLen05 = arguments.length;
        thirdArgUndefined05 = runtime === undefined;
        reqFrozen05 = Object.isFrozen(job);
        payloadFrozen05 = Object.isFrozen(job.payload);
      },
    },
  });
  runDeterministic(rt05, { ticks: 2 });
  const audit05 = {
    argLen: argLen05,
    thirdArgUndefined: thirdArgUndefined05,
    requestFrozen: reqFrozen05,
    payloadFrozen: payloadFrozen05,
    ok: argLen05 === 2 && thirdArgUndefined05 && reqFrozen05 && payloadFrozen05,
  };

  return {
    name: "audit_2b4bfa24_inverted",
    auditCommit: "2b4bfa244ad7d3f1767be70697d56a713be70393",
    ...FIXTURE_META,
    cases: { audit01, audit02, audit03, audit04, audit05 },
    ok: audit01.ok && audit02.ok && audit03.ok && audit04.ok && audit05.ok,
  };
}

// Rewritten inverted acceptance checks for Astra's recheck commit 7be10070 (cases 06-08).
// Compared against genesis/experiments/async-runtime-audit/recheck-d18ab9e.cjs @ 7be10070ef51d4b312198c42aba921264794b17c.
function runRecheck7be10070Checks() {
  // Recheck 06: stale reconciled harvest receipt MUST NOT harvest a second berry across later unknown jobs.
  const cfg06 = permissionContentionScenario();
  cfg06.bushes[0].berries = 2;
  cfg06.bushes[0].max = 2;
  const calls06 = [];
  const rt06 = createRuntime(cfg06, {
    worker: { submit(job) { if (job.actorId === "A") calls06.push(job); } },
    wakeKind: "wake_intent",
    timeoutTicks: 1,
  });
  runDeterministic(rt06, { ticks: 3 });
  const harvest06 = {
    ...calls06[0],
    receiptId: "old",
    ok: true,
    intent: { op: "harvest", dir: "east" },
  };
  const decision06 = { outcome: "apply_reconciled", receipt: harvest06 };
  const firstApply06 = reconcileUnknownJob(rt06, "A", "wake", decision06);
  const dupImmediate06 = reconcileUnknownJob(rt06, "A", "wake", decision06);
  runDeterministic(rt06, { ticks: 1 });
  const afterFirst06 = rt06.world.stats.berriesHarvested;
  runDeterministic(rt06, { ticks: 3 });
  const procReplay06 = processReceipt(rt06, harvest06);
  const secondApply06 = reconcileUnknownJob(rt06, "A", "wake", decision06);
  runDeterministic(rt06, { ticks: 1 });
  const afterSecond06 = rt06.world.stats.berriesHarvested;
  const recheck06 = {
    callsCount: calls06.length,
    firstApplyOk: firstApply06.ok,
    immediateDupRejectedReason: dupImmediate06.reason,
    berriesAfterFirst: afterFirst06,
    processReceiptReplayAccepted: procReplay06.accepted,
    secondApplyRejectedReason: secondApply06.reason,
    berriesAfterSecond: afterSecond06,
    secondJobRemainsQuarantined:
      rt06.creatures.get("A").unresolvedWake?.jobId === calls06[1].jobId,
    ok:
      calls06.length === 2 &&
      firstApply06.ok === true &&
      dupImmediate06.ok === false &&
      afterFirst06 === 1 &&
      procReplay06.accepted === false &&
      secondApply06.ok === false &&
      secondApply06.reason === "reconcile_job_mismatch" &&
      afterSecond06 === 1 &&
      rt06.creatures.get("A").unresolvedWake?.jobId === calls06[1].jobId,
  };

  // Recheck 07: stale confirmed_absent carrying calls[0] MUST NOT release calls[1].
  const calls07 = [];
  const rt07 = createRuntime(exp4RepairScenario(), {
    worker: { submit(job) { if (job.actorId === "A") calls07.push(job); } },
    wakeKind: "wake_intent",
    timeoutTicks: 1,
  });
  runDeterministic(rt07, { ticks: 3 });
  const decision07 = {
    outcome: "confirmed_absent",
    jobId: calls07[0].jobId,
    idempotencyKey: calls07[0].idempotencyKey,
  };
  const firstAbs07 = reconcileUnknownJob(rt07, "A", "wake", decision07);
  runDeterministic(rt07, { ticks: 3 });
  const replayAbs07 = reconcileUnknownJob(rt07, "A", "wake", decision07);
  runDeterministic(rt07, { ticks: 1 });
  const recheck07 = {
    firstAbsentOk: firstAbs07.ok,
    replayAbsentRejectedReason: replayAbs07.reason,
    callsCount: calls07.length,
    secondJobRemainsQuarantined:
      rt07.creatures.get("A").unresolvedWake?.jobId === calls07[1].jobId,
    ok:
      firstAbs07.ok === true &&
      replayAbs07.ok === false &&
      replayAbs07.reason === "reconcile_job_mismatch" &&
      calls07.length === 2 &&
      rt07.creatures.get("A").unresolvedWake?.jobId === calls07[1].jobId,
  };

  // Recheck 08: crash quarantine holds, bare confirmed_absent fails closed,
  // and repeated explicit rollback dispatches carry distinct attempt IDs with identical logical idempotencyKey.
  const calls08 = [];
  const cap08 = () => ({ submit(job) { if (job.actorId === "A") calls08.push(job); } });
  const a08 = createRuntime(exp4RepairScenario(), { worker: cap08(), wakeKind: "wake_intent" });
  runDeterministic(a08, { ticks: 1 });
  const raw08 = JSON.parse(JSON.stringify(serializeCheckpoint(a08)));
  const bareRejectReasons = [];
  const explicitOks = [];
  const callsBeforeReconcile = [];
  for (let i = 0; i < 2; i++) {
    const b = restoreCheckpoint(JSON.parse(JSON.stringify(raw08)), { worker: cap08() });
    runDeterministic(b, { ticks: 3 });
    callsBeforeReconcile.push(calls08.length);
    const bare = reconcileUnknownJob(b, "A", "wake", { outcome: "confirmed_absent" });
    bareRejectReasons.push(bare.reason);
    const ex = reconcileUnknownJob(b, "A", "wake", {
      outcome: "confirmed_absent",
      jobId: calls08[0].jobId,
      idempotencyKey: calls08[0].idempotencyKey,
    });
    explicitOks.push(ex.ok);
    runDeterministic(b, { ticks: 1 });
  }
  const recheck08 = {
    callsBeforeReconcile,
    bareRejectReasons,
    explicitOks,
    callsCount: calls08.length,
    payloadsIdentical: JSON.stringify(calls08[1].payload) === JSON.stringify(calls08[2].payload),
    attemptIdsDistinct:
      calls08[1].incarnationId !== calls08[2].incarnationId &&
      calls08[1].jobId !== calls08[2].jobId,
    logicalIdempotencyKeyStable: calls08[1].idempotencyKey === calls08[2].idempotencyKey,
    ok:
      callsBeforeReconcile[0] === 1 &&
      callsBeforeReconcile[1] === 2 &&
      bareRejectReasons.every((r) => r === "missing_reconcile_identity") &&
      explicitOks.every(Boolean) &&
      calls08.length === 3 &&
      JSON.stringify(calls08[1].payload) === JSON.stringify(calls08[2].payload) &&
      calls08[1].incarnationId !== calls08[2].incarnationId &&
      calls08[1].jobId !== calls08[2].jobId &&
      calls08[1].idempotencyKey === calls08[2].idempotencyKey,
  };

  return {
    name: "recheck_7be10070",
    auditCommit: "7be10070ef51d4b312198c42aba921264794b17c",
    ...FIXTURE_META,
    cases: { recheck06, recheck07, recheck08 },
    ok: recheck06.ok && recheck07.ok && recheck08.ok,
  };
}

// Holistic external execution boundary convergence checks (post Astra 3b2b73c3).
async function runBoundaryConvergenceChecks() {
  const copy = (x) => JSON.parse(JSON.stringify(x));

  // (a) Normal receipt omitting idempotencyKey is unconditionally rejected (harvests === 0).
  const callsA = [];
  const rtA = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    worker: { submit(job) { if (job.actorId === "A") callsA.push(job); } },
  });
  stepRuntimeTick(rtA);
  const noKeyReceipt = {
    ...callsA[0],
    receiptId: "old-no-key",
    ok: true,
    intent: { op: "harvest", dir: "east" },
  };
  delete noKeyReceipt.idempotencyKey;
  const noKeyRes = processReceipt(rtA, noKeyReceipt);
  stepRuntimeTick(rtA);

  // (b) Promise rejection after worker acceptance is quarantined with 0 auto-resends.
  const sentB = [];
  const rtB = createRuntime(exp4RepairScenario(), {
    wakeKind: "wake_intent",
    worker: {
      submit(job) {
        if (job.actorId !== "A") return;
        sentB.push(job);
        if (sentB.length === 1) return Promise.reject(new Error("mock response lost after acceptance"));
      },
    },
  });
  stepRuntimeTick(rtB);
  await new Promise((resolve) => setImmediate(resolve));
  runDeterministic(rtB, { ticks: 3 });

  // (c) Sync throw without definiteNotSent is quarantined; with definiteNotSent:true may retry.
  let cUnknownCount = 0;
  const rtC1 = createRuntime(exp4RepairScenario(), {
    wakeKind: "wake_intent",
    worker: {
      submit(job) {
        if (job.actorId !== "A") return;
        cUnknownCount += 1;
        throw new Error("ambiguous_sync_throw");
      },
    },
  });
  runDeterministic(rtC1, { ticks: 3 });

  let cDefiniteCount = 0;
  const rtC2 = createRuntime(exp4RepairScenario(), {
    wakeKind: "wake_intent",
    retryBackoffTicks: 0,
    worker: {
      submit(job, deliver) {
        if (job.actorId !== "A") return;
        cDefiniteCount += 1;
        if (cDefiniteCount === 1) {
          const err = new Error("proven_not_sent");
          err.definiteNotSent = true;
          throw err;
        }
        deliver({ ...job, receiptId: `ok-${job.jobId}`, ok: true, intent: { op: "wait" } });
      },
    },
  });
  runDeterministic(rtC2, { ticks: 2 });

  // (d) Real external model execution is disabled fail-closed.
  let realWorkerBlocked = false;
  let realOptBlocked = false;
  try {
    createRuntime(exp4RepairScenario(), { worker: { isRealModel: true, submit() {} } });
  } catch (err) {
    realWorkerBlocked = /^EXTERNAL_EXECUTION_DISABLED:/.test(err.message);
  }
  try {
    createRuntime(exp4RepairScenario(), { allowRealModel: true });
  } catch (err) {
    realOptBlocked = /^EXTERNAL_EXECUTION_DISABLED:/.test(err.message);
  }

  // (e) Out-of-snapshot dispatchLedger blocks both replayed reconciliation AND duplicate outbound submit.
  const ledgerE1 = createDispatchLedger();
  const callsE1 = [];
  const rtE1Seed = createRuntime(exp4RepairScenario(), {
    wakeKind: "wake_intent",
    dispatchLedger: ledgerE1,
    worker: { submit(job) { if (job.actorId === "A") callsE1.push(job); } },
  });
  stepRuntimeTick(rtE1Seed);
  const rawE1 = copy(serializeCheckpoint(rtE1Seed));
  const rE1a = restoreCheckpoint(copy(rawE1), {
    dispatchLedger: ledgerE1,
    worker: { submit(job) { if (job.actorId === "A") callsE1.push(job); } },
  });
  const e1RecA = reconcileUnknownJob(rE1a, "A", "wake", {
    outcome: "confirmed_absent",
    jobId: callsE1[0].jobId,
    idempotencyKey: callsE1[0].idempotencyKey,
  });
  stepRuntimeTick(rE1a);
  const rE1b = restoreCheckpoint(copy(rawE1), {
    dispatchLedger: ledgerE1,
    worker: { submit(job) { if (job.actorId === "A") callsE1.push(job); } },
  });
  const e1RecB = reconcileUnknownJob(rE1b, "A", "wake", {
    outcome: "confirmed_absent",
    jobId: callsE1[0].jobId,
    idempotencyKey: callsE1[0].idempotencyKey,
  });
  stepRuntimeTick(rE1b);

  const ledgerE2 = createDispatchLedger();
  const callsE2 = [];
  const rawE2 = copy(
    serializeCheckpoint(createRuntime(permissionContentionScenario(), { wakeKind: "wake_intent" }))
  );
  const rE2a = restoreCheckpoint(copy(rawE2), {
    recoveryPolicy: "fail_inflight_and_requeue",
    confirmUnresolvedCancelled: true,
    dispatchLedger: ledgerE2,
    worker: { submit(job) { if (job.actorId === "A") callsE2.push(job); } },
  });
  stepRuntimeTick(rE2a);
  const rE2b = restoreCheckpoint(copy(rawE2), {
    recoveryPolicy: "fail_inflight_and_requeue",
    confirmUnresolvedCancelled: true,
    dispatchLedger: ledgerE2,
    worker: { submit(job) { if (job.actorId === "A") callsE2.push(job); } },
  });
  stepRuntimeTick(rE2b);

  // (f) Deferred setImmediate skips worker.submit() if job expired before callback ran.
  let deferredCalls = 0;
  const rtF = createRuntime(exp4RepairScenario(), {
    wakeKind: "wake_intent",
    dispatchMode: "deferred",
    timeoutTicks: 1,
    worker: { submit(job) { if (job.actorId === "A") deferredCalls += 1; } },
  });
  stepRuntimeTick(rtF); // dispatches tick 0 (deadline 1)
  stepRuntimeTick(rtF); // tick 1 expires job before setImmediate fires
  await new Promise((resolve) => setImmediate(resolve));

  const checks = {
    missingKeyRejected:
      noKeyRes.accepted === false &&
      noKeyRes.reason === "missing_identity" &&
      rtA.world.stats.berriesHarvested === 0,
    promiseRejectQuarantined:
      sentB.length === 1 &&
      new Set(sentB.map((j) => j.idempotencyKey)).size === 1 &&
      rtB.creatures.get("A").unresolvedWake !== null,
    syncThrowPolicySplit:
      cUnknownCount === 1 &&
      rtC1.creatures.get("A").unresolvedWake !== null &&
      cDefiniteCount === 2 &&
      rtC2.creatures.get("A").stats.wakesAccepted === 1,
    realExternalDisabled: realWorkerBlocked && realOptBlocked,
    crossRollbackReconcileBlocked:
      e1RecA.ok === true &&
      e1RecB.ok === false &&
      e1RecB.reason === "already_reconciled_in_ledger" &&
      callsE1.length === 2,
    crossRollbackOutboundBlocked:
      callsE2.length === 1 &&
      ledgerE2.blockedSubmits.length >= 1 &&
      rE2b.creatures.get("A").unresolvedWake?.reason === "duplicate_outbound_blocked",
    deferredExpiredSkipped: deferredCalls === 0,
  };

  return {
    name: "boundary_convergence",
    ...FIXTURE_META,
    ...checks,
    ok: Object.values(checks).every(Boolean),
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
  const audit2b4bfa24Inverted = runAudit2b4bfa24InvertedChecks();
  const recheck7be10070 = runRecheck7be10070Checks();
  const boundaryConvergence = await runBoundaryConvergenceChecks();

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
      auditCommit: "2b4bfa244ad7d3f1767be70697d56a713be70393",
      recheckCommit: "7be10070ef51d4b312198c42aba921264794b17c",
      recheckB647Commit: "3b2b73c3ae71108b7e4253d693cd7ec2119a68e9",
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
    audit2b4bfa24Inverted,
    recheck7be10070,
    boundaryConvergence,
    allCounterexamplesPassed:
      exp5.cases.every((c) => c.ok) &&
      audit2b4bfa24Inverted.ok &&
      recheck7be10070.ok &&
      boundaryConvergence.ok,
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
  runAudit2b4bfa24InvertedChecks,
  runRecheck7be10070Checks,
  runBoundaryConvergenceChecks,
  runAllExperiments,
};
