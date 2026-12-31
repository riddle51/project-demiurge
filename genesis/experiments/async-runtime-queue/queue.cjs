// Minimal verifiable asynchronous runtime queue decoupling World Tick from
// Creature model Wake requests and Compact jobs.
//
// Sole world/physics authority: unmodified creature-bootstrap-repair/sim.cjs.
// Sole LOGOS view/intent/receipt boundary: unmodified creature-logos-integration-audit/adapter.cjs
// and unmodified logos-creature-boundary/{vm,parse_py,parse_js}.cjs.
//
// No Dream mechanism and no formal sleep-recovery, hunger, zero-energy, or stimulus-threshold
// rules are implemented here. While sleeping, compacting, or awaiting a model receipt, the body
// submits { op: "wait" } to sim.cjs; sleep/compact/wake signals enter strictly via external hooks.
//
// Provenance (per AGENTS.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Adapted from genesis/experiments/creature-logos-integration-audit/adapter.cjs (f63fd713e8e7454d7b9c19773f81bf3fd04b5253)
// - Adapted from genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs (040f092bd30b212e86d1be48236653fbd0a71558)
// - Compared against genesis/tests/compact-rest.test.cjs (epoch-gated non-blocking compact/rest contract)
// - Inspired by SWARM_STEP (fuel-bounded cooperative step yields) and PZ_PARALLEL (shared-snapshot simultaneous settlement).
// - Original project research design; zero external dependencies, zero paid model calls, zero credential access.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const adapter = require("../creature-logos-integration-audit/adapter.cjs");
const logosVm = require("../logos-creature-boundary/vm.cjs");
const { compileLogosSource } = require("./checkpoint.cjs");

const TERMINAL_VM_STATUSES = new Set(["done", "return", "horizon", "fault"]);

function deepFreeze(value) {
  return adapter.deepFreeze(value);
}

