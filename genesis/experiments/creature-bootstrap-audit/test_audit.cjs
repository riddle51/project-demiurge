// Independent offline audit counterexample suite for genesis/experiments/creature-bootstrap.
// Provenance (per AGENTS.md):
// - Compared against genesis/experiments/creature-bootstrap/{sim.cjs,policies.cjs,run_experiments.cjs,test_bootstrap.cjs,README.md} at 8b0615f2acbb38f27c83f32e0821705cd74e526e
// - Compared against genesis/world.js, demiurge/kernel.py, genesis/experiments/port-audit/{PROJECTION.md,INTAKE.md,HUNGER.md,TOOL-HISTORY-REVIEW.md}
// - Original independent audit tests; zero external dependencies, zero edits to tracked files, zero model API calls.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  createWorld,
  observe,
  stepTick,
  verifyInvariants,
  computeCapacity,
  inventoryOf,
} = require("../creature-bootstrap/sim.cjs");
const { greedyForager } = require("../creature-bootstrap/policies.cjs");
const { runAll } = require("../creature-bootstrap/run_experiments.cjs");
const { bundle } = require("../../build.cjs");

const REPO_ROOT = path.resolve(__dirname, "../../..");

const RIVER_MAP = [
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggbgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
];

function makeExp4World({ labels = ["A", "B", "C"], regenEvery = 3, phase = 0 } = {}) {
  const [id1, id2, id3] = labels;
  return createWorld({
    map: RIVER_MAP,
    visibility: 4,
    halfLife: 4,
    berryNutrition: { e: 25, s: 50 },
    bodies: [
      { id: id1, x: 4, z: 2, S: 55, E: 80 },
      { id: id2, x: 6, z: 2, S: 55, E: 80 },
      { id: id3, x: 8, z: 5, S: 55, E: 80 },
    ],
    bushes: [
      { id: "bush-1", x: 5, z: 2, berries: 1, max: 2, regenEvery, regenAmount: 1, phase },
      { id: "bush-2", x: 7, z: 2, berries: 1, max: 2, regenEvery, regenAmount: 1, phase },
    ],
    items: [{ id: "stick-C", type: "stick", holder: id3 }],
  });
}

test("Audit 1: Baseline reproduction & Exp 1 scripted-vs-emergent separation", () => {
  const r1 = runAll();
  const r2 = runAll();
  assert.deepEqual(r1, r2, "runAll() must be deterministic");

  assert.equal(r1.exp1_riverside_last_berry.A_berries, 1);
  assert.equal(r1.exp1_riverside_last_berry.B_late_harvest_reason, "depleted");
  assert.deepEqual(r1.exp4_survival_boundary.no_regen.alive, []);
  assert.deepEqual(r1.exp4_survival_boundary.regen_every_3.alive, ["A", "B", "C"]);
  assert.equal(r1.exp5_visibility_isolation.observation_bytes_identical, true);
  assert.equal(r1.exp5_visibility_isolation.observation_bytes, 678);

  // Re-run Exp 1 T1-T4 purely under greedyForager without the forced T5 harvest lambda.
  const w = createWorld({
    map: RIVER_MAP,
    visibility: 3,
    halfLife: 8,
    bodies: [
      { id: "A", x: 3, z: 3, S: 90, E: 80 },
      { id: "B", x: 7, z: 4, S: 90, E: 80 },
      { id: "C", x: 5, z: 6, S: 90, E: 80 },
    ],
    bushes: [{ id: "bush-1", x: 5, z: 3, berries: 1, max: 1, regenEvery: 0 }],
  });
  const policies = { A: greedyForager(), B: greedyForager(), C: greedyForager() };
  for (let t = 0; t < 4; t++) {
    if (t >= 2) {
      assert.equal(observe(w, "B").bushes[0].berries, 0);
    }
    stepTick(w, policies);
    if (t >= 2) {
      assert.equal(w.bodies.get("B").lastResult.op, "wait");
    }
  }
  assert.equal(w.events.some((e) => e.tick === 2 && e.kind === "harvested" && e.actor === "A"), true);
  assert.equal(w.stats.harvestConflicts, 0, "depleted refusal in Exp 1 never occurs under greedyForager alone");
});

