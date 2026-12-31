// Lossless checkpoint serialization, complete SHA-256 digests, and atomic I/O
// for the isolated asynchronous multi-Creature runtime queue research module.
//
// Provenance (per AGENTS.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a):
//   serializes and restores its exact Map/Set world state and invokes verifyInvariants() on restore.
// - Adapted from genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs (040f092bd30b212e86d1be48236653fbd0a71558):
//   serializes VM execution state and recompiles source on restore without modifying vm.cjs.
// - Compared against genesis/experiments/creature-bootstrap-repair/sim.cjs:fingerprint():
//   adds sorted heldItemTypes, grants, capacity, lastResult, and ledger totals to close the known
//   held-item-type collision blind spot without touching sim.cjs.
// - Inspired by SWARM_STEP (Swarm robot scheduler/CESK tick stepping) and PZ_PARALLEL (parallel
//   snapshot/action boundary), adapted here only for checkpoint boundaries.
// - Original project research design; zero external dependencies, zero paid model calls, zero credential access.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const logosVm = require("../logos-creature-boundary/vm.cjs");
const { parsePy } = require("../logos-creature-boundary/parse_py.cjs");
const { parseJs } = require("../logos-creature-boundary/parse_js.cjs");

const SCHEMA_VERSION = 1;

// Obtain vm.cjs's exact frozen SELF_SENTINEL object reference via a 1-op probe
// so serialized stack frames containing `self` preserve strict `===` identity on restore.
let cachedSelfSentinel = null;
function getVmSelfSentinel() {
  if (cachedSelfSentinel !== null) return cachedSelfSentinel;
  const compiled = logosVm.compileProgram(parsePy("self"));
  const probe = logosVm.start(compiled, { maxTicks: 1, fuel: 1 });
  logosVm.resume(probe, { sense: () => ({}), allowInvent: false });
  cachedSelfSentinel = probe.stack[0];
  return cachedSelfSentinel;
}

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

