// Minimal verifiable asynchronous runtime queue decoupling World Tick from
// Creature model Wake requests and Compact jobs.
//
// Sole world/physics authority: unmodified creature-bootstrap-repair/sim.cjs.
// Sole LOGOS view/intent/receipt boundary: unmodified creature-logos-integration-audit/adapter.cjs
// and unmodified logos-creature-boundary/{vm,parse_py,parse_js}.cjs.
//
// Structural invariants (schema v2, post independent audit of c0177507 & 2b4bfa24):
// - Every runtime incarnation owns a unique incarnationId (UUID); jobId binds attempt identity
//   to (incarnationId, runGeneration, jobSeq) while logical idempotencyKey binds stably to
//   (actorId, kind, epoch, snapshotTick, snapshotWorldDigest, memoryVersion).
// - Receipt deduplication is scoped to (incarnationId, jobId, receiptId) plus job idempotencyKey
//   so fresh workers resetting their own receipt counters never collide with prior jobs.
// - Unknown outcomes (timeout expiry or crash/stop recovery) are quarantined by default and never
//   auto-resent until explicitly reconciled via reconcileUnknownJob().
// - Workers receive strictly (frozenRequest, deliver) — never rt, world, other Creatures, or grants.
// - Supports immediate or deferred (setImmediate) dispatch and monitors synchronous submit duration.
//
// No Dream mechanism and no formal sleep-recovery, hunger, zero-energy, or stimulus-threshold
// rules are implemented here.
//
// Provenance (per AGENTS.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Adapted from genesis/experiments/creature-logos-integration-audit/adapter.cjs (f63fd713e8e7454d7b9c19773f81bf3fd04b5253)
// - Adapted from genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs (040f092bd30b212e86d1be48236653fbd0a71558)
// - Compared against genesis/tests/compact-rest.test.cjs (epoch-gated non-blocking compact/rest contract)
// - Inspired by SWARM_STEP (fuel-bounded cooperative step yields) and PZ_PARALLEL (shared-snapshot simultaneous settlement).
// - Original project research design; zero external dependencies, zero paid model calls, zero credential access.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const adapter = require("../creature-logos-integration-audit/adapter.cjs");
const logosVm = require("../logos-creature-boundary/vm.cjs");
const {
  compileLogosSource,
  canonicalJson,
  sha256Hex,
  completeWorldDigest,
  assertOfflineWorker,
  createDispatchLedger,
} = require("./checkpoint.cjs");

const TERMINAL_VM_STATUSES = new Set(["done", "return", "horizon", "fault"]);

function deepFreeze(value) {
  return adapter.deepFreeze(value);
}

function makeReceiptKey(incarnationId, jobId, receiptId) {
  return `${incarnationId}:${jobId}:${receiptId}`;
}

function createCreatureSlot(bodySpec) {
  return {
    id: bodySpec.id,
    spawn: { x: bodySpec.x, z: bodySpec.z },
    mode: "idle", // "idle" | "program_running" | "awaiting_wake" | "sleeping" | "unresolved_recovery" | "dead"
    vm: null, // null | { source, lang, proc }
    queuedIntent: null, // null | { intent, jobId, receiptId, dispatchedTick }
    memorySummary: "",
    memoryVersion: 0,
    compactStatus: "none", // "none" | "pending" | "ok" | "failed" | "aborted" | "unresolved_unknown"
    activeWakeEpoch: 0,
    activeCompactEpoch: 0,
    activeWakeJobId: null,
    activeCompactJobId: null,
    unresolvedWake: null,
    unresolvedCompact: null,
    wakeRetries: 0,
    nextWakeEligibleTick: 0,
    stats: {
      wakesDispatched: 0,
      wakesAccepted: 0,
      wakesFailed: 0,
      wakesExpired: 0,
      compactsDispatched: 0,
      compactsAccepted: 0,
      compactsFailed: 0,
      compactsExpired: 0,
      actionsSubmitted: 0,
      waitsWhileAsync: 0,
      receiptsRejected: {},
    },
  };
}

function createRuntime(config, options = {}) {
  assertOfflineWorker(options.worker, options);
  const world = repairSim.createWorld(config);
  const creatures = new Map();
  for (const spec of config.bodies) {
    const slot = createCreatureSlot(spec);
    if (!world.bodies.get(spec.id)?.alive) slot.mode = "dead";
    creatures.set(spec.id, slot);
  }
  const rtOptions = {
    wakeKind: options.wakeKind ?? "wake_program", // "wake_program" | "wake_intent"
    timeoutTicks: options.timeoutTicks ?? 6,
    compactTimeoutTicks: options.compactTimeoutTicks ?? 6,
    maxTicksPerWake: options.maxTicksPerWake ?? 20,
    fuel: options.fuel ?? 512,
    maxWakeRetries: options.maxWakeRetries ?? 3,
    retryBackoffTicks: options.retryBackoffTicks ?? 1,
    maxCompactSummaryLen: options.maxCompactSummaryLen ?? 256,
    dispatchMode: options.dispatchMode ?? "immediate", // "immediate" | "deferred"
    maxSyncSubmitMs: options.maxSyncSubmitMs ?? 10,
    stalePolicy: {
      maxTickLag: options.stalePolicy?.maxTickLag ?? null,
      invalidateOnSelfMoved: options.stalePolicy?.invalidateOnSelfMoved ?? false,
    },
    logPath: options.logPath ?? null,
  };
  return {
    world,
    startTick: world.tick,
    incarnationId: options.incarnationId || crypto.randomUUID(),
    previousIncarnationIds: [],
    runGeneration: options.runGeneration ?? 1,
    options: rtOptions,
    creatures,
    queue: {
      nextJobSeq: 1,
      nextDeliverySeq: 1,
      jobs: new Map(),
      pendingInbox: [], // [{ readyAtTick, deliverySeq, wallTimeMs, receipt }]
      seenReceiptKeys: new Set(),
      appliedIdempotencyKeys: new Set(),
      reconciledDecisions: new Map(),
      globalRejections: {},
      syncBlockWarnings: 0,
      lastTickSyncSubmits: 0,
    },
    worker: options.worker ?? null,
    dispatchLedger: options.dispatchLedger ?? null,
    tickLog: [],
    auditLog: [],
  };
}

function recordRejection(rt, actorId, receipt, reason, detail = {}) {
  const slot = actorId ? rt.creatures.get(actorId) : null;
  if (slot) {
    slot.stats.receiptsRejected[reason] = (slot.stats.receiptsRejected[reason] || 0) + 1;
  } else {
    rt.queue.globalRejections[reason] = (rt.queue.globalRejections[reason] || 0) + 1;
  }
  rt.auditLog.push({
    tick: rt.world.tick,
    kind: "receipt_rejected",
    actorId: actorId ?? null,
    jobId: receipt?.jobId ?? null,
    receiptId: receipt?.receiptId ?? null,
    incarnationId: receipt?.incarnationId ?? null,
    reason,
    ...detail,
  });
  return { accepted: false, reason };
}