test("Audit 2: Exp 4 ID-label permutation invariance fails due to gcd(regenEvery=3, N=3)=3 resonance", () => {
  const perms = [
    ["A", "B", "C"],
    ["A", "C", "B"],
    ["B", "A", "C"],
    ["B", "C", "A"],
    ["C", "A", "B"],
    ["C", "B", "A"],
  ];

  const t20Starved = {};
  const t30Starved = {};
  for (const labels of perms) {
    const key = labels.join(",");
    const w = makeExp4World({ labels, regenEvery: 3, phase: 0 });
    const policies = Object.fromEntries(labels.map((id) => [id, greedyForager({ eatThreshold: 45 })]));

    for (let t = 0; t < 20; t++) stepTick(w, policies);
    t20Starved[key] = w.events.filter((e) => e.kind === "starved").map((e) => `${e.actor}@T${e.tick}`);

    for (let t = 20; t < 30; t++) stepTick(w, policies);
    t30Starved[key] = w.events.filter((e) => e.kind === "starved").map((e) => `${e.actor}@T${e.tick}`);
  }

  assert.deepEqual(t20Starved, {
    "A,B,C": [],
    "A,C,B": [],
    "B,A,C": ["B@T10"],
    "B,C,A": [],
    "C,A,B": ["C@T10"],
    "C,B,A": ["C@T10"],
  });
  assert.deepEqual(t30Starved, {
    "A,B,C": [],
    "A,C,B": ["C@T25"],
    "B,A,C": ["B@T10"],
    "B,C,A": [],
    "C,A,B": ["C@T10"],
    "C,B,A": ["C@T10"],
  });

  const starvedCountT20 = Object.values(t20Starved).filter((arr) => arr.length > 0).length;
  const starvedCountT30 = Object.values(t30Starved).filter((arr) => arr.length > 0).length;
  assert.equal(starvedCountT20, 3);
  assert.equal(starvedCountT30, 4);
});

test("Audit 3: Exp 4 phase shift and default greedyForager eatThreshold=55 cause starvation", () => {
  // Phase=2 shifts regen ticks relative to actor rotation.
  const wPhase = makeExp4World({ regenEvery: 3, phase: 2 });
  const pPhase = {
    A: greedyForager({ eatThreshold: 45 }),
    B: greedyForager({ eatThreshold: 45 }),
    C: greedyForager({ eatThreshold: 45 }),
  };
  for (let t = 0; t < 30; t++) stepTick(wPhase, pPhase);
  const starvedPhase = wPhase.events.filter((e) => e.kind === "starved").map((e) => `${e.actor}@T${e.tick}`);
  assert.deepEqual(starvedPhase, ["A@T21"]);
  assert.equal([...wPhase.bodies.values()].filter((b) => b.alive).length, 2);

  // Baseline phase=0 with greedyForager()'s own default eatThreshold=55.
  const wDefault = makeExp4World({ regenEvery: 3, phase: 0 });
  const pDefault = {
    A: greedyForager(),
    B: greedyForager(),
    C: greedyForager(),
  };
  for (let t = 0; t < 20; t++) stepTick(wDefault, pDefault);
  const starvedDefault = wDefault.events.filter((e) => e.kind === "starved").map((e) => `${e.actor}@T${e.tick}`);
  assert.deepEqual(starvedDefault, ["B@T20"]);
  assert.equal([...wDefault.bodies.values()].filter((b) => b.alive).length, 2);
});

test("Audit 4: Post-observe, pre-settle regeneration violates snapshot causality", () => {
  const w = createWorld({
    map: RIVER_MAP,
    visibility: 2,
    halfLife: 8,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 80 }],
    bushes: [{ id: "bush-1", x: 5, z: 3, berries: 0, max: 1, regenEvery: 1, regenAmount: 1 }],
  });

  const before = observe(w, "A");
  assert.equal(before.bushes[0].berries, 0);

  stepTick(w, { A: () => ({ op: "harvest", bush: "bush-1" }) });
  assert.equal(w.bodies.get("A").lastResult.ok, true);
  assert.equal(inventoryOf(w, "A").length, 1);
});

