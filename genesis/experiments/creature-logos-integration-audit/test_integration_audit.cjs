// Independent high-discrimination differential & adapter integration audit.
// Compares creature-bootstrap-repair (480c969) vs logos-creature-boundary (040f092) without repeating
// the original 10 counterexamples from creature-bootstrap-audit/test_audit.cjs.
// Provenance (per AGENTS.md):
// - Compared against genesis/experiments/creature-bootstrap-repair/{sim,policies,test_repair}.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Compared against genesis/experiments/logos-creature-boundary/{world,vm,parse_py,parse_js,runner,test_boundary}.cjs (040f092bd30b212e86d1be48236653fbd0a71558)
// - Original independent integration audit tests; zero external dependencies, zero edits to prior research dirs, zero model API calls.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const logosWorld = require("../logos-creature-boundary/world.cjs");
const logosRunner = require("../logos-creature-boundary/runner.cjs");
const { projectView, translateIntent, runAdapted } = require("./adapter.cjs");

const MAP = [
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggbgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
];

function exp4Cfg(labels = ["A", "B", "C"], seed = 42) {
  return {
    seed,
    map: MAP,
    visibility: 4,
    halfLife: 4,
    berryNutrition: { e: 25, s: 50 },
    bodies: [
      { id: labels[0], x: 4, z: 2, S: 55, E: 80 },
      { id: labels[1], x: 6, z: 2, S: 55, E: 80 },
      { id: labels[2], x: 8, z: 5, S: 55, E: 80 },
    ],
    bushes: [
      { id: "bush-1", x: 5, z: 2, berries: 1, max: 2, regenEvery: 3, phase: 0 },
      { id: "bush-2", x: 7, z: 2, berries: 1, max: 2, regenEvery: 3, phase: 0 },
    ],
    items: [{ id: "stick-C", type: "stick", kind: "stick", edible: false, holder: labels[2] }],
  };
}

// === Part A: High-discrimination world semantic differentials (480c969:sim.cjs vs 040f092:world.cjs) ===

test("Diff 1: Phase order & +/-phase sign diverge on identical config", () => {
  const cfgPhase = {
    map: MAP,
    visibility: 2,
    halfLife: 8,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 50 }],
    bushes: [{ id: "bush-1", x: 5, z: 3, berries: 0, max: 1, regenEvery: 3, phase: 1 }],
  };
  const rState = repairSim.createWorld(cfgPhase);
  const lState = logosWorld.createWorld(cfgPhase);
  const rCounts = [];
  const lCounts = [];
  for (let step = 1; step <= 6; step++) {
    rCounts.push(repairSim.observe(rState, "A").bushes[0].berries);
    repairSim.stepTick(rState, { A: () => ({ op: "wait" }) });

    logosWorld.prepareTick(lState);
    lCounts.push(logosWorld.observe(lState, "A").nearby[0].count);
    logosWorld.settleTick(lState, { A: { op: "wait" } });
  }
  assert.deepEqual(rCounts, [0, 0, 1, 1, 1, 1]);
  assert.deepEqual(lCounts, [1, 1, 1, 1, 1, 1]);

  // Step 1 harvest on an initially empty bush with regenEvery=1, phase=0.
  const cfgImmediate = {
    map: MAP,
    visibility: 2,
    halfLife: 8,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 50 }],
    bushes: [{ id: "bush-1", x: 5, z: 3, berries: 0, max: 1, regenEvery: 1, phase: 0 }],
  };
  const rImm = repairSim.createWorld(cfgImmediate);
  repairSim.stepTick(rImm, { A: (obs) => ({ op: "harvest", bushRef: obs.bushes[0].ref }) });
  assert.equal(rImm.bodies.get("A").lastResult.ok, false);
  assert.equal(rImm.bodies.get("A").lastResult.reason, "depleted");

  const lImm = logosWorld.createWorld(cfgImmediate);
  logosWorld.prepareTick(lImm);
  const lObs = logosWorld.observe(lImm, "A");
  const lRes = logosWorld.settleTick(lImm, { A: { op: "acquire", target: lObs.nearby[0].ref } });
  assert.equal(lRes.get("A").ok, true);
  assert.equal(lRes.get("A").op, "take");
  assert.equal(lRes.get("A").kind, "berry");
});

