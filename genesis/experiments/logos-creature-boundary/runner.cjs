// Multi-Creature runner & non-overfitted example programs for Capability-Direct LOGOS.
// Provenance:
// - Executes isolated programs compiled via parse_py.cjs / parse_js.cjs on vm.cjs and settled in world.cjs.
// - Original offline research prototype; zero paid LLM calls, zero formal runtime edits.
"use strict";

const {
  createWorld,
  observe,
  prepareTick,
  settleTick,
  fingerprint,
  canonicalOutcome,
} = require("./world.cjs");
const VM = require("./vm.cjs");
const { parsePy } = require("./parse_py.cjs");
const { parseJs } = require("./parse_js.cjs");

function compile(source, lang = "py") {
  if (lang === "py") return VM.compileProgram(parsePy(source));
  if (lang === "js") return VM.compileProgram(parseJs(source));
  throw new Error(`Unsupported language '${lang}'`);
}

// General local-perception reactive forager (no hardcoded coordinates, no fixed bush names).
const FORAGER_PY = `
def can_step(tiles, dx, dz):
    for t in tiles:
        if t.dx == dx and t.dz == dz:
            return t.walkable
    return False

def step_toward(dx, dz, tiles):
    if dx > 0 and can_step(tiles, 1, 0):
        return "east"
    if dx < 0 and can_step(tiles, -1, 0):
        return "west"
    if dz > 0 and can_step(tiles, 0, 1):
        return "south"
    if dz < 0 and can_step(tiles, 0, -1):
        return "north"
    return None

def find_closest_food(nearby):
    best = None
    best_dist = 999
    for obj in nearby:
        if obj.kind != "creature" and obj.edible and obj.takeable:
            if obj.dist < best_dist:
                best = obj
                best_dist = obj.dist
    return best

def find_held_food(items):
    for it in items:
        if it.edible:
            return it
    return None

harvests = 0
eaten = 0
moves = 0
fails = 0
step = 0
while step < 20:
    step += 1
    view = self.sense()
    held_food = find_held_food(view.self.items)
    if held_food != None and view.self.S < 55:
        r = self.eat(held_food)
        if r.ok:
            eaten += 1
        else:
            fails += 1
        continue
    target = find_closest_food(view.nearby)
    if target != None:
        if target.dist == 1:
            r = self.take(target)
            if r.ok:
                harvests += 1
            else:
                fails += 1
            continue
        dir = step_toward(target.dx, target.dz, view.tiles)
        if dir != None:
            r = self.move(dir)
            if r.ok:
                moves += 1
            else:
                fails += 1
            continue
    self.wait()

return {"harvests": harvests, "eaten": eaten, "moves": moves, "fails": fails}
`;

// Semantically identical JS-like surface syntax targeting the exact same bytecode IR.
const FORAGER_JS = `
function can_step(tiles, dx, dz) {
  for (let t of tiles) {
    if (t.dx === dx && t.dz === dz) {
      return t.walkable;
    }
  }
  return false;
}

function step_toward(dx, dz, tiles) {
  if (dx > 0 && can_step(tiles, 1, 0)) { return "east"; }
  if (dx < 0 && can_step(tiles, -1, 0)) { return "west"; }
  if (dz > 0 && can_step(tiles, 0, 1)) { return "south"; }
  if (dz < 0 && can_step(tiles, 0, -1)) { return "north"; }
  return null;
}

function find_closest_food(nearby) {
  let best = null;
  let best_dist = 999;
  for (let obj of nearby) {
    if (obj.kind !== "creature" && obj.edible && obj.takeable) {
      if (obj.dist < best_dist) {
        best = obj;
        best_dist = obj.dist;
      }
    }
  }
  return best;
}

function find_held_food(items) {
  for (let it of items) {
    if (it.edible) { return it; }
  }
  return null;
}

let harvests = 0;
let eaten = 0;
let moves = 0;
let fails = 0;
let step = 0;
while (step < 20) {
  step++;
  let view = self.sense();
  let held_food = find_held_food(view.self.items);
  if (held_food !== null && view.self.S < 55) {
    let r = self.eat(held_food);
    if (r.ok) { eaten++; } else { fails++; }
    continue;
  }
  let target = find_closest_food(view.nearby);
  if (target !== null) {
    if (target.dist === 1) {
      let r = self.take(target);
      if (r.ok) { harvests++; } else { fails++; }
      continue;
    }
    let dir = step_toward(target.dx, target.dz, view.tiles);
    if (dir !== null) {
      let r = self.move(dir);
      if (r.ok) { moves++; } else { fails++; }
      continue;
    }
  }
  self.wait();
}

return { harvests: harvests, eaten: eaten, moves: moves, fails: fails };
`;