function createCreatureSlot(bodySpec) {
  return {
    id: bodySpec.id,
    spawn: { x: bodySpec.x, z: bodySpec.z },
    mode: "idle", // "idle" | "program_running" | "awaiting_wake" | "sleeping" | "dead"
    vm: null, // null | { source, lang, proc }
    queuedIntent: null, // null | { intent, jobId, receiptId, dispatchedTick }
    memorySummary: "",
    memoryVersion: 0,
    compactStatus: "none", // "none" | "pending" | "ok" | "failed" | "aborted"
    activeWakeEpoch: 0,
    activeCompactEpoch: 0,
    activeWakeJobId: null,
    activeCompactJobId: null,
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
    stalePolicy: {
      maxTickLag: options.stalePolicy?.maxTickLag ?? null,
      invalidateOnSelfMoved: options.stalePolicy?.invalidateOnSelfMoved ?? false,
    },
    logPath: options.logPath ?? null,
  };
  return {
    world,
    startTick: world.tick,
    runGeneration: options.runGeneration ?? 1,
    options: rtOptions,
    creatures,
    queue: {
      nextJobSeq: 1,
      nextDeliverySeq: 1,
      jobs: new Map(),
      pendingInbox: [], // [{ readyAtTick, deliverySeq, wallTimeMs, receipt }]
      seenReceiptIds: new Set(),
      globalRejections: {},
    },
    worker: options.worker ?? null,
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

// Clear active slot pointer when a job reaches a terminal state without disturbing unrelated jobs.
function clearJobPointer(slot, job) {
  if (!slot) return;
  if (job.kind === "compact") {
    if (slot.activeCompactJobId === job.jobId) slot.activeCompactJobId = null;
  } else {
    if (slot.activeWakeJobId === job.jobId) slot.activeWakeJobId = null;
    if (slot.mode === "awaiting_wake") slot.mode = "idle";
  }
}

// Strict ordered receipt admission gate. Never mutates world physics directly;
// wake_intent only queues an intent for settlement-time re-verification inside sim.cjs.
function processReceipt(rt, receipt, hooks = {}) {
  if (!receipt || typeof receipt !== "object") {
    return recordRejection(rt, null, receipt, "malformed_receipt");
  }
  const receiptId = receipt.receiptId;
  const jobId = receipt.jobId;
  const actorId = receipt.actorId;

  // 1. Deduplication by receiptId
  if (typeof receiptId === "string" && rt.queue.seenReceiptIds.has(receiptId)) {
    return recordRejection(rt, actorId, receipt, "duplicate");
  }

  // 2. Job existence & actor ownership match
  const job = typeof jobId === "string" ? rt.queue.jobs.get(jobId) : null;
  if (!job) {
    return recordRejection(rt, actorId, receipt, "unknown_job");
  }
  if (job.actorId !== actorId) {
    return recordRejection(rt, actorId, receipt, "actor_mismatch", { expectedActor: job.actorId });
  }
  const slot = rt.creatures.get(job.actorId);
  const body = rt.world.bodies.get(job.actorId);

  // 3. Terminal job check
  if (job.status !== "in_flight") {
    if (job.status === "applied") {
      return recordRejection(rt, job.actorId, receipt, "duplicate_job_terminal");
    }
    if (job.status === "expired") {
      return recordRejection(rt, job.actorId, receipt, "late_expired");
    }
    if (job.status === "cancelled_dead") {
      return recordRejection(rt, job.actorId, receipt, "stale_dead");
    }
    if (job.status === "aborted_process_stop") {
      return recordRejection(rt, job.actorId, receipt, "stale_generation");
    }
    return recordRejection(rt, job.actorId, receipt, "stale_superseded", { jobStatus: job.status });
  }

  // 4. Process generation check
  if (receipt.runGeneration !== undefined && receipt.runGeneration !== rt.runGeneration) {
    return recordRejection(rt, job.actorId, receipt, "stale_generation", {
      expectedGeneration: rt.runGeneration,
      gotGeneration: receipt.runGeneration,
    });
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
  if (receipt.epoch !== activeEpoch || job.epoch !== receipt.epoch) {
    return recordRejection(rt, job.actorId, receipt, "stale_epoch", {
      expectedEpoch: activeEpoch,
      gotEpoch: receipt.epoch,
    });
  }

  // 7. Deadline / Late check
  if (rt.world.tick > job.deadlineTick) {
    job.status = "expired";
    job.resolvedTick = rt.world.tick;
    job.resolutionReason = "late_expired";
    clearJobPointer(slot, job);
    if (job.kind === "compact") {
      slot.stats.compactsExpired += 1;
      slot.compactStatus = "failed";
    } else {
      slot.stats.wakesExpired += 1;
      slot.wakeRetries += 1;
      slot.nextWakeEligibleTick = rt.world.tick + rt.options.retryBackoffTicks;
    }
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
  if (receipt.ok === false || receipt.error) {
    job.status = "failed";
    job.resolvedTick = rt.world.tick;
    job.resolutionReason = receipt.error ? String(receipt.error) : "transport_error";
    clearJobPointer(slot, job);
    if (job.kind === "compact") {
      slot.stats.compactsFailed += 1;
      slot.compactStatus = "failed";
    } else {
      slot.stats.wakesFailed += 1;
      slot.wakeRetries += 1;
      slot.nextWakeEligibleTick = rt.world.tick + rt.options.retryBackoffTicks;
    }
    rt.auditLog.push({
      tick: rt.world.tick,
      kind: "job_failed",
      actorId: job.actorId,
      jobId: job.jobId,
      jobKind: job.kind,
      receiptId: receiptId ?? null,
      reason: job.resolutionReason,
    });
    return { accepted: false, reason: job.resolutionReason };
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
      return recordRejection(rt, job.actorId, receipt, "compile_error", {
        message: err.message,
      });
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
      receiptId: receiptId ?? null,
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
  if (typeof receiptId === "string") {
    rt.queue.seenReceiptIds.add(receiptId);
  }
  rt.auditLog.push({
    tick: rt.world.tick,
    kind: "receipt_applied",
    actorId: job.actorId,
    jobId: job.jobId,
    jobKind: job.kind,
    receiptId: receiptId ?? null,
    dispatchTick: job.dispatchTick,
  });
  return { accepted: true, jobId: job.jobId, kind: job.kind };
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
      job.status = "expired";
      job.resolvedTick = rt.world.tick;
      job.resolutionReason = "timeout";
      const slot = rt.creatures.get(job.actorId);
      clearJobPointer(slot, job);
      if (slot) {
        if (job.kind === "compact") {
          slot.stats.compactsExpired += 1;
          slot.compactStatus = "failed";
        } else {
          slot.stats.wakesExpired += 1;
          slot.wakeRetries += 1;
          slot.nextWakeEligibleTick = rt.world.tick + rt.options.retryBackoffTicks;
        }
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
    slot.mode = slot.vm && !TERMINAL_VM_STATUSES.has(slot.vm.proc.status) ? "program_running" : "idle";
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

function dispatchJob(rt, slot, kind, payload, stalePolicyOverride = null) {
  const body = rt.world.bodies.get(slot.id);
  const jobId = `job-${rt.queue.nextJobSeq++}`;
  const isCompact = kind === "compact";
  const epoch = isCompact ? ++slot.activeCompactEpoch : ++slot.activeWakeEpoch;
  const timeoutTicks = isCompact ? rt.options.compactTimeoutTicks : rt.options.timeoutTicks;

  const job = {
    jobId,
    kind,
    actorId: slot.id,
    runGeneration: rt.runGeneration,
    epoch,
    dispatchTick: rt.world.tick,
    deadlineTick: rt.world.tick + timeoutTicks,
    snapshotTick: rt.world.tick,
    snapshotPos: { x: body.x, z: body.z },
    snapshotGrants: { ...body.grants },
    stalePolicy: stalePolicyOverride ? { ...stalePolicyOverride } : { ...rt.options.stalePolicy },
    status: "in_flight",
    payload: deepFreeze(payload),
    resolvedTick: null,
    resolutionReason: null,
  };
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
    jobId,
    jobKind: kind,
    epoch,
    deadlineTick: job.deadlineTick,
  });

  if (rt.worker && typeof rt.worker.submit === "function") {
    const deliver = (receipt, { readyAtTick = rt.world.tick, wallTimeMs = Date.now() } = {}) => {
      scheduleReceipt(rt, receipt, readyAtTick, wallTimeMs);
    };
    rt.worker.submit(job, deliver, rt);
  }
  return job;
}

function verifyRuntimeInvariants(rt) {
  const inflightWakeByActor = new Map();
  const inflightCompactByActor = new Map();

  for (const job of rt.queue.jobs.values()) {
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
      if (slot.activeWakeJobId || slot.activeCompactJobId || slot.queuedIntent) {
        throw new Error(`Dead body ${slot.id} retains active job or queued intent`);
      }
      continue;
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

  // Every applied job with a receiptId recorded in auditLog must stay in seenReceiptIds.
  for (const entry of rt.auditLog) {
    if (entry.kind === "receipt_applied" && typeof entry.receiptId === "string") {
      if (!rt.queue.seenReceiptIds.has(entry.receiptId)) {
        throw new Error(`Applied receiptId ${entry.receiptId} missing from seenReceiptIds`);
      }
    }
  }
  return true;
}

// Execute one non-blocking World Tick with strict 4-phase runtime ordering:
//   Phase 1: Drain arrived receipts ready at current tick
//   Phase 2: Sweep timed-out in_flight jobs
//   Phase 3: Apply external boundary hooks, dispatch async wake/compact jobs (spatial order),
//            and immediately drain any zero-delay mock receipts ready at current tick
//   Phase 4: Execute ready local VMs / queued intents via unmodified repairSim.stepTick(),
//            deliver normalized settlement receipts, sync deaths, verify invariants, log tick
function stepRuntimeTick(rt, hooks = {}) {
  const tickStart = rt.world.tick;
  const wallStartMs = Date.now();

  // Phase 1
  const drainedPhase1 = drainReadyReceipts(rt, hooks);

  // Phase 2
  const expiredIds = sweepExpiredJobs(rt);

  // Phase 3
  if (hooks.onTickStart) hooks.onTickStart(rt, tickStart);

  const aliveBodies = [...rt.world.bodies.values()]
    .filter((b) => b.alive)
    .sort((a, b) => a.z - b.z || a.x - b.x);

  const dispatchedIds = [];
  for (const body of aliveBodies) {
    const slot = rt.creatures.get(body.id);
    if (!slot || slot.mode === "dead") continue;

    // External Compact trigger (only while sleeping; no formal sleep/stimulus threshold hardcoded)
    const wantCompact =
      slot.mode === "sleeping" &&
      !slot.activeCompactJobId &&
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

    // Wake dispatch (never blocks world tick; only when awake, no active wake, no queued intent)
    const vmNeedsWake = !slot.vm || TERMINAL_VM_STATUSES.has(slot.vm.proc.status);
    const wakeEligible =
      slot.mode !== "sleeping" &&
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

  // Deliver settlement receipts back to VMs & synchronize deaths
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
      stats: slot.stats,
    };
  }
  return {
    tick: rt.world.tick,
    runGeneration: rt.runGeneration,
    simFingerprint: repairSim.fingerprint(rt.world),
    stats: { ...rt.world.stats },
    creatures,
    totalJobs: rt.queue.jobs.size,
    inFlightCount: [...rt.queue.jobs.values()].filter((j) => j.status === "in_flight").length,
    globalRejections: { ...rt.queue.globalRejections },
  };
}

module.exports = {
  createRuntime,
  scheduleReceipt,
  submitImmediateReceipt,
  processReceipt,
  enterSleep,
  wakeCreature,
  revokeGrant,
  stepRuntimeTick,
  verifyRuntimeInvariants,
  runDeterministic,
  runWallClockAsync,
  createSummary,
};
