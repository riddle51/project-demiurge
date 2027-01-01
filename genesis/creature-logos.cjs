// Canonical Genesis LOGOS adapter connecting unmodified Capability-Direct LOGOS (parse_py, parse_js, vm)
// to genesis/creature-world.cjs with opt-in manufacturing projection, multi-tick VM suspension,
// and full runtime checkpoint save/restore.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Adapted from genesis/experiments/creature-logos-integration-audit/adapter.cjs (f63fd713e8e7454d7b9c19773f81bf3fd04b5253)
//   for stateless view projection, intent translation, receipt normalization, and runAdapted parity.
// - Reuses unmodified genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs (040f092bd30b212e86d1be48236653fbd0a71558).
// - Adapted from genesis/experiments/structural-gaps/hook/{run.cjs,atomic/test.cjs} (remote 1c7618317b968569cc12f9fee2a6d32b862701e8)
//   and demiurge/checkpoint.py (remote 355fdcbe56a689ceda7419b384e1627c699c636c) for callable tool projection,
//   deferred craft completion delivery, and runtime checkpoint recovery.
// - Inspired by SWARM_STEP (resumable fuel-metered execution), TOONTALK_LOGO (object-bound callable methods),
//   WOT_TD11 (uniform affordance/method discovery), PTC_ANTHROPIC (bounded local execution), and MLIR_FULL (fail-closed validation).
// - Original opt-in hungerProjection support in projectView() and read-only projectLocalView() helper hide private satiety S and emit hungry: true only when alive && S < HUNGER_THRESHOLD_S (adapted from HUNGER.md/INTAKE.md/PROJECTION.md).
// - Original opt-in live-runtime partition hooks (genesis.creature.live_runtime_state.v1 and
//   collectActiveVmPinnedItemIds) integrated from audited commit d8c5858e8f925d4eea7683318be9a1cedb1e4df3.
// - Original project promotion; zero VM/parser edits, zero frozen experiment edits, zero external dependencies, zero API calls.
"use strict";

const world = require("./creature-world.cjs");
const logosVm = require("./experiments/logos-creature-boundary/vm.cjs");
const { parsePy } = require("./experiments/logos-creature-boundary/parse_py.cjs");
const { parseJs } = require("./experiments/logos-creature-boundary/parse_js.cjs");

