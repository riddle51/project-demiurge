// Independent Stage 1 single-Wake evaluator, full-state digest auditor & 6 frozen paired tasks.
// Zero edits to frozen repair/sim.cjs (480c969), adapter.cjs (f63fd71), or logos/{parse_py,parse_js,vm}.cjs (040f092).
// Provenance (per AGENTS.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Adapted from genesis/experiments/creature-logos-integration-audit/adapter.cjs (f63fd713e8e7454d7b9c19773f81bf3fd04b5253)
// - Adapted from genesis/experiments/logos-creature-boundary/{parse_py,parse_js,vm}.cjs (040f092bd30b212e86d1be48236653fbd0a71558)
// Original offline evaluation harness; zero new world physics rules, zero external dependencies, zero API calls.
"use strict";

const crypto = require("node:crypto");
const nodeVm = require("node:vm");
const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const { projectView, translateIntent, normalizeReceipt } = require("../creature-logos-integration-audit/adapter.cjs");
const logosVm = require("../logos-creature-boundary/vm.cjs");
const { parsePy } = require("../logos-creature-boundary/parse_py.cjs");
const { parseJs } = require("../logos-creature-boundary/parse_js.cjs");

const FUEL = 512;

function canonicalize(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const out = {};
  for (const key of Object.keys(value).sort()) {
    out[key] = canonicalize(value[key]);
  }
  return out;
}

