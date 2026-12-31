// Reproducible high-leverage experiment suite & minimal adversarial counterexamples
// for genesis/experiments/async-runtime-queue.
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

  // Also verify completeWorldDigest closes sim.cjs:fingerprint()'s held-item-type blind spot.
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
      const worker = createScriptedMockWorker((job) => ({
        delayTicks: job.actorId === s.delayedActor ? delayTicks : 0,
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

  return {
    name: "exp2_wall_clock_async",
    ...FIXTURE_META,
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
    const worker = createScriptedMockWorker((job) => {
      if (job.kind === "compact") return v.directive;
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

  // Separate interrupt sub-check: A woken externally while Compact is in flight.
  const cfgInt = exp4RepairScenario();
  const workerInt = createScriptedMockWorker((job) => {
    if (job.kind === "compact") return { delayTicks: 3 };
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
  // 4a: grant revoked mid-flight
  const rtGrant = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    worker: createScriptedMockWorker((job) => {
      if (job.actorId === "A" && job.dispatchTick === 0) {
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

  // 4b: bush depleted by B mid-flight
  const rtDepleted = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    worker: createScriptedMockWorker((job) => {
      if (job.actorId === "A" && job.dispatchTick === 0) {
        return { delayTicks: 1, receiptOverrides: { intent: { op: "harvest", dir: "east" } } };
      }
      if (job.actorId === "B" && job.dispatchTick === 0) {
        return { delayTicks: 0, receiptOverrides: { intent: { op: "harvest", dir: "west" } } };
      }
      return { delayTicks: 0, receiptOverrides: { intent: { op: "wait" } } };
    }),
  });
  runDeterministic(rtDepleted, { ticks: 2 });
  const resDepletedA = rtDepleted.world.bodies.get("A").lastResult;

  // 4c: ground item snatched by C mid-flight
  const rtSnatch = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    worker: createScriptedMockWorker((job) => {
      if (job.actorId === "A" && job.dispatchTick === 0) {
        const it = job.payload.view.nearby.find((o) => o.kind === "berry");
        return { delayTicks: 1, receiptOverrides: { intent: { op: "pickup", itemRef: it.ref } } };
      }
      if (job.actorId === "C" && job.dispatchTick === 0) {
        const it = job.payload.view.nearby.find((o) => o.kind === "berry");
        return { delayTicks: 0, receiptOverrides: { intent: { op: "pickup", itemRef: it.ref } } };
      }
      return { delayTicks: 0, receiptOverrides: { intent: { op: "wait" } } };
    }),
  });
  runDeterministic(rtSnatch, { ticks: 2 });
  const resSnatchA = rtSnatch.world.bodies.get("A").lastResult;

  // 4d: delayed receipt arrives into live same-tick contention with B
  const rtContend = createRuntime(permissionContentionScenario(), {
    wakeKind: "wake_intent",
    worker: createScriptedMockWorker((job) => {
      if (job.actorId === "A" && job.dispatchTick === 0) {
        return { delayTicks: 1, receiptOverrides: { intent: { op: "harvest", dir: "east" } } };
      }
      if (job.actorId === "B" && job.dispatchTick === 1) {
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
  // stale_epoch
  const rtEpoch = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((job) => {
      if (job.actorId === "A" && job.dispatchTick === 0) return { drop: true };
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    }),
    timeoutTicks: 2,
    retryBackoffTicks: 0,
  });
  runDeterministic(rtEpoch, { ticks: 3 });
  const oldJob = [...rtEpoch.queue.jobs.values()].find((j) => j.actorId === "A" && j.epoch === 1);
  // Test direct stale_epoch rejection on an in_flight job whose actor epoch moved forward:
  const rtEpochDirect = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker(() => ({ drop: true })),
    timeoutTicks: 6,
  });
  runDeterministic(rtEpochDirect, { ticks: 1 });
  const activeJob = [...rtEpochDirect.queue.jobs.values()].find((j) => j.actorId === "A");
  const epochReject = processReceipt(rtEpochDirect, {
    receiptId: "rcpt-wrong-epoch",
    jobId: activeJob.jobId,
    actorId: "A",
    epoch: activeJob.epoch + 99,
    runGeneration: rtEpochDirect.runGeneration,
    ok: true,
    lang: "py",
    source: FORAGER_PY,
  });

  // stale_snapshot_lag
  const rtLag = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((job) => ({
      delayTicks: job.actorId === "A" && job.dispatchTick === 0 ? 2 : 0,
      receiptOverrides: { source: FORAGER_PY, lang: "py" },
    })),
    timeoutTicks: 6,
    stalePolicy: { maxTickLag: 1 },
  });
  runDeterministic(rtLag, { ticks: 4 });
  const lagRejected = rtLag.creatures.get("A").stats.receiptsRejected.stale_snapshot_lag || 0;

  // stale_dead
  const rtDead = createRuntime(starvationRaceScenario(), {
    worker: createScriptedMockWorker((job) => ({
      delayTicks: job.actorId === "A" ? 3 : 0,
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
    oldExpiredJobPresent: oldJob?.status === "expired",
    staleSnapshotLagRejected: lagRejected >= 1,
    staleDeadRejected: deadRejected >= 1 && deadJobStatus === "cancelled_dead",
    ok:
      epochReject.reason === "stale_epoch" &&
      lagRejected >= 1 &&
      deadRejected >= 1 &&
      deadJobStatus === "cancelled_dead",
  };
}

function runCE2Late() {
  const rt = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((job) => {
      if (job.actorId === "A" && job.dispatchTick === 0) {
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
    lateExpiredRejections: lateCount,
    peersAlive: rt.world.bodies.get("B").alive && rt.world.bodies.get("C").alive,
    ok: job0?.status === "expired" && lateCount >= 1 && rt.world.bodies.get("B").alive,
  };
}

function runCE3FailedMissing() {
  // transport_error
  const rtErr = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((job) => {
      if (job.actorId === "A" && job.epoch === 1) {
        return { delayTicks: 1, receiptOverrides: { ok: false, error: "mock_503" } };
      }
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    }),
    timeoutTicks: 6,
    retryBackoffTicks: 1,
  });
  runDeterministic(rtErr, { ticks: 6 });

  // compile_error
  const rtComp = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((job) => {
      if (job.actorId === "A" && job.epoch === 1) {
        return { delayTicks: 0, receiptOverrides: { source: BROKEN_SYNTAX_PY, lang: "py" } };
      }
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    }),
    timeoutTicks: 6,
    retryBackoffTicks: 1,
  });
  runDeterministic(rtComp, { ticks: 6 });

  // malformed_compact
  const rtCompact = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((job) => {
      if (job.kind === "compact") {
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

  // silent_drop_timeout hitting bounded maxWakeRetries without deadlock
  const rtDrop = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((job) => {
      if (job.actorId === "A") return { drop: true };
      return { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } };
    }),
    timeoutTicks: 2,
    maxWakeRetries: 1,
    retryBackoffTicks: 0,
  });
  runDeterministic(rtDrop, { ticks: 8 });

  const aErr = rtErr.creatures.get("A").stats;
  const aComp = rtComp.creatures.get("A").stats;
  const aCmp = rtCompact.creatures.get("A");
  const aDrop = rtDrop.creatures.get("A").stats;
  return {
    id: "CE-3_failed_missing",
    transportErrorRecovered: aErr.wakesFailed === 1 && aErr.wakesAccepted >= 1,
    compileErrorRecovered: aComp.wakesFailed === 1 && aComp.wakesAccepted >= 1,
    malformedCompactPreservedMemory:
      aCmp.compactStatus === "failed" && aCmp.memoryVersion === 0 && aCmp.memorySummary === "",
    silentDropBoundedRetries:
      aDrop.wakesExpired === 2 &&
      aDrop.wakesDispatched === 2 &&
      rtDrop.world.bodies.get("B").alive &&
      rtDrop.world.bodies.get("C").alive,
    ok:
      aErr.wakesFailed === 1 &&
      aErr.wakesAccepted >= 1 &&
      aComp.wakesFailed === 1 &&
      aComp.wakesAccepted >= 1 &&
      aCmp.compactStatus === "failed" &&
      aCmp.memoryVersion === 0 &&
      aDrop.wakesExpired === 2 &&
      aDrop.wakesDispatched === 2,
  };
}

function runCE4Duplicate() {
  const rt = createRuntime(exp4RepairScenario(), {
    worker: createScriptedMockWorker((job) => {
      if (job.kind === "compact" && job.actorId === "A") {
        return {
          delayTicks: 0,
          receiptOverrides: { receiptId: "dup-compact-1" },
          duplicateAtTick: job.dispatchTick + 1,
        };
      }
      if (job.actorId === "B" && job.dispatchTick === 0) {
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

  // Also test new receiptId targeting an already-applied terminal jobId
  const appliedWakeJob = [...rt.queue.jobs.values()].find(
    (j) => j.actorId === "B" && j.status === "applied"
  );
  const appliedCompactJob = [...rt.queue.jobs.values()].find(
    (j) => j.actorId === "A" && j.kind === "compact" && j.status === "applied"
  );
  const wakeTermRes = processReceipt(rt, {
    receiptId: "new-id-terminal-wake",
    jobId: appliedWakeJob.jobId,
    actorId: "B",
    epoch: appliedWakeJob.epoch,
    runGeneration: rt.runGeneration,
    ok: true,
    lang: "py",
    source: FORAGER_PY,
  });
  const cmpTermRes = processReceipt(rt, {
    receiptId: "new-id-terminal-compact",
    jobId: appliedCompactJob.jobId,
    actorId: "A",
    epoch: appliedCompactJob.epoch,
    runGeneration: rt.runGeneration,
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
  // Part A: Graceful pause/resume (real two-OS-process CLI check when includeSubprocessTest=true)
  let gracefulOk = false;
  let gracefulWorldDigestMatch = false;
  let gracefulRuntimeDigestMatch = false;
  if (includeSubprocessTest) {
    const cliPath = path.join(__dirname, "cli.cjs");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "demiurge-async-rt-"));
    const ckptPath = path.join(tmpDir, "pause-t4.json");
    try {
      const fullRes = spawnSync(
        process.execPath,
        [cliPath, "run", "--scenario", "exp4", "--ticks", "10", "--delay-a", "3"],
        { encoding: "utf8" }
      );
      const p1Res = spawnSync(
        process.execPath,
        [
          cliPath,
          "run",
          "--scenario",
          "exp4",
          "--ticks",
          "10",
          "--delay-a",
          "3",
          "--stop-at-tick",
          "4",
          "--checkpoint",
          ckptPath,
        ],
        { encoding: "utf8" }
      );
      const p2Res = spawnSync(
        process.execPath,
        [
          cliPath,
          "run",
          "--scenario",
          "exp4",
          "--ticks",
          "6",
          "--delay-a",
          "3",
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
    const workerA = createScriptedMockWorker((job) => ({
      delayTicks: job.actorId === "A" ? 3 : 0,
      receiptOverrides: { source: FORAGER_PY, lang: "py" },
    }));
    const fullRt = createRuntime(exp4RepairScenario(), { worker: workerA, timeoutTicks: 8 });
    runDeterministic(fullRt, { ticks: 10 });

    const worker1 = createScriptedMockWorker((job) => ({
      delayTicks: job.actorId === "A" ? 3 : 0,
      receiptOverrides: { source: FORAGER_PY, lang: "py" },
    }));
    const partRt = createRuntime(exp4RepairScenario(), { worker: worker1, timeoutTicks: 8 });
    runDeterministic(partRt, { ticks: 4 });
    const ckpt = JSON.parse(JSON.stringify(serializeCheckpoint(partRt)));
    const resumedRt = restoreCheckpoint(ckpt, {
      recoveryPolicy: "preserve_inflight",
      worker: worker1,
    });
    runDeterministic(resumedRt, { ticks: 6 });
    gracefulWorldDigestMatch =
      completeWorldDigest(fullRt.world) === completeWorldDigest(resumedRt.world);
    gracefulRuntimeDigestMatch =
      completeRuntimeDigest(fullRt) === completeRuntimeDigest(resumedRt);
    gracefulOk = gracefulWorldDigestMatch && gracefulRuntimeDigestMatch;
  }

  // Part B: Crash stop recovery (fail_inflight_and_requeue)
  const workerCrash = createScriptedMockWorker((job) => ({
    delayTicks: job.actorId === "A" && job.dispatchTick === 0 ? 4 : 0,
    receiptOverrides: { source: FORAGER_PY, lang: "py" },
  }));
  const rtCrash = createRuntime(exp4RepairScenario(), { worker: workerCrash, timeoutTicks: 8 });
  runDeterministic(rtCrash, { ticks: 2 });
  const orphanedJob = [...rtCrash.queue.jobs.values()].find(
    (j) => j.actorId === "A" && j.status === "in_flight"
  );
  const appliedReceiptIdB = [...rtCrash.queue.seenReceiptIds][0];
  const bStepsBeforeCrash = rtCrash.creatures.get("B").vm.proc.steps;
  const rawCkpt = JSON.parse(JSON.stringify(serializeCheckpoint(rtCrash)));

  const workerAfter = createScriptedMockWorker(() => ({
    delayTicks: 0,
    receiptOverrides: { source: FORAGER_PY, lang: "py" },
  }));
  const rtRecovered = restoreCheckpoint(rawCkpt, {
    recoveryPolicy: "fail_inflight_and_requeue",
    worker: workerAfter,
  });

  // Zombie receipt from old process must be rejected
  const zombieRes = processReceipt(rtRecovered, {
    receiptId: "zombie-pre-crash",
    jobId: orphanedJob.jobId,
    actorId: "A",
    epoch: orphanedJob.epoch,
    runGeneration: 1,
    ok: true,
    lang: "py",
    source: FORAGER_PY,
  });
  // Already-committed receipt from before crash must still be deduplicated
  const dupBeforeCrash = processReceipt(rtRecovered, {
    receiptId: appliedReceiptIdB,
    jobId: "job-2",
    actorId: "B",
    epoch: 1,
    runGeneration: 2,
    ok: true,
    lang: "py",
    source: FORAGER_PY,
  });
  runDeterministic(rtRecovered, { ticks: 4 });
  const bStepsAfter = rtRecovered.creatures.get("B").vm.proc.steps;
  const crashOk =
    rtRecovered.runGeneration === 2 &&
    rtRecovered.queue.jobs.get(orphanedJob.jobId).status === "aborted_process_stop" &&
    zombieRes.reason === "stale_generation" &&
    dupBeforeCrash.reason === "duplicate" &&
    bStepsAfter > bStepsBeforeCrash &&
    rtRecovered.creatures.get("A").stats.wakesAccepted >= 1 &&
    verifyRuntimeInvariants(rtRecovered);

  return {
    id: "CE-5_stop_resume",
    usedSubprocesses: includeSubprocessTest,
    gracefulWorldDigestMatch,
    gracefulRuntimeDigestMatch,
    crashRecoveryGeneration: rtRecovered.runGeneration,
    abortedOrphanedJobs: rtRecovered.recoveryInfo.abortedJobIds,
    zombieRejectedReason: zombieRes.reason,
    preCrashDuplicateRejectedReason: dupBeforeCrash.reason,
    bVmResumedSteps: `${bStepsBeforeCrash}->${bStepsAfter}`,
    ok: gracefulOk && crashOk,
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
    ],
  };

  return {
    schemaVersion: 1,
    ...FIXTURE_META,
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
    },
    frozenConditions: {
      baseCommit: "f63fd713e8e7454d7b9c19773f81bf3fd04b5253",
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
  runAllExperiments,
};
