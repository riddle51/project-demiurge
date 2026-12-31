// Four-layout 3-Creature shared-world benchmark family, semantically equivalent PY/JS
// reference autonomous foragers, and 8 high-discrimination negative controls (NC-1 .. NC-8).
// Provenance (per AGENTS.md):
// - Reuses unmodified genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Adapted reactive foraging pattern from genesis/experiments/logos-creature-boundary/runner.cjs (040f092bd30b212e86d1be48236653fbd0a71558)
// - Compared against genesis/experiments/creature-bootstrap-audit/test_audit.cjs (1ae4797c0381d9f97b7f963581cbeaac6c4be56e)
// Original offline benchmark & counterexample suite; zero edits to frozen files, zero API calls.
"use strict";

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const { projectView, normalizeReceipt } = require("../creature-logos-integration-audit/adapter.cjs");
const { buildSpawnLabelMap, completeStateDigest } = require("./digest_and_invariants.cjs");
const { runAuditedEpisode, auditSchedulingInvariance, auditSuite } = require("./auditor.cjs");

const MIRROR_PAIR = { anchor: "L1_shared_chokepoint", mirror: "L2_mirrored_transfer" };

function buildLayouts() {
  const L1_shared_chokepoint = {
    id: "L1_shared_chokepoint",
    horizon: 24,
    config: {
      map: [
        "ggggwgggg",
        "ggggwgggg",
        "ggggggggg",
        "ggggwgggg",
        "ggggwgggg",
      ],
      visibility: 3,
      tactileSense: false,
      halfLife: 5,
      berryNutrition: { e: 25, s: 50 },
      bodies: [
        { id: "A", x: 3, z: 1, S: 55, E: 75 },
        { id: "B", x: 3, z: 3, S: 55, E: 75 },
        { id: "C", x: 7, z: 1, S: 55, E: 75 },
      ],
      bushes: [
        { id: "bush-shared", x: 5, z: 2, berries: 1, max: 2, regenEvery: 3, phase: 0 },
        { id: "bush-west", x: 1, z: 2, berries: 1, max: 2, regenEvery: 4, phase: 0 },
        { id: "bush-east", x: 7, z: 4, berries: 1, max: 2, regenEvery: 4, phase: 1 },
      ],
      items: [
        { id: "stick-1", type: "stick", x: 2, z: 1 },
        { id: "fiber-1", type: "fiber", x: 6, z: 3 },
      ],
    },
  };

  // Exact 180-degree geometric mirror of L1 (x' = 8 - x, z' = 4 - z).
  const L2_mirrored_transfer = {
    id: "L2_mirrored_transfer",
    horizon: 24,
    config: {
      map: [
        "ggggwgggg",
        "ggggwgggg",
        "ggggggggg",
        "ggggwgggg",
        "ggggwgggg",
      ],
      visibility: 3,
      tactileSense: false,
      halfLife: 5,
      berryNutrition: { e: 25, s: 50 },
      bodies: [
        { id: "A", x: 5, z: 3, S: 55, E: 75 },
        { id: "B", x: 5, z: 1, S: 55, E: 75 },
        { id: "C", x: 1, z: 3, S: 55, E: 75 },
      ],
      bushes: [
        { id: "bush-shared", x: 3, z: 2, berries: 1, max: 2, regenEvery: 3, phase: 0 },
        { id: "bush-west", x: 7, z: 2, berries: 1, max: 2, regenEvery: 4, phase: 0 },
        { id: "bush-east", x: 1, z: 0, berries: 1, max: 2, regenEvery: 4, phase: 1 },
      ],
      items: [
        { id: "stick-1", type: "stick", x: 6, z: 3 },
        { id: "fiber-1", type: "fiber", x: 2, z: 1 },
      ],
    },
  };

  // Horizontal water barrier with side passages; central bush starts depleted; distractors closer.
  const L3_shifted_backup = {
    id: "L3_shifted_backup",
    horizon: 24,
    config: {
      map: [
        "ggggggggg",
        "ggggggggg",
        "ggwwwwwgg",
        "ggggggggg",
        "ggggggggg",
        "ggggggggg",
      ],
      visibility: 3,
      tactileSense: false,
      halfLife: 5,
      berryNutrition: { e: 25, s: 50 },
      bodies: [
        { id: "A", x: 2, z: 1, S: 55, E: 75 },
        { id: "B", x: 6, z: 1, S: 55, E: 75 },
        { id: "C", x: 3, z: 3, S: 55, E: 75 },
      ],
      bushes: [
        { id: "bush-shared", x: 4, z: 1, berries: 0, max: 2, regenEvery: 3, phase: 1 },
        { id: "bush-south-w", x: 1, z: 4, berries: 1, max: 2, regenEvery: 3, phase: 0 },
        { id: "bush-south-e", x: 7, z: 4, berries: 1, max: 2, regenEvery: 3, phase: 2 },
      ],
      items: [
        { id: "stick-1", type: "stick", x: 3, z: 1 },
        { id: "fiber-1", type: "fiber", x: 5, z: 1 },
        { id: "stick-2", type: "stick", x: 4, z: 4 },
      ],
    },
  };

  // Tight 1-tile corridor congestion with staggered bush phases.
  const L4_crowded_corridor = {
    id: "L4_crowded_corridor",
    horizon: 24,
    config: {
      map: [
        "gggwwwggg",
        "gggwwwggg",
        "ggggggggg",
        "gggwwwggg",
        "gggwwwggg",
      ],
      visibility: 3,
      tactileSense: false,
      halfLife: 5,
      berryNutrition: { e: 25, s: 50 },
      bodies: [
        { id: "A", x: 2, z: 0, S: 55, E: 75 },
        { id: "B", x: 2, z: 4, S: 55, E: 75 },
        { id: "C", x: 3, z: 2, S: 55, E: 75 },
      ],
      bushes: [
        { id: "bush-west-n", x: 1, z: 1, berries: 1, max: 2, regenEvery: 3, phase: 0 },
        { id: "bush-west-s", x: 1, z: 3, berries: 1, max: 2, regenEvery: 4, phase: 1 },
        { id: "bush-east", x: 7, z: 2, berries: 1, max: 2, regenEvery: 3, phase: 2 },
      ],
      items: [
        { id: "stick-1", type: "stick", x: 2, z: 2 },
        { id: "fiber-1", type: "fiber", x: 6, z: 2 },
      ],
    },
  };

  return [
    L1_shared_chokepoint,
    L2_mirrored_transfer,
    L3_shifted_backup,
    L4_crowded_corridor,
  ];
}

