// Comprehensive offline verification suite for creature-bootstrap-repair.
// Verifies resolution of Audits 1-9, operability vs observability (blind ops),
// 3!=6 ID-label permutation invariance, dead/hidden-actor independence,
// independent conservation recomputation, full refusal coverage, and deterministic replay.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createWorld,
  observe,
  stepTick,
  verifyInvariants,
  computeCapacity,
  inventoryOf,
  fingerprint,
  replay,
} = require("./sim.cjs");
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

// Independent invariant checker computed directly from raw state (does not trust sim.cjs helper).
function independentConservationCheck(state) {
  let onBushes = 0;
  let regenTotal = 0;
  for (const b of state.bushes.values()) {
    onBushes += b.berries;
    regenTotal += b.regenerated;
  }
  let heldBerries = 0;
  let groundBerries = 0;
  let consumedBerries = 0;
  for (const it of state.items.values()) {
    if (it.type !== "berry") continue;
    if (it.loc.kind === "body") heldBerries += 1;
    else if (it.loc.kind === "ground") groundBerries += 1;
    else if (it.loc.kind === "consumed") consumedBerries += 1;
  }
  const initItemBerries = state.ledger.initialItemsByType.get("berry")?.size || 0;
  assert.equal(
    state.ledger.initialBushBerries + initItemBerries + regenTotal,
    onBushes + heldBerries + groundBerries + consumedBerries,
    "Independent berry conservation check"
  );

  let curE = 0;
  for (const b of state.bodies.values()) {
    curE += b.E;
    const lhs = b.energyLedger.initial + b.energyLedger.intake;
    const rhs = b.E + b.energyLedger.spent + b.energyLedger.clippedOrLost;
    assert.ok(Math.abs(lhs - rhs) < 1e-9, `Independent per-body E conservation for ${b.id}`);
  }
  const wLhs = state.ledger.initialTotalE + state.ledger.totalIntakeE;
  const wRhs = curE + state.ledger.totalSpentE + state.ledger.totalClippedOrLostE;
  assert.ok(Math.abs(wLhs - wRhs) < 1e-9, "Independent world E conservation");
}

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

test("Repair 1 (Audit 4): Explicit phases — post-observe regeneration cannot be harvested in same tick", () => {
  const w = createWorld({
    map: RIVER_MAP,
    visibility: 2,
    halfLife: 8,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 80 }],
    bushes: [{ id: "bush-1", x: 5, z: 3, berries: 0, max: 1, regenEvery: 1, regenAmount: 1 }],
  });

  // At T0, bush has 0 berries. Settling harvest at T0 MUST fail with depleted (no pre-settle regen).
  const obsT0 = observe(w, "A");
  assert.equal(obsT0.bushes[0].berries, 0);
  stepTick(w, { A: () => ({ op: "harvest", bushRef: obsT0.bushes[0].ref }) });
  assert.equal(w.bodies.get("A").lastResult.ok, false);
  assert.equal(w.bodies.get("A").lastResult.reason, "depleted");
  assert.equal(inventoryOf(w, "A").length, 0);

  // End-of-tick regen produced 1 berry for T1 -> now visible at T1 and harvestable at T1.
  const obsT1 = observe(w, "A");
  assert.equal(obsT1.bushes[0].berries, 1);
  stepTick(w, { A: () => ({ op: "harvest", bushRef: obsT1.bushes[0].ref }) });
  assert.equal(w.bodies.get("A").lastResult.ok, true);
  assert.equal(inventoryOf(w, "A").length, 1);
  independentConservationCheck(w);
});

