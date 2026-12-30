// Runs the 5 offline bootstrap scenarios and prints a compact, auditable JSON summary.
"use strict";

const { createWorld, observe, stepTick, inventoryOf } = require("./sim.cjs");
const { greedyForager, fixedSequence } = require("./policies.cjs");

const RIVER_MAP = [
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggbgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
];

function runAll() {
  // 1. Riverside last berry (3 bodies, 1 berry)
  const w1 = createWorld({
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
  for (let t = 0; t < 4; t++) stepTick(w1, { A: greedyForager(), B: greedyForager(), C: greedyForager() });
  stepTick(w1, { A: () => ({ op: "wait" }), B: () => ({ op: "harvest", bush: "bush-1" }), C: () => ({ op: "wait" }) });

  // 2. Equal distance tie-break counterfactual
  const tie = [0, 1].map((startTick) => {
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
    return { startTick, A_ok: w.bodies.get("A").lastResult.ok, B_ok: w.bodies.get("B").lastResult.ok };
  });

  // 3. Bridge movement contention
  const w2 = createWorld({
    map: RIVER_MAP,
    visibility: 2,
    halfLife: 10,
    bodies: [
      { id: "A", x: 1, z: 3, S: 90, E: 50 },
      { id: "B", x: 3, z: 3, S: 90, E: 50 },
    ],
  });
  stepTick(w2, { A: () => ({ op: "move", dir: "east" }), B: () => ({ op: "move", dir: "west" }) });
  const bridgeT1 = {
    A_pos: [w2.bodies.get("A").x, w2.bodies.get("A").z],
    A_E: w2.bodies.get("A").E,
    B_pos: [w2.bodies.get("B").x, w2.bodies.get("B").z],
    B_E: w2.bodies.get("B").E,
    B_reason: w2.bodies.get("B").lastResult.reason,
  };
  stepTick(w2, { A: () => ({ op: "move", dir: "east" }), B: () => ({ op: "move", dir: "west" }) });
  const swapBlocked = !w2.bodies.get("A").lastResult.ok && !w2.bodies.get("B").lastResult.ok;

  // 4. Material contention (3 bodies, 2 unique items)
  const w3 = createWorld({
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
  stepTick(w3, {
    A: () => ({ op: "pickup", item: "stick-001" }),
    B: () => ({ op: "pickup", item: "stick-001" }),
    C: () => ({ op: "pickup", item: "stick-001" }),
  });
  stepTick(w3, {
    A: () => ({ op: "wait" }),
    B: () => ({ op: "pickup", item: "fiber-001" }),
    C: () => ({ op: "pickup", item: "fiber-001" }),
  });

  // 5. Survival control vs regen treatment (20 ticks)
  function survivalRun(regenEvery) {
    const w = createWorld({
      map: RIVER_MAP,
      visibility: 4,
      halfLife: 4,
      berryNutrition: { e: 25, s: 50 },
      bodies: [
        { id: "A", x: 4, z: 2, S: 55, E: 80 },
        { id: "B", x: 6, z: 2, S: 55, E: 80 },
        { id: "C", x: 8, z: 5, S: 55, E: 80 },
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
    const starved = w.events.filter((e) => e.kind === "starved").map((e) => ({ actor: e.actor, tick: e.tick, dropped: e.dropped }));
    return {
      regenEvery,
      alive: [...w.bodies.values()].filter((b) => b.alive).map((b) => b.id),
      starved,
      berriesRegenerated: w.stats.berriesRegenerated,
      berriesHarvested: w.stats.berriesHarvested,
      berriesConsumed: w.stats.berriesConsumed,
      totalSpentE: w.stats.totalSpentE,
    };
  }

  // 6. Local visibility check
  const obs0 = JSON.stringify(observe(createWorld({
    map: RIVER_MAP, visibility: 2,
    bodies: [{ id: "A", x: 4, z: 3, S: 80, E: 80 }],
    bushes: [{ id: "bush-near", x: 5, z: 3, berries: 1 }, { id: "bush-far", x: 10, z: 6, berries: 0 }],
  }), "A"));
  const obs5 = JSON.stringify(observe(createWorld({
    map: RIVER_MAP, visibility: 2,
    bodies: [{ id: "A", x: 4, z: 3, S: 80, E: 80 }],
    bushes: [{ id: "bush-near", x: 5, z: 3, berries: 1 }, { id: "bush-far", x: 10, z: 6, berries: 5 }],
    items: [{ id: "stick-far", type: "stick", x: 10, z: 6 }],
  }), "A"));

  return {
    exp1_riverside_last_berry: {
      A_berries: inventoryOf(w1, "A").length,
      B_berries: inventoryOf(w1, "B").length,
      C_berries: inventoryOf(w1, "C").length,
      bush_remaining: w1.bushes.get("bush-1").berries,
      B_late_harvest_reason: w1.bodies.get("B").lastResult.reason,
      equal_distance_tie_break: tie,
    },
    exp2_bridge_contention: {
      ...bridgeT1,
      swap_through_blocked: swapBlocked,
    },
    exp3_material_contention: {
      stick_owner: w3.items.get("stick-001").loc.id,
      fiber_owner: w3.items.get("fiber-001").loc.id,
      pickup_conflicts: w3.stats.pickupConflicts,
    },
    exp4_survival_boundary: {
      no_regen: survivalRun(0),
      regen_every_3: survivalRun(3),
    },
    exp5_visibility_isolation: {
      observation_bytes_identical: obs0 === obs5,
      observation_bytes: Buffer.byteLength(obs0, "utf8"),
    },
  };
}

if (require.main === module) {
  console.log(JSON.stringify(runAll(), null, 2));
}

module.exports = { runAll };