function scheduleReceipt(rt, receipt, readyAtTick = rt.world.tick, wallTimeMs = null) {
  const deliverySeq = rt.queue.nextDeliverySeq++;
  rt.queue.pendingInbox.push({
    readyAtTick,
    deliverySeq,
    wallTimeMs,
    receipt: JSON.parse(JSON.stringify(receipt)),
  });
  return deliverySeq;
}

function submitImmediateReceipt(rt, receipt) {
  return processReceipt(rt, receipt);
}

function clearJobPointer(slot, job) {
  if (!slot) return;
  if (job.kind === "compact") {
    if (slot.activeCompactJobId === job.jobId) slot.activeCompactJobId = null;
  } else {
    if (slot.activeWakeJobId === job.jobId) slot.activeWakeJobId = null;
    if (slot.mode === "awaiting_wake") slot.mode = "idle";
  }
}

function quarantineUnknownOutcome(rt, slot, job, reason) {
  if (!slot) return;
  if (job.kind === "compact") {
    slot.unresolvedCompact = {
      jobId: job.jobId,
      idempotencyKey: job.idempotencyKey,
      oldIncarnationId: job.incarnationId,
      epoch: job.epoch,
      kind: job.kind,
      reason,
      atTick: rt.world.tick,
    };
    slot.compactStatus = "unresolved_unknown";
  } else {
    slot.unresolvedWake = {
      jobId: job.jobId,
      idempotencyKey: job.idempotencyKey,
      oldIncarnationId: job.incarnationId,
      epoch: job.epoch,
      kind: job.kind,
      reason,
      atTick: rt.world.tick,
    };
    if (slot.mode !== "dead") slot.mode = "unresolved_recovery";
  }
  rt.auditLog.push({
    tick: rt.world.tick,
    kind: "job_quarantined_unknown",
    actorId: slot.id,
    jobId: job.jobId,
    jobKind: job.kind,
    reason,
  });
}