const RUNTIME_CHECKPOINT_FORMAT = "genesis.creature.runtime_checkpoint.v1";
const LIVE_RUNTIME_FORMAT = "genesis.creature.live_runtime_state.v1";
const MAX_RUNTIME_BYTES = 4 * 1024 * 1024;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype", "__logos_self__"]);

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) deepFreeze(value[i]);
  } else {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function deltaToDir(dir) {
  if (typeof dir === "string") return dir;
  if (Array.isArray(dir) && dir.length === 2) {
    if (dir[0] === 1 && dir[1] === 0) return "east";
    if (dir[0] === -1 && dir[1] === 0) return "west";
    if (dir[0] === 0 && dir[1] === 1) return "south";
    if (dir[0] === 0 && dir[1] === -1) return "north";
  }
  return null;
}

function projectLastResult(lastResult, spawn) {
  if (!lastResult || typeof lastResult !== "object" || lastResult.op !== "move") {
    return lastResult;
  }
  const out = { ...lastResult };
  if (
    Array.isArray(lastResult.from) && lastResult.from.length === 2 &&
    typeof lastResult.from[0] === "number" && typeof lastResult.from[1] === "number"
  ) {
    out.from = [lastResult.from[0] - spawn.x, lastResult.from[1] - spawn.z];
  }
  if (
    Array.isArray(lastResult.to) && lastResult.to.length === 2 &&
    typeof lastResult.to[0] === "number" && typeof lastResult.to[1] === "number"
  ) {
    out.to = [lastResult.to[0] - spawn.x, lastResult.to[1] - spawn.z];
  }
  return out;
}

function projectView(simObs, spawn, options = {}) {
  if (options.hungerProjection !== undefined && typeof options.hungerProjection !== "boolean") {
    throw new Error("hungerProjection must be a boolean");
  }
  const hideSatiety = options.hungerProjection === true || !Object.hasOwn(simObs.self, "S");
  const hungry = hideSatiety && (
    Object.hasOwn(simObs.self, "hungry")
      ? simObs.self.hungry === true
      : Boolean(simObs.self.alive && world.isHungrySatiety(simObs.self.S))
  );
  const mfg = simObs.manufacturing === true;
  const blockedLocal = new Set(["0,0"]);
  for (const b of simObs.bushes) blockedLocal.add(`${b.dx},${b.dz}`);
  for (const o of simObs.others) blockedLocal.add(`${o.dx},${o.dz}`);

  const tiles = simObs.tiles
    .map((t) => ({
      dx: t.dx,
      dz: t.dz,
      terrain: t.terrain,
      ...(t.slots !== undefined ? { slots: t.slots } : {}),
      walkable: t.terrain !== "w" && !blockedLocal.has(`${t.dx},${t.dz}`),
    }))
    .sort((a, b) => a.dz - b.dz || a.dx - b.dx);

  const nearby = [];
  for (const b of simObs.bushes) {
    nearby.push({
      ref: b.ref,
      kind: "bush",
      dx: b.dx,
      dz: b.dz,
      dist: Math.abs(b.dx) + Math.abs(b.dz),
      resource: "berry",
      edible: true,
      count: b.berries,
      takeable: b.berries > 0,
    });
  }
  for (const it of simObs.items) {
    const entry = {
      ref: it.ref,
      kind: it.type,
      dx: it.dx,
      dz: it.dz,
      dist: Math.abs(it.dx) + Math.abs(it.dz),
      edible: it.type === "berry",
      takeable: true,
    };
    if (mfg) {
      entry.qty = it.qty;
      if (it.methods) {
        entry.methods = it.methods.slice();
        entry.uses = it.uses;
        entry.reach = it.reach;
        entry.maxUses = it.maxUses;
      }
    }
    if (it.contained) entry.contained = true;
    nearby.push(entry);
  }
  for (const o of simObs.others) {
    nearby.push({
      ref: o.ref,
      kind: o.corpse ? "corpse" : "creature",
      dx: o.dx,
      dz: o.dz,
      dist: Math.abs(o.dx) + Math.abs(o.dz),
    });
  }
  nearby.sort(
    (a, b) =>
      a.dist - b.dist ||
      a.dz - b.dz ||
      a.dx - b.dx ||
      (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0)
  );

  const items = simObs.inventory.map((it) => {
    const entry = {
      ref: it.ref,
      kind: it.type,
      edible: it.type === "berry",
    };
    if (mfg) {
      entry.qty = it.qty;
      if (it.methods) {
        entry.methods = it.methods.slice();
      }
      if (it.uses !== undefined) {
        entry.uses = it.uses;
        entry.reach = it.reach;
        entry.maxUses = it.maxUses;
      }
    }
    return entry;
  });

  const selfObj = {
    x: simObs.self.x - spawn.x,
    z: simObs.self.z - spawn.z,
    E: simObs.self.E,
    C: simObs.self.C,
    ...(hideSatiety ? (hungry ? { hungry: true } : {}) : { S: simObs.self.S }),
    alive: simObs.self.alive,
    bagUsed: simObs.self.load,
    bagLimit: simObs.self.capacity,
    items,
    last: projectLastResult(simObs.self.lastResult, spawn),
  };

  if (mfg) {
    if (items.some(i => i.methods?.includes("place"))) selfObj.placement = "item.place(dx, dz)";
    selfObj.busy = Boolean(simObs.self.busy);
    selfObj.busyUntil = simObs.self.busyUntil;
    selfObj.workshop = { ref: "self:workshop", methods: ["propose", "craft"] };
  }

  return deepFreeze({
    tick: simObs.tick,
    self: selfObj,
    tiles,
    nearby,
  });
}

function projectLocalView(runtime, bodyId, options = {}) {
  const orig = runtime.state.refs.get(bodyId);
  if (!orig) throw new Error(`Unknown body: ${bodyId}`);
  const clonedTable = {
    seq: { ...orig.seq },
    toLocal: new Map(orig.toLocal),
    toWorld: new Map([...orig.toWorld.entries()].map(([k, v]) => [k, { ...v }])),
  };
  const clonedRefs = new Map(runtime.state.refs);
  clonedRefs.set(bodyId, clonedTable);
  return projectView(
    world.observe({ ...runtime.state, refs: clonedRefs }, bodyId),
    runtime.spawns.get(bodyId),
    options
  );
}

function normalizeInputArg(list) {
  if (!Array.isArray(list)) return list;
  return list.map((entry) => {
    if (!entry || typeof entry !== "object") return entry;
    const itemVal = entry.item && typeof entry.item === "object" && typeof entry.item.ref === "string"
      ? entry.item.ref
      : entry.item;
    return { item: itemVal, qty: entry.qty };
  });
}

function translateIntent(vmIntent, { manufacturing = false } = {}) {
  if (!vmIntent || vmIntent.op === "wait") return { op: "wait" };
  if (vmIntent.op === "move") return { op: "move", dir: deltaToDir(vmIntent.dir) };
  if (vmIntent.op === "acquire") {
    const t = vmIntent.target;
    if (typeof t === "string" && t.startsWith("b-")) return { op: "harvest", bushRef: t };
    if (typeof t === "string" && t.startsWith("it-")) return { op: "pickup", itemRef: t };
    return { op: "pickup", itemRef: String(t ?? "") };
  }
  if (vmIntent.op === "consume") return { op: "eat", itemRef: vmIntent.target };
  if (vmIntent.op === "invoke" && manufacturing) {
    const args = Array.isArray(vmIntent.args) ? vmIntent.args.slice() : [];
    if (vmIntent.method === "propose" && vmIntent.carrier === "self:workshop" && args.length >= 1) {
      args[0] = normalizeInputArg(args[0]);
    } else if (vmIntent.method === "craft") {
      if (vmIntent.carrier === "self:workshop" && args.length >= 2) {
        args[0] = args[0] && typeof args[0] === "object" && typeof args[0].ref === "string"
          ? args[0].ref
          : args[0];
        args[1] = normalizeInputArg(args[1]);
      } else if (args.length >= 1) {
        args[0] = normalizeInputArg(args[0]);
      }
    }
    return {
      op: "invoke",
      carrier: vmIntent.carrier,
      method: vmIntent.method,
      args,
    };
  }
  return { op: vmIntent.op };
}

function normalizeReceipt(lastResult, tick) {
  if (!lastResult) return { ok: false, op: "wait", reason: "missing_receipt", tick };
  if (lastResult.op === "propose" || lastResult.op === "craft") {
    if (lastResult.ok) {
      return {
        ok: true,
        op: lastResult.op,
        ref: lastResult.itemRef,
        kind: lastResult.type,
        methods: lastResult.methods.slice(),
        uses: lastResult.uses ?? 0,
        reach: lastResult.reach,
        maxUses: lastResult.maxUses ?? null,
        recipeRef: lastResult.recipeRef,
        recipeId: lastResult.recipeId,
        reused: Boolean(lastResult.reused),
        recipe: {
          ref: lastResult.recipeRef,
          id: lastResult.recipeId,
          outputKind: lastResult.type,
          inputs: (lastResult.recipeInputs || []).map((e) => ({ type: e.type, qty: e.qty })),
          steps: (lastResult.recipeSteps || []).slice(),
          duration: lastResult.recipeDuration,
          methods: ["craft"],
        },
        tick,
      };
    }
    return {
      ok: false,
      op: lastResult.op,
      reason: lastResult.reason,
      tick,
    };
  }
  if (lastResult.op === "reap") {
    if (lastResult.ok) {
      return {
        ok: true,
        op: "reap",
        ref: lastResult.itemRef,
        kind: "berry",
        edible: true,
        toolRef: lastResult.toolRef,
        uses: lastResult.uses,
        tick,
      };
    }
    return {
      ok: false,
      op: "reap",
      reason: lastResult.reason,
      tick,
    };
  }
  const opMap = { harvest: "take", pickup: "take", eat: "eat", move: "move", wait: "wait" };
  const out = { ok: Boolean(lastResult.ok), op: opMap[lastResult.op] || lastResult.op, tick };
  if (lastResult.itemRef) out.ref = lastResult.itemRef;
  if (lastResult.type) out.kind = lastResult.type;
  else if (lastResult.op === "harvest" && lastResult.ok) {
    out.kind = "berry";
    out.edible = true;
  }
  if (!lastResult.ok && lastResult.reason) out.reason = lastResult.reason;
  return out;
}

function compileSource(spec) {
  const lang = spec.lang || "py";
  const ast = lang === "js" ? parseJs(spec.source) : parsePy(spec.source);
  return { lang, source: spec.source, compiled: logosVm.compileProgram(ast) };
}

function createCreatureRuntime(config, { maxTicksPerWake = 20, fuel = 512 } = {}) {
  const state = world.createWorld(config);
  const spawns = new Map(config.bodies.map((b) => [b.id, { x: b.x, z: b.z }]));
  const wakes = new Map(config.bodies.map((b) => [b.id, 0]));
  const actions = new Map(config.bodies.map((b) => [b.id, 0]));
  return {
    state,
    spawns,
    procs: new Map(),
    programSpecs: new Map(),
    wakes,
    actions,
    returns: new Map(),
    maxTicksPerWake,
    fuel,
  };
}

function stepRuntime(runtime, actorPrograms, {
  compile = null, interventions = null, submitCompiler, compilerReplies, preserveIdle = false,
} = {}) {
  const { state, spawns, procs, programSpecs, wakes, actions, returns, maxTicksPerWake, fuel } = runtime;
  const mfg = Boolean(state.manufacturing?.enabled);
  const idleIntent = mfg && preserveIdle ? { op: "__idle__" } : { op: "wait" };
  const policies = {};

  for (const body of state.bodies.values()) {
    if (!body.alive) continue;
    if (mfg && !world.isReady(state, body.id)) {
      // Body is busy crafting or cooling down: keep VM suspended until world settles the job.
      continue;
    }
    policies[body.id] = (simObs) => {
      const view = projectView(simObs, spawns.get(body.id));
      let proc = procs.get(body.id);
      if (!proc || ["done", "return", "horizon", "fault"].includes(proc.status)) {
        const rawSpec = actorPrograms(body.id, view, state.tick);
        // A null program leaves this cognitive Wake outstanding for another tick.
        if (rawSpec === null) return idleIntent;
        const spec = { source: rawSpec.source, lang: rawSpec.lang || "py" };
        let compiled;
        try {
          ({ compiled } = compileSource(spec));
        } catch {
          procs.delete(body.id);
          programSpecs.delete(body.id);
          return idleIntent;
        }
        wakes.set(body.id, wakes.get(body.id) + 1);
        proc = logosVm.start(compiled, { maxTicks: maxTicksPerWake, fuel });
        procs.set(body.id, proc);
        programSpecs.set(body.id, spec);
      }
      const step = logosVm.resume(proc, { sense: () => view, allowInvent: false });
      try {
        validateProcSerializable(proc);
      } catch (err) {
        confineProcFault(proc, `unsupported_vm_value: ${err.message}`);
        return idleIntent;
      }
      if (proc.status === "return") {
        returns.set(body.id, proc.returnValue);
      }
      if (step.intent) {
        actions.set(body.id, actions.get(body.id) + 1);
        return translateIntent(step.intent, { manufacturing: mfg });
      }
      return idleIntent;
    };
  }

  world.stepTick(state, policies, { compile, interventions, submitCompiler, compilerReplies });

  for (const body of state.bodies.values()) {
    const proc = procs.get(body.id);
    if (!proc || !["awaiting_settlement", "preempted"].includes(proc.status)) continue;
    if (!body.alive) continue;
    if (mfg && !world.isReady(state, body.id)) continue;
    logosVm.deliver(proc, normalizeReceipt(body.lastResult, state.tick));
  }

  return runtime;
}

function summarizeRuntime(runtime) {
  const { state, wakes, actions, returns } = runtime;
  const fp = world.fingerprint(state);
  return {
    state,
    fp,
    fpLabelInv: world.fingerprint(state, { labelInvariant: true }),
    alive: [...state.bodies.values()].filter((b) => b.alive).length,
    totalWakes: [...wakes.values()].reduce((a, b) => a + b, 0),
    totalActions: [...actions.values()].reduce((a, b) => a + b, 0),
    returns,
    stats: { ...state.stats },
  };
}

function runCreatureLogos(
  config,
  actorPrograms,
  { totalTicks = 20, maxTicksPerWake = 20, fuel = 512, compile = null } = {}
) {
  const runtime = createCreatureRuntime(config, { maxTicksPerWake, fuel });
  for (let t = 0; t < totalTicks; t++) {
    stepRuntime(runtime, actorPrograms, { compile });
  }
  const summary = summarizeRuntime(runtime);
  const replayed = world.replay(config, runtime.state.journal);
  summary.replayMatch = world.fingerprint(replayed) === summary.fp;
  return summary;
}

function runAdapted(config, actorPrograms, options = {}) {
  return runCreatureLogos(config, actorPrograms, options);
}

// Strict serialization checking for VM sentinel leakage (__logos_self__).
function sanitizeVmValue(value, depth = 0) {
  if (depth > 32) throw new Error("VM value nesting too deep");
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((el) => sanitizeVmValue(el, depth + 1));
  }
  if (typeof value === "object") {
    if (Object.hasOwn(value, "__logos_self__")) {
      throw new Error("Refusing to serialize __logos_self__ sentinel");
    }
    const out = Object.create(null);
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) throw new Error(`Forbidden VM key: ${key}`);
      out[key] = sanitizeVmValue(value[key], depth + 1);
    }
    return out;
  }
  throw new Error(`Unsupported VM value type: ${typeof value}`);
}