// Alternative 2: 1-call-per-Wake unified capability expression emitter (zero multi-tick control flow).
function singleStepExpression(view) {
  const heldFood = view.self.items.find((it) => it.edible);
  if (heldFood && view.self.S < 55) return `self.eat("${heldFood.ref}")`;
  const food = view.nearby.find((o) => o.kind !== "creature" && o.edible && o.takeable);
  if (food) {
    if (food.dist === 1) return `self.take("${food.ref}")`;
    const isWalkable = (dx, dz) => view.tiles.some((t) => t.dx === dx && t.dz === dz && t.walkable);
    if (food.dx > 0 && isWalkable(1, 0)) return `self.move("east")`;
    if (food.dx < 0 && isWalkable(-1, 0)) return `self.move("west")`;
    if (food.dz > 0 && isWalkable(0, 1)) return `self.move("south")`;
    if (food.dz < 0 && isWalkable(0, -1)) return `self.move("north")`;
  }
  return "self.wait()";
}

function runMultiCreature(worldConfig, actorPrograms, opts = {}) {
  const totalTicks = opts.totalTicks ?? 20;
  const maxTicksPerWake = opts.maxTicksPerWake ?? 20;
  const state = createWorld(worldConfig);
  const procs = new Map();
  const wakes = new Map();
  const wakeReasons = new Map();
  const returns = new Map();
  const actionsSubmitted = new Map();

  for (const id of state.bodies.keys()) {
    wakes.set(id, 0);
    wakeReasons.set(id, []);
    actionsSubmitted.set(id, 0);
  }

  for (let t = 0; t < totalTicks; t++) {
    prepareTick(state);
    const intents = new Map();

    for (const body of state.bodies.values()) {
      if (!body.alive) continue;
      let proc = procs.get(body.id);

      // Wake when unstarted, completed, returned, hit horizon, or faulted.
      if (!proc || ["done", "return", "horizon", "fault"].includes(proc.status)) {
        const reason = !proc ? "init" : proc.status;
        wakes.set(body.id, wakes.get(body.id) + 1);
        wakeReasons.get(body.id).push({ tick: state.tick, reason });
        const spec = actorPrograms(body.id, observe(state, body.id), state.tick);
        const compiled = typeof spec === "string"
          ? compile(spec, opts.lang || "py")
          : compile(spec.source, spec.lang || "py");
        proc = VM.start(compiled, { maxTicks: maxTicksPerWake, fuel: opts.fuel ?? VM.DEFAULT_FUEL });
        procs.set(body.id, proc);
      }

      const host = {
        sense: () => observe(state, body.id),
        allowInvent: opts.allowInvent ?? false,
      };
      const step = VM.resume(proc, host);
      if (step.intent) {
        intents.set(body.id, step.intent);
        actionsSubmitted.set(body.id, actionsSubmitted.get(body.id) + 1);
      } else {
        // Program returned/completed/faulted before emitting a tangible intent this tick.
        intents.set(body.id, { op: "wait" });
        if (proc.status === "return") returns.set(body.id, proc.returnValue);
      }
    }

    const receipts = settleTick(state, intents);
    for (const body of state.bodies.values()) {
      const proc = procs.get(body.id);
      if (proc && (proc.status === "awaiting_settlement" || proc.status === "preempted")) {
        VM.deliver(proc, receipts.get(body.id));
      } else if (proc && proc.status === "return" && !returns.has(body.id)) {
        returns.set(body.id, proc.returnValue);
      }
    }
  }

  let totalWakes = 0;
  let totalActions = 0;
  for (const id of state.bodies.keys()) {
    totalWakes += wakes.get(id);
    totalActions += actionsSubmitted.get(id);
  }
  const alive = Array.from(state.bodies.values()).filter((b) => b.alive).length;

  return {
    state,
    fingerprint: fingerprint(state),
    alive,
    totalTicks: state.tick,
    totalWakes,
    totalActions,
    actionsPerWake: totalWakes ? Math.round((totalActions / totalWakes) * 100) / 100 : 0,
    stats: { ...state.stats },
    wakes: Object.fromEntries(wakes),
    wakeReasons: Object.fromEntries(wakeReasons),
    returns: Object.fromEntries(returns),
    outcome: canonicalOutcome(state),
  };
}