// Strict fail-closed receipt admission gate. Never mutates world physics directly;
// wake_intent only queues an intent for settlement-time re-verification inside sim.cjs.
function processReceipt(rt, receipt, hooks = {}) {
  if (!receipt || typeof receipt !== "object") {
    return recordRejection(rt, null, receipt, "malformed_receipt");
  }
  const { receiptId, jobId, actorId, incarnationId, runGeneration, epoch, idempotencyKey } = receipt;

  // 0. Required 7-field identity binding (fail closed; zero optional bypasses)
  if (
    typeof receiptId !== "string" ||
    !receiptId ||
    typeof jobId !== "string" ||
    !jobId ||
    typeof idempotencyKey !== "string" ||
    !idempotencyKey ||
    typeof actorId !== "string" ||
    !actorId ||
    typeof incarnationId !== "string" ||
    !incarnationId ||
    !Number.isInteger(runGeneration) ||
    !Number.isInteger(epoch)
  ) {
    return recordRejection(rt, typeof actorId === "string" ? actorId : null, receipt, "missing_identity");
  }

  // 1. Scoped deduplication: (incarnationId, jobId, receiptId)
  const receiptKey = makeReceiptKey(incarnationId, jobId, receiptId);
  if (rt.queue.seenReceiptKeys.has(receiptKey)) {
    return recordRejection(rt, actorId, receipt, "duplicate");
  }

  // 2. Incarnation & process generation match
  if (incarnationId !== rt.incarnationId) {
    return recordRejection(rt, actorId, receipt, "stale_incarnation", {
      expectedIncarnation: rt.incarnationId,
      gotIncarnation: incarnationId,
    });
  }
  if (runGeneration !== rt.runGeneration) {
    return recordRejection(rt, actorId, receipt, "stale_generation", {
      expectedGeneration: rt.runGeneration,
      gotGeneration: runGeneration,
    });
  }

  // 3. Job existence, actor ownership & idempotency key match
  const job = rt.queue.jobs.get(jobId);
  if (!job) {
    return recordRejection(rt, actorId, receipt, "unknown_job");
  }
  if (job.actorId !== actorId) {
    return recordRejection(rt, actorId, receipt, "actor_mismatch", { expectedActor: job.actorId });
  }
  if (idempotencyKey !== job.idempotencyKey) {
    return recordRejection(rt, actorId, receipt, "idempotency_key_mismatch");
  }

  const slot = rt.creatures.get(job.actorId);
  const body = rt.world.bodies.get(job.actorId);

  // 4. Terminal job & applied idempotencyKey check
  if (job.status !== "in_flight") {
    if (job.status === "applied" || rt.queue.appliedIdempotencyKeys.has(job.idempotencyKey)) {
      return recordRejection(rt, job.actorId, receipt, "duplicate_job_terminal");
    }
    if (job.status === "expired_unknown") {
      return recordRejection(rt, job.actorId, receipt, "late_expired");
    }
    if (job.status === "cancelled_dead") {
      return recordRejection(rt, job.actorId, receipt, "stale_dead");
    }
    if (job.status === "unknown_outcome_stopped") {
      return recordRejection(rt, job.actorId, receipt, "stale_incarnation");
    }
    return recordRejection(rt, job.actorId, receipt, "stale_superseded", { jobStatus: job.status });
  }
  if (rt.queue.appliedIdempotencyKeys.has(job.idempotencyKey)) {
    return recordRejection(rt, job.actorId, receipt, "duplicate_job_terminal");
  }

  // 5. Liveness check
  if (!body || !body.alive || !slot || slot.mode === "dead") {
    job.status = "cancelled_dead";
    job.resolvedTick = rt.world.tick;
    job.resolutionReason = "actor_dead";
    clearJobPointer(slot, job);
    return recordRejection(rt, job.actorId, receipt, "stale_dead");
  }

  // 6. Epoch check
  const activeEpoch = job.kind === "compact" ? slot.activeCompactEpoch : slot.activeWakeEpoch;
  if (epoch !== activeEpoch || job.epoch !== epoch) {
    return recordRejection(rt, job.actorId, receipt, "stale_epoch", {
      expectedEpoch: activeEpoch,
      gotEpoch: epoch,
    });
  }

  // 7. Deadline / Late check (unconditionally quarantined; never auto-resent)
  if (rt.world.tick > job.deadlineTick) {
    job.status = "expired_unknown";
    job.resolvedTick = rt.world.tick;
    job.resolutionReason = "late_expired_unknown_outcome";
    clearJobPointer(slot, job);
    if (job.kind === "compact") slot.stats.compactsExpired += 1;
    else slot.stats.wakesExpired += 1;
    quarantineUnknownOutcome(rt, slot, job, "late_expired_unknown_outcome");
    return recordRejection(rt, job.actorId, receipt, "late_expired", {
      deadlineTick: job.deadlineTick,
    });
  }

  // 8. Optional snapshot-staleness checks
  if (
    job.stalePolicy?.maxTickLag !== null &&
    job.stalePolicy?.maxTickLag !== undefined &&
    rt.world.tick - job.snapshotTick > job.stalePolicy.maxTickLag
  ) {
    job.status = "rejected_stale";
    job.resolvedTick = rt.world.tick;
    job.resolutionReason = "stale_snapshot_lag";
    clearJobPointer(slot, job);
    if (job.kind === "compact") slot.compactStatus = "failed";
    else slot.nextWakeEligibleTick = rt.world.tick + rt.options.retryBackoffTicks;
    return recordRejection(rt, job.actorId, receipt, "stale_snapshot_lag", {
      snapshotTick: job.snapshotTick,
      maxTickLag: job.stalePolicy.maxTickLag,
    });
  }

  if (
    job.stalePolicy?.invalidateOnSelfMoved &&
    (body.x !== job.snapshotPos.x || body.z !== job.snapshotPos.z)
  ) {
    job.status = "rejected_stale";
    job.resolvedTick = rt.world.tick;
    job.resolutionReason = "stale_position";
    clearJobPointer(slot, job);
    if (job.kind === "compact") slot.compactStatus = "failed";
    else slot.nextWakeEligibleTick = rt.world.tick + rt.options.retryBackoffTicks;
    return recordRejection(rt, job.actorId, receipt, "stale_position", {
      snapshotPos: job.snapshotPos,
      currentPos: { x: body.x, z: body.z },
    });
  }

  // 9. Transport/payload validation & application
  // Single boundary rule: any failure not explicitly proven definiteNotSent is quarantined as unknown.
  if (receipt.ok === false || receipt.error) {
    const reason = receipt.error ? String(receipt.error) : "transport_error";
    return handleAmbiguousFailure(rt, job, reason, {
      definiteNotSent: receipt.definiteNotSent === true,
      auditKind: "job_failed",
      receiptId,
    });
  }

  if (job.kind === "wake_program") {
    if (typeof receipt.source !== "string" || !receipt.source.trim()) {
      job.status = "failed";
      job.resolvedTick = rt.world.tick;
      job.resolutionReason = "missing_source";
      slot.stats.wakesFailed += 1;
      slot.wakeRetries += 1;
      slot.nextWakeEligibleTick = rt.world.tick + rt.options.retryBackoffTicks;
      clearJobPointer(slot, job);
      return recordRejection(rt, job.actorId, receipt, "missing_source");
    }
    const lang = receipt.lang || "py";
    let compiled;
    try {
      compiled = compileLogosSource(receipt.source, lang);
    } catch (err) {
      job.status = "failed";
      job.resolvedTick = rt.world.tick;
      job.resolutionReason = "compile_error";
      slot.stats.wakesFailed += 1;
      slot.wakeRetries += 1;
      slot.nextWakeEligibleTick = rt.world.tick + rt.options.retryBackoffTicks;
      clearJobPointer(slot, job);
      return recordRejection(rt, job.actorId, receipt, "compile_error", { message: err.message });
    }
    const proc = logosVm.start(compiled, {
      maxTicks: receipt.maxTicks ?? rt.options.maxTicksPerWake,
      fuel: receipt.fuel ?? rt.options.fuel,
    });
    slot.vm = { source: receipt.source, lang, proc };
    slot.activeWakeJobId = null;
    slot.wakeRetries = 0;
    if (slot.mode !== "sleeping") slot.mode = "program_running";
    slot.stats.wakesAccepted += 1;
  } else if (job.kind === "wake_intent") {
    const intent = receipt.intent;
    if (!intent || typeof intent !== "object" || typeof intent.op !== "string") {
      job.status = "failed";
      job.resolvedTick = rt.world.tick;
      job.resolutionReason = "malformed_intent";
      slot.stats.wakesFailed += 1;
      slot.wakeRetries += 1;
      slot.nextWakeEligibleTick = rt.world.tick + rt.options.retryBackoffTicks;
      clearJobPointer(slot, job);
      return recordRejection(rt, job.actorId, receipt, "malformed_intent");
    }
    slot.queuedIntent = {
      intent: JSON.parse(JSON.stringify(intent)),
      jobId: job.jobId,
      receiptId,
      dispatchedTick: job.dispatchTick,
    };
    slot.activeWakeJobId = null;
    slot.wakeRetries = 0;
    if (slot.mode === "awaiting_wake") slot.mode = "idle";
    slot.stats.wakesAccepted += 1;
  } else if (job.kind === "compact") {
    const summary = receipt.memorySummary;
    const valid =
      receipt.valid === true &&
      typeof summary === "string" &&
      summary.trim().length > 0 &&
      summary.length <= rt.options.maxCompactSummaryLen;
    if (!valid) {
      job.status = "failed";
      job.resolvedTick = rt.world.tick;
      job.resolutionReason = "malformed_compact";
      slot.stats.compactsFailed += 1;
      slot.compactStatus = "failed";
      if (slot.activeCompactJobId === job.jobId) slot.activeCompactJobId = null;
      return recordRejection(rt, job.actorId, receipt, "malformed_compact");
    }
    slot.memorySummary = summary;
    slot.memoryVersion += 1;
    slot.compactStatus = "ok";
    if (slot.activeCompactJobId === job.jobId) slot.activeCompactJobId = null;
    slot.stats.compactsAccepted += 1;
    if (hooks?.onCompactComplete) {
      const decision = hooks.onCompactComplete(rt, slot, receipt);
      if (decision?.wake && slot.mode === "sleeping") {
        slot.mode = "idle";
        rt.auditLog.push({
          tick: rt.world.tick,
          kind: "creature_woken",
          actorId: slot.id,
          reason: "compact_complete_hook",
        });
      }
    }
  } else {
    return recordRejection(rt, job.actorId, receipt, "unknown_job_kind");
  }

  job.status = "applied";
  job.resolvedTick = rt.world.tick;
  job.resolutionReason = "applied";
  rt.queue.seenReceiptKeys.add(receiptKey);
  rt.queue.appliedIdempotencyKeys.add(job.idempotencyKey);
  rt.auditLog.push({
    tick: rt.world.tick,
    kind: "receipt_applied",
    actorId: job.actorId,
    jobId: job.jobId,
    idempotencyKey: job.idempotencyKey,
    jobKind: job.kind,
    receiptId,
    receiptKey,
    dispatchTick: job.dispatchTick,
  });
  return { accepted: true, jobId: job.jobId, idempotencyKey: job.idempotencyKey, kind: job.kind };
}

function drainReadyReceipts(rt, hooks = {}) {
  const ready = [];
  const remaining = [];
  for (const item of rt.queue.pendingInbox) {
    if (item.readyAtTick <= rt.world.tick) ready.push(item);
    else remaining.push(item);
  }
  rt.queue.pendingInbox = remaining;
  ready.sort((a, b) => a.deliverySeq - b.deliverySeq);
  const outcomes = [];
  for (const item of ready) {
    outcomes.push(processReceipt(rt, item.receipt, hooks));
  }
  return outcomes;
}