test("Repair 2 (Audit 6 + Blind Ops): Deep-frozen obs, explicit perception, and legal blind operations", () => {
  // (a) visibility=0, tactileSense=false -> sense is null, no proximity leak, deep-frozen.
  const wBlind = createWorld({
    map: RIVER_MAP,
    visibility: 0,
    tactileSense: false,
    contact: 1,
    halfLife: 8,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 80 }],
    bushes: [{ id: "bush-adj", x: 5, z: 3, berries: 1 }],
    items: [{ id: "stick-west", type: "stick", x: 3, z: 3 }],
  });

  const obs0 = observe(wBlind, "A");
  assert.equal(obs0.sense, null);
  assert.equal(obs0.bushes.length, 0);
  assert.equal(obs0.items.length, 0);
  assert.throws(() => obs0.bushes.push({ ref: "fake" }), TypeError);

  // (b) Blind harvest by direction succeeds legally WITHOUT visibility because operability != observability!
  stepTick(wBlind, { A: () => ({ op: "harvest", dir: "east" }) });
  assert.equal(wBlind.bodies.get("A").lastResult.ok, true);
  assert.equal(inventoryOf(wBlind, "A").length, 1);

  // (c) Blind pickup by direction succeeds legally when unambiguous single item at adjacent tile.
  stepTick(wBlind, { A: () => ({ op: "pickup", dir: "west" }) });
  assert.equal(wBlind.bodies.get("A").lastResult.ok, true);
  assert.equal(inventoryOf(wBlind, "A").length, 2);

  // (d) lastResult in obs is cloned & deep-frozen: cannot mutate live world state.
  const obsAfter = observe(wBlind, "A");
  assert.throws(() => {
    obsAfter.self.lastResult.tampered = true;
  }, TypeError);
  assert.equal(wBlind.bodies.get("A").lastResult.tampered, undefined);

  // (e) Conversely, visible does NOT imply operable: grants.harvest=false rejects even with visibility=3.
  const wNoGrant = createWorld({
    map: RIVER_MAP,
    visibility: 3,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 80, grants: { harvest: false } }],
    bushes: [{ id: "bush-adj", x: 5, z: 3, berries: 1 }],
  });
  const obsVis = observe(wNoGrant, "A");
  assert.equal(obsVis.bushes.length, 1);
  stepTick(wNoGrant, { A: () => ({ op: "harvest", bushRef: obsVis.bushes[0].ref }) });
  assert.equal(wNoGrant.bodies.get("A").lastResult.ok, false);
  assert.equal(wNoGrant.bodies.get("A").lastResult.reason, "unauthorized");
  assert.equal(wNoGrant.bodies.get("A").E, 80, "unauthorized action rejected before slice cost");
});

test("Repair 3 (Audit 5): Observer-local opaque refs eliminate global nextItemSeq side channel", () => {
  function runCase(farHarvestCount) {
    const w = createWorld({
      map: RIVER_MAP,
      visibility: 2,
      halfLife: 12,
      bodies: [
        { id: "A", x: 4, z: 3, S: 90, E: 80 },
        { id: "Z", x: 9, z: 6, S: 90, E: 80 }, // Manhattan distance 8 > visibility 2
      ],
      bushes: [
        { id: "bush-near", x: 5, z: 3, berries: 1 },
        { id: "bush-far", x: 10, z: 6, berries: 5 },
      ],
    });
    for (let i = 0; i < 3; i++) {
      stepTick(w, {
        A: () => ({ op: "wait" }),
        Z: () => (i < farHarvestCount ? { op: "harvest", dir: "east" } : { op: "wait" }),
      });
    }
    stepTick(w, {
      A: () => ({ op: "harvest", dir: "east" }),
      Z: () => ({ op: "wait" }),
    });
    return observe(w, "A");
  }

  const obs0 = runCase(0);
  const obs3 = runCase(3);
  assert.equal(obs0.inventory[0].ref, "it-1");
  assert.equal(obs3.inventory[0].ref, "it-1");
  assert.equal(JSON.stringify(obs0), JSON.stringify(obs3));
});

test("Repair 4 (Audit 2): Exp 4 ID-label permutation invariance across all 3!=6 permutations", () => {
  const perms = [
    ["A", "B", "C"],
    ["A", "C", "B"],
    ["B", "A", "C"],
    ["B", "C", "A"],
    ["C", "A", "B"],
    ["C", "B", "A"],
  ];

  const fpsT20 = new Set();
  const fpsT30 = new Set();
  const aliveT20 = new Set();
  const aliveT30 = new Set();

  for (const labels of perms) {
    const cfg = makeExp4Config({ labels, regenEvery: 3, phase: 0 });
    const w = createWorld(cfg);
    const policies = Object.fromEntries(labels.map((id) => [id, greedyForager({ eatThreshold: 45 })]));

    for (let t = 0; t < 20; t++) stepTick(w, policies);
    fpsT20.add(fingerprint(w, { labelInvariant: true }));
    aliveT20.add([...w.bodies.values()].filter((b) => b.alive).length);

    for (let t = 20; t < 30; t++) stepTick(w, policies);
    fpsT30.add(fingerprint(w, { labelInvariant: true }));
    aliveT30.add([...w.bodies.values()].filter((b) => b.alive).length);
    independentConservationCheck(w);
  }

  assert.equal(fpsT20.size, 1, "All 6 ID-label permutations must yield identical physical fingerprint at T20");
  assert.equal(fpsT30.size, 1, "All 6 ID-label permutations must yield identical physical fingerprint at T30");
  assert.equal(aliveT20.size, 1);
  assert.equal(aliveT30.size, 1);
});