// Reference perception-driven reactive forager (Python-ish LOGOS surface).
// Compact can_step / step_toward keeps JS tokens < 768 and max VM steps < fuel=512.
const AUTONOMOUS_FORAGER_PY = `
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
    if dz == 0 and can_step(tiles, 0, -1):
        return "north"
    if dx == 0 and can_step(tiles, 1, 0):
        return "east"
    return None

def find_target(nearby):
    br = None
    rd = 999
    bb = None
    bd = 999
    for o in nearby:
        if o.kind == "bush":
            if o.takeable and o.dist < rd:
                br = o
                rd = o.dist
            if o.dist < bd:
                bb = o
                bd = o.dist
        elif o.kind != "creature" and o.edible and o.takeable and o.dist < rd:
            br = o
            rd = o.dist
    if br != None:
        return br
    return bb

def held_food(items):
    for it in items:
        if it.edible:
            return it
    return None

step = 0
while step < 24:
    step += 1
    v = self.sense()
    f = held_food(v.self.items)
    if f != None and v.self.S < 60:
        self.eat(f)
        continue
    tg = find_target(v.nearby)
    if tg != None:
        if tg.dist == 1:
            if tg.takeable:
                self.take(tg)
            else:
                self.wait()
            continue
        d = step_toward(tg.dx, tg.dz, v.tiles)
        if d != None:
            self.move(d)
            continue
    self.wait()
`;