function sweepExpiredJobs(rt) {
  const expired = [];
  for (const job of rt.queue.jobs.values()) {
    if (job.status !== "in_flight") continue;
    if (rt.world.tick >= job.deadlineTick) {
      job.status = "expired_unknown";
      job.resolvedTick = rt.world.tick;
      job.resolutionReason = "timeout_unknown_outcome";
      const slot = rt.creatures.get(job.actorId);
      clearJobPointer(slot, job);
      if (slot) {
        if (job.kind === "compact") slot.stats.compactsExpired += 1;
        else slot.stats.wakesExpired += 1;
        quarantineUnknownOutcome(rt, slot, job, "timeout_unknown_outcome");
      }
      rt.auditLog.push({
        tick: rt.world.tick,
        kind: "job_expired",
        actorId: job.actorId,
        jobId: job.jobId,
        jobKind: job.kind,
        deadlineTick: job.deadlineTick,
      });
      expired.push(job.jobId);
    }
  }
  return expired;
}

function rejectReconcile(rt, actorId, lane, decision, reason) {
  rt.auditLog.push({
    tick: rt.world.tick,
    kind: "reconcile_rejected",
    actorId,
    lane,
    jobId: decision?.jobId ?? decision?.receipt?.jobId ?? null,
    reason,
  });
  return { ok: false, reason };
}

// Strict fail-closed operator/reconciler gate for quarantined unknown-outcome jobs.
// Evidence must match the exact pending job identity and may be consumed at most once.
function reconcileUnknownJob(rt, actorId, lane, decision = {}) {
  const slot = rt.creatures.get(actorId);
  const body = rt.world.bodies.get(actorId);
  if (!slot || !body || !body.alive) {
    return rejectReconcile(rt, actorId, lane, decision, "actor_dead_or_missing");
  }
  const isCompact = lane === "compact";
  const unresolved = isCompact ? slot.unresolvedCompact : slot.unresolvedWake;
  if (!unresolved) {
    return rejectReconcile(rt, actorId, lane, decision, "no_unresolved_job");
  }
  if (!decision || typeof decision !== "object") {
    return rejectReconcile(rt, actorId, lane, decision, "invalid_decision");
  }
  if (rt.queue.reconciledDecisions.has(unresolved.jobId)) {
    return rejectReconcile(rt, actorId, lane, decision, "already_reconciled");
  }
  if (rt.dispatchLedger?.decisionsByJobId.has(unresolved.jobId)) {
    return rejectReconcile(rt, actorId, lane, decision, "already_reconciled_in_ledger");
  }

  const { outcome, receipt = null } = decision;
  if (outcome === "confirmed_absent" || outcome === "confirmed_failed") {
    if (
      typeof decision.jobId !== "string" ||
      !decision.jobId ||
      typeof decision.idempotencyKey !== "string" ||
      !decision.idempotencyKey
    ) {
      return rejectReconcile(rt, actorId, lane, decision, "missing_reconcile_identity");
    }
    if (decision.jobId !== unresolved.jobId) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_job_mismatch");
    }
    if (decision.idempotencyKey !== unresolved.idempotencyKey) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_idempotency_mismatch");
    }
    if (decision.incarnationId !== undefined && decision.incarnationId !== unresolved.oldIncarnationId) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_incarnation_mismatch");
    }
    if (decision.epoch !== undefined && decision.epoch !== unresolved.epoch) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_epoch_mismatch");
    }

    if (isCompact) {
      slot.unresolvedCompact = null;
      slot.activeCompactEpoch += 1;
      slot.compactStatus = outcome === "confirmed_absent" ? "none" : "failed";
    } else {
      slot.unresolvedWake = null;
      slot.activeWakeEpoch += 1;
      slot.mode = "idle";
      slot.nextWakeEligibleTick = rt.world.tick;
    }
    rt.queue.reconciledDecisions.set(unresolved.jobId, {
      outcome,
      idempotencyKey: unresolved.idempotencyKey,
      oldIncarnationId: unresolved.oldIncarnationId,
      epoch: unresolved.epoch,
      atTick: rt.world.tick,
    });
    rt.dispatchLedger?.decisionsByJobId.set(unresolved.jobId, {
      outcome,
      idempotencyKey: unresolved.idempotencyKey,
      atTick: rt.world.tick,
    });
    rt.auditLog.push({
      tick: rt.world.tick,
      kind: "unknown_job_reconciled",
      actorId,
      lane,
      jobId: unresolved.jobId,
      idempotencyKey: unresolved.idempotencyKey,
      outcome,
    });
    return {
      ok: true,
      outcome,
      jobId: unresolved.jobId,
      idempotencyKey: unresolved.idempotencyKey,
    };
  }

  if (outcome === "apply_reconciled") {
    if (!receipt || typeof receipt !== "object") {
      return rejectReconcile(rt, actorId, lane, decision, "missing_receipt");
    }
    if (
      typeof receipt.receiptId !== "string" ||
      !receipt.receiptId ||
      typeof receipt.incarnationId !== "string" ||
      !receipt.incarnationId ||
      typeof receipt.jobId !== "string" ||
      !receipt.jobId ||
      typeof receipt.idempotencyKey !== "string" ||
      !receipt.idempotencyKey ||
      typeof receipt.actorId !== "string" ||
      !receipt.actorId ||
      !Number.isInteger(receipt.epoch)
    ) {
      return rejectReconcile(rt, actorId, lane, decision, "missing_reconcile_identity");
    }
    if (decision.jobId !== undefined && decision.jobId !== unresolved.jobId) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_job_mismatch");
    }
    if (decision.idempotencyKey !== undefined && decision.idempotencyKey !== unresolved.idempotencyKey) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_idempotency_mismatch");
    }
    if (decision.incarnationId !== undefined && decision.incarnationId !== unresolved.oldIncarnationId) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_incarnation_mismatch");
    }
    if (decision.epoch !== undefined && decision.epoch !== unresolved.epoch) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_epoch_mismatch");
    }
    if (receipt.actorId !== actorId) {
      return rejectReconcile(rt, actorId, lane, decision, "actor_mismatch");
    }
    if (receipt.jobId !== unresolved.jobId) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_job_mismatch");
    }
    if (receipt.idempotencyKey !== unresolved.idempotencyKey) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_idempotency_mismatch");
    }
    if (receipt.incarnationId !== unresolved.oldIncarnationId) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_incarnation_mismatch");
    }
    if (receipt.epoch !== unresolved.epoch) {
      return rejectReconcile(rt, actorId, lane, decision, "reconcile_epoch_mismatch");
    }

    const receiptKey = makeReceiptKey(receipt.incarnationId, receipt.jobId, receipt.receiptId);
    if (rt.queue.seenReceiptKeys.has(receiptKey)) {
      return rejectReconcile(rt, actorId, lane, decision, "duplicate_receipt");
    }
    if (rt.queue.appliedIdempotencyKeys.has(unresolved.idempotencyKey)) {
      return rejectReconcile(rt, actorId, lane, decision, "duplicate_idempotency_key");
    }
    const oldJob = rt.queue.jobs.get(unresolved.jobId);
    if (oldJob && oldJob.status === "applied") {
      return rejectReconcile(rt, actorId, lane, decision, "already_applied");
    }
    if (receipt.ok === false || receipt.error) {
      return rejectReconcile(rt, actorId, lane, decision, "receipt_not_ok");
    }

    if (isCompact) {
      const valid =
        receipt.valid === true &&
        typeof receipt.memorySummary === "string" &&
        receipt.memorySummary.trim().length > 0 &&
        receipt.memorySummary.length <= rt.options.maxCompactSummaryLen;
      if (!valid) return rejectReconcile(rt, actorId, lane, decision, "malformed_compact");
      slot.memorySummary = receipt.memorySummary;
      slot.memoryVersion += 1;
      slot.compactStatus = "ok";
      slot.unresolvedCompact = null;
      slot.stats.compactsAccepted += 1;
    } else if (unresolved.kind === "wake_intent") {
      if (!receipt.intent || typeof receipt.intent !== "object" || typeof receipt.intent.op !== "string") {
        return rejectReconcile(rt, actorId, lane, decision, "malformed_intent");
      }
      slot.queuedIntent = {
        intent: JSON.parse(JSON.stringify(receipt.intent)),
        jobId: unresolved.jobId,
        receiptId: receipt.receiptId,
        dispatchedTick: unresolved.atTick,
      };
      slot.unresolvedWake = null;
      slot.mode = "idle";
      slot.stats.wakesAccepted += 1;
    } else {
      if (typeof receipt.source !== "string" || !receipt.source.trim()) {
        return rejectReconcile(rt, actorId, lane, decision, "missing_source");
      }
      const lang = receipt.lang || "py";
      let compiled;
      try {
        compiled = compileLogosSource(receipt.source, lang);
      } catch {
        return rejectReconcile(rt, actorId, lane, decision, "compile_error");
      }
      slot.vm = {
        source: receipt.source,
        lang,
        proc: logosVm.start(compiled, {
          maxTicks: receipt.maxTicks ?? rt.options.maxTicksPerWake,
          fuel: receipt.fuel ?? rt.options.fuel,
        }),
      };
      slot.unresolvedWake = null;
      slot.mode = "program_running";
      slot.stats.wakesAccepted += 1;
    }

    if (oldJob) {
      oldJob.status = "applied";
      oldJob.resolvedTick = rt.world.tick;
      oldJob.resolutionReason = "reconciled_applied";
    }
    rt.queue.seenReceiptKeys.add(receiptKey);
    rt.queue.appliedIdempotencyKeys.add(unresolved.idempotencyKey);
    rt.queue.reconciledDecisions.set(unresolved.jobId, {
      outcome,
      idempotencyKey: unresolved.idempotencyKey,
      oldIncarnationId: unresolved.oldIncarnationId,
      epoch: unresolved.epoch,
      receiptKey,
      atTick: rt.world.tick,
    });
    rt.dispatchLedger?.decisionsByJobId.set(unresolved.jobId, {
      outcome,
      idempotencyKey: unresolved.idempotencyKey,
      atTick: rt.world.tick,
    });
    rt.auditLog.push({
      tick: rt.world.tick,
      kind: "unknown_job_reconciled",
      actorId,
      lane,
      jobId: unresolved.jobId,
      idempotencyKey: unresolved.idempotencyKey,
      receiptKey,
      outcome,
    });
    return {
      ok: true,
      outcome,
      jobId: unresolved.jobId,
      idempotencyKey: unresolved.idempotencyKey,
    };
  }

  return rejectReconcile(rt, actorId, lane, decision, "invalid_outcome");
}

