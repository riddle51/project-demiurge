// Checkpoint serialization, complete SHA-256 digests, and atomic I/O
// for the isolated asynchronous multi-Creature runtime queue research module.
//
// Schema v2 boundaries (following independent audit of c0177507):
// - Mints a fresh incarnationId (UUID) and increments runGeneration on every stop/crash recovery
//   so restoring the same snapshot twice never reuses jobId/idempotencyKey identity.
// - Quarantines in-flight jobs on crash/stop as unknown_outcome_stopped instead of auto-resending
//   unless explicitly confirmed cancelled.
// - Explicitly defers general mid-execution VM heap serialization (object aliasing / frozen flags):
//   serializeCheckpoint() fails closed if a live VM exists unless { allowDropLiveVms: true } is
//   passed, and preserve_inflight refuses checkpoints with dropped live VMs.
// - Complete world digest covers all sim.cjs config/map/ledger/ref/conflictCounts/item fields.
//
// Provenance (per AGENTS.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Adapted from genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs (040f092bd30b212e86d1be48236653fbd0a71558)
// - Compared against genesis/experiments/creature-bootstrap-repair/sim.cjs:fingerprint()
// - Inspired by SWARM_STEP and PZ_PARALLEL (checkpoint/snapshot boundaries).
// - Original project research design; zero external dependencies, zero paid model calls, zero credential access.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const logosVm = require("../logos-creature-boundary/vm.cjs");
const { parsePy } = require("../logos-creature-boundary/parse_py.cjs");
const { parseJs } = require("../logos-creature-boundary/parse_js.cjs");

const SCHEMA_VERSION = 2;
const TERMINAL_VM_STATUSES = new Set(["done", "return", "horizon", "fault"]);

function sha256Hex(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

function canonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return "[" + value.map((v) => canonicalJson(v)).join(",") + "]";
  }
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function compileLogosSource(source, lang = "py") {
  const ast = lang === "js" ? parseJs(source) : parsePy(source);
  return logosVm.compileProgram(ast);
}

function isVmLive(vmEntry) {
  return Boolean(vmEntry && !TERMINAL_VM_STATUSES.has(vmEntry.proc.status));
}

// Fail-closed gate keeping this isolated research runtime strictly offline.
function assertOfflineWorker(worker, options = {}) {
  if (options?.allowRealModel === true || worker?.isRealModel === true) {
    throw new Error(
      "EXTERNAL_EXECUTION_DISABLED: offline mock/frozen-sample runtime forbids real external model execution"
    );
  }
}

function createDispatchLedger() {
  return {
    outboundByKey: new Map(),
    decisionsByJobId: new Map(),
    blockedSubmits: [],
  };
}