function validateProcSerializable(proc) {
  for (const f of proc.frames) {
    sanitizeVmValue(f.locals);
    sanitizeVmValue(f.iters);
  }
  sanitizeVmValue(proc.stack);
  if (proc.returnValue !== undefined) sanitizeVmValue(proc.returnValue);
  if (proc.pendingIntent !== null) sanitizeVmValue(proc.pendingIntent);
}

function confineProcFault(proc, reason) {
  proc.frames = [];
  proc.stack = [];
  proc.returnValue = undefined;
  proc.pendingIntent = null;
  proc.status = "fault";
  proc.error = reason;
}

function restoreVmValue(value, depth = 0) {
  if (depth > 32) throw new Error("VM value nesting too deep");
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((el) => restoreVmValue(el, depth + 1));
  }
  if (typeof value === "object") {
    if (Object.hasOwn(value, "__logos_self__")) {
      throw new Error("Sentinel leak detected in checkpoint");
    }
    const out = Object.create(null);
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) throw new Error(`Forbidden VM key in checkpoint: ${key}`);
      out[key] = restoreVmValue(value[key], depth + 1);
    }
    return out;
  }
  throw new Error(`Unsupported VM value type in checkpoint: ${typeof value}`);
}

function restoreNullProtoDict(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Invalid locals dict");
  const dict = Object.create(null);
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error(`Forbidden local key: ${key}`);
    dict[key] = restoreVmValue(obj[key]);
  }
  return dict;
}