function enterSleep(rt, actorId, reason = "external_sleep_hook") {
  const slot = rt.creatures.get(actorId);
  const body = rt.world.bodies.get(actorId);
  if (!slot || !body || !body.alive || slot.mode === "dead") return false;
  slot.mode = "sleeping";
  slot.compactStatus = "none";
  rt.auditLog.push({ tick: rt.world.tick, kind: "creature_slept", actorId, reason });
  return true;
}

function wakeCreature(rt, actorId, reason = "external_wake_hook", { cancelCompact = false } = {}) {
  const slot = rt.creatures.get(actorId);
  const body = rt.world.bodies.get(actorId);
  if (!slot || !body || !body.alive || slot.mode === "dead") return false;
  if (cancelCompact && slot.activeCompactJobId) {
    const job = rt.queue.jobs.get(slot.activeCompactJobId);
    if (job && job.status === "in_flight") {
      job.status = "cancelled_superseded";
      job.resolvedTick = rt.world.tick;
      job.resolutionReason = "wake_cancelled_compact";
    }
    slot.activeCompactJobId = null;
    slot.activeCompactEpoch += 1;
    slot.compactStatus = "aborted";
  }
  if (slot.mode === "sleeping") {
    slot.mode = slot.unresolvedWake
      ? "unresolved_recovery"
      : slot.vm && !TERMINAL_VM_STATUSES.has(slot.vm.proc.status)
      ? "program_running"
      : "idle";
    rt.auditLog.push({ tick: rt.world.tick, kind: "creature_woken", actorId, reason });
    return true;
  }
  return false;
}

function revokeGrant(rt, actorId, op) {
  const body = rt.world.bodies.get(actorId);
  if (!body) return false;
  body.grants[op] = false;
  rt.auditLog.push({ tick: rt.world.tick, kind: "grant_revoked", actorId, op });
  return true;
}

// Unified fail-closed failure handler: any error that is not explicitly proven
// definiteNotSent is quarantined as unknown so it can never trigger auto-resend.
function handleAmbiguousFailure(
  rt,
  job,
  reason,
  { definiteNotSent = false, auditKind = "job_failed", receiptId = null } = {}
) {
  if (job.status !== "in_flight") {
    rt.auditLog.push({
      tick: rt.world.tick,
      kind: "worker_submit_late_error",
      actorId: job.actorId,
      jobId: job.jobId,
      priorStatus: job.status,
      reason,
    });
    return { accepted: false, reason: "job_not_in_flight" };
  }
  const slot = rt.creatures.get(job.actorId);
  const body = rt.world.bodies.get(job.actorId);
  if (!body || !body.alive || !slot || slot.mode === "dead") {
    job.status = "cancelled_dead";
    job.resolvedTick = rt.world.tick;
    job.resolutionReason = "actor_dead";
    clearJobPointer(slot, job);
    return { accepted: false, reason: "stale_dead" };
  }

  job.resolvedTick = rt.world.tick;
  job.resolutionReason = reason;
  clearJobPointer(slot, job);
  if (job.kind === "compact") slot.stats.compactsFailed += 1;
  else slot.stats.wakesFailed += 1;

  if (definiteNotSent) {
    job.status = "failed";
    if (job.kind === "compact") {
      slot.compactStatus = "failed";
    } else {
      slot.wakeRetries += 1;
      slot.nextWakeEligibleTick = rt.world.tick + rt.options.retryBackoffTicks;
    }
    const ledgerEntry = rt.dispatchLedger?.outboundByKey.get(job.idempotencyKey);
    if (ledgerEntry && ledgerEntry.jobId === job.jobId) {
      ledgerEntry.status = "definite_not_sent";
    }
  } else {
    job.status = "unknown_outcome_failed";
    quarantineUnknownOutcome(rt, slot, job, reason);
  }

  rt.auditLog.push({
    tick: rt.world.tick,
    kind: auditKind,
    actorId: job.actorId,
    jobId: job.jobId,
    jobKind: job.kind,
    receiptId,
    definiteNotSent,
    reason,
  });
  return { accepted: false, reason };
}