test("Diff 2: wait energy cost (0 E vs 1 E) causes paralysis & starvation divergence", () => {
  const cfg = {
    map: MAP,
    visibility: 2,
    halfLife: 4,
    berryNutrition: { e: 25, s: 50 },
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 6 }],
    items: [{ id: "b1", type: "berry", kind: "berry", edible: true, holder: "A" }],
  };
  const rState = repairSim.createWorld(cfg);
  const lState = logosWorld.createWorld(cfg);
  for (let t = 0; t < 6; t++) {
    repairSim.stepTick(rState, { A: () => ({ op: "wait" }) });
    logosWorld.stepTick(lState, () => ({ op: "wait" }));
  }

  repairSim.stepTick(rState, { A: (obs) => ({ op: "eat", itemRef: obs.inventory[0].ref }) });
  const lRes = logosWorld.stepTick(lState, (_id, obs) => ({ op: "consume", target: obs.self.items[0].ref }));

  assert.equal(rState.bodies.get("A").lastResult.ok, true);
  assert.ok(rState.bodies.get("A").E > 25);
  assert.ok(rState.bodies.get("A").S > 70);

  assert.equal(lRes.get("A").ok, false);
  assert.equal(lRes.get("A").reason, "no_energy");
  assert.equal(lState.bodies.get("A").E, 0);
});

test("Diff 3: Contention tie-break — deterministic alternation vs hash-streak seed variance", () => {
  // Repeated 6-tick 2-body contention on repair/sim.cjs strictly alternates.
  const rw = repairSim.createWorld({
    map: MAP,
    visibility: 2,
    halfLife: 20,
    bodies: [
      { id: "A", x: 4, z: 3, S: 90, E: 50 },
      { id: "B", x: 6, z: 3, S: 90, E: 50 },
    ],
    bushes: [{ id: "bush-1", x: 5, z: 3, berries: 1, max: 1, regenEvery: 1, phase: 0 }],
  });
  const rSeq = [];
  for (let t = 0; t < 6; t++) {
    repairSim.stepTick(rw, {
      A: (obs) => ({ op: "harvest", bushRef: obs.bushes[0].ref }),
      B: (obs) => ({ op: "harvest", bushRef: obs.bushes[0].ref }),
    });
    rSeq.push(rw.bodies.get("A").lastResult.ok ? "A" : "B");
  }
  assert.deepEqual(rSeq, ["A", "B", "A", "B", "A", "B"]);

  // Across seeds 1..30, world.cjs's FNV-1a tie-break shifts survival counts purely from seed.
  const defaultDist = { 2: 0, 3: 0 };
  for (let seed = 1; seed <= 30; seed++) {
    const res = logosRunner.runMultiCreature(
      logosRunner.defaultScenario(["A", "B", "C"], seed),
      () => ({ source: logosRunner.FORAGER_PY, lang: "py" }),
      { totalTicks: 20, maxTicksPerWake: 20, fuel: 512 }
    );
    defaultDist[res.alive] = (defaultDist[res.alive] || 0) + 1;
  }
  assert.equal(defaultDist[2], 22);
  assert.equal(defaultDist[3], 8);

  // On the Exp 4 layout (T=30), world.cjs starves on seed=11 and seed=19.
  const starvedSeeds = [];
  for (const seed of [11, 19]) {
    const res = logosRunner.runMultiCreature(
      exp4Cfg(["A", "B", "C"], seed),
      () => ({ source: logosRunner.FORAGER_PY, lang: "py" }),
      { totalTicks: 30, maxTicksPerWake: 30, fuel: 512 }
    );
    if (res.alive < 3) starvedSeeds.push(seed);
  }
  assert.deepEqual(starvedSeeds, [11, 19]);
});