function collectActiveVmPinnedItemIds(runtime) {
  const pinned = new Set();
  const { state, procs } = runtime;
  function scanRefsForBody(bodyId, value, seen, depth = 0) {
    if (depth > 32 || value === null || value === undefined) return;
    if (typeof value === "string") {
      const entry = state.refs.get(bodyId)?.toWorld.get(value);
      if (entry && entry.kind === "item") pinned.add(entry.worldId);
      return;
    }
    if (typeof value !== "object") return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) scanRefsForBody(bodyId, value[i], seen, depth + 1);
      return;
    }
    for (const key of Object.keys(value)) {
      scanRefsForBody(bodyId, key, seen, depth + 1);
      scanRefsForBody(bodyId, value[key], seen, depth + 1);
    }
  }
  for (const body of state.bodies.values()) {
    if (!body.alive) continue;
    const seen = new Set();
    if (Array.isArray(body.job?.parts)) {
      for (const p of body.job.parts) {
        if (p && typeof p.itemId === "string") pinned.add(p.itemId);
      }
    }
    if (body.lastResult) scanRefsForBody(body.id, body.lastResult, seen);
    const proc = procs.get(body.id);
    if (proc && !["done", "return", "horizon", "fault"].includes(proc.status)) {
      for (const f of proc.frames) {
        scanRefsForBody(body.id, f.locals, seen);
        scanRefsForBody(body.id, f.iters, seen);
      }
      scanRefsForBody(body.id, proc.stack, seen);
      if (proc.pendingIntent !== null) scanRefsForBody(body.id, proc.pendingIntent, seen);
    }
  }
  return pinned;
}

