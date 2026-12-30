// Offline falsifiable verification suite for minimal multi-creature foraging & material contention.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld, observe, stepTick, inventoryOf } = require("./sim.cjs");
const { greedyForager, fixedSequence } = require("./policies.cjs");

const RIVER_MAP = [
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggbgggggggg", // row 3: wooden bridge at x=2, clearing east of bridge
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
];

test("Exp 1: Riverside last berry — asymmetric arrival and real depleted refusal", () => {
  // Mirrors river.js: bush at (5,3) with 1 berry; A starts 2 steps west (3,3), B starts 3 steps east (7,4), C starts 3 steps south (5,6)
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

  const policies = {
    A: greedyForager(),
    B: greedyForager(),
    C: greedyForager(),
  };

  for (let t = 0; t < 4; t++) stepTick(w, policies);

  // A arrived at (4,3) on T1 and harvested on T2; bush is now empty
  assert.equal(w.bushes.get("bush-1").berries, 0);
  assert.equal(inventoryOf(w, "A").length, 1);
  assert.equal(inventoryOf(w, "B").length, 0);
  assert.equal(inventoryOf(w, "C").length, 0);
  assert.equal(w.stats.berriesHarvested, 1);

  // Explicit harvest attempt by B now fails with depleted
  const bBody = w.bodies.get("B");
  assert.equal(Math.abs(bBody.x - 5) + Math.abs(bBody.z - 3), 1);
  stepTick(w, {
    A: () => ({ op: "wait" }),
    B: () => ({ op: "harvest", bush: "bush-1" }),
    C: () => ({ op: "wait" }),
  });
  assert.equal(w.bodies.get("B").lastResult.ok, false);
  assert.equal(w.bodies.get("B").lastResult.reason, "depleted");
});

test("Exp 1A: Equal-distance berry contention — rotating tie-break swaps winner", () => {
  function runWithStartTick(startTick) {
    const w = createWorld({
      map: RIVER_MAP,
      startTick,
      visibility: 2,
      halfLife: 8,
      bodies: [
        { id: "A", x: 4, z: 3, S: 90, E: 80 },
        { id: "B", x: 6, z: 3, S: 90, E: 80 },
      ],
      bushes: [{ id: "bush-1", x: 5, z: 3, berries: 1, max: 1, regenEvery: 0 }],
    });
    stepTick(w, {
      A: () => ({ op: "harvest", bush: "bush-1" }),
      B: () => ({ op: "harvest", bush: "bush-1" }),
    });
    return {
      A: w.bodies.get("A").lastResult,
      B: w.bodies.get("B").lastResult,
      berriesLeft: w.bushes.get("bush-1").berries,
    };
  }

  const r0 = runWithStartTick(0); // tick becomes 1 -> offset 0 -> A first
  const r1 = runWithStartTick(1); // tick becomes 2 -> offset 1 -> B first

  assert.equal(r0.A.ok, true);
  assert.equal(r0.B.ok, false);
  assert.equal(r0.B.reason, "depleted");
  assert.equal(r0.berriesLeft, 0);

  assert.equal(r1.B.ok, true);
  assert.equal(r1.A.ok, false);
  assert.equal(r1.A.reason, "depleted");
  assert.equal(r1.berriesLeft, 0);
});

test("Exp 2: Same-tile movement contention on bridge — single occupancy & no extra move fee", () => {
  const w = createWorld({
    map: RIVER_MAP,
    visibility: 2,
    halfLife: 10,
    bodies: [
      { id: "A", x: 1, z: 3, S: 90, E: 50 },
      { id: "B", x: 3, z: 3, S: 90, E: 50 },
    ],
  });
  // Both step onto bridge (2,3) on T1
  stepTick(w, {
    A: () => ({ op: "move", dir: "east" }),
    B: () => ({ op: "move", dir: "west" }),
  });

  const a = w.bodies.get("A");
  const b = w.bodies.get("B");
  assert.deepEqual([a.x, a.z], [2, 3]);
  assert.deepEqual([b.x, b.z], [3, 3]);
  assert.equal(a.lastResult.ok, true);
  assert.equal(b.lastResult.ok, false);
  assert.equal(b.lastResult.reason, "blocked");
  // Winner paid slice (1) + move (1) = 2 E; loser paid only slice (1 E)
  assert.equal(a.E, 48);
  assert.equal(b.E, 49);
  assert.equal(w.stats.moveConflicts, 1);

  // Swap-through forbidden: A at (2,3) tries east to (3,3), B at (3,3) tries west to (2,3)
  stepTick(w, {
    A: () => ({ op: "move", dir: "east" }),
    B: () => ({ op: "move", dir: "west" }),
  });
  assert.deepEqual([a.x, a.z], [2, 3]);
  assert.deepEqual([b.x, b.z], [3, 3]);
  assert.equal(a.lastResult.ok, false);
  assert.equal(b.lastResult.ok, false);
});