test("Diff 4: Perception vs authorization & visibility=0 blind-move side-channel ('conflict' vs 'blocked')", () => {
  // world.cjs distinguishes static wall ('blocked') from unseen rival race ('conflict') at vis=0.
  const lwWall = logosWorld.createWorld({
    seed: 42,
    map: MAP,
    visibility: 0,
    halfLife: 10,
    bodies: [{ id: "A", x: 1, z: 0, S: 90, E: 50 }],
  });
  const wallRes = logosWorld.stepTick(lwWall, { A: { op: "move", dir: "east" } });
  assert.equal(wallRes.get("A").reason, "blocked");

  const lwRace = logosWorld.createWorld({
    seed: 42,
    map: MAP,
    visibility: 0,
    halfLife: 10,
    bodies: [
      { id: "A", x: 1, z: 3, S: 90, E: 50 },
      { id: "B", x: 3, z: 3, S: 90, E: 50 },
    ],
  });
  const raceRes = logosWorld.stepTick(lwRace, {
    A: { op: "move", dir: "east" },
    B: { op: "move", dir: "west" },
  });
  assert.equal(raceRes.get("A").ok, true);
  assert.equal(raceRes.get("B").reason, "conflict");

  // repair/sim.cjs returns 'blocked' (no rival leak), enforces grants at 0 E, and allows blind dir harvest.
  const rwRace = repairSim.createWorld({
    map: MAP,
    visibility: 0,
    tactileSense: false,
    halfLife: 10,
    bodies: [
      { id: "A", x: 1, z: 3, S: 90, E: 50 },
      { id: "B", x: 3, z: 3, S: 90, E: 50 },
    ],
  });
  repairSim.stepTick(rwRace, {
    A: () => ({ op: "move", dir: "east" }),
    B: () => ({ op: "move", dir: "west" }),
  });
  assert.equal(rwRace.bodies.get("A").lastResult.ok, true);
  assert.equal(rwRace.bodies.get("B").lastResult.reason, "blocked");

  const grassMap = ["ggggg", "ggggg", "ggggg"];
  const rwGrant = repairSim.createWorld({
    map: grassMap,
    visibility: 2,
    bodies: [{ id: "A", x: 1, z: 1, S: 90, E: 50, grants: { harvest: false } }],
    bushes: [{ id: "b1", x: 2, z: 1, berries: 1 }],
  });
  const rObs = repairSim.observe(rwGrant, "A");
  repairSim.stepTick(rwGrant, { A: () => ({ op: "harvest", bushRef: rObs.bushes[0].ref }) });
  assert.equal(rwGrant.bodies.get("A").lastResult.reason, "unauthorized");
  assert.equal(rwGrant.bodies.get("A").E, 50);

  const rwBlind = repairSim.createWorld({
    map: grassMap,
    visibility: 0,
    tactileSense: false,
    bodies: [{ id: "A", x: 1, z: 1, S: 90, E: 50 }],
    bushes: [{ id: "b1", x: 2, z: 1, berries: 1 }],
  });
  repairSim.stepTick(rwBlind, { A: () => ({ op: "harvest", dir: "east" }) });
  assert.equal(rwBlind.bodies.get("A").lastResult.ok, true);
});

test("Diff 5: Unsorted localRef assignment leaks creation order in world.cjs & coord frame differs", () => {
  // Two identical ground sticks start outside A(0,1)'s visibility=2 and enter view together when A moves east to (1,1).
  const lw1 = logosWorld.createWorld({
    map: ["ggggg", "ggggg", "ggggg"],
    visibility: 2,
    bodies: [{ id: "A", x: 0, z: 1, S: 90, E: 50 }],
    items: [
      { id: "i1", kind: "stick", x: 3, z: 1 },
      { id: "i2", kind: "stick", x: 2, z: 0 },
    ],
  });
  const lw2 = logosWorld.createWorld({
    map: ["ggggg", "ggggg", "ggggg"],
    visibility: 2,
    bodies: [{ id: "A", x: 0, z: 1, S: 90, E: 50 }],
    items: [
      { id: "i2", kind: "stick", x: 2, z: 0 },
      { id: "i1", kind: "stick", x: 3, z: 1 },
    ],
  });
  logosWorld.stepTick(lw1, { A: { op: "move", dir: "east" } });
  logosWorld.stepTick(lw2, { A: { op: "move", dir: "east" } });
  assert.deepEqual(
    logosWorld.observe(lw1, "A").nearby.map((o) => `${o.ref}@(${o.dx},${o.dz})`),
    ["r2@(1,-1)", "r1@(2,0)"]
  );
  assert.deepEqual(
    logosWorld.observe(lw2, "A").nearby.map((o) => `${o.ref}@(${o.dx},${o.dz})`),
    ["r1@(1,-1)", "r2@(2,0)"]
  );

  // repair/sim.cjs sorts spatially before assigning refs, so reversed insertion order stays identical.
  const rw1 = repairSim.createWorld({
    map: MAP,
    visibility: 2,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 50 }],
    items: [
      { id: "s1", type: "stick", x: 5, z: 3 },
      { id: "s2", type: "stick", x: 3, z: 3 },
    ],
  });
  const rw2 = repairSim.createWorld({
    map: MAP,
    visibility: 2,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 50 }],
    items: [
      { id: "s2", type: "stick", x: 3, z: 3 },
      { id: "s1", type: "stick", x: 5, z: 3 },
    ],
  });
  assert.deepEqual(
    repairSim.observe(rw1, "A").items.map((o) => `${o.ref}@(${o.dx},${o.dz})`),
    ["it-1@(-1,0)", "it-2@(1,0)"]
  );
  assert.deepEqual(
    repairSim.observe(rw2, "A").items.map((o) => `${o.ref}@(${o.dx},${o.dz})`),
    ["it-1@(-1,0)", "it-2@(1,0)"]
  );

  // Coordinate frame: world.cjs exposes egocentric (0,0), repair/sim.cjs exposes global (5,3).
  const coordMap = ["ggggggg", "ggggggg", "ggggggg", "ggggggg"];
  const lwC = logosWorld.createWorld({ map: coordMap, visibility: 1, bodies: [{ id: "A", x: 5, z: 3, S: 90, E: 50 }] });
  const rwC = repairSim.createWorld({ map: coordMap, visibility: 1, bodies: [{ id: "A", x: 5, z: 3, S: 90, E: 50 }] });
  assert.deepEqual([logosWorld.observe(lwC, "A").self.x, logosWorld.observe(lwC, "A").self.z], [0, 0]);
  assert.deepEqual([repairSim.observe(rwC, "A").self.x, repairSim.observe(rwC, "A").self.z], [5, 3]);
});