test("Audit 5: Global nextItemSeq leaks out-of-sight harvests into local observation bytes", () => {
  function runCase(farActorHarvests) {
    const w = createWorld({
      map: RIVER_MAP,
      visibility: 2,
      halfLife: 8,
      bodies: [
        { id: "A", x: 4, z: 3, S: 90, E: 80 },
        { id: "Z", x: 9, z: 6, S: 90, E: 80 }, // Manhattan distance 8 > visibility 2
      ],
      bushes: [
        { id: "bush-near", x: 5, z: 3, berries: 1 },
        { id: "bush-far", x: 10, z: 6, berries: 1 },
      ],
    });
    stepTick(w, {
      A: () => ({ op: "wait" }),
      Z: () => (farActorHarvests ? { op: "harvest", bush: "bush-far" } : { op: "wait" }),
    });
    stepTick(w, {
      A: () => ({ op: "harvest", bush: "bush-near" }),
      Z: () => ({ op: "wait" }),
    });
    return observe(w, "A");
  }

  const obs0 = runCase(false);
  const obs1 = runCase(true);
  assert.equal(obs0.inventory[0].id, "berry-001");
  assert.equal(obs1.inventory[0].id, "berry-002");
  assert.notEqual(JSON.stringify(obs0), JSON.stringify(obs1));
});

test("Audit 6: Shallow-frozen obs leaks sense.*, allows seenBush forgery, and aliases live world state", () => {
  // (a) sense.east exposes adjacent bush occupancy even when visibility is 0.
  const wVis0 = createWorld({
    map: RIVER_MAP,
    visibility: 0,
    contact: 1,
    halfLife: 8,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 80 }],
    bushes: [{ id: "bush-adj", x: 5, z: 3, berries: 1 }],
  });
  const obs0 = observe(wVis0, "A");
  assert.equal(obs0.bushes.length, 0);
  assert.equal(obs0.sense.east, false);

  // (b) Forging obs.bushes bypasses the seenBush gate in stepTick.
  stepTick(wVis0, {
    A: (obs) => {
      obs.bushes.push({ id: "bush-adj", dx: 1, dz: 0, berries: 1 });
      return { op: "harvest", bush: "bush-adj" };
    },
  });
  assert.equal(wVis0.bodies.get("A").lastResult.ok, true);

  // (c) Mutating obs.self.lastResult directly mutates live body.lastResult.
  const wMut = createWorld({
    map: RIVER_MAP,
    visibility: 2,
    halfLife: 8,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 80 }],
  });
  stepTick(wMut, { A: () => ({ op: "wait" }) });
  const leaked = observe(wMut, "A");
  leaked.self.lastResult.tampered = true;
  assert.equal(wMut.bodies.get("A").lastResult.tampered, true);
});

test("Audit 7: Global actorIds rotation introduces dead-body 67/33 bias and hidden-actor tie-break side channel", () => {
  function runWinners(extraBody, deadExtra) {
    const bodies = [
      { id: "A", x: 4, z: 3, S: 90, E: 80 },
      { id: "B", x: 6, z: 3, S: 90, E: 80 },
    ];
    if (extraBody) {
      bodies.push({ id: "Z", x: 10, z: 6, S: deadExtra ? 5 : 90, E: deadExtra ? 0 : 80 });
    }
    const winners = [];
    for (let startTick = 0; startTick < 6; startTick++) {
      const w = createWorld({
        map: RIVER_MAP,
        startTick,
        visibility: 2,
        halfLife: 8,
        bodies,
        bushes: [{ id: "bush-1", x: 5, z: 3, berries: 1 }],
      });
      stepTick(w, {
        A: () => ({ op: "harvest", bush: "bush-1" }),
        B: () => ({ op: "harvest", bush: "bush-1" }),
        Z: () => ({ op: "wait" }),
      });
      winners.push(w.bodies.get("A").lastResult.ok ? "A" : "B");
    }
    return winners;
  }

  assert.deepEqual(runWinners(false, false), ["A", "B", "A", "B", "A", "B"]);
  assert.deepEqual(runWinners(true, false), ["A", "B", "A", "A", "B", "A"]);
  assert.deepEqual(runWinners(true, true), ["A", "B", "A", "A", "B", "A"]);
});