function invokeWorkerSubmit(rt, job, frozenRequest, deliver) {
  if (job.status !== "in_flight") return;
  const start = performance.now();
  try {
    // Strictly 2 arguments: immutable request + opaque deliver callback. Never passes rt/world.
    const maybePromise = rt.worker.submit(frozenRequest, deliver);
    const elapsedMs = performance.now() - start;
    if (elapsedMs > rt.options.maxSyncSubmitMs) {
      rt.queue.syncBlockWarnings += 1;
      rt.auditLog.push({
        tick: rt.world.tick,
        kind: "worker_sync_block_warning",
        actorId: job.actorId,
        jobId: job.jobId,
        elapsedMs: Math.round(elapsedMs * 100) / 100,
        maxSyncSubmitMs: rt.options.maxSyncSubmitMs,
      });
    }
    if (maybePromise && typeof maybePromise.then === "function") {
      maybePromise.then(null, (err) => {
        handleAmbiguousFailure(
          rt,
          job,
          `worker_submit_async_error: ${err?.message || String(err)}`,
          {
            definiteNotSent: err?.definiteNotSent === true,
            auditKind: "worker_submit_async_error",
          }
        );
      });
    }
  } catch (err) {
    handleAmbiguousFailure(
      rt,
      job,
      `worker_submit_error: ${err?.message || String(err)}`,
      {
        definiteNotSent: err?.definiteNotSent === true,
        auditKind: "worker_submit_error",
      }
    );
  }
}

function dispatchJob(rt, slot, kind, payload, stalePolicyOverride = null) {
  const body = rt.world.bodies.get(slot.id);
  const jobSeq = rt.queue.nextJobSeq++;
  const isCompact = kind === "compact";
  const epoch = isCompact ? ++slot.activeCompactEpoch : ++slot.activeWakeEpoch;
  const timeoutTicks = isCompact ? rt.options.compactTimeoutTicks : rt.options.timeoutTicks;
  const jobId = `job-${rt.incarnationId.slice(0, 8)}-g${rt.runGeneration}-${jobSeq}`;
  const snapshotWorldDigest = completeWorldDigest(rt.world);
  const idempotencyKey = sha256Hex(
    canonicalJson({
      actorId: slot.id,
      kind,
      epoch,
      snapshotTick: rt.world.tick,
      snapshotWorldDigest,
      memoryVersion: slot.memoryVersion,
    })
  );

  const frozenPayload = deepFreeze(JSON.parse(JSON.stringify(payload)));
  const job = {
    incarnationId: rt.incarnationId,
    runGeneration: rt.runGeneration,
    jobId,
    idempotencyKey,
    kind,
    actorId: slot.id,
    epoch,
    dispatchTick: rt.world.tick,
    deadlineTick: rt.world.tick + timeoutTicks,
    snapshotTick: rt.world.tick,
    snapshotPos: { x: body.x, z: body.z },
    stalePolicy: stalePolicyOverride ? { ...stalePolicyOverride } : { ...rt.options.stalePolicy },
    status: "in_flight",
    payload: frozenPayload,
    resolvedTick: null,
    resolutionReason: null,
  };
  if (rt.dispatchLedger) {
    const prior = rt.dispatchLedger.outboundByKey.get(idempotencyKey);
    if (prior && prior.status !== "definite_not_sent") {
      job.status = "blocked_duplicate_outbound";
      job.resolvedTick = rt.world.tick;
      job.resolutionReason = "duplicate_outbound_blocked";
      rt.dispatchLedger.blockedSubmits.push({
        jobId,
        idempotencyKey,
        priorJobId: prior.jobId,
        actorId: slot.id,
        atTick: rt.world.tick,
      });
      rt.queue.jobs.set(jobId, job);
      quarantineUnknownOutcome(rt, slot, job, "duplicate_outbound_blocked");
      return job;
    }
    rt.dispatchLedger.outboundByKey.set(idempotencyKey, {
      jobId,
      incarnationId: rt.incarnationId,
      actorId: slot.id,
      kind,
      status: "outbound_pending",
      atTick: rt.world.tick,
    });
  }

  rt.queue.jobs.set(jobId, job);

  if (isCompact) {
    slot.activeCompactJobId = jobId;
    slot.compactStatus = "pending";
    slot.stats.compactsDispatched += 1;
  } else {
    slot.activeWakeJobId = jobId;
    slot.mode = "awaiting_wake";
    slot.stats.wakesDispatched += 1;
  }

  rt.auditLog.push({
    tick: rt.world.tick,
    kind: "job_dispatched",
    actorId: slot.id,
    incarnationId: rt.incarnationId,
    runGeneration: rt.runGeneration,
    jobId,
    idempotencyKey,
    jobKind: kind,
    epoch,
    deadlineTick: job.deadlineTick,
  });

  if (rt.worker && typeof rt.worker.submit === "function") {
    const frozenRequest = deepFreeze({
      incarnationId: job.incarnationId,
      runGeneration: job.runGeneration,
      jobId: job.jobId,
      idempotencyKey: job.idempotencyKey,
      kind: job.kind,
      actorId: job.actorId,
      epoch: job.epoch,
      dispatchTick: job.dispatchTick,
      deadlineTick: job.deadlineTick,
      payload: JSON.parse(JSON.stringify(payload)),
    });
    const deliver = (receipt, opts = {}) => {
      const readyAtTick = opts.readyAtTick !== undefined ? opts.readyAtTick : rt.world.tick;
      if (readyAtTick < job.dispatchTick) {
        throw new Error(`Receipt readyAtTick (${readyAtTick}) cannot precede dispatchTick (${job.dispatchTick})`);
      }
      scheduleReceipt(rt, receipt, readyAtTick, opts.wallTimeMs ?? Date.now());
    };

    if (rt.options.dispatchMode === "deferred") {
      setImmediate(() => invokeWorkerSubmit(rt, job, frozenRequest, deliver));
    } else {
      rt.queue.lastTickSyncSubmits += 1;
      invokeWorkerSubmit(rt, job, frozenRequest, deliver);
    }
  }
  return job;
}