test("Repair 5 (Audit 7): Contention is 100% independent of dead bodies and hidden non-contenders", () => {
  function runConsecutiveContention(extraBodies) {
    const w = createWorld({
      map: RIVER_MAP,
      visibility: 2,
      halfLife: 20,
      bodies: [
        { id: "A", x: 4, z: 3, S: 90, E: 80 },
        { id: "B", x: 6, z: 3, S: 90, E: 80 },
        ...extraBodies,
      ],
      bushes: [{ id: "bush-1", x: 5, z: 3, berries: 1, max: 1, regenEvery: 1, regenAmount: 1 }],
    });
    const winners = [];
    for (let t = 0; t < 6; t++) {
      const policies = {
        A: () => ({ op: "harvest", dir: "east" }),
        B: () => ({ op: "harvest", dir: "west" }),
      };
      for (const eb of extraBodies) policies[eb.id] = () => ({ op: "wait" });
      stepTick(w, policies);
      winners.push(w.bodies.get("A").lastResult.ok ? "A" : "B");
    }
    return winners;
  }

  const base = runConsecutiveContention([]);
  const withAliveHidden = runConsecutiveContention([{ id: "Z1", x: 10, z: 6, S: 90, E: 80 }]);
  const withDeadHidden = runConsecutiveContention([
    { id: "Z1", x: 10, z: 6, S: 5, E: 0 },
    { id: "Z2", x: 9, z: 6, S: 5, E: 0 },
    { id: "Z3", x: 8, z: 6, S: 90, E: 80 },
  ]);

  assert.deepEqual(base, ["A", "B", "A", "B", "A", "B"]);
  assert.deepEqual(withAliveHidden, base);
  assert.deepEqual(withDeadHidden, base);
});

test("Repair 6 (Audit 8): Full item conservation (berries + non-berries), placement validation & E ledger", () => {
  // (a) Initial berry item is supported and conserved.
  const wInitBerry = createWorld({
    map: RIVER_MAP,
    bodies: [{ id: "A", x: 4, z: 3, S: 50, E: 50 }],
    items: [{ id: "berry-init", type: "berry", holder: "A" }],
  });
  stepTick(wInitBerry, { A: () => ({ op: "eat", anyHeldBerry: true }) });
  assert.equal(wInitBerry.bodies.get("A").lastResult.ok, true);
  independentConservationCheck(wInitBerry);

  // (b) Deleting or conjuring non-berry unique items is caught immediately.
  const wNonBerry = createWorld({
    map: RIVER_MAP,
    bodies: [{ id: "A", x: 4, z: 3, S: 90, E: 80 }],
    items: [{ id: "stick-001", type: "stick", x: 5, z: 3 }],
  });
  wNonBerry.items.delete("stick-001");
  wNonBerry.items.set("stick-999", { id: "stick-999", type: "stick", loc: { kind: "body", id: "A" } });
  assert.throws(() => verifyInvariants(wNonBerry), /Non-berry conservation violated/);

  // (c) Ground items on water or inside bush are rejected at createWorld().
  assert.throws(
    () =>
      createWorld({
        map: RIVER_MAP,
        bodies: [{ id: "A", x: 1, z: 0, S: 90, E: 80 }],
        items: [{ id: "stick-water", type: "stick", x: 2, z: 0 }],
      }),
    /impassable\/bush tile/
  );
  assert.throws(
    () =>
      createWorld({
        map: RIVER_MAP,
        bodies: [{ id: "A", x: 1, z: 0, S: 90, E: 80 }],
        bushes: [{ id: "bush-1", x: 5, z: 3, berries: 1 }],
        items: [{ id: "stick-bush", type: "stick", x: 5, z: 3 }],
      }),
    /impassable\/bush tile/
  );
});

