// Minimal stateless adapter connecting unmodified Capability-Direct LOGOS (parse_py, parse_js, vm)
// to unmodified creature-bootstrap-repair/sim.cjs as the sole world physics & settlement engine.
// Provenance (per AGENTS.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Adapted from genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js,runner}.cjs (040f092bd30b212e86d1be48236653fbd0a71558)
// - Original thin view/intent/receipt translation layer; zero new world physics rules, zero external dependencies, zero API calls.
"use strict";

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const logosVm = require("../logos-creature-boundary/vm.cjs");
const { parsePy } = require("../logos-creature-boundary/parse_py.cjs");
const { parseJs } = require("../logos-creature-boundary/parse_js.cjs");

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

// Pure projection from repair/sim.cjs's deep-frozen observation to LOGOS view shape.
// Never reads privileged world state, preserving visibility=0 isolation.
function projectView(simObs, spawn) {
  const blockedLocal = new Set(["0,0"]);
  for (const b of simObs.bushes) blockedLocal.add(`${b.dx},${b.dz}`);
  for (const o of simObs.others) blockedLocal.add(`${o.dx},${o.dz}`);

  const tiles = simObs.tiles
    .map((t) => ({
      dx: t.dx,
      dz: t.dz,
      terrain: t.terrain,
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
    nearby.push({
      ref: it.ref,
      kind: it.type,
      dx: it.dx,
      dz: it.dz,
      dist: Math.abs(it.dx) + Math.abs(it.dz),
      edible: it.type === "berry",
      takeable: true,
    });
  }
  for (const o of simObs.others) {
    nearby.push({
      ref: o.ref,
      kind: "creature",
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

  const items = simObs.inventory.map((it) => ({
    ref: it.ref,
    kind: it.type,
    edible: it.type === "berry",
  }));

  return deepFreeze({
    tick: simObs.tick,
    self: {
      x: simObs.self.x - spawn.x,
      z: simObs.self.z - spawn.z,
      E: simObs.self.E,
      C: simObs.self.C,
      S: simObs.self.S,
      alive: simObs.self.alive,
      bagUsed: simObs.self.load,
      bagLimit: simObs.self.capacity,
      items,
      last: simObs.self.lastResult,
    },
    tiles,
    nearby,
  });
}

// Translates a VM tangible intent into repair/sim.cjs's kernel-internal intent shape.
// Unsupported ops (e.g. invoke) pass through unchanged so sim.cjs rejects them cleanly.
function translateIntent(vmIntent) {
  if (!vmIntent || vmIntent.op === "wait") return { op: "wait" };
  if (vmIntent.op === "move") return { op: "move", dir: deltaToDir(vmIntent.dir) };
  if (vmIntent.op === "acquire") {
    const t = vmIntent.target;
    if (typeof t === "string" && t.startsWith("b-")) return { op: "harvest", bushRef: t };
    if (typeof t === "string" && t.startsWith("it-")) return { op: "pickup", itemRef: t };
    return { op: "pickup", itemRef: String(t ?? "") };
  }
  if (vmIntent.op === "consume") return { op: "eat", itemRef: vmIntent.target };
  return { op: vmIntent.op };
}

function normalizeReceipt(lastResult, tick) {
  if (!lastResult) return { ok: false, op: "wait", reason: "missing_receipt", tick };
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

function runAdapted(config, actorPrograms, { totalTicks = 20, maxTicksPerWake = 20, fuel = 512 } = {}) {
  const state = repairSim.createWorld(config);
  const spawns = new Map(config.bodies.map((b) => [b.id, { x: b.x, z: b.z }]));
  const procs = new Map();
  const wakes = new Map(config.bodies.map((b) => [b.id, 0]));
  const actions = new Map(config.bodies.map((b) => [b.id, 0]));
  const returns = new Map();

  for (let t = 0; t < totalTicks; t++) {
    const policies = {};
    for (const body of state.bodies.values()) {
      if (!body.alive) continue;
      policies[body.id] = (simObs) => {
        const view = projectView(simObs, spawns.get(body.id));
        let proc = procs.get(body.id);
        if (!proc || ["done", "return", "horizon", "fault"].includes(proc.status)) {
          wakes.set(body.id, wakes.get(body.id) + 1);
          const spec = actorPrograms(body.id, view, state.tick);
          const ast = (spec.lang || "py") === "js" ? parseJs(spec.source) : parsePy(spec.source);
          proc = logosVm.start(logosVm.compileProgram(ast), { maxTicks: maxTicksPerWake, fuel });
          procs.set(body.id, proc);
        }
        const step = logosVm.resume(proc, { sense: () => view, allowInvent: false });
        if (proc.status === "return") {
          returns.set(body.id, proc.returnValue);
        }
        if (step.intent) {
          actions.set(body.id, actions.get(body.id) + 1);
          return translateIntent(step.intent);
        }
        return { op: "wait" };
      };
    }
    repairSim.stepTick(state, policies);
    for (const body of state.bodies.values()) {
      const proc = procs.get(body.id);
      if (proc && (proc.status === "awaiting_settlement" || proc.status === "preempted")) {
        logosVm.deliver(proc, normalizeReceipt(body.lastResult, state.tick));
      }
    }
  }

  const replayed = repairSim.replay(config, state.journal);
  const fp = repairSim.fingerprint(state);
  return {
    state,
    fp,
    fpLabelInv: repairSim.fingerprint(state, { labelInvariant: true }),
    replayMatch: repairSim.fingerprint(replayed) === fp,
    alive: [...state.bodies.values()].filter((b) => b.alive).length,
    totalWakes: [...wakes.values()].reduce((a, b) => a + b, 0),
    totalActions: [...actions.values()].reduce((a, b) => a + b, 0),
    returns,
    stats: { ...state.stats },
  };
}

module.exports = {
  deepFreeze,
  deltaToDir,
  projectView,
  translateIntent,
  normalizeReceipt,
  runAdapted,
};