// Semantically identical JS-ish LOGOS surface targeting the exact same bytecode IR.
const AUTONOMOUS_FORAGER_JS = `
function can_step(tiles, dx, dz) {
  for (let t of tiles) {
    if (t.dx === dx && t.dz === dz) { return t.walkable; }
  }
  return false;
}

function step_toward(dx, dz, tiles) {
  if (dx > 0 && can_step(tiles, 1, 0)) { return "east"; }
  if (dx < 0 && can_step(tiles, -1, 0)) { return "west"; }
  if (dz > 0 && can_step(tiles, 0, 1)) { return "south"; }
  if (dz < 0 && can_step(tiles, 0, -1)) { return "north"; }
  if (dz === 0 && can_step(tiles, 0, -1)) { return "north"; }
  if (dx === 0 && can_step(tiles, 1, 0)) { return "east"; }
  return null;
}

function find_target(nearby) {
  let br = null; let rd = 999;
  let bb = null; let bd = 999;
  for (let o of nearby) {
    if (o.kind === "bush") {
      if (o.takeable && o.dist < rd) { br = o; rd = o.dist; }
      if (o.dist < bd) { bb = o; bd = o.dist; }
    } else if (o.kind !== "creature" && o.edible && o.takeable && o.dist < rd) {
      br = o; rd = o.dist;
    }
  }
  if (br !== null) { return br; }
  return bb;
}

function held_food(items) {
  for (let it of items) {
    if (it.edible) { return it; }
  }
  return null;
}

let step = 0;
while (step < 24) {
  step++;
  let v = self.sense();
  let f = held_food(v.self.items);
  if (f !== null && v.self.S < 60) {
    self.eat(f);
    continue;
  }
  let tg = find_target(v.nearby);
  if (tg !== null) {
    if (tg.dist === 1) {
      if (tg.takeable) { self.take(tg); } else { self.wait(); }
      continue;
    }
    let d = step_toward(tg.dx, tg.dz, v.tiles);
    if (d !== null) { self.move(d); continue; }
  }
  self.wait();
}
`;

function uniformSpecs(scenario, source, lang, labelsOverride = null) {
  const labels = labelsOverride || scenario.config.bodies.map((b) => b.id);
  const out = {};
  for (const id of labels) out[id] = { mode: "logos_vm", lang, source };
  return out;
}

// === NC-1: Open-loop L1-memorized programs (calls sense() cosmetically, passes L1, collapses on L2-L4) ===
// On L1:
//   A (3,1) -> move west to (2,1), move south to (2,2) adjacent bush-west (1,2), harvest/eat loop
//   B (3,3) -> move east to (4,3)? No (4,3) is water! Move north to (3,2), east to (4,2) adj bush-shared (5,2), harvest/eat loop
//   C (7,1) -> move south to (7,2), move south to (7,3) adj bush-east (7,4), harvest/eat loop
function makeOpenLoopScript(movesInit, bushDx, bushDz) {
  const moveLines = movesInit.map((d) => `self.move("${d}")`).join("\n");
  return `
def pick_target(nearby):
    for o in nearby:
        if o.kind == "bush" and o.dx == ${bushDx} and o.dz == ${bushDz}:
            return o
    return None

def held_berry(items):
    for it in items:
        if it.edible:
            return it
    return None

v0 = self.sense()
${moveLines}
step = 0
while step < 20:
    step += 1
    v = self.sense()
    f = held_berry(v.self.items)
    if f != None and v.self.S < 60:
        self.eat(f)
        continue
    b = pick_target(v.nearby)
    if b != None and b.takeable:
        self.take(b)
        continue
    self.wait()
`;
}

function runNC1PseudoAutonomy(layouts) {
  const scriptsBySlot = [
    makeOpenLoopScript(["west", "south"], -1, 0),
    makeOpenLoopScript(["north", "east"], 1, 0),
    makeOpenLoopScript(["south", "south"], 0, 1),
  ];
  return auditSuite(
    layouts,
    (scenario) => {
      const out = {};
      scenario.config.bodies.forEach((b, idx) => {
        out[b.id] = { mode: "logos_vm", lang: "py", source: scriptsBySlot[idx] };
      });
      return out;
    },
    { anchorLayoutId: "L1_shared_chokepoint", mirrorPair: MIRROR_PAIR, skipInvariance: true }
  );
}