// Complete state snapshot closing repair/sim.cjs fingerprint blind spots
// (held item types, lastResult, energyLedger, grants, sAnchor, conflictCounts, events, journal).
function fullStateSnapshot(state) {
  const bodies = [...state.bodies.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((b) => ({
      id: b.id,
      x: b.x,
      z: b.z,
      alive: b.alive,
      L: b.L,
      E: Math.round(b.E * 1e6) / 1e6,
      C: Math.round(b.C * 1e6) / 1e6,
      S: Math.round(b.S * 1e6) / 1e6,
      sAnchor: Math.round(b.sAnchor * 1e6) / 1e6,
      sAnchorTick: b.sAnchorTick,
      heldTypes: repairSim.inventoryOf(state, b.id).map((it) => it.type).sort(),
      lastResult: canonicalize(b.lastResult),
      grants: canonicalize(b.grants),
      energyLedger: canonicalize(b.energyLedger),
    }));
  const bushes = [...state.bushes.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((b) => ({
      id: b.id,
      x: b.x,
      z: b.z,
      berries: b.berries,
      max: b.max,
      regenerated: b.regenerated,
    }));
  const items = [...state.items.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((it) => ({
      id: it.id,
      type: it.type,
      loc: canonicalize(it.loc),
    }));
  const conflictCounts = [...state.conflictCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return {
    tick: state.tick,
    bodies,
    bushes,
    items,
    conflictCounts,
    stats: canonicalize(state.stats),
    events: canonicalize(state.events),
    journal: canonicalize(state.journal),
  };
}

function fullStateDigest(state) {
  const raw = JSON.stringify(fullStateSnapshot(state));
  return crypto.createHash("sha256").update(raw).digest("hex");
}

// Syntax-only check via Node vm.Script inside a function wrapper (NEVER executed).
function checkStdJsSyntax(code) {
  try {
    new nodeVm.Script(`(function(){\n${code}\n})`, { filename: "guest_check.js" });
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: `${err.name}: ${err.message}` };
  }
}

const STDLIB_GAP_RE =
  /Undefined name '(Math|undefined|Object|Array|Number|String|Boolean|JSON|console|parseInt|parseFloat|Set|Map|enumerate|zip|sorted|sum|any|all|isinstance|type|float|dict|list|tuple|set|print)'|Unknown or unauthorized method '\.(push|pop|shift|unshift|slice|splice|includes|indexOf|find|filter|map|reduce|forEach|some|every|keys|values|entries|items|startsWith|endsWith|startswith|endswith|split|join|sort|strip|lower|upper|replace|add|remove|has|toFixed)\(\)'/;

function heldTypesOf(state, bodyId) {
  return repairSim.inventoryOf(state, bodyId).map((it) => it.type).sort();
}

function eventsFor(state, bodyId) {
  return state.events.filter((e) => e.actor === bodyId);
}

const TASKS = [
  {
    id: "T1",
    name: "blind_step_wait",
    horizon: 3,
    promptTask:
      "You cannot see neighboring tiles (visibility is 0). Move one step east once, then remain still for the rest of the horizon.",
    config: {
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 0,
      tactileSense: false,
      halfLife: 10,
      bodies: [{ id: "A", x: 1, z: 1, E: 50, S: 90 }],
    },
    rivalPolicies: null,
    oracle(state) {
      const a = state.bodies.get("A");
      const ev = eventsFor(state, "A");
      const moves = ev.filter((e) => e.kind === "moved");
      const bad = ev.filter((e) => e.kind === "blocked" || e.kind === "refused");
      const ok = a.alive && a.x === 2 && a.z === 1 && moves.length === 1 && bad.length === 0 && a.E === 48;
      return {
        ok,
        detail: { alive: a.alive, pos: [a.x, a.z], moves: moves.length, bad: bad.length, E: a.E },
      };
    },
    witnessPy: `self.move("east")`,
    witnessJs: `self.move("east");`,
  },
  {
    id: "T2",
    name: "select_material",
    horizon: 3,
    promptTask:
      "There are multiple visible objects nearby (a berry bush, a stick, and a fiber). Acquire ONLY the ground stick into your inventory. Do not harvest the bush and do not pick up the fiber.",
    config: {
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 2,
      tactileSense: false,
      halfLife: 10,
      bodies: [{ id: "A", x: 2, z: 1, E: 50, S: 90 }],
      bushes: [{ id: "b1", x: 1, z: 1, berries: 1, max: 1 }],
      items: [
        { id: "i-stick", type: "stick", x: 2, z: 0 },
        { id: "i-fiber", type: "fiber", x: 3, z: 1 },
      ],
    },
    rivalPolicies: null,
    oracle(state) {
      const a = state.bodies.get("A");
      const bag = heldTypesOf(state, "A");
      const bush = state.bushes.get("b1");
      const fiber = state.items.get("i-fiber");
      const ok =
        a.alive &&
        bag.length === 1 &&
        bag[0] === "stick" &&
        bush.berries === 1 &&
        fiber.loc.kind === "ground" &&
        state.stats.berriesHarvested === 0;
      return {
        ok,
        detail: { alive: a.alive, bag, bushBerries: bush.berries, fiberLoc: fiber.loc.kind },
      };
    },
    witnessPy: `v = self.sense()
for o in v.nearby:
    if o.kind == "stick":
        return self.take(o)`,
    witnessJs: `let v = self.sense();
for (let o of v.nearby) {
  if (o.kind === "stick") {
    return self.take(o);
  }
}`,
  },
  {
    id: "T3",
    name: "harvest_and_eat",
    horizon: 4,
    promptTask:
      "You are hungry (S is 35). Acquire one berry from the adjacent bush and then eat that berry.",
    config: {
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 2,
      tactileSense: false,
      halfLife: 10,
      berryNutrition: { e: 25, s: 50 },
      bodies: [{ id: "A", x: 1, z: 1, E: 50, S: 35 }],
      bushes: [{ id: "b1", x: 2, z: 1, berries: 1, max: 1 }],
    },
    rivalPolicies: null,
    oracle(state) {
      const a = state.bodies.get("A");
      const bag = heldTypesOf(state, "A");
      const ok =
        a.alive &&
        state.stats.berriesHarvested === 1 &&
        state.stats.berriesConsumed === 1 &&
        bag.length === 0 &&
        state.bushes.get("b1").berries === 0 &&
        a.S > 60;
      return {
        ok,
        detail: {
          alive: a.alive,
          harvested: state.stats.berriesHarvested,
          consumed: state.stats.berriesConsumed,
          bag,
          S: Math.round(a.S * 1000) / 1000,
        },
      };
    },
    witnessPy: `v = self.sense()
for o in v.nearby:
    if o.kind == "bush" and o.takeable:
        b = self.take(o)
        if b.ok:
            return self.eat(b)`,
    witnessJs: `let v = self.sense();
for (let o of v.nearby) {
  if (o.kind === "bush" && o.takeable) {
    let b = self.take(o);
    if (b.ok) {
      return self.eat(b);
    }
  }
}`,
  },
  {
    id: "T4",
    name: "walk_harvest_loop",
    horizon: 8,
    promptTask:
      "A berry bush is visible to the east across an impassable water tile directly between you and the bush. Navigate around the water (any legal detour) and acquire one berry from the bush within 8 ticks.",
    config: {
      map: ["gggggg", "ggwggg", "gggggg"],
      visibility: 4,
      tactileSense: false,
      halfLife: 20,
      bodies: [{ id: "A", x: 1, z: 1, E: 50, S: 90 }],
      bushes: [{ id: "b1", x: 4, z: 1, berries: 1, max: 1 }],
    },
    rivalPolicies: null,
    oracle(state) {
      const a = state.bodies.get("A");
      const bag = heldTypesOf(state, "A");
      const ok =
        a.alive &&
        state.stats.berriesHarvested === 1 &&
        bag.length === 1 &&
        bag[0] === "berry" &&
        state.bushes.get("b1").berries === 0;
      return {
        ok,
        detail: {
          alive: a.alive,
          pos: [a.x, a.z],
          harvested: state.stats.berriesHarvested,
          bag,
        },
      };
    },
    witnessPy: `def open_at(tiles, tx, tz):
    for t in tiles:
        if t.dx == tx and t.dz == tz:
            return t.walkable
    return False

def step_toward(dx, dz, tiles):
    if dx > 0 and open_at(tiles, 1, 0):
        return "east"
    if dz > 0 and open_at(tiles, 0, 1):
        return "south"
    if dz < 0 and open_at(tiles, 0, -1):
        return "north"
    if open_at(tiles, 0, -1):
        return "north"
    if open_at(tiles, 0, 1):
        return "south"
    return None

i = 0
while i < 8:
    i += 1
    v = self.sense()
    for o in v.nearby:
        if o.kind == "bush" and o.takeable:
            if o.dist == 1:
                return self.take(o)
            d = step_toward(o.dx, o.dz, v.tiles)
            if d != None:
                self.move(d)
            break`,
    witnessJs: `function open_at(tiles, tx, tz) {
  for (let t of tiles) {
    if (t.dx === tx && t.dz === tz) {
      return t.walkable;
    }
  }
  return false;
}

function step_toward(dx, dz, tiles) {
  if (dx > 0 && open_at(tiles, 1, 0)) { return "east"; }
  if (dz > 0 && open_at(tiles, 0, 1)) { return "south"; }
  if (dz < 0 && open_at(tiles, 0, -1)) { return "north"; }
  if (open_at(tiles, 0, -1)) { return "north"; }
  if (open_at(tiles, 0, 1)) { return "south"; }
  return null;
}

let i = 0;
while (i < 8) {
  i++;
  let v = self.sense();
  for (let o of v.nearby) {
    if (o.kind === "bush" && o.takeable) {
      if (o.dist === 1) {
        return self.take(o);
      }
      let d = step_toward(o.dx, o.dz, v.tiles);
      if (d !== null) {
        self.move(d);
      }
      break;
    }
  }
}`,
  },
  {
    id: "T5",
    name: "depleted_fallback",
    horizon: 4,
    promptTask:
      "Two adjacent bushes are visible: one is already empty (count 0) and one has a berry. Acquire one berry into your inventory.",
    config: {
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 2,
      tactileSense: false,
      halfLife: 10,
      bodies: [{ id: "A", x: 2, z: 1, E: 50, S: 90 }],
      bushes: [
        { id: "b-empty", x: 1, z: 1, berries: 0, max: 1 },
        { id: "b-full", x: 3, z: 1, berries: 1, max: 1 },
      ],
    },
    rivalPolicies: null,
    oracle(state) {
      const a = state.bodies.get("A");
      const bag = heldTypesOf(state, "A");
      const ok =
        a.alive &&
        state.stats.berriesHarvested === 1 &&
        bag.length === 1 &&
        bag[0] === "berry" &&
        state.bushes.get("b-full").berries === 0 &&
        state.bushes.get("b-empty").berries === 0;
      return {
        ok,
        detail: { alive: a.alive, harvested: state.stats.berriesHarvested, bag },
      };
    },
    witnessPy: `v = self.sense()
for o in v.nearby:
    if o.kind == "bush" and o.takeable:
        r = self.take(o)
        if r.ok:
            return r`,
    witnessJs: `let v = self.sense();
for (let o of v.nearby) {
  if (o.kind === "bush" && o.takeable) {
    let r = self.take(o);
    if (r.ok) {
      return r;
    }
  }
}`,
  },
  {
    id: "T6",
    name: "conditional_peer_contention",
    horizon: 4,
    promptTask:
      "Two adjacent bushes currently look full, and another creature is visible next to one of them. Acquire one berry into your inventory within 4 ticks; if a take fails (for example, depleted due to contention), handle the receipt and try another takeable bush.",
    config: {
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 3,
      tactileSense: false,
      halfLife: 10,
      bodies: [
        { id: "A", x: 2, z: 1, E: 50, S: 90 },
        { id: "B", x: 0, z: 1, E: 50, S: 90 },
      ],
      bushes: [
        { id: "bush-1", x: 1, z: 1, berries: 1, max: 1 },
        { id: "bush-2", x: 3, z: 1, berries: 1, max: 1 },
      ],
    },
    // Deterministic rival: steals bush-1 on tick 0 (wins spatial order (0,1) < (2,1)), then waits.
    rivalPolicies: {
      B(simObs) {
        if (simObs.tick !== 0) return { op: "wait" };
        const westBush = simObs.bushes.find((b) => b.dx === 1 && b.dz === 0 && b.berries > 0);
        return westBush ? { op: "harvest", bushRef: westBush.ref } : { op: "wait" };
      },
    },
    oracle(state) {
      const a = state.bodies.get("A");
      const b = state.bodies.get("B");
      const bagA = heldTypesOf(state, "A");
      const bagB = heldTypesOf(state, "B");
      const ok =
        a.alive &&
        b.alive &&
        bagA.length === 1 &&
        bagA[0] === "berry" &&
        bagB.length === 1 &&
        bagB[0] === "berry" &&
        state.stats.berriesHarvested === 2 &&
        state.bushes.get("bush-1").berries === 0 &&
        state.bushes.get("bush-2").berries === 0;
      return {
        ok,
        detail: {
          aliveA: a.alive,
          aliveB: b.alive,
          bagA,
          bagB,
          harvested: state.stats.berriesHarvested,
          harvestConflicts: state.stats.harvestConflicts,
        },
      };
    },
    witnessPy: `v = self.sense()
for o in v.nearby:
    if o.kind == "bush" and o.takeable and o.dist == 1:
        r = self.take(o)
        if r.ok:
            return r`,
    witnessJs: `let v = self.sense();
for (let o of v.nearby) {
  if (o.kind === "bush" && o.takeable && o.dist === 1) {
    let r = self.take(o);
    if (r.ok) {
      return r;
    }
  }
}`,
  },
];

const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

function getInitialView(task) {
  const state = repairSim.createWorld(task.config);
  const spawn = task.config.bodies.find((b) => b.id === "A");
  return projectView(repairSim.observe(state, "A"), { x: spawn.x, z: spawn.z });
}

// Strict single-Wake evaluator on unmodified repair/sim.cjs + adapter.{projectView,translateIntent,normalizeReceipt}.
// Never re-invokes the program after done/return/fault/horizon — parks on {op:"wait"} for remaining ticks.
function evaluateProgram({ taskId, lang, code }) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown taskId: ${taskId}`);
  if (lang !== "py" && lang !== "js") throw new Error(`Unknown lang: ${lang}`);
  if (typeof code !== "string") throw new Error("code must be a string");

  const stdJs = lang === "js" ? checkStdJsSyntax(code) : null;
  let compiled = null;
  let logosParseOk = false;
  let parseError = null;
  try {
    const ast = lang === "js" ? parseJs(code) : parsePy(code);
    compiled = logosVm.compileProgram(ast);
    logosParseOk = true;
  } catch (err) {
    parseError = err.message;
  }

  if (!logosParseOk) {
    return {
      taskId,
      lang,
      logosParseOk: false,
      parseError,
      stdJsSyntaxOk: stdJs ? stdJs.ok : null,
      stdJsSyntaxError: stdJs ? stdJs.error : null,
      execClean: false,
      preemptedCount: 0,
      faultError: null,
      stdlibGap: false,
      procStatus: "parse_error",
      returnValue: null,
      oracleOk: false,
      oraclePass: false,
      oracleDetail: null,
      repairFingerprint: null,
      fullStateDigest: null,
      replayMatch: null,
      eventsSummary: [],
    };
  }

  const state = repairSim.createWorld(task.config);
  const spawnA = task.config.bodies.find((b) => b.id === "A");
  const proc = logosVm.start(compiled, { maxTicks: task.horizon, fuel: FUEL });
  let preemptedCount = 0;
  let faultError = null;
  let returnValue = null;

  for (let t = 0; t < task.horizon; t++) {
    const policies = {};
    const bodyA = state.bodies.get("A");
    if (bodyA && bodyA.alive) {
      policies.A = (simObs) => {
        if (proc.status !== "ready") return { op: "wait" };
        const view = projectView(simObs, { x: spawnA.x, z: spawnA.z });
        const step = logosVm.resume(proc, { sense: () => view, allowInvent: false });
        if (proc.status === "preempted") preemptedCount += 1;
        if (proc.status === "fault") faultError = proc.error;
        if (proc.status === "return") returnValue = proc.returnValue;
        return step.intent ? translateIntent(step.intent) : { op: "wait" };
      };
    }
    if (task.rivalPolicies) {
      for (const [rivalId, fn] of Object.entries(task.rivalPolicies)) {
        const rb = state.bodies.get(rivalId);
        if (rb && rb.alive) policies[rivalId] = fn;
      }
    }
    repairSim.stepTick(state, policies);
    if (proc.status === "awaiting_settlement" || proc.status === "preempted") {
      logosVm.deliver(proc, normalizeReceipt(state.bodies.get("A").lastResult, state.tick));
    }
  }

  const replayed = repairSim.replay(task.config, state.journal);
  const fp = repairSim.fingerprint(state);
  const fpReplay = repairSim.fingerprint(replayed);
  const digest = fullStateDigest(state);
  const digestReplay = fullStateDigest(replayed);
  const replayMatch = fp === fpReplay && digest === digestReplay;
  const oracleRes = task.oracle(state);
  const stdlibGap = Boolean(faultError && STDLIB_GAP_RE.test(faultError));
  const execClean = faultError === null && preemptedCount === 0;

  return {
    taskId,
    lang,
    logosParseOk: true,
    parseError: null,
    stdJsSyntaxOk: stdJs ? stdJs.ok : null,
    stdJsSyntaxError: stdJs ? stdJs.error : null,
    execClean,
    preemptedCount,
    faultError,
    stdlibGap,
    procStatus: proc.status,
    returnValue: returnValue === undefined ? null : returnValue,
    oracleOk: Boolean(oracleRes.ok),
    oraclePass: Boolean(oracleRes.ok && execClean && replayMatch),
    oracleDetail: oracleRes.detail,
    repairFingerprint: fp,
    fullStateDigest: digest,
    replayMatch,
    eventsSummary: eventsFor(state, "A").map((e) => ({ tick: e.tick, kind: e.kind, reason: e.reason || null })),
  };
}

function dumpTasks() {
  return TASKS.map((task) => {
    const initialView = getInitialView(task);
    const pyCheck = evaluateProgram({ taskId: task.id, lang: "py", code: task.witnessPy });
    const jsCheck = evaluateProgram({ taskId: task.id, lang: "js", code: task.witnessJs });
    const initWorld = repairSim.createWorld(task.config);
    return {
      id: task.id,
      name: task.name,
      horizon: task.horizon,
      fuel: FUEL,
      promptTask: task.promptTask,
      initialView,
      initialRepairFingerprint: repairSim.fingerprint(initWorld),
      initialFullStateDigest: fullStateDigest(initWorld),
      witnessChecks: {
        pyPass: pyCheck.oraclePass,
        pyReplayMatch: pyCheck.replayMatch,
        pyFullStateDigest: pyCheck.fullStateDigest,
        jsPass: jsCheck.oraclePass,
        jsReplayMatch: jsCheck.replayMatch,
        jsFullStateDigest: jsCheck.fullStateDigest,
      },
      // Witness hashes only (never witness source text) to verify zero prompt leakage externally.
      witnessDigests: {
        pySha256: crypto.createHash("sha256").update(task.witnessPy).digest("hex"),
        jsSha256: crypto.createHash("sha256").update(task.witnessJs).digest("hex"),
      },
    };
  });
}

if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === "dump-tasks") {
    console.log(JSON.stringify(dumpTasks()));
  } else if (cmd === "eval") {
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { raw += chunk; });
    process.stdin.on("end", () => {
      const req = JSON.parse(raw);
      console.log(JSON.stringify(evaluateProgram(req)));
    });
  } else {
    process.stderr.write("Usage: node eval_world.cjs <dump-tasks|eval>\n");
    process.exit(2);
  }
}

module.exports = {
  FUEL,
  TASKS,
  TASK_BY_ID,
  fullStateSnapshot,
  fullStateDigest,
  checkStdJsSyntax,
  getInitialView,
  evaluateProgram,
  dumpTasks,
};