test("Exp 3: Multi-body unique material contention — strict single-parent loc conservation", () => {
  const w = createWorld({
    map: RIVER_MAP,
    visibility: 3,
    halfLife: 10,
    bodies: [
      { id: "A", x: 4, z: 3, S: 90, E: 50 },
      { id: "B", x: 6, z: 3, S: 90, E: 50 },
      { id: "C", x: 5, z: 4, S: 90, E: 50 },
    ],
    items: [
      { id: "stick-001", type: "stick", x: 5, z: 3 },
      { id: "fiber-001", type: "fiber", x: 5, z: 3 },
    ],
  });

  // T1: A, B, C all attempt to pick up the exact same stick-001
  stepTick(w, {
    A: () => ({ op: "pickup", item: "stick-001" }),
    B: () => ({ op: "pickup", item: "stick-001" }),
    C: () => ({ op: "pickup", item: "stick-001" }),
  });

  assert.equal(w.bodies.get("A").lastResult.ok, true);
  assert.equal(w.bodies.get("B").lastResult.ok, false);
  assert.equal(w.bodies.get("B").lastResult.reason, "unavailable");
  assert.equal(w.bodies.get("C").lastResult.ok, false);
  assert.equal(w.bodies.get("C").lastResult.reason, "unavailable");
  assert.equal(w.items.get("stick-001").loc.kind, "body");
  assert.equal(w.items.get("stick-001").loc.id, "A");
  assert.equal(w.stats.pickupConflicts, 2);

  // T2: B and C contend for fiber-001 (offset rotates so B goes before C)
  stepTick(w, {
    A: () => ({ op: "wait" }),
    B: () => ({ op: "pickup", item: "fiber-001" }),
    C: () => ({ op: "pickup", item: "fiber-001" }),
  });
  assert.equal(w.bodies.get("B").lastResult.ok, true);
  assert.equal(w.bodies.get("C").lastResult.ok, false);
  assert.equal(w.items.get("fiber-001").loc.id, "B");
});

test("Exp 4: Survival vs starvation boundary — RC satiety, finite berries & drop-on-death", () => {
  function runForaging(regenEvery) {
    const w = createWorld({
      map: RIVER_MAP,
      visibility: 4,
      halfLife: 4,
      berryNutrition: { e: 25, s: 50 },
      bodies: [
        { id: "A", x: 4, z: 2, S: 55, E: 80 },
        { id: "B", x: 6, z: 2, S: 55, E: 80 },
        { id: "C", x: 8, z: 5, S: 55, E: 80 }, // starts further away, holds a stick
      ],
      bushes: [
        { id: "bush-1", x: 5, z: 2, berries: 1, max: 2, regenEvery, regenAmount: 1 },
        { id: "bush-2", x: 7, z: 2, berries: 1, max: 2, regenEvery, regenAmount: 1 },
      ],
      items: [{ id: "stick-C", type: "stick", holder: "C" }],
    });
    const policies = {
      A: greedyForager({ eatThreshold: 45 }),
      B: greedyForager({ eatThreshold: 45 }),
      C: greedyForager({ eatThreshold: 45 }),
    };
    for (let t = 0; t < 20; t++) stepTick(w, policies);
    return w;
  }

  const noRegen = runForaging(0);
  const withRegen = runForaging(3);

  // Without regen, only 2 berries exist for 3 bodies -> at least one starves by T20, and dead body drops held item
  const aliveNoRegen = [...noRegen.bodies.values()].filter((b) => b.alive).length;
  assert.ok(aliveNoRegen < 3, `Expected starvation without regen, got ${aliveNoRegen} alive`);
  if (!noRegen.bodies.get("C").alive) {
    assert.equal(noRegen.items.get("stick-C").loc.kind, "ground");
  }

  // With regen every 3 ticks, more berries enter world and survival improves
  const aliveWithRegen = [...withRegen.bodies.values()].filter((b) => b.alive).length;
  assert.ok(
    aliveWithRegen >= aliveNoRegen && withRegen.stats.berriesConsumed > noRegen.stats.berriesConsumed,
    "Regen should increase consumption and survival"
  );
});

test("Exp 5: Local visibility boundary — hidden bushes/items produce identical observation bytes", () => {
  function makeObs(hiddenBerries, extraHiddenItem) {
    const items = extraHiddenItem ? [{ id: "stick-far", type: "stick", x: 10, z: 6 }] : [];
    const w = createWorld({
      map: RIVER_MAP,
      visibility: 2,
      bodies: [{ id: "A", x: 4, z: 3, S: 80, E: 80 }],
      bushes: [
        { id: "bush-near", x: 5, z: 3, berries: 1 },
        { id: "bush-far", x: 10, z: 6, berries: hiddenBerries }, // Manhattan dist = 9 > 2
      ],
      items,
    });
    return { w, json: JSON.stringify(observe(w, "A")) };
  }

  const o0 = makeObs(0, false);
  const o5 = makeObs(5, true);
  assert.equal(o0.json, o5.json, "Hidden state outside visibility radius must not leak into observation");

  // Attempting to harvest unseen far bush is rejected
  stepTick(o5.w, { A: fixedSequence([{ op: "harvest", bush: "bush-far" }]) });
  assert.equal(o5.w.bodies.get("A").lastResult.ok, false);
  assert.equal(o5.w.bodies.get("A").lastResult.reason, "inaccessible");
});