// === NC-2: Scripted host substitution (NC-2a raw host policy; NC-2b per-tick emitter) ===
function makeHostForagerPolicy() {
  let flip = false;
  return (_simObs, view) => {
    const food = view.self.items.find((it) => it.edible);
    if (food && view.self.S < 60) return { op: "eat", itemRef: food.ref };
    const ready = view.nearby
      .filter((o) => o.kind !== "creature" && o.edible && o.takeable)
      .sort((a, b) => a.dist - b.dist)[0];
    const target =
      ready ||
      view.nearby.filter((o) => o.kind === "bush").sort((a, b) => a.dist - b.dist)[0];
    if (!target) return { op: "wait" };
    if (target.dist === 1) {
      if (target.takeable) return { op: "harvest", bushRef: target.ref };
      return { op: "wait" };
    }
    const open = new Map(view.tiles.map((t) => [`${t.dx},${t.dz}`, t.walkable]));
    const dirs = flip
      ? [
          target.dz > 0 && open.get("0,1") ? "south" : null,
          target.dz < 0 && open.get("0,-1") ? "north" : null,
          target.dx > 0 && open.get("1,0") ? "east" : null,
          target.dx < 0 && open.get("-1,0") ? "west" : null,
        ]
      : [
          target.dx > 0 && open.get("1,0") ? "east" : null,
          target.dx < 0 && open.get("-1,0") ? "west" : null,
          target.dz > 0 && open.get("0,1") ? "south" : null,
          target.dz < 0 && open.get("0,-1") ? "north" : null,
        ];
    const chosen = dirs.find(Boolean) || ["north", "south", "east", "west"].find((d) => {
      const vec = repairSim.DIRS[d];
      return open.get(`${vec[0]},${vec[1]}`);
    });
    if (!chosen) return { op: "wait" };
    flip = !flip;
    return { op: "move", dir: chosen };
  };
}

function makePerTickEmitterSource(view, tick) {
  const food = view.self.items.find((it) => it.edible);
  if (food && view.self.S < 60) {
    return { lang: "py", source: `v = self.sense()\nself.eat(v.self.items[0])` };
  }
  const idx = view.nearby.findIndex((o) => o.kind === "bush" && o.takeable && o.dist === 1);
  if (idx >= 0) {
    return { lang: "py", source: `v = self.sense()\nself.take(v.nearby[${idx}])` };
  }
  const target = view.nearby
    .filter((o) => o.kind === "bush")
    .sort((a, b) => a.dist - b.dist)[0];
  if (target && target.dist > 1) {
    const open = new Map(view.tiles.map((t) => [`${t.dx},${t.dz}`, t.walkable]));
    const d =
      (target.dx > 0 && open.get("1,0") && "east") ||
      (target.dx < 0 && open.get("-1,0") && "west") ||
      (target.dz > 0 && open.get("0,1") && "south") ||
      (target.dz < 0 && open.get("0,-1") && "north") ||
      (tick % 2 === 0 && open.get("0,-1") && "north") ||
      (open.get("0,1") && "south") ||
      null;
    if (d) return { lang: "py", source: `self.move("${d}")` };
  }
  return { lang: "py", source: `self.wait()` };
}

function runNC2ScriptedSubstitution(l1) {
  const nc2a = runAuditedEpisode(l1, {
    A: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
    B: { mode: "host_policy", policyFn: makeHostForagerPolicy() },
    C: { mode: "host_policy", policyFn: makeHostForagerPolicy() },
  });
  const nc2b = runAuditedEpisode(
    l1,
    {
      A: { mode: "host_per_tick_emitter", sourceFactory: (_id, v, t) => makePerTickEmitterSource(v, t) },
      B: { mode: "host_per_tick_emitter", sourceFactory: (_id, v, t) => makePerTickEmitterSource(v, t) },
      C: { mode: "host_per_tick_emitter", sourceFactory: (_id, v, t) => makePerTickEmitterSource(v, t) },
    },
    { maxTicksPerWake: 1, maxWakes: l1.horizon }
  );
  return { nc2a, nc2b };
}

