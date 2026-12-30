// Outputs auditable JSON summary of repaired simulation metrics, permutation invariance,
// sensitivity sweeps (phase & threshold), blind-op checks, and replay verification.
"use strict";

const { createWorld, observe, stepTick, inventoryOf, fingerprint, replay } = require("./sim.cjs");
const { greedyForager } = require("./policies.cjs");

const RIVER_MAP = [
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggbgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
];

function makeExp4Config({ labels = ["A", "B", "C"], regenEvery = 3, phase = 0 } = {}) {
  const [id1, id2, id3] = labels;
  return {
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
  };
}

function runSummary() {
  // 1. All 6 ID-label permutations on Exp 4 (regenEvery=3, phase=0, eatThreshold=45)
  const perms = [
    ["A", "B", "C"],
    ["A", "C", "B"],
    ["B", "A", "C"],
    ["B", "C", "A"],
    ["C", "A", "B"],
    ["C", "B", "A"],
  ];
  const permResults = perms.map((labels) => {
    const cfg = makeExp4Config({ labels, regenEvery: 3, phase: 0 });
    const w = createWorld(cfg);
    const policies = Object.fromEntries(labels.map((id) => [id, greedyForager({ eatThreshold: 45 })]));
    for (let t = 0; t < 20; t++) stepTick(w, policies);
    const t20 = {
      alive: [...w.bodies.values()].filter((b) => b.alive).length,
      fp: fingerprint(w, { labelInvariant: true }),
    };
    for (let t = 20; t < 30; t++) stepTick(w, policies);
    const t30 = {
      alive: [...w.bodies.values()].filter((b) => b.alive).length,
      fp: fingerprint(w, { labelInvariant: true }),
      starved: w.events.filter((e) => e.kind === "starved").map((e) => e.tick),
    };
    const replayed = replay(cfg, w.journal);
    return {
      labels: labels.join(","),
      t20,
      t30,
      replayMatch: fingerprint(replayed) === fingerprint(w),
    };
  });

  // 2. Honest phase & eatThreshold sensitivity table (20 & 30 ticks)
  const sensitivity = [];
  for (const phase of [0, 1, 2]) {
    for (const eatThreshold of [45, 55]) {
      const w = createWorld(makeExp4Config({ regenEvery: 3, phase }));
      const policies = {
        A: greedyForager({ eatThreshold }),
        B: greedyForager({ eatThreshold }),
        C: greedyForager({ eatThreshold }),
      };
      for (let t = 0; t < 20; t++) stepTick(w, policies);
      const alive20 = [...w.bodies.values()].filter((b) => b.alive).length;
      for (let t = 20; t < 30; t++) stepTick(w, policies);
      const alive30 = [...w.bodies.values()].filter((b) => b.alive).length;
      sensitivity.push({
        phase,
        eatThreshold,
        alive20,
        alive30,
        berriesRegenerated: w.stats.berriesRegenerated,
        berriesHarvested: w.stats.berriesHarvested,
        berriesConsumed: w.stats.berriesConsumed,
      });
    }
  }

  // 3. Policy-initiated vs harness-forced separation on Exp 1
  const w1Policy = createWorld({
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
  const p1 = { A: greedyForager(), B: greedyForager(), C: greedyForager() };
  for (let t = 0; t < 4; t++) stepTick(w1Policy, p1);
  const policyOnlyConflicts = w1Policy.stats.harvestConflicts;
  // Harness-forced late attempt at T4 (B is at (5,4), bush-1 is north at (5,3))
  stepTick(w1Policy, {
    A: () => ({ op: "wait" }),
    B: () => ({ op: "harvest", dir: "north" }),
    C: () => ({ op: "wait" }),
  });

  // 4. Hidden-actor & dead-body invariance on 6 consecutive contentions
  const tieWith0 = [];
  const tieWith3 = [];
  for (const [extra, out] of [
    [[], tieWith0],
    [
      [
        { id: "Z1", x: 10, z: 6, S: 5, E: 0 },
        { id: "Z2", x: 9, z: 6, S: 90, E: 80 },
        { id: "Z3", x: 8, z: 6, S: 5, E: 0 },
      ],
      tieWith3,
    ],
  ]) {
    const w = createWorld({
      map: RIVER_MAP,
      visibility: 2,
      halfLife: 20,
      bodies: [
        { id: "A", x: 4, z: 3, S: 90, E: 80 },
        { id: "B", x: 6, z: 3, S: 90, E: 80 },
        ...extra,
      ],
      bushes: [{ id: "bush-1", x: 5, z: 3, berries: 1, max: 1, regenEvery: 1 }],
    });
    for (let t = 0; t < 6; t++) {
      const pol = { A: () => ({ op: "harvest", dir: "east" }), B: () => ({ op: "harvest", dir: "west" }) };
      for (const eb of extra) pol[eb.id] = () => ({ op: "wait" });
      stepTick(w, pol);
      out.push(w.bodies.get("A").lastResult.ok ? "A" : "B");
    }
  }

  return {
    permutation_invariance: {
      unique_t20_fingerprints: new Set(permResults.map((r) => r.t20.fp)).size,
      unique_t30_fingerprints: new Set(permResults.map((r) => r.t30.fp)).size,
      all_replays_exact: permResults.every((r) => r.replayMatch),
      t20_alive: permResults[0].t20.alive,
      t30_alive: permResults[0].t30.alive,
      t30_fingerprint: permResults[0].t30.fp,
    },
    sensitivity_sweep: sensitivity,
    exp1_policy_vs_forced: {
      A_berries: inventoryOf(w1Policy, "A").length,
      policy_only_harvest_conflicts: policyOnlyConflicts,
      forced_T4_B_reason: w1Policy.bodies.get("B").lastResult.reason,
    },
    hidden_and_dead_actor_invariance: {
      without_extra: tieWith0,
      with_3_hidden_or_dead: tieWith3,
      identical: JSON.stringify(tieWith0) === JSON.stringify(tieWith3),
    },
  };
}

if (require.main === module) {
  console.log(JSON.stringify(runSummary(), null, 2));
}

module.exports = { runSummary };