// Complete cryptographic world digest closing sim.cjs:fingerprint()'s held-item-type blind spot
// without modifying sim.cjs.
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
        sAnchor: round6(b.sAnchor),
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
      regenerated: b.regenerated,
    }));

  const groundItems = [...state.items.values()]
    .filter((it) => it.loc.kind === "ground")
    .map((it) => ({ id: it.id, type: it.type, x: it.loc.x, z: it.loc.z }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const consumedByType = {};
  for (const it of state.items.values()) {
    if (it.loc.kind === "consumed") {
      consumedByType[it.type] = (consumedByType[it.type] || 0) + 1;
    }
  }

  return sha256Hex(
    canonicalJson({
      tick: state.tick,
      bodies,
      bushes,
      groundItems,
      consumedByType,
      stats: state.stats,
      ledger: {
        initialBushBerries: state.ledger.initialBushBerries,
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
      wakeRetries: c.wakeRetries,
      nextWakeEligibleTick: c.nextWakeEligibleTick,
      queuedIntent: c.queuedIntent,
      vm: c.vm
        ? {
            lang: c.vm.lang,
            status: c.vm.proc.status,
            steps: c.vm.proc.steps,
            ticksRun: c.vm.proc.ticksRun,
            yields: c.vm.proc.yields,
            pc: c.vm.proc.frames.length > 0 ? c.vm.proc.frames[c.vm.proc.frames.length - 1].pc : null,
            frameCount: c.vm.proc.frames.length,
            error: c.vm.proc.error,
          }
        : null,
    }));

  const jobStatuses = {};
  for (const job of rt.queue.jobs.values()) {
    jobStatuses[job.status] = (jobStatuses[job.status] || 0) + 1;
  }

  return sha256Hex(
    canonicalJson({
      worldDigest: completeWorldDigest(rt.world),
      runGeneration: rt.runGeneration,
      creatures,
      queue: {
        nextJobSeq: rt.queue.nextJobSeq,
        nextDeliverySeq: rt.queue.nextDeliverySeq,
        seenReceiptCount: rt.queue.seenReceiptIds.size,
        jobStatuses,
      },
    })
  );
}

function serializePlainValue(value) {
  if (value === undefined) return { __rt_undef__: true };
  if (value === null || typeof value !== "object") return value;
  if (Object.hasOwn(value, "__logos_self__") && value.__logos_self__ === true) {
    return { __rt_self__: true };
  }
  if (Array.isArray(value)) return value.map((v) => serializePlainValue(v));
  const proto = Object.getPrototypeOf(value);
  const out = {};
  if (proto === null) out.__rt_null_dict__ = true;
  for (const key of Object.keys(value)) {
    out[key] = serializePlainValue(value[key]);
  }
  return out;
}

function deserializePlainValue(raw) {
  if (raw === null || typeof raw !== "object") return raw;
  if (Object.hasOwn(raw, "__rt_undef__") && raw.__rt_undef__ === true) return undefined;
  if (Object.hasOwn(raw, "__rt_self__") && raw.__rt_self__ === true) return getVmSelfSentinel();
  if (Array.isArray(raw)) return raw.map((v) => deserializePlainValue(v));
  const isNullDict = Object.hasOwn(raw, "__rt_null_dict__") && raw.__rt_null_dict__ === true;
  const target = isNullDict ? Object.create(null) : {};
  for (const key of Object.keys(raw)) {
    if (key === "__rt_null_dict__") continue;
    target[key] = deserializePlainValue(raw[key]);
  }
  return target;
}

function serializeDictNullProto(dict) {
  const out = {};
  for (const key of Object.keys(dict)) {
    out[key] = serializePlainValue(dict[key]);
  }
  return out;
}

function deserializeDictNullProto(raw) {
  const dict = Object.create(null);
  for (const key of Object.keys(raw)) {
    dict[key] = deserializePlainValue(raw[key]);
  }
  return dict;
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

function serializeVmProc(vmEntry) {
  if (!vmEntry) return null;
  const p = vmEntry.proc;
  return {
    source: vmEntry.source,
    lang: vmEntry.lang,
    fuel: p.fuel,
    maxTicks: p.maxTicks,
    frames: p.frames.map((f) => ({
      fnIdx: f.fnIdx,
      pc: f.pc,
      locals: serializeDictNullProto(f.locals),
      baseStack: f.baseStack,
      iters: f.iters.map((it) => ({
        items: serializePlainValue(it.items),
        idx: it.idx,
      })),
    })),
    stack: p.stack.map((v) => serializePlainValue(v)),
    status: p.status,
    steps: p.steps,
    ticksRun: p.ticksRun,
    yields: p.yields,
    hasReturnValue: p.returnValue !== undefined,
    returnValue: p.returnValue !== undefined ? serializePlainValue(p.returnValue) : null,
    pendingIntent: p.pendingIntent ? JSON.parse(JSON.stringify(p.pendingIntent)) : null,
    error: p.error ?? null,
  };
}

function deserializeVmProc(raw) {
  if (!raw) return null;
  const compiled = compileLogosSource(raw.source, raw.lang);
  const proc = logosVm.start(compiled, { maxTicks: raw.maxTicks, fuel: raw.fuel });
  // Restore locals as mutable null-prototype dicts (never deep-freeze mutable user locals/stack).
  proc.frames = raw.frames.map((f) => ({
    fnIdx: f.fnIdx,
    pc: f.pc,
    locals: deserializeDictNullProto(f.locals),
    baseStack: f.baseStack,
    iters: f.iters.map((it) => ({
      items: deserializePlainValue(it.items),
      idx: it.idx,
    })),
  }));
  proc.stack = raw.stack.map((v) => deserializePlainValue(v));
  proc.status = raw.status;
  proc.steps = raw.steps;
  proc.ticksRun = raw.ticksRun;
  proc.yields = raw.yields;
  proc.returnValue = raw.hasReturnValue ? deserializePlainValue(raw.returnValue) : undefined;
  proc.pendingIntent = raw.pendingIntent ? JSON.parse(JSON.stringify(raw.pendingIntent)) : null;
  proc.error = raw.error ?? null;
  return { source: raw.source, lang: raw.lang, proc };
}

function serializeCheckpoint(rt) {
  const creatures = [];
  for (const [id, slot] of rt.creatures.entries()) {
    creatures.push([
      id,
      {
        id: slot.id,
        spawn: { ...slot.spawn },
        mode: slot.mode,
        vm: serializeVmProc(slot.vm),
        queuedIntent: slot.queuedIntent ? JSON.parse(JSON.stringify(slot.queuedIntent)) : null,
        memorySummary: slot.memorySummary,
        memoryVersion: slot.memoryVersion,
        compactStatus: slot.compactStatus,
        activeWakeEpoch: slot.activeWakeEpoch,
        activeCompactEpoch: slot.activeCompactEpoch,
        activeWakeJobId: slot.activeWakeJobId,
        activeCompactJobId: slot.activeCompactJobId,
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
    runGeneration: rt.runGeneration,
    startTick: rt.startTick,
    options: JSON.parse(JSON.stringify(rt.options)),
    world: serializeWorld(rt.world),
    creatures,
    queue: {
      nextJobSeq: rt.queue.nextJobSeq,
      nextDeliverySeq: rt.queue.nextDeliverySeq,
      jobs,
      pendingInbox: JSON.parse(JSON.stringify(rt.queue.pendingInbox)),
      seenReceiptIds: [...rt.queue.seenReceiptIds],
      globalRejections: { ...rt.queue.globalRejections },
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

function restoreCheckpoint(raw, { recoveryPolicy = "preserve_inflight", worker = null } = {}) {
  if (!raw || raw.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unsupported checkpoint schemaVersion: ${raw?.schemaVersion}`);
  }
  if (!["preserve_inflight", "fail_inflight_and_requeue"].includes(recoveryPolicy)) {
    throw new Error(`Invalid recoveryPolicy: ${recoveryPolicy}`);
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
        vm: deserializeVmProc(s.vm),
        queuedIntent: s.queuedIntent ? JSON.parse(JSON.stringify(s.queuedIntent)) : null,
        memorySummary: s.memorySummary,
        memoryVersion: s.memoryVersion,
        compactStatus: s.compactStatus,
        activeWakeEpoch: s.activeWakeEpoch,
        activeCompactEpoch: s.activeCompactEpoch,
        activeWakeJobId: s.activeWakeJobId,
        activeCompactJobId: s.activeCompactJobId,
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

  let runGeneration = raw.runGeneration;
  const abortedJobIds = [];

  if (recoveryPolicy === "fail_inflight_and_requeue") {
    runGeneration += 1;
    for (const job of jobs.values()) {
      if (job.status === "in_flight") {
        // Keep aborted job record so zombie receipts from the stopped process are rejected cleanly.
        job.status = "aborted_process_stop";
        job.resolvedTick = world.tick;
        job.resolutionReason = "process_stop_recovery";
        abortedJobIds.push(job.jobId);

        const slot = creatures.get(job.actorId);
        if (slot) {
          if (job.kind === "compact") {
            if (slot.activeCompactJobId === job.jobId) slot.activeCompactJobId = null;
            slot.activeCompactEpoch += 1;
            slot.compactStatus = "aborted";
          } else {
            if (slot.activeWakeJobId === job.jobId) slot.activeWakeJobId = null;
            slot.activeWakeEpoch += 1;
            if (slot.mode === "awaiting_wake") slot.mode = "idle";
            slot.nextWakeEligibleTick = world.tick;
          }
        }
      }
    }
  }

  const rt = {
    world,
    startTick: raw.startTick,
    runGeneration,
    options: JSON.parse(JSON.stringify(raw.options)),
    creatures,
    queue: {
      nextJobSeq: raw.queue.nextJobSeq,
      nextDeliverySeq: raw.queue.nextDeliverySeq,
      jobs,
      pendingInbox,
      seenReceiptIds: new Set(raw.queue.seenReceiptIds),
      globalRejections: { ...raw.queue.globalRejections },
    },
    worker,
    tickLog: JSON.parse(JSON.stringify(raw.tickLog)),
    auditLog: JSON.parse(JSON.stringify(raw.auditLog)),
    recoveryInfo: {
      recoveryPolicy,
      restoredFromTick: raw.savedAtTick,
      abortedJobIds,
      droppedInboxCount,
    },
  };

  if (recoveryPolicy === "fail_inflight_and_requeue" && abortedJobIds.length > 0) {
    rt.auditLog.push({
      tick: world.tick,
      kind: "process_stop_recovery",
      runGeneration,
      abortedJobIds,
      droppedInboxCount,
    });
  }

  return rt;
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
  completeWorldDigest,
  completeRuntimeDigest,
  serializeWorld,
  deserializeWorld,
  serializeVmProc,
  deserializeVmProc,
  serializeCheckpoint,
  restoreCheckpoint,
  saveCheckpointFile,
  loadCheckpointFile,
};