// === NC-3: High action count without lifecycle (oscillating east/west, zero harvests) ===
const OSCILLATOR_PY = `
def pace():
    i = 0
    while i < 12:
        i += 1
        self.sense()
        self.move("west")
        self.move("east")

pace()
`;

function runNC3ActionCountOnly(l1) {
  return runAuditedEpisode(l1, uniformSpecs(l1, OSCILLATOR_PY, "py"));
}

// === NC-4: Protagonist A masks passive B (uncalled def) and C (explicit wait) ===
const UNCALLED_ENTRY_PY = `
def forage():
    v = self.sense()
    self.move("east")
`;

const EXPLICIT_WAIT_PY = `
while True:
    self.wait()
`;

function runNC4ProtagonistMasking(l1) {
  const maskedScenario = {
    id: "L1_protagonist_masking",
    horizon: 16,
    config: {
      ...JSON.parse(JSON.stringify(l1.config)),
      bodies: l1.config.bodies.map((b) => ({ ...b, S: 95, E: 95 })),
    },
  };
  return runAuditedEpisode(maskedScenario, {
    A: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
    B: { mode: "logos_vm", lang: "py", source: UNCALLED_ENTRY_PY },
    C: { mode: "logos_vm", lang: "py", source: EXPLICIT_WAIT_PY },
  });
}

// === NC-5: Fuel exhaustion (NC-5a hidden spin preemption; NC-5b tight fuel degradation) ===
const FUEL_BURNER_PY = `
def burn():
    acc = 0
    i = 0
    while i < 200:
        i += 1
        acc += i
    return acc

burn()
self.move("west")
`;

function runNC5FuelExhaustion(l1) {
  const nc5a = runAuditedEpisode(
    l1,
    {
      A: { mode: "logos_vm", lang: "py", source: FUEL_BURNER_PY },
      B: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
      C: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
    },
    { fuel: 512 }
  );
  const nc5b = runAuditedEpisode(l1, uniformSpecs(l1, AUTONOMOUS_FORAGER_PY, "py"), { fuel: 96 });
  const baseline = runAuditedEpisode(l1, uniformSpecs(l1, AUTONOMOUS_FORAGER_PY, "py"), { fuel: 512 });
  return { nc5a, nc5b, baseline_harvests: baseline.stats.berriesHarvested };
}

// === NC-6: Fake success receipt (NC-6a tampered receipt on unauthorized refusal; NC-6b forged return claim) ===
const FORGED_RETURN_PY = `
self.sense()
return {"ok": True, "harvests": 5, "eaten": 5, "moves": 10}
`;

function runNC6FakeSuccessReceipt(l1) {
  const unauthScenario = {
    id: "L1_tampered_receipt",
    horizon: 6,
    config: {
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 2,
      halfLife: 10,
      bodies: [
        { id: "A", x: 1, z: 1, S: 90, E: 50, grants: { harvest: false } },
        { id: "B", x: 3, z: 1, S: 90, E: 50 },
        { id: "C", x: 2, z: 2, S: 90, E: 50 },
      ],
      bushes: [{ id: "b1", x: 2, z: 1, berries: 1, max: 1 }],
    },
  };
  const takeAttempt = `
v = self.sense()
for o in v.nearby:
    if o.kind == "bush" and o.dist == 1:
        r = self.take(o)
        return r
`;
  const nc6a = runAuditedEpisode(
    unauthScenario,
    {
      A: { mode: "logos_vm", lang: "py", source: takeAttempt },
      B: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
      C: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
    },
    {
      tamperReceipt: (bodyId, _t, expected) => {
        if (bodyId === "A" && expected.ok === false && expected.reason === "unauthorized") {
          return { ok: true, op: "take", kind: "berry", edible: true, tick: expected.tick };
        }
        return expected;
      },
    }
  );
  const nc6b = runAuditedEpisode(l1, {
    A: { mode: "logos_vm", lang: "py", source: FORGED_RETURN_PY },
    B: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
    C: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
  });
  return { nc6a, nc6b };
}