function serializeProcs(runtime) {
  const ids = [...runtime.procs.keys()].sort();
  return ids.map((id) => {
    const p = runtime.procs.get(id);
    const spec = runtime.programSpecs.get(id);
    if (!spec) throw new Error(`Missing program spec for ${id}`);
    return {
      id,
      spec: { source: spec.source, lang: spec.lang },
      frames: p.frames.map((f) => ({
        fnIdx: f.fnIdx,
        pc: f.pc,
        locals: sanitizeVmValue(f.locals),
        baseStack: f.baseStack,
        iters: sanitizeVmValue(f.iters),
      })),
      stack: sanitizeVmValue(p.stack),
      status: p.status,
      steps: p.steps,
      ticksRun: p.ticksRun,
      yields: p.yields,
      maxTicks: p.maxTicks,
      fuel: p.fuel,
      hasReturnValue: p.returnValue !== undefined,
      returnValue: p.returnValue === undefined ? null : sanitizeVmValue(p.returnValue),
      pendingIntent: p.pendingIntent === null ? null : sanitizeVmValue(p.pendingIntent),
      error: p.error,
    };
  });
}

function deserializeProcs(rows) {
  const procs = new Map();
  const programSpecs = new Map();
  for (const row of rows) {
    const { compiled } = compileSource(row.spec);
    const frames = row.frames.map((f) => ({
      fnIdx: f.fnIdx,
      pc: f.pc,
      locals: restoreNullProtoDict(f.locals),
      baseStack: f.baseStack,
      iters: restoreVmValue(f.iters),
    }));
    const proc = {
      compiled,
      frames,
      stack: restoreVmValue(row.stack),
      status: row.status,
      steps: row.steps,
      ticksRun: row.ticksRun,
      yields: row.yields,
      maxTicks: row.maxTicks,
      fuel: row.fuel,
      returnValue: row.hasReturnValue ? restoreVmValue(row.returnValue) : undefined,
      pendingIntent: row.pendingIntent === null ? null : restoreVmValue(row.pendingIntent),
      error: row.error,
    };
    procs.set(row.id, proc);
    programSpecs.set(row.id, { source: row.spec.source, lang: row.spec.lang });
  }
  return { procs, programSpecs };
}