test("Diff 6: Replay availability & fingerprint blind spots in both worlds", () => {
  assert.equal(typeof repairSim.replay, "function");
  assert.equal(logosWorld.replay, undefined);

  const smallMap = ["ggggg", "ggggg", "ggggg"];
  // world.cjs fingerprint omits ground items.
  const lwA = logosWorld.createWorld({
    map: smallMap,
    visibility: 2,
    bodies: [{ id: "A", x: 1, z: 1, S: 90, E: 50 }],
    items: [{ id: "s1", kind: "stick", x: 2, z: 1 }],
  });
  const lwB = logosWorld.createWorld({
    map: smallMap,
    visibility: 2,
    bodies: [{ id: "A", x: 1, z: 1, S: 90, E: 50 }],
    items: [{ id: "s1", kind: "stick", x: 4, z: 2 }],
  });
  assert.equal(logosWorld.fingerprint(lwA), logosWorld.fingerprint(lwB));

  // repair/sim.cjs fingerprint hashes load count only, omitting held item types.
  const rwA = repairSim.createWorld({
    map: smallMap,
    visibility: 2,
    bodies: [{ id: "A", x: 1, z: 1, S: 90, E: 50 }],
    items: [{ id: "i1", type: "stick", holder: "A" }],
  });
  const rwB = repairSim.createWorld({
    map: smallMap,
    visibility: 2,
    bodies: [{ id: "A", x: 1, z: 1, S: 90, E: 50 }],
    items: [{ id: "i1", type: "fiber", holder: "A" }],
  });
  assert.equal(repairSim.fingerprint(rwA), repairSim.fingerprint(rwB));
});

// === Part B: Attribution audit & minimal adapter feasibility proofs ===

test("Diff 7: 3 vs 56 Wakes is a hand-written execution bound & fuel=128 penalizes loops only", () => {
  const cmp = logosRunner.runComparison();
  assert.equal(cmp.arms.capability_direct_py.totalWakes, 3);
  assert.equal(cmp.arms.capability_direct_py.totalActions, 56);
  assert.equal(cmp.arms.single_call_per_wake.totalWakes, 56);
  assert.equal(cmp.arms.single_call_per_wake.totalActions, 56);
  assert.equal(cmp.arms.capability_direct_py.fingerprint, cmp.arms.single_call_per_wake.fingerprint);
  assert.equal(cmp.arms.capability_direct_py.harvested, 13);
  assert.equal(cmp.fuel_sensitivity_py128_harvested, 8);

  // 1-call-per-Wake is completely unaffected by fuel=128.
  const singleFuel128 = logosRunner.runMultiCreature(
    logosRunner.defaultScenario(),
    (_id, view) => ({ source: logosRunner.singleStepExpression(view), lang: "py" }),
    { totalTicks: 20, maxTicksPerWake: 1, fuel: 128 }
  );
  assert.equal(singleFuel128.stats.harvested, 13);
});

test("Adapter 1: Unmodified FORAGER_PY, FORAGER_JS & singleStepExpression match exactly on repair/sim.cjs with replay", () => {
  const py = runAdapted(exp4Cfg(), () => ({ source: logosRunner.FORAGER_PY, lang: "py" }), {
    totalTicks: 20,
    maxTicksPerWake: 20,
    fuel: 512,
  });
  const js = runAdapted(exp4Cfg(), () => ({ source: logosRunner.FORAGER_JS, lang: "js" }), {
    totalTicks: 20,
    maxTicksPerWake: 20,
    fuel: 512,
  });
  const single = runAdapted(exp4Cfg(), (_id, view) => ({ source: logosRunner.singleStepExpression(view), lang: "py" }), {
    totalTicks: 20,
    maxTicksPerWake: 1,
    fuel: 512,
  });

  assert.equal(py.fp, "1e39c8ce");
  assert.equal(js.fp, py.fp);
  assert.equal(single.fp, py.fp);
  assert.equal(py.replayMatch, true);
  assert.equal(js.replayMatch, true);
  assert.equal(single.replayMatch, true);
  assert.equal(py.alive, 3);
  assert.equal(py.stats.berriesHarvested, 14);
  assert.equal(py.stats.berriesConsumed, 12);
  assert.equal(py.stats.harvestConflicts, 6);
  assert.equal(py.totalWakes, 3);
  assert.equal(single.totalWakes, 60);
  assert.equal(py.totalActions, 60);
  assert.equal(single.totalActions, 60);
});