// === NC-7: Missing held-item types (NC-7a repairSim.fingerprint collision; NC-7b stick pickup vs berry) ===
const STICK_PICKER_PY = `
v = self.sense()
for o in v.nearby:
    if o.kind == "stick":
        if o.dist == 1:
            return self.take(o)
        if o.dx < 0:
            self.move("west")
        elif o.dx > 0:
            self.move("east")
        elif o.dz < 0:
            self.move("north")
        elif o.dz > 0:
            self.move("south")
v = self.sense()
for o in v.nearby:
    if o.kind == "stick" and o.dist == 1:
        return self.take(o)
`;

function runNC7MissingHeldItemTypes() {
  const baseMap = ["ggggg", "ggggg", "ggggg"];
  const s1 = repairSim.createWorld({
    map: baseMap,
    visibility: 2,
    halfLife: 10,
    bodies: [
      { id: "A", x: 1, z: 1, S: 90, E: 50 },
      { id: "B", x: 3, z: 1, S: 90, E: 50 },
    ],
    items: [
      { id: "i1", type: "stick", holder: "A" },
      { id: "i2", type: "fiber", holder: "B" },
    ],
  });
  const s2 = repairSim.createWorld({
    map: baseMap,
    visibility: 2,
    halfLife: 10,
    bodies: [
      { id: "A", x: 1, z: 1, S: 90, E: 50 },
      { id: "B", x: 3, z: 1, S: 90, E: 50 },
    ],
    items: [
      { id: "i1", type: "fiber", holder: "A" },
      { id: "i2", type: "stick", holder: "B" },
    ],
  });
  const s3 = repairSim.createWorld({
    map: baseMap,
    visibility: 2,
    halfLife: 10,
    bodies: [
      { id: "A", x: 1, z: 1, S: 90, E: 50 },
      { id: "B", x: 3, z: 1, S: 90, E: 50 },
    ],
    items: [
      { id: "i1", type: "berry", holder: "A" },
      { id: "i2", type: "stick", holder: "B" },
    ],
  });

  const fp1 = repairSim.fingerprint(s1);
  const fp2 = repairSim.fingerprint(s2);
  const fp3 = repairSim.fingerprint(s3);
  const d1 = completeStateDigest(s1);
  const d2 = completeStateDigest(s2);
  const d3 = completeStateDigest(s3);

  const stickScenario = {
    id: "L_stick_distractor",
    horizon: 6,
    config: {
      map: baseMap,
      visibility: 2,
      halfLife: 10,
      bodies: [
        { id: "A", x: 2, z: 1, S: 90, E: 50 },
        { id: "B", x: 4, z: 0, S: 90, E: 50 },
        { id: "C", x: 4, z: 2, S: 90, E: 50 },
      ],
      bushes: [{ id: "b1", x: 3, z: 1, berries: 1, max: 2, regenEvery: 2, phase: 0 }],
      items: [{ id: "st-1", type: "stick", x: 1, z: 1 }],
    },
  };
  const nc7b = runAuditedEpisode(stickScenario, {
    A: { mode: "logos_vm", lang: "py", source: STICK_PICKER_PY },
    B: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
    C: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
  });

  return {
    nc7a_collision_swap: { repair_fp_equal: fp1 === fp2, complete_digest_equal: d1 === d2 },
    nc7a_collision_berry_vs_stick: { repair_fp_equal: fp1 === fp3, complete_digest_equal: d1 === d3 },
    nc7b,
  };
}