// Complete cryptographic world digest covering all state and physics config fields that
// govern future evolution of unmodified sim.cjs.
function completeWorldDigest(state) {
  const bodies = [...state.bodies.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((b) => {
      const heldTypes = repairSim
        .inventoryOf(state, b.id)
        .map((it) => it.type)
        .sort();
      return {
        id: b.id,
        x: b.x,
        z: b.z,
        alive: b.alive,
        L: round6(b.L),
        E: round6(b.E),
        C: round6(b.C),
        S: round6(b.S),
        sAnchor: b.sAnchor,
        sAnchorTick: b.sAnchorTick,
        capacity: b.capacity,
        visibility: b.visibility,
        tactileSense: b.tactileSense,
        grants: { ...b.grants },
        heldItemTypes: heldTypes,
        lastResult: b.lastResult ?? null,
        energyLedger: {
          initial: round6(b.energyLedger.initial),
          intake: round6(b.energyLedger.intake),
          spent: round6(b.energyLedger.spent),
          clippedOrLost: round6(b.energyLedger.clippedOrLost),
        },
      };
    });

  const bushes = [...state.bushes.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((b) => ({
      id: b.id,
      x: b.x,
      z: b.z,
      berries: b.berries,
      max: b.max,
      regenEvery: b.regenEvery,
      regenAmount: b.regenAmount,
      phase: b.phase,
      initial: b.initial,
      regenerated: b.regenerated,
    }));

  const items = [...state.items.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((it) => ({
      id: it.id,
      type: it.type,
      loc: it.loc,
    }));

  const refs = [...state.refs.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([id, table]) => ({
      id,
      seq: { ...table.seq },
      toLocal: [...table.toLocal.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    }));

  const conflictCounts = [...state.conflictCounts.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  );

  const initialItemsByType = [...state.ledger.initialItemsByType.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([type, idSet]) => [type, [...idSet].sort()]);

  return sha256Hex(
    canonicalJson({
      tick: state.tick,
      width: state.width,
      height: state.height,
      map: state.map,
      visibility: state.visibility,
      tactileSense: state.tactileSense,
      contact: state.contact,
      halfLife: state.halfLife,
      sliceCost: state.sliceCost,
      moveCost: state.moveCost,
      berryNutrition: state.berryNutrition,
      initialConflictOffset: state.initialConflictOffset,
      nextWorldItemSeq: state.nextWorldItemSeq,
      conflictCounts,
      refs,
      bodies,
      bushes,
      items,
      stats: state.stats,
      ledger: {
        initialBushBerries: state.ledger.initialBushBerries,
        initialItemsByType,
        initialTotalE: round6(state.ledger.initialTotalE),
        totalIntakeE: round6(state.ledger.totalIntakeE),
        totalSpentE: round6(state.ledger.totalSpentE),
        totalClippedOrLostE: round6(state.ledger.totalClippedOrLostE),
      },
    })
  );
}

// Digest of the non-world runtime scheduling state plus worldDigest.
function completeRuntimeDigest(rt) {
  const creatures = [...rt.creatures.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((c) => ({
      id: c.id,
      mode: c.mode,
      memoryVersion: c.memoryVersion,
      memorySummary: c.memorySummary,
      compactStatus: c.compactStatus,
      activeWakeEpoch: c.activeWakeEpoch,
      activeCompactEpoch: c.activeCompactEpoch,
      activeWakeJobId: c.activeWakeJobId,
      activeCompactJobId: c.activeCompactJobId,
      unresolvedWake: c.unresolvedWake,
      unresolvedCompact: c.unresolvedCompact,
      wakeRetries: c.wakeRetries,
      nextWakeEligibleTick: c.nextWakeEligibleTick,
      queuedIntent: c.queuedIntent,
      hasLiveVm: isVmLive(c.vm),
    }));

  const jobStatuses = {};
  for (const job of rt.queue.jobs.values()) {
    jobStatuses[job.status] = (jobStatuses[job.status] || 0) + 1;
  }

  return sha256Hex(
    canonicalJson({
      worldDigest: completeWorldDigest(rt.world),
      incarnationId: rt.incarnationId,
      runGeneration: rt.runGeneration,
      creatures,
      queue: {
        nextJobSeq: rt.queue.nextJobSeq,
        nextDeliverySeq: rt.queue.nextDeliverySeq,
        seenReceiptKeys: [...rt.queue.seenReceiptKeys].sort(),
        appliedIdempotencyKeys: [...rt.queue.appliedIdempotencyKeys].sort(),
        reconciledDecisions: [...rt.queue.reconciledDecisions.entries()].sort((a, b) =>
          a[0].localeCompare(b[0])
        ),
        jobStatuses,
      },
    })
  );
}

function serializeWorld(state) {
  const refs = [];
  for (const [id, table] of state.refs.entries()) {
    refs.push([
      id,
      {
        toLocal: [...table.toLocal.entries()],
        toWorld: [...table.toWorld.entries()],
        seq: { ...table.seq },
      },
    ]);
  }
  const initialItemsByType = [];
  for (const [type, idSet] of state.ledger.initialItemsByType.entries()) {
    initialItemsByType.push([type, [...idSet]]);
  }
  return {
    config: JSON.parse(JSON.stringify(state.config)),
    tick: state.tick,
    width: state.width,
    height: state.height,
    map: [...state.map],
    visibility: state.visibility,
    tactileSense: state.tactileSense,
    contact: state.contact,
    halfLife: state.halfLife,
    sliceCost: state.sliceCost,
    moveCost: state.moveCost,
    berryNutrition: { ...state.berryNutrition },
    initialConflictOffset: state.initialConflictOffset,
    bodies: [...state.bodies.entries()].map(([id, b]) => [id, JSON.parse(JSON.stringify(b))]),
    bushes: [...state.bushes.entries()].map(([id, b]) => [id, JSON.parse(JSON.stringify(b))]),
    items: [...state.items.entries()].map(([id, it]) => [id, JSON.parse(JSON.stringify(it))]),
    refs,
    nextWorldItemSeq: state.nextWorldItemSeq,
    conflictCounts: [...state.conflictCounts.entries()],
    ledger: {
      initialBushBerries: state.ledger.initialBushBerries,
      initialItemsByType,
      initialTotalE: state.ledger.initialTotalE,
      totalIntakeE: state.ledger.totalIntakeE,
      totalSpentE: state.ledger.totalSpentE,
      totalClippedOrLostE: state.ledger.totalClippedOrLostE,
    },
    events: JSON.parse(JSON.stringify(state.events)),
    journal: JSON.parse(JSON.stringify(state.journal)),
    stats: { ...state.stats },
  };
}

function deserializeWorld(raw) {
  const refs = new Map();
  for (const [id, table] of raw.refs) {
    refs.set(id, {
      toLocal: new Map(table.toLocal),
      toWorld: new Map(table.toWorld),
      seq: { ...table.seq },
    });
  }
  const initialItemsByType = new Map();
  for (const [type, ids] of raw.ledger.initialItemsByType) {
    initialItemsByType.set(type, new Set(ids));
  }
  const state = {
    config: JSON.parse(JSON.stringify(raw.config)),
    tick: raw.tick,
    width: raw.width,
    height: raw.height,
    map: [...raw.map],
    visibility: raw.visibility,
    tactileSense: raw.tactileSense,
    contact: raw.contact,
    halfLife: raw.halfLife,
    sliceCost: raw.sliceCost,
    moveCost: raw.moveCost,
    berryNutrition: Object.freeze({ ...raw.berryNutrition }),
    initialConflictOffset: raw.initialConflictOffset,
    bodies: new Map(raw.bodies.map(([id, b]) => [id, JSON.parse(JSON.stringify(b))])),
    bushes: new Map(raw.bushes.map(([id, b]) => [id, JSON.parse(JSON.stringify(b))])),
    items: new Map(raw.items.map(([id, it]) => [id, JSON.parse(JSON.stringify(it))])),
    refs,
    nextWorldItemSeq: raw.nextWorldItemSeq,
    conflictCounts: new Map(raw.conflictCounts),
    ledger: {
      initialBushBerries: raw.ledger.initialBushBerries,
      initialItemsByType,
      initialTotalE: raw.ledger.initialTotalE,
      totalIntakeE: raw.ledger.totalIntakeE,
      totalSpentE: raw.ledger.totalSpentE,
      totalClippedOrLostE: raw.ledger.totalClippedOrLostE,
    },
    events: JSON.parse(JSON.stringify(raw.events)),
    journal: JSON.parse(JSON.stringify(raw.journal)),
    stats: { ...raw.stats },
  };
  repairSim.verifyInvariants(state);
  return state;
}

function serializeCheckpoint(rt, { allowDropLiveVms = false } = {}) {
  const droppedLiveVmActors = [...rt.creatures.values()]
    .filter((slot) => isVmLive(slot.vm))
    .map((slot) => slot.id)
    .sort();

  if (droppedLiveVmActors.length > 0 && !allowDropLiveVms) {
    throw new Error(
      `UNSUPPORTED_MID_VM_CHECKPOINT: live VM heap persistence is deferred (aliasing/freeze identity); actors=[${droppedLiveVmActors.join(",")}]`
    );
  }

  const creatures = [];
  for (const [id, slot] of rt.creatures.entries()) {
    creatures.push([
      id,
      {
        id: slot.id,
        spawn: { ...slot.spawn },
        mode: slot.mode,
        vm: null, // General mid-execution VM heap serialization intentionally deferred in schema v2.
        queuedIntent: slot.queuedIntent ? JSON.parse(JSON.stringify(slot.queuedIntent)) : null,
        memorySummary: slot.memorySummary,
        memoryVersion: slot.memoryVersion,
        compactStatus: slot.compactStatus,
        activeWakeEpoch: slot.activeWakeEpoch,
        activeCompactEpoch: slot.activeCompactEpoch,
        activeWakeJobId: slot.activeWakeJobId,
        activeCompactJobId: slot.activeCompactJobId,
        unresolvedWake: slot.unresolvedWake ? JSON.parse(JSON.stringify(slot.unresolvedWake)) : null,
        unresolvedCompact: slot.unresolvedCompact
          ? JSON.parse(JSON.stringify(slot.unresolvedCompact))
          : null,
        wakeRetries: slot.wakeRetries,
        nextWakeEligibleTick: slot.nextWakeEligibleTick,
        stats: JSON.parse(JSON.stringify(slot.stats)),
      },
    ]);
  }

  const jobs = [...rt.queue.jobs.entries()].map(([jobId, j]) => [
    jobId,
    JSON.parse(JSON.stringify(j)),
  ]);

  const worldDigest = completeWorldDigest(rt.world);
  const runtimeDigest = completeRuntimeDigest(rt);
  return {
    schemaVersion: SCHEMA_VERSION,
    savedAtTick: rt.world.tick,
    incarnationId: rt.incarnationId,
    previousIncarnationIds: [...rt.previousIncarnationIds],
    runGeneration: rt.runGeneration,
    startTick: rt.startTick,
    hasDroppedLiveVms: droppedLiveVmActors.length > 0,
    droppedLiveVmActors,
    options: JSON.parse(JSON.stringify(rt.options)),
    world: serializeWorld(rt.world),
    creatures,
    queue: {
      nextJobSeq: rt.queue.nextJobSeq,
      nextDeliverySeq: rt.queue.nextDeliverySeq,
      jobs,
      pendingInbox: JSON.parse(JSON.stringify(rt.queue.pendingInbox)),
      seenReceiptKeys: [...rt.queue.seenReceiptKeys],
      appliedIdempotencyKeys: [...rt.queue.appliedIdempotencyKeys],
      reconciledDecisions: [...rt.queue.reconciledDecisions.entries()],
      globalRejections: { ...rt.queue.globalRejections },
      syncBlockWarnings: rt.queue.syncBlockWarnings,
    },
    tickLog: JSON.parse(JSON.stringify(rt.tickLog)),
    auditLog: JSON.parse(JSON.stringify(rt.auditLog)),
    digests: {
      worldDigest,
      runtimeDigest,
      simFingerprint: repairSim.fingerprint(rt.world),
    },
  };
}

function restoreCheckpoint(
  raw,
  {
    recoveryPolicy = "quarantine_unknown",
    confirmUnresolvedCancelled = false,
    worker = null,
    dispatchLedger = null,
    allowRealModel = false,
  } = {}
) {
  assertOfflineWorker(worker, { allowRealModel });
  if (!raw || raw.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unsupported checkpoint schemaVersion: ${raw?.schemaVersion}`);
  }
  if (!["preserve_inflight", "quarantine_unknown", "fail_inflight_and_requeue"].includes(recoveryPolicy)) {
    throw new Error(`Invalid recoveryPolicy: ${recoveryPolicy}`);
  }
  if (recoveryPolicy === "preserve_inflight" && raw.hasDroppedLiveVms) {
    throw new Error(
      `Cannot use preserve_inflight on checkpoint with dropped live VMs: [${(raw.droppedLiveVmActors || []).join(",")}]`
    );
  }

  const world = deserializeWorld(raw.world);
  const actualWorldDigest = completeWorldDigest(world);
  if (raw.digests?.worldDigest && actualWorldDigest !== raw.digests.worldDigest) {
    throw new Error(
      `Checkpoint world digest mismatch: expected=${raw.digests.worldDigest} actual=${actualWorldDigest}`
    );
  }

  const creatures = new Map(
    raw.creatures.map(([id, s]) => [
      id,
      {
        id: s.id,
        spawn: { ...s.spawn },
        mode: s.mode,
        vm: null,
        queuedIntent: s.queuedIntent ? JSON.parse(JSON.stringify(s.queuedIntent)) : null,
        memorySummary: s.memorySummary,
        memoryVersion: s.memoryVersion,
        compactStatus: s.compactStatus,
        activeWakeEpoch: s.activeWakeEpoch,
        activeCompactEpoch: s.activeCompactEpoch,
        activeWakeJobId: s.activeWakeJobId,
        activeCompactJobId: s.activeCompactJobId,
        unresolvedWake: s.unresolvedWake ? JSON.parse(JSON.stringify(s.unresolvedWake)) : null,
        unresolvedCompact: s.unresolvedCompact
          ? JSON.parse(JSON.stringify(s.unresolvedCompact))
          : null,
        wakeRetries: s.wakeRetries,
        nextWakeEligibleTick: s.nextWakeEligibleTick,
        stats: JSON.parse(JSON.stringify(s.stats)),
      },
    ])
  );

  const jobs = new Map(raw.queue.jobs.map(([jobId, j]) => [jobId, JSON.parse(JSON.stringify(j))]));
  const pendingInbox =
    recoveryPolicy === "preserve_inflight"
      ? JSON.parse(JSON.stringify(raw.queue.pendingInbox))
      : [];
  const droppedInboxCount =
    recoveryPolicy === "preserve_inflight" ? 0 : raw.queue.pendingInbox.length;

  let incarnationId = raw.incarnationId;
  const previousIncarnationIds = [...(raw.previousIncarnationIds || [])];
  let runGeneration = raw.runGeneration;
  const abortedJobIds = [];
  const quarantinedActors = [];
  const auditLog = JSON.parse(JSON.stringify(raw.auditLog));

  if (recoveryPolicy !== "preserve_inflight") {
    // Always mint a fresh incarnationId so repeated restores from the same snapshot never collide.
    previousIncarnationIds.push(raw.incarnationId);
    incarnationId = crypto.randomUUID();
    runGeneration = raw.runGeneration + 1;

    for (const actorId of raw.droppedLiveVmActors || []) {
      const slot = creatures.get(actorId);
      const body = world.bodies.get(actorId);
      if (slot && body?.alive && slot.mode === "program_running") {
        slot.mode = "idle";
      }
      auditLog.push({
        tick: world.tick,
        kind: "vm_dropped_on_stop",
        actorId,
        incarnationId,
      });
    }

    const allowAutoRequeue =
      recoveryPolicy === "fail_inflight_and_requeue" && confirmUnresolvedCancelled === true;

    for (const job of jobs.values()) {
      if (job.status !== "in_flight") continue;
      // Preserve stopped job record so zombie receipts from the old incarnation are rejected cleanly.
      job.status = "unknown_outcome_stopped";
      job.resolvedTick = world.tick;
      job.resolutionReason = "process_stop_unknown_outcome";
      abortedJobIds.push(job.jobId);

      const slot = creatures.get(job.actorId);
      if (!slot) continue;

      if (job.kind === "compact") {
        if (slot.activeCompactJobId === job.jobId) slot.activeCompactJobId = null;
        slot.activeCompactEpoch += 1;
        if (allowAutoRequeue) {
          slot.compactStatus = "aborted";
        } else {
          slot.unresolvedCompact = {
            jobId: job.jobId,
            idempotencyKey: job.idempotencyKey,
            oldIncarnationId: raw.incarnationId,
            epoch: job.epoch,
            kind: job.kind,
            reason: "process_stop_unknown_outcome",
            atTick: world.tick,
          };
          slot.compactStatus = "unresolved_unknown";
          quarantinedActors.push(`${job.actorId}:compact`);
        }
      } else {
        if (slot.activeWakeJobId === job.jobId) slot.activeWakeJobId = null;
        slot.activeWakeEpoch += 1;
        if (allowAutoRequeue) {
          if (slot.mode === "awaiting_wake") slot.mode = "idle";
          slot.nextWakeEligibleTick = world.tick;
        } else {
          slot.unresolvedWake = {
            jobId: job.jobId,
            idempotencyKey: job.idempotencyKey,
            oldIncarnationId: raw.incarnationId,
            epoch: job.epoch,
            kind: job.kind,
            reason: "process_stop_unknown_outcome",
            atTick: world.tick,
          };
          slot.mode = "unresolved_recovery";
          quarantinedActors.push(`${job.actorId}:wake`);
        }
      }
    }

    auditLog.push({
      tick: world.tick,
      kind: "process_stop_recovery",
      recoveryPolicy,
      confirmUnresolvedCancelled,
      oldIncarnationId: raw.incarnationId,
      incarnationId,
      runGeneration,
      abortedJobIds,
      quarantinedActors,
      droppedInboxCount,
    });
  }

  return {
    world,
    startTick: raw.startTick,
    incarnationId,
    previousIncarnationIds,
    runGeneration,
    options: JSON.parse(JSON.stringify(raw.options)),
    creatures,
    queue: {
      nextJobSeq: raw.queue.nextJobSeq,
      nextDeliverySeq: raw.queue.nextDeliverySeq,
      jobs,
      pendingInbox,
      seenReceiptKeys: new Set(raw.queue.seenReceiptKeys),
      appliedIdempotencyKeys: new Set(raw.queue.appliedIdempotencyKeys),
      reconciledDecisions: new Map(
        (raw.queue.reconciledDecisions || []).map(([id, rec]) => [
          id,
          JSON.parse(JSON.stringify(rec)),
        ])
      ),
      globalRejections: { ...raw.queue.globalRejections },
      syncBlockWarnings: raw.queue.syncBlockWarnings || 0,
      lastTickSyncSubmits: 0,
    },
    worker,
    dispatchLedger,
    tickLog: JSON.parse(JSON.stringify(raw.tickLog)),
    auditLog,
    recoveryInfo: {
      recoveryPolicy,
      confirmUnresolvedCancelled,
      restoredFromTick: raw.savedAtTick,
      oldIncarnationId: raw.incarnationId,
      incarnationId,
      abortedJobIds,
      quarantinedActors,
      droppedInboxCount,
      droppedLiveVmActors: [...(raw.droppedLiveVmActors || [])],
    },
  };
}

function saveCheckpointFile(filePath, checkpoint) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(checkpoint, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
  return filePath;
}

function loadCheckpointFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

module.exports = {
  SCHEMA_VERSION,
  canonicalJson,
  sha256Hex,
  compileLogosSource,
  isVmLive,
  assertOfflineWorker,
  createDispatchLedger,
  completeWorldDigest,
  completeRuntimeDigest,
  serializeWorld,
  deserializeWorld,
  serializeCheckpoint,
  restoreCheckpoint,
  saveCheckpointFile,
  loadCheckpointFile,
};