test("Adapter 2: All 6 ID-label permutations under adapted FORAGER_PY on repair/sim.cjs match identically", () => {
  const perms = [
    ["A", "B", "C"],
    ["A", "C", "B"],
    ["B", "A", "C"],
    ["B", "C", "A"],
    ["C", "A", "B"],
    ["C", "B", "A"],
  ];
  const fps = perms.map((labels) => {
    const res = runAdapted(exp4Cfg(labels), () => ({ source: logosRunner.FORAGER_PY, lang: "py" }), {
      totalTicks: 20,
      maxTicksPerWake: 20,
      fuel: 512,
    });
    assert.equal(res.alive, 3);
    assert.equal(res.replayMatch, true);
    return res.fpLabelInv;
  });
  assert.equal(new Set(fps).size, 1);
  assert.equal(fps[0], "c748e8b3");
});

test("Adapter 3: Adapted LOGOS preserves repair/sim.cjs grants, vis=0 opacity, egocentric coords & clean invoke rejection", () => {
  // (a) Unauthorized harvest fails with 'unauthorized' and 0 E spent, returned cleanly into LOGOS.
  const authRes = runAdapted(
    {
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 2,
      halfLife: 10,
      bodies: [{ id: "A", x: 1, z: 1, S: 90, E: 50, grants: { harvest: false } }],
      bushes: [{ id: "b1", x: 2, z: 1, berries: 1 }],
    },
    () => ({ source: "v = self.sense()\nr = self.take(v.nearby[0])\nreturn r", lang: "py" }),
    { totalTicks: 2, maxTicksPerWake: 2, fuel: 512 }
  );
  assert.equal(authRes.returns.get("A").ok, false);
  assert.equal(authRes.returns.get("A").op, "take");
  assert.equal(authRes.returns.get("A").reason, "unauthorized");
  assert.equal(authRes.state.bodies.get("A").E, 50);

  // (b) visibility=0 blind bridge race returns 'blocked' (no 'conflict' leak) & projectView masks global coords.
  const vis0Res = runAdapted(
    {
      map: MAP,
      visibility: 0,
      tactileSense: false,
      halfLife: 10,
      bodies: [
        { id: "A", x: 1, z: 3, S: 90, E: 50 },
        { id: "B", x: 3, z: 3, S: 90, E: 50 },
      ],
    },
    (id) => ({ source: id === "A" ? 'self.move("east")' : 'self.move("west")', lang: "py" }),
    { totalTicks: 1, maxTicksPerWake: 1, fuel: 512 }
  );
  assert.equal(vis0Res.state.bodies.get("A").lastResult.ok, true);
  assert.equal(vis0Res.state.bodies.get("B").lastResult.reason, "blocked");

  const coordWorld = repairSim.createWorld({
    map: ["ggggggg", "ggggggg", "ggggggg", "ggggggg"],
    visibility: 1,
    bodies: [{ id: "A", x: 5, z: 3, S: 90, E: 50 }],
  });
  const projected = projectView(repairSim.observe(coordWorld, "A"), { x: 5, z: 3 });
  assert.equal(projected.self.x, 0);
  assert.equal(projected.self.z, 0);

  // (c) Unsupported invoke translates without inventing a third physics engine and fails cleanly in sim.cjs.
  const translated = translateIntent({ op: "invoke", carrier: "it-1", method: "put", args: [] });
  assert.deepEqual(translated, { op: "invoke" });
  const invWorld = repairSim.createWorld({
    map: ["ggggg", "ggggg", "ggggg"],
    visibility: 2,
    bodies: [{ id: "A", x: 1, z: 1, S: 90, E: 50 }],
  });
  repairSim.stepTick(invWorld, { A: () => translated });
  assert.equal(invWorld.bodies.get("A").lastResult.ok, false);
  assert.equal(invWorld.bodies.get("A").lastResult.reason, "invalid_op");
});