function verifyRuntimeInvariants(rt) {
  const inflightWakeByActor = new Map();
  const inflightCompactByActor = new Map();

  for (const job of rt.queue.jobs.values()) {
    if (job.status === "applied" && !rt.queue.appliedIdempotencyKeys.has(job.idempotencyKey)) {
      throw new Error(`Applied job ${job.jobId} missing idempotencyKey in appliedIdempotencyKeys`);
    }
    if (job.status !== "in_flight") continue;
    const body = rt.world.bodies.get(job.actorId);
    if (!body || !body.alive) {
      throw new Error(`Dead/missing actor ${job.actorId} has in_flight job ${job.jobId}`);
    }
    if (job.kind === "compact") {
      if (inflightCompactByActor.has(job.actorId)) {
        throw new Error(`Actor ${job.actorId} has >1 in_flight compact jobs`);
      }
      inflightCompactByActor.set(job.actorId, job);
    } else {
      if (inflightWakeByActor.has(job.actorId)) {
        throw new Error(`Actor ${job.actorId} has >1 in_flight wake jobs`);
      }
      inflightWakeByActor.set(job.actorId, job);
    }
  }

  for (const slot of rt.creatures.values()) {
    const body = rt.world.bodies.get(slot.id);
    if (!body.alive) {
      if (slot.mode !== "dead") throw new Error(`Dead body ${slot.id} has mode=${slot.mode}`);
      if (
        slot.activeWakeJobId ||
        slot.activeCompactJobId ||
        slot.queuedIntent ||
        slot.unresolvedWake ||
        slot.unresolvedCompact
      ) {
        throw new Error(`Dead body ${slot.id} retains active job, unresolved hold, or queued intent`);
      }
      continue;
    }
    if (slot.mode === "unresolved_recovery" && !slot.unresolvedWake) {
      throw new Error(`Actor ${slot.id} in unresolved_recovery without unresolvedWake`);
    }
    if (slot.unresolvedWake && slot.mode !== "unresolved_recovery" && slot.mode !== "sleeping") {
      throw new Error(`Actor ${slot.id} has unresolvedWake but mode=${slot.mode}`);
    }
    for (const [label, u] of [["unresolvedWake", slot.unresolvedWake], ["unresolvedCompact", slot.unresolvedCompact]]) {
      if (!u) continue;
      if (
        typeof u.jobId !== "string" || !u.jobId ||
        typeof u.idempotencyKey !== "string" || !u.idempotencyKey ||
        typeof u.oldIncarnationId !== "string" || !u.oldIncarnationId ||
        !Number.isInteger(u.epoch)
      ) {
        throw new Error(`Actor ${slot.id} has incomplete ${label} identity`);
      }
    }
    if (slot.activeWakeJobId) {
      const j = rt.queue.jobs.get(slot.activeWakeJobId);
      if (!j || j.status !== "in_flight" || j.actorId !== slot.id || j.epoch !== slot.activeWakeEpoch) {
        throw new Error(`Actor ${slot.id} has inconsistent activeWakeJobId=${slot.activeWakeJobId}`);
      }
    }
    if (slot.activeCompactJobId) {
      const j = rt.queue.jobs.get(slot.activeCompactJobId);
      if (!j || j.status !== "in_flight" || j.actorId !== slot.id || j.epoch !== slot.activeCompactEpoch) {
        throw new Error(`Actor ${slot.id} has inconsistent activeCompactJobId=${slot.activeCompactJobId}`);
      }
    }
  }

  for (const [jobId, rec] of rt.queue.reconciledDecisions.entries()) {
    if (rec.outcome === "apply_reconciled" && !rt.queue.appliedIdempotencyKeys.has(rec.idempotencyKey)) {
      throw new Error(`Reconciled applied job ${jobId} missing idempotencyKey in appliedIdempotencyKeys`);
    }
  }
  for (const entry of rt.auditLog) {
    if (entry.kind === "receipt_applied" && typeof entry.receiptKey === "string") {
      if (!rt.queue.seenReceiptKeys.has(entry.receiptKey)) {
        throw new Error(`Applied receiptKey ${entry.receiptKey} missing from seenReceiptKeys`);
      }
    }
  }
  return true;
}