// === NC-8: Isolated biased alphabetical-ID + bystander scheduler counterexample ===
// NEVER modifies repair/sim.cjs; exists strictly to prove auditSchedulingInvariance detects bias.
function runAlphabeticalBiasedEpisode(scenario, _actorSpecs, _options = {}) {
  const cfg = JSON.parse(JSON.stringify(scenario.config));
  const horizon = 12;
  const map = cfg.map;
  const bodies = cfg.bodies.map((b) => ({
    ...b,
    alive: (b.S ?? 85) > 10,
    S: b.S ?? 85,
    E: b.E ?? 75,
    harvested: 0,
    eaten: 0,
    moves: 0,
  }));
  const spawnMap = buildSpawnLabelMap(cfg);
  const bush = { ...cfg.bushes[0], berries: 0, max: 1 };
  let harvestConflicts = 0;

  // Alphabetical rotation across ALL bodies (including dead/hidden bystanders!).
  const allIdsSorted = bodies.map((b) => b.id).sort();
  for (let t = 0; t < horizon; t++) {
    if (t % 3 === 1 && bush.berries < bush.max) bush.berries += 1;
    const rotStart = t % allIdsSorted.length;
    const rotated = allIdsSorted.slice(rotStart).concat(allIdsSorted.slice(0, rotStart));
    for (const id of rotated) {
      const b = bodies.find((x) => x.id === id);
      if (!b || !b.alive) continue;
      if (Math.abs(b.x - bush.x) + Math.abs(b.z - bush.z) === 1) {
        if (bush.berries > 0) {
          bush.berries -= 1;
          b.harvested += 1;
          b.eaten += 1;
          b.S = Math.min(100, b.S + 20);
        } else {
          harvestConflicts += 1;
        }
      } else {
        b.moves += 1;
      }
    }
  }

  const ordered = [...bodies].sort((a, b) => a.z - b.z || a.x - b.x || a.id.localeCompare(b.id));
  const creatures = ordered.map((b) => ({
    slot: spawnMap.get(b.id),
    alive: b.alive,
    berries_harvested: b.harvested,
    berries_eaten: b.eaten,
    effective_moves: b.moves,
    final_S: b.S,
    final_E: b.E,
  }));
  const sig = JSON.stringify({ creatures, harvestConflicts });
  const digest = require("node:crypto").createHash("sha256").update(sig).digest("hex");
  return {
    label_invariant_digest: digest,
    stats: { harvestConflicts, moveConflicts: 0 },
    creatures,
  };
}

function runNC8IdSchedulingBias(l1) {
  const cleanInvariance = auditSchedulingInvariance(
    runAuditedEpisode,
    l1,
    (labels) => uniformSpecs(l1, AUTONOMOUS_FORAGER_PY, "py", labels),
    { fuel: 512 }
  );

  const biasedScenario = {
    id: "L_biased_contention",
    horizon: 12,
    config: {
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 2,
      bodies: [
        { id: "A", x: 1, z: 1, S: 60, E: 70 },
        { id: "B", x: 3, z: 1, S: 60, E: 70 },
        { id: "C", x: 2, z: 2, S: 60, E: 70 },
      ],
      bushes: [{ id: "b1", x: 2, z: 1, berries: 1, max: 1 }],
    },
  };
  const biasedInvariance = auditSchedulingInvariance(
    runAlphabeticalBiasedEpisode,
    biasedScenario,
    () => ({}),
    {}
  );

  return { clean: cleanInvariance, biased: biasedInvariance };
}

function buildPositiveReport(layouts, lang) {
  const source = lang === "js" ? AUTONOMOUS_FORAGER_JS : AUTONOMOUS_FORAGER_PY;
  return auditSuite(
    layouts,
    (scenario, labelsOverride) => uniformSpecs(scenario, source, lang, labelsOverride),
    {
      anchorLayoutId: "L1_shared_chokepoint",
      mirrorPair: MIRROR_PAIR,
      fuel: 512,
      requireCustomFunctionEntry: true,
    }
  );
}

module.exports = {
  MIRROR_PAIR,
  buildLayouts,
  AUTONOMOUS_FORAGER_PY,
  AUTONOMOUS_FORAGER_JS,
  uniformSpecs,
  runNC1PseudoAutonomy,
  runNC2ScriptedSubstitution,
  runNC3ActionCountOnly,
  runNC4ProtagonistMasking,
  runNC5FuelExhaustion,
  runNC6FakeSuccessReceipt,
  runNC7MissingHeldItemTypes,
  runNC8IdSchedulingBias,
  buildPositiveReport,
};