function defaultScenario(labels = ["A", "B", "C"], seed = 42) {
  return {
    seed,
    map: [
      ".........",
      ".w.....w.",
      ".........",
      "....w....",
      ".........",
      ".........",
    ],
    visibility: 4,
    contact: 1,
    halfLife: 4,
    berryNutrition: { e: 25, s: 50 },
    bodies: [
      { id: labels[0], x: 2, z: 2, E: 50, S: 55 },
      { id: labels[1], x: 6, z: 2, E: 50, S: 55 },
      { id: labels[2], x: 4, z: 4, E: 50, S: 55 },
    ],
    sources: [
      { id: "bush-1", kind: "bush", x: 4, z: 2, resource: "berry", edible: true, count: 1, max: 1, regenEvery: 3, phase: 0 },
      { id: "bush-2", kind: "bush", x: 6, z: 4, resource: "berry", edible: true, count: 1, max: 1, regenEvery: 3, phase: 1 },
    ],
    items: [
      { id: "stick-init", kind: "stick", edible: false, x: 1, z: 4 },
    ],
  };
}

function runComparison() {
  const pyFuel128 = runMultiCreature(
    defaultScenario(),
    () => ({ source: FORAGER_PY, lang: "py" }),
    { totalTicks: 20, maxTicksPerWake: 20, fuel: 128 }
  );
  const pyRun = runMultiCreature(
    defaultScenario(),
    () => ({ source: FORAGER_PY, lang: "py" }),
    { totalTicks: 20, maxTicksPerWake: 20, fuel: 512 }
  );
  const jsRun = runMultiCreature(
    defaultScenario(),
    () => ({ source: FORAGER_JS, lang: "js" }),
    { totalTicks: 20, maxTicksPerWake: 20, fuel: 512 }
  );
  const singleRun = runMultiCreature(
    defaultScenario(),
    (_id, view) => ({ source: singleStepExpression(view), lang: "py" }),
    { totalTicks: 20, maxTicksPerWake: 1, fuel: 512 }
  );

  return {
    py_vs_js_exact_match: pyRun.fingerprint === jsRun.fingerprint,
    multi_vs_single_exact_match: pyRun.fingerprint === singleRun.fingerprint,
    fuel_sensitivity_py128_harvested: pyFuel128.stats.harvested,
    arms: {
      capability_direct_py: {
        fingerprint: pyRun.fingerprint,
        alive: pyRun.alive,
        totalWakes: pyRun.totalWakes,
        totalActions: pyRun.totalActions,
        actionsPerWake: pyRun.actionsPerWake,
        harvested: pyRun.stats.harvested,
        consumed: pyRun.stats.consumed,
        spentE: pyRun.stats.spentE,
        moveConflicts: pyRun.stats.moveConflicts,
        acquireConflicts: pyRun.stats.acquireConflicts,
      },
      capability_direct_js: {
        fingerprint: jsRun.fingerprint,
        alive: jsRun.alive,
        totalWakes: jsRun.totalWakes,
        totalActions: jsRun.totalActions,
        actionsPerWake: jsRun.actionsPerWake,
        harvested: jsRun.stats.harvested,
        consumed: jsRun.stats.consumed,
        spentE: jsRun.stats.spentE,
        moveConflicts: jsRun.stats.moveConflicts,
        acquireConflicts: jsRun.stats.acquireConflicts,
      },
      single_call_per_wake: {
        fingerprint: singleRun.fingerprint,
        alive: singleRun.alive,
        totalWakes: singleRun.totalWakes,
        totalActions: singleRun.totalActions,
        actionsPerWake: singleRun.actionsPerWake,
        harvested: singleRun.stats.harvested,
        consumed: singleRun.stats.consumed,
        spentE: singleRun.stats.spentE,
        moveConflicts: singleRun.stats.moveConflicts,
        acquireConflicts: singleRun.stats.acquireConflicts,
      },
    },
  };
}

if (require.main === module) {
  console.log(JSON.stringify(runComparison(), null, 2));
}

module.exports = {
  compile,
  FORAGER_PY,
  FORAGER_JS,
  singleStepExpression,
  runMultiCreature,
  defaultScenario,
  runComparison,
};