function stepRuntimeTick(rt, hooks = {}) {
  const tickStart = rt.world.tick;
  const wallStartMs = Date.now();
  rt.queue.lastTickSyncSubmits = 0;

  // Phase 1: Drain arrived receipts ready at current tick
  const drainedPhase1 = drainReadyReceipts(rt, hooks);

  // Phase 2: Sweep timed-out in_flight jobs (quarantined as unknown by default)
  const expiredIds = sweepExpiredJobs(rt);

  // Phase 3: External hooks & spatial-order async dispatch
  if (hooks.onTickStart) hooks.onTickStart(rt, tickStart);

  const aliveBodies = [...rt.world.bodies.values()]
    .filter((b) => b.alive)
    .sort((a, b) => a.z - b.z || a.x - b.x);

  const dispatchedIds = [];
  for (const body of aliveBodies) {
    const slot = rt.creatures.get(body.id);
    if (!slot || slot.mode === "dead") continue;

    const wantCompact =
      slot.mode === "sleeping" &&
      !slot.activeCompactJobId &&
      !slot.unresolvedCompact &&
      slot.compactStatus === "none" &&
      (hooks.shouldCompact ? hooks.shouldCompact(rt, slot) : true);

    if (wantCompact) {
      const compactJob = dispatchJob(rt, slot, "compact", {
        previousMemorySummary: slot.memorySummary,
        memoryVersion: slot.memoryVersion,
        tick: rt.world.tick,
      });
      dispatchedIds.push(compactJob.jobId);
    }

    const vmNeedsWake = !slot.vm || TERMINAL_VM_STATUSES.has(slot.vm.proc.status);
    const wakeEligible =
      slot.mode !== "sleeping" &&
      slot.mode !== "unresolved_recovery" &&
      !slot.unresolvedWake &&
      !slot.activeWakeJobId &&
      !slot.queuedIntent &&
      vmNeedsWake &&
      rt.world.tick >= slot.nextWakeEligibleTick &&
      slot.wakeRetries <= rt.options.maxWakeRetries;

    if (wakeEligible) {
      const simObs = repairSim.observe(rt.world, body.id);
      const view = adapter.projectView(simObs, slot.spawn);
      const wakeKind = hooks.wakeKindFor ? hooks.wakeKindFor(rt, slot) : rt.options.wakeKind;
      const job = dispatchJob(rt, slot, wakeKind, {
        view,
        memorySummary: slot.memorySummary,
        memoryVersion: slot.memoryVersion,
      });
      dispatchedIds.push(job.jobId);
    }
  }

  // Zero-delay synchronous mock drain (never awaits Promises!)
  const drainedPhase3 = drainReadyReceipts(rt, hooks);

  // Phase 4: Local VM execution & authoritative world settlement
  const eventStart = rt.world.events.length;
  const actorActions = {};
  const policies = {};

  for (const body of aliveBodies) {
    const slot = rt.creatures.get(body.id);
    policies[body.id] = (simObs) => {
      if (!slot || slot.mode === "sleeping" || slot.mode === "dead") {
        if (slot) slot.stats.waitsWhileAsync += 1;
        actorActions[body.id] = { mode: "wait_sleeping", intent: { op: "wait" } };
        return { op: "wait" };
      }
      if (slot.queuedIntent) {
        const qi = slot.queuedIntent;
        slot.queuedIntent = null;
        slot.stats.actionsSubmitted += 1;
        actorActions[body.id] = {
          mode: "queued_intent",
          jobId: qi.jobId,
          dispatchedTick: qi.dispatchedTick,
          intent: qi.intent,
        };
        return qi.intent;
      }
      if (slot.vm && slot.vm.proc.status === "ready") {
        const view = adapter.projectView(simObs, slot.spawn);
        const step = logosVm.resume(slot.vm.proc, { sense: () => view, allowInvent: false });
        if (step.intent) {
          const translated = adapter.translateIntent(step.intent);
          slot.stats.actionsSubmitted += 1;
          actorActions[body.id] = { mode: "vm_intent", intent: translated };
          return translated;
        }
        actorActions[body.id] = { mode: `vm_${slot.vm.proc.status}`, intent: { op: "wait" } };
        return { op: "wait" };
      }
      slot.stats.waitsWhileAsync += 1;
      actorActions[body.id] = { mode: `wait_${slot.mode}`, intent: { op: "wait" } };
      return { op: "wait" };
    };
  }

  repairSim.stepTick(rt.world, policies);
  if (rt.world.tick !== tickStart + 1) {
    throw new Error(`Tick did not advance monotonically: ${tickStart} -> ${rt.world.tick}`);
  }

  const tickEvents = rt.world.events.slice(eventStart);
  const outcomes = {};
  for (const body of rt.world.bodies.values()) {
    const slot = rt.creatures.get(body.id);
    if (actorActions[body.id]) {
      outcomes[body.id] = {
        ...actorActions[body.id],
        lastResult: body.lastResult ? JSON.parse(JSON.stringify(body.lastResult)) : null,
        aliveAfter: body.alive,
      };
    }
    if (!body.alive && slot.mode !== "dead") {
      slot.mode = "dead";
      slot.queuedIntent = null;
      slot.unresolvedWake = null;
      slot.unresolvedCompact = null;
      for (const jobId of [slot.activeWakeJobId, slot.activeCompactJobId]) {
        if (!jobId) continue;
        const job = rt.queue.jobs.get(jobId);
        if (job && job.status === "in_flight") {
          job.status = "cancelled_dead";
          job.resolvedTick = rt.world.tick;
          job.resolutionReason = "actor_died";
        }
      }
      slot.activeWakeJobId = null;
      slot.activeCompactJobId = null;
      rt.auditLog.push({ tick: rt.world.tick, kind: "creature_died", actorId: body.id });
    } else if (slot.vm && (slot.vm.proc.status === "awaiting_settlement" || slot.vm.proc.status === "preempted")) {
      logosVm.deliver(slot.vm.proc, adapter.normalizeReceipt(body.lastResult, rt.world.tick));
    }
  }

  repairSim.verifyInvariants(rt.world);
  verifyRuntimeInvariants(rt);

  const inFlightJobs = [...rt.queue.jobs.values()]
    .filter((j) => j.status === "in_flight")
    .map((j) => ({ jobId: j.jobId, actorId: j.actorId, kind: j.kind, epoch: j.epoch }));

  const tickRecord = {
    tick: tickStart,
    tickAfter: rt.world.tick,
    wallStartMs,
    wallEndMs: Date.now(),
    receiptsDrained: drainedPhase1.length + drainedPhase3.length,
    dispatchedIds,
    expiredIds,
    syncSubmitsInTick: rt.queue.lastTickSyncSubmits,
    syncBlockWarnings: rt.queue.syncBlockWarnings,
    inFlightAfterTick: inFlightJobs,
    actors: outcomes,
    eventCount: tickEvents.length,
    simFingerprintAfter: repairSim.fingerprint(rt.world),
  };
  rt.tickLog.push(tickRecord);

  if (rt.options.logPath) {
    fs.mkdirSync(path.dirname(rt.options.logPath), { recursive: true });
    fs.appendFileSync(rt.options.logPath, JSON.stringify(tickRecord) + "\n", "utf8");
  }
  return tickRecord;
}

function runDeterministic(rt, { ticks, hooks = {}, stopAtTick = null } = {}) {
  const records = [];
  for (let i = 0; i < ticks; i++) {
    if (stopAtTick !== null && rt.world.tick >= stopAtTick) break;
    records.push(stepRuntimeTick(rt, hooks));
  }
  return records;
}

async function runWallClockAsync(rt, { ticks, tickIntervalMs = 20, hooks = {} } = {}) {
  const records = [];
  for (let i = 0; i < ticks; i++) {
    records.push(stepRuntimeTick(rt, hooks));
    if (i + 1 < ticks) {
      await new Promise((resolve) => setTimeout(resolve, tickIntervalMs));
    }
  }
  return records;
}

function createSummary(rt) {
  const creatures = {};
  for (const [id, slot] of rt.creatures.entries()) {
    const body = rt.world.bodies.get(id);
    creatures[id] = {
      alive: body.alive,
      x: body.x,
      z: body.z,
      E: Math.round(body.E * 1e4) / 1e4,
      S: Math.round(body.S * 1e4) / 1e4,
      mode: slot.mode,
      memoryVersion: slot.memoryVersion,
      compactStatus: slot.compactStatus,
      unresolvedWake: slot.unresolvedWake,
      unresolvedCompact: slot.unresolvedCompact,
      stats: slot.stats,
    };
  }
  return {
    tick: rt.world.tick,
    incarnationId: rt.incarnationId,
    previousIncarnationIds: [...rt.previousIncarnationIds],
    runGeneration: rt.runGeneration,
    simFingerprint: repairSim.fingerprint(rt.world),
    stats: { ...rt.world.stats },
    creatures,
    totalJobs: rt.queue.jobs.size,
    inFlightCount: [...rt.queue.jobs.values()].filter((j) => j.status === "in_flight").length,
    syncBlockWarnings: rt.queue.syncBlockWarnings,
    globalRejections: { ...rt.queue.globalRejections },
  };
}

module.exports = {
  createRuntime,
  createDispatchLedger,
  assertOfflineWorker,
  makeReceiptKey,
  scheduleReceipt,
  submitImmediateReceipt,
  processReceipt,
  reconcileUnknownJob,
  enterSleep,
  wakeCreature,
  revokeGrant,
  stepRuntimeTick,
  verifyRuntimeInvariants,
  runDeterministic,
  runWallClockAsync,
  createSummary,
};