test("Audit 8: Conservation and placement invariant holes in verifyInvariants()", () => {
  // (a) Initial berry item breaks createWorld().
  assert.throws(
    () =>
      createWorld({
        map: RIVER_MAP,
        bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 80 }],
        items: [{ id: "berry-init", type: "berry", holder: "A" }],
      }),
    /Berry conservation violated/
  );

  // (b) Non-berry unique items have no conservation check.
  const wItems = createWorld({
    map: RIVER_MAP,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 80 }],
    items: [{ id: "stick-001", type: "stick", x: 5, z: 3 }],
  });
  wItems.items.delete("stick-001");
  wItems.items.set("stick-998", { id: "stick-998", type: "stick", loc: { kind: "body", id: "A" } });
  wItems.items.set("stick-999", { id: "stick-999", type: "stick", loc: { kind: "body", id: "A" } });
  assert.equal(verifyInvariants(wItems), true);
  stepTick(wItems, { A: () => ({ op: "wait" }) });
  assert.deepEqual([...wItems.items.keys()], ["stick-998", "stick-999"]);

  // (c) Ground items are allowed on water and inside bushes.
  const wPlacement = createWorld({
    map: RIVER_MAP,
    bodies: [{ id: "A", x: 1, z: 0, S: 90, E: 80 }],
    bushes: [{ id: "bush-1", x: 5, z: 3, berries: 1 }],
    items: [
      { id: "stick-in-water", type: "stick", x: 2, z: 0 },
      { id: "stick-in-bush", type: "stick", x: 5, z: 3 },
    ],
  });
  assert.equal(wPlacement.items.size, 2);
});

test("Audit 9: computeCapacity rounding kills body strictly above S <= 10 lethal threshold", () => {
  assert.equal(computeCapacity(100, 10.0001), 0);
  const w = createWorld({
    map: RIVER_MAP,
    halfLife: 100,
    bodies: [{ id: "A", x: 4, z: 3, S: 10.0001, E: 1 }],
  });
  assert.equal(w.bodies.get("A").alive, false);
  assert.equal(w.bodies.get("A").C, 0);
});

test("Audit 10: Phase 1 factual verification (bundle LF-norm, test suite naming, root README gap)", () => {
  const built = bundle().replace(/\r\n/g, "\n");
  const disk = fs.readFileSync(path.join(REPO_ROOT, "genesis/index.html"), "utf8").replace(/\r\n/g, "\n");
  assert.equal(built, disk);

  const testsDir = path.join(REPO_ROOT, "genesis/tests");
  for (const missing of ["world.test.cjs", "vm.test.cjs", "session.test.cjs", "transfer.test.cjs"]) {
    assert.equal(fs.existsSync(path.join(testsDir, missing)), false, `Expected ${missing} not to exist`);
  }
  const obsSrc = fs.readFileSync(path.join(testsDir, "observation.test.cjs"), "utf8");
  const renSrc = fs.readFileSync(path.join(testsDir, "renderer.test.cjs"), "utf8");
  const obsCount = (obsSrc.match(/^test\(/gm) || []).length;
  const renCount = (renSrc.match(/^test\(/gm) || []).length;
  assert.equal(obsCount + renCount, 19);

  const rootReadme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
  assert.equal(rootReadme.includes("genesis/console/README.md"), true);
  assert.equal(rootReadme.includes("genesis/console/pixel/README.md"), false);
  assert.equal(rootReadme.includes("#workbench"), false);
});