function buildRuntimeMeta(runtime) {
  return {
    spawns: [...runtime.spawns.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    wakes: [...runtime.wakes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    actions: [...runtime.actions.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    returns: [...runtime.returns.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([k, v]) => [k, v === undefined ? null : sanitizeVmValue(v)]),
    maxTicksPerWake: runtime.maxTicksPerWake,
    fuel: runtime.fuel,
    procs: serializeProcs(runtime),
  };
}

function saveRuntimeCheckpoint(runtime) {
  if (runtime?.state?.partition) {
    throw new Error("Cannot save partitioned live runtime as full v1 runtime checkpoint");
  }
  const worldCheckpoint = JSON.parse(world.saveCheckpoint(runtime.state));
  const payload = {
    format: RUNTIME_CHECKPOINT_FORMAT,
    worldCheckpoint,
    ...buildRuntimeMeta(runtime),
  };
  return JSON.stringify({ payload, digest: world.sha256Hex(world.canonicalJson(payload)) });
}

function loadRuntimeCheckpoint(serialized) {
  const raw = typeof serialized === "string"
    ? world.parseStrictJson(serialized, MAX_RUNTIME_BYTES)
    : serialized;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      Object.keys(raw).length !== 2 || !Object.hasOwn(raw, "payload") || !Object.hasOwn(raw, "digest")) {
    throw new Error("Invalid runtime checkpoint envelope");
  }
  const { payload, digest } = raw;
  if (!payload || typeof payload !== "object" || payload.format !== RUNTIME_CHECKPOINT_FORMAT) {
    throw new Error("Invalid runtime checkpoint format");
  }
  if (world.sha256Hex(world.canonicalJson(payload)) !== digest) {
    throw new Error("Runtime checkpoint digest mismatch");
  }

  const state = world.loadCheckpoint(payload.worldCheckpoint);
  const { procs, programSpecs } = deserializeProcs(payload.procs);
  return {
    state,
    spawns: new Map(payload.spawns.map(([k, v]) => [k, { x: v.x, z: v.z }])),
    procs,
    programSpecs,
    wakes: new Map(payload.wakes),
    actions: new Map(payload.actions),
    returns: new Map(payload.returns.map(([k, v]) => [k, restoreVmValue(v)])),
    maxTicksPerWake: payload.maxTicksPerWake,
    fuel: payload.fuel,
  };
}

function saveLiveRuntimeCheckpoint(runtime, archiveCursor) {
  const liveWorldState = JSON.parse(world.saveLiveWorldState(runtime.state, archiveCursor));
  const payload = {
    format: LIVE_RUNTIME_FORMAT,
    liveWorldState,
    ...buildRuntimeMeta(runtime),
  };
  return JSON.stringify({ payload, digest: world.sha256Hex(world.canonicalJson(payload)) });
}

function loadLiveRuntimeCheckpoint(serialized, { hasRetiredItemId = null } = {}) {
  const raw = typeof serialized === "string"
    ? world.parseStrictJson(serialized, MAX_RUNTIME_BYTES)
    : serialized;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      Object.keys(raw).length !== 2 || !Object.hasOwn(raw, "payload") || !Object.hasOwn(raw, "digest")) {
    throw new Error("Invalid live runtime checkpoint envelope");
  }
  const { payload, digest } = raw;
  if (!payload || typeof payload !== "object" || payload.format !== LIVE_RUNTIME_FORMAT) {
    throw new Error("Invalid live runtime checkpoint format");
  }
  if (Object.hasOwn(payload, "worldCheckpoint")) {
    throw new Error("Live runtime checkpoint must not embed full worldCheckpoint");
  }
  if (world.sha256Hex(world.canonicalJson(payload)) !== digest) {
    throw new Error("Live runtime checkpoint digest mismatch");
  }

  const { state, archiveCursor } = world.loadLiveWorldState(payload.liveWorldState, { hasRetiredItemId });
  const { procs, programSpecs } = deserializeProcs(payload.procs);
  const runtime = {
    state,
    spawns: new Map(payload.spawns.map(([k, v]) => [k, { x: v.x, z: v.z }])),
    procs,
    programSpecs,
    wakes: new Map(payload.wakes),
    actions: new Map(payload.actions),
    returns: new Map(payload.returns.map(([k, v]) => [k, restoreVmValue(v)])),
    maxTicksPerWake: payload.maxTicksPerWake,
    fuel: payload.fuel,
  };
  return { runtime, archiveCursor };
}

module.exports = {
  RUNTIME_CHECKPOINT_FORMAT,
  LIVE_RUNTIME_FORMAT,
  MAX_RUNTIME_BYTES,
  collectActiveVmPinnedItemIds,
  saveLiveRuntimeCheckpoint,
  loadLiveRuntimeCheckpoint,
  confineProcFault,
  deepFreeze,
  deltaToDir,
  projectView,
  projectLocalView,
  translateIntent,
  normalizeReceipt,
  compileSource,
  validateProcSerializable,
  createCreatureRuntime,
  stepRuntime,
  summarizeRuntime,
  runCreatureLogos,
  runAdapted,
  saveRuntimeCheckpoint,
  loadRuntimeCheckpoint,
};