test("Repair 7 (Audit 9): Anchor-based RC satiety & strict S <= 10 lethal boundary", () => {
  // Strictly above 10 -> positive capacity, alive === true
  assert.ok(computeCapacity(100, 10.0001) > 0);
  const wAbove = createWorld({
    map: RIVER_MAP,
    halfLife: 100,
    bodies: [{ id: "A", x: 4, z: 3, S: 10.0001, E: 1 }],
  });
  assert.equal(wAbove.bodies.get("A").alive, true);
  assert.ok(wAbove.bodies.get("A").C > 0);

  // Exactly at 10 -> dead
  assert.equal(computeCapacity(100, 10), 0);
  const wAt = createWorld({
    map: RIVER_MAP,
    halfLife: 100,
    bodies: [{ id: "A", x: 4, z: 3, S: 10, E: 1 }],
  });
  assert.equal(wAt.bodies.get("A").alive, false);
  assert.equal(wAt.bodies.get("A").C, 0);

  // Anchor-based decay matches exact closed form S0 * 2^(-t/h) over 10 ticks
  const wDecay = createWorld({
    map: RIVER_MAP,
    halfLife: 4,
    bodies: [{ id: "A", x: 4, z: 3, S: 100, E: 100 }],
  });
  for (let t = 0; t < 10; t++) stepTick(wDecay, { A: () => ({ op: "wait" }) });
  const expected = 100 * Math.pow(2, -10 / 4);
  assert.ok(Math.abs(wDecay.bodies.get("A").S - expected) < 1e-12);
});

test("Repair 8 (Audit 1 & completeness): Full refusal matrix & deterministic replay fingerprint", () => {
  const cfg = {
    map: RIVER_MAP,
    visibility: 3,
    halfLife: 10,
    baseCapacity: 1,
    bodies: [
      { id: "A", x: 4, z: 3, S: 90, E: 10 },
      { id: "B", x: 6, z: 3, S: 90, E: 1 }, // low energy: can pay slice (1) but not move (1+1)
    ],
    bushes: [{ id: "bush-1", x: 5, z: 3, berries: 2 }],
    items: [
      { id: "s1", type: "stick", x: 4, z: 2 },
      { id: "s2", type: "fiber", x: 4, z: 2 }, // 2 items on same tile -> ambiguous blind pickup
    ],
  };
  const w = createWorld(cfg);

  // T0: A blind-picks ambiguous tile -> ambiguous; B tries move with only 1 E -> no_energy
  stepTick(w, {
    A: () => ({ op: "pickup", dir: "north" }),
    B: () => ({ op: "move", dir: "east" }),
  });
  assert.equal(w.bodies.get("A").lastResult.reason, "ambiguous");
  assert.equal(w.bodies.get("B").lastResult.reason, "no_energy");

  // T1: A harvests 1 berry (fills capacity=1); B has 0 E now -> no_energy before action
  stepTick(w, {
    A: () => ({ op: "harvest", dir: "east" }),
    B: () => ({ op: "harvest", dir: "west" }),
  });
  assert.equal(w.bodies.get("A").lastResult.ok, true);
  assert.equal(w.bodies.get("B").lastResult.reason, "no_energy");

  // T2: A tries harvesting again at capacity=1 -> capacity; B tries invalid_op -> no_energy (0 E)
  stepTick(w, {
    A: () => ({ op: "harvest", dir: "east" }),
    B: () => ({ op: "fly" }),
  });
  assert.equal(w.bodies.get("A").lastResult.reason, "capacity");
  assert.equal(w.bodies.get("B").lastResult.reason, "no_energy");

  // T3: A tries invalid_op, invalid_dir, eat nonexistent ref
  stepTick(w, { A: () => ({ op: "teleport" }), B: () => ({ op: "wait" }) });
  assert.equal(w.bodies.get("A").lastResult.reason, "invalid_op");
  stepTick(w, { A: () => ({ op: "move", dir: "up" }), B: () => ({ op: "wait" }) });
  assert.equal(w.bodies.get("A").lastResult.reason, "invalid_dir");
  stepTick(w, { A: () => ({ op: "eat", itemRef: "it-999" }), B: () => ({ op: "wait" }) });
  assert.equal(w.bodies.get("A").lastResult.reason, "unavailable");

  independentConservationCheck(w);

  // Replay from config + journal must match final fingerprint bit-for-bit!
  const replayed = replay(cfg, w.journal);
  assert.equal(fingerprint(replayed), fingerprint(w));
});
