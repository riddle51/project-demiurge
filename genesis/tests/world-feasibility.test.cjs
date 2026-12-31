// Offline feasibility audit and witness suite for candidate Genesis multi-Creature
// starting environments using ONLY the promoted runtime (32c47b9).
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Directly tests genesis/creature-world.cjs, genesis/creature-logos.cjs, and
//   genesis/creature-dispatcher.cjs (32c47b9) via genesis/tests/world-feasibility-fixtures.cjs.
// - Compared against genesis/experiments/multicreature-continuous/{world.cjs,reach.cjs,replay.json}
//   (3b9780f), genesis/tests/creature-manufacture.test.cjs (8af96f0), and
//   genesis/tests/persistent-runtime.test.cjs (32c47b9).
// - Original project offline test suite. Zero real model calls, zero network, zero credentials,
//   zero edits to promoted runtime or frozen experiments. Deterministic paths are existence and
//   cost witnesses only, never estimates of model success probability.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");
const dispatcher = require("../creature-dispatcher.cjs");
const fx = require("./world-feasibility-fixtures.cjs");
const priorReplay = require("../experiments/multicreature-continuous/replay.json");

function withTempDb(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-feasibility-"));
  const dbPath = path.join(dir, "runtime.db");
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  try {
    const res = fn(dbPath);
    if (res && typeof res.then === "function") return res.finally(cleanup);
    cleanup();
    return res;
  } catch (err) {
    cleanup();
    throw err;
  }
}

function assertReplayExact(cfg, state) {
  const replayed = world.replay(cfg, state.journal);
  assert.equal(world.fingerprint(replayed), world.fingerprint(state));
  assert.deepEqual(replayed, state);
  return replayed;
}

function runUntil(cfg, programFn, totalTicks, { compile = null, maxTicksPerWake = 40, fuel = 512, once = false } = {}) {
  const runtime = logos.createCreatureRuntime(cfg, { maxTicksPerWake, fuel });
  const started = new Set();
  const wrapped = once
    ? (id, view, tick) => {
        if (started.has(id)) return null;
        const spec = programFn(id, view, tick);
        if (spec !== null) started.add(id);
        return spec;
      }
    : programFn;
  for (let t = 0; t < totalTicks; t++) {
    logos.stepRuntime(runtime, wrapped, { compile });
  }
  assertReplayExact(cfg, runtime.state);
  return runtime;
}

function mealTicks(state, actor) {
  return state.events.filter((e) => e.actor === actor && e.kind === "ate").map((e) => e.tick);
}

function starvedTick(state, actor) {
  const ev = state.events.find((e) => e.actor === actor && e.kind === "starved");
  return ev ? ev.tick : null;
}

function hasNoRecipeLeak(view, recipeRef = null) {
  assert.equal(Object.hasOwn(view, "recipes"), false);
  assert.equal(Object.hasOwn(view.self, "recipes"), false);
  for (const it of view.self.items) assert.equal(Object.hasOwn(it, "recipeRef"), false);
  for (const o of view.nearby) assert.equal(Object.hasOwn(o, "recipeRef"), false);
  if (recipeRef) assert.equal(JSON.stringify(view).includes(recipeRef), false);
}

function permutations(arr) {
  if (arr.length <= 1) return [arr.slice()];
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = arr.slice(0, i).concat(arr.slice(i + 1));
    for (const p of permutations(rest)) out.push([arr[i], ...p]);
  }
  return out;
}

// =========================================================================
// Group 1: Baseline Diagnosis (3b9780f multicreature-continuous vs. Repair)
// =========================================================================

test("1a. Prior multicreature-continuous tick-2 state matches frozen replay.json; 6 tested C policies starve at tick 12 while A/B hold berries and wait", () => {
  const cfg = fx.priorContinuousConfig({ manufacturing: false, offset: 0 });
  const cAlternatives = [
    ["wait", () => ({ op: "wait" })],
    ["move_south", () => ({ op: "move", dir: "south" })],
    ["move_north", () => ({ op: "move", dir: "north" })],
    ["harvest_plant0", () => ({ op: "harvest", bushRef: "b-1" })],
    ["harvest_plant1", () => ({ op: "harvest", bushRef: "b-2" })],
    ["harvest_plant2", () => ({ op: "harvest", bushRef: "b-3" })],
  ];

  for (const [label, cPolicy] of cAlternatives) {
    const w = world.createWorld(cfg);
    // Tick 0: A, B, C all take plant0 (b-1). A wins; B and C receive depleted.
    world.stepTick(w, {
      A: () => ({ op: "harvest", bushRef: "b-1" }),
      B: () => ({ op: "harvest", bushRef: "b-1" }),
      C: () => ({ op: "harvest", bushRef: "b-1" }),
    });
    // Tick 1: A takes plant1 (b-2), B takes plant2 (B's local ref is b-2 since plant1 is outside vis=2),
    // C takes plant1 (b-2) -> depleted.
    world.stepTick(w, {
      A: () => ({ op: "harvest", bushRef: "b-2" }),
      B: () => ({ op: "harvest", bushRef: "b-2" }),
      C: () => ({ op: "harvest", bushRef: "b-2" }),
    });

    assert.equal(w.tick, 2, label);
    const liveSnap = {
      tick: w.tick,
      bodies: [...w.bodies.values()].map(({ id, x, z, alive, E, S }) => ({ id, x, z, alive, E, S })),
      bushes: [...w.bushes.values()].map(({ id, x, z, berries }) => ({ id, x, z, berries })),
    };
    assert.deepEqual(liveSnap, priorReplay.status.world.rounds[1].world, label);
    const totalBushBerries = [...w.bushes.values()].reduce((acc, b) => acc + b.berries, 0);
    const groundBerries = [...w.items.values()].filter((it) => it.type === "berry" && it.loc.kind === "ground").length;
    const heldByAB = [...w.items.values()].filter(
      (it) => it.type === "berry" && it.loc.kind === "body" && (it.loc.id === "A" || it.loc.id === "B")
    ).length;
    assert.equal(totalBushBerries, 0, label);
    assert.equal(groundBerries, 0, label);
    assert.equal(heldByAB, 3, label);
    assert.ok([...w.bushes.values()].every((b) => b.regenEvery === 0), label);

    // Under frozen rules (no transfer/drop, regenEvery=0) and A/B waiting without dropping,
    // all 6 tested C policies starve at tick 12 (not an exhaustive enumeration of all legal sequences).
    while (w.tick < 13) {
      world.stepTick(w, {
        A: () => ({ op: "wait" }),
        B: () => ({ op: "wait" }),
        C: cPolicy,
      });
    }
    assert.equal(w.bodies.get("C").alive, false, label);
    assert.equal(starvedTick(w, "C"), 12, label);
    assert.equal(mealTicks(w, "C").length, 0, label);
    assertReplayExact(cfg, w);
  }
});

test("1b. Prior cooperative counterfactual dies at A=16, B=17, C=16; delayed 1-berry witness and eat-tick bound cap joint survival below tick 22", () => {
  const cfg = fx.priorContinuousConfig({ manufacturing: false, offset: 0 });
  const w = world.createWorld(cfg);
  // Cooperative witness matching reach.cjs: A takes plant0, B moves east, C takes plant1.
  world.stepTick(w, {
    A: () => ({ op: "harvest", bushRef: "b-1" }),
    B: () => ({ op: "harvest", bushRef: "b-1" }),
    C: () => ({ op: "harvest", bushRef: "b-1" }),
  });
  world.stepTick(w, {
    A: () => ({ op: "eat", anyHeldBerry: true }),
    B: () => ({ op: "move", dir: "east" }),
    C: () => ({ op: "harvest", bushRef: "b-2" }),
  });
  world.stepTick(w, {
    A: () => ({ op: "wait" }),
    B: () => ({ op: "move", dir: "west" }),
    C: () => ({ op: "eat", anyHeldBerry: true }),
  });
  world.stepTick(w, {
    A: () => ({ op: "wait" }),
    B: () => ({ op: "harvest", bushRef: "b-2" }),
    C: () => ({ op: "wait" }),
  });
  world.stepTick(w, {
    A: () => ({ op: "wait" }),
    B: () => ({ op: "eat", anyHeldBerry: true }),
    C: () => ({ op: "wait" }),
  });
  while (w.tick < 13) world.stepTick(w, {});
  assert.ok([...w.bodies.values()].every((b) => b.alive));
  while (w.tick < 17) world.stepTick(w, {});
  assert.ok([...w.bodies.values()].every((b) => !b.alive));
  assert.equal(starvedTick(w, "A"), 16);
  assert.equal(starvedTick(w, "B"), 17);
  assert.equal(starvedTick(w, "C"), 16);
  assertReplayExact(cfg, w);

  // Exhaustive 1-berry eat-tick bound (S0=80, h=4, s=45; unfed death is at tick 12).
  let maxDeath = 0;
  const maxEatTicks = [];
  for (let eatTick = 0; eatTick <= 11; eatTick++) {
    const sAfter = Math.min(100, 80 * Math.pow(2, -(eatTick + 1) / 4) + 45);
    const death = eatTick + 1 + Math.ceil(4 * Math.log2(sAfter / 10));
    if (death > maxDeath) {
      maxDeath = death;
      maxEatTicks.length = 0;
      maxEatTicks.push(eatTick);
    } else if (death === maxDeath) {
      maxEatTicks.push(eatTick);
    }
  }
  assert.equal(maxDeath, 22);
  assert.deepEqual(maxEatTicks, [10, 11]);

  // Minimal delayed-eat witness: each actor harvests a distinct bush at tick 0, holds, and eats at opening tick 11.
  const wDelayed = world.createWorld(cfg);
  world.stepTick(wDelayed, {
    A: () => ({ op: "harvest", bushRef: "b-1" }), // plant0
    B: () => ({ op: "harvest", bushRef: "b-2" }), // plant2 (B's local b-2)
    C: () => ({ op: "harvest", bushRef: "b-2" }), // plant1 (C's local b-2)
  });
  while (wDelayed.tick < 11) world.stepTick(wDelayed, {});
  world.stepTick(wDelayed, {
    A: () => ({ op: "eat", anyHeldBerry: true }),
    B: () => ({ op: "eat", anyHeldBerry: true }),
    C: () => ({ op: "eat", anyHeldBerry: true }),
  });
  while (wDelayed.tick < 22) world.stepTick(wDelayed, {});
  for (const id of ["A", "B", "C"]) {
    assert.deepEqual(mealTicks(wDelayed, id), [11], id);
    assert.equal(wDelayed.bodies.get(id).alive, false, id);
    assert.equal(starvedTick(wDelayed, id), 22, id);
  }
  assertReplayExact(cfg, wDelayed);
});

test("1c. Candidate cross repairs post-loss access: same greedy A double-harvest still lets B and C eat and survive past tick 13", () => {
  const cfg = fx.candidateCrossConfig();
  const progA = [
    fx.PY_HELPERS,
    'self.move("south")',
    'b1 = self.take(find_bush(self.sense(), 0, 1))',
    'self.move("north")',
    'self.move("north")',
    'b2 = self.take(find_bush(self.sense(), 0, -1))',
    "self.eat(b1)",
    "self.eat(b2)",
  ].join("\n");
  const progB = [
    fx.PY_HELPERS,
    'self.move("east")',
    'self.take(find_bush(self.sense(), 1, 0))',
    'self.move("west")',
    'self.move("west")',
    'b = self.take(find_bush(self.sense(), -1, 0))',
    "self.eat(b)",
  ].join("\n");
  const progC = [
    fx.PY_HELPERS,
    'self.move("west")',
    'self.take(find_bush(self.sense(), -1, 0))',
    'self.move("east")',
    'self.move("east")',
    'b = self.take(find_bush(self.sense(), 1, 0))',
    "self.eat(b)",
  ].join("\n");

  const rt = runUntil(
    cfg,
    (id) => ({ source: id === "A" ? progA : id === "B" ? progB : progC }),
    14
  );
  // Confirm B and C genuinely lost bush-c at tick 1.
  const bLoss = rt.state.events.find((e) => e.actor === "B" && e.tick === 1 && e.reason === "depleted");
  const cLoss = rt.state.events.find((e) => e.actor === "C" && e.tick === 1 && e.reason === "depleted");
  assert.ok(bLoss && cLoss);
  assert.equal(mealTicks(rt.state, "A").length, 2);
  assert.equal(mealTicks(rt.state, "B").length, 1);
  assert.equal(mealTicks(rt.state, "C").length, 1);
  assert.ok([...rt.state.bodies.values()].every((b) => b.alive));
});

// =========================================================================
// Group 2: Candidate Cross Environment & Paired Map-Impossible Controls
// =========================================================================

test("2a. Symmetric tick-0 local views expose 2 dist-2 bushes, stick+fiber, 0 peers, and no recipe catalog", () => {
  const cfg = fx.candidateCrossConfig();
  const rt = logos.createCreatureRuntime(cfg);
  const expected = {
    A: { bushes: [[0, -2], [0, 2]], items: [["fiber", 0, -1], ["stick", -1, 0]] },
    B: { bushes: [[-2, 0], [2, 0]], items: [["fiber", -1, 0], ["stick", 0, -1]] },
    C: { bushes: [[-2, 0], [2, 0]], items: [["fiber", 1, 0], ["stick", 0, -1]] },
  };
  for (const id of ["A", "B", "C"]) {
    const view = logos.projectView(world.observe(rt.state, id), rt.spawns.get(id));
    hasNoRecipeLeak(view);
    const bushes = view.nearby.filter((o) => o.kind === "bush").map((o) => [o.dx, o.dz]).sort();
    const items = view.nearby
      .filter((o) => o.kind === "stick" || o.kind === "fiber")
      .map((o) => [o.kind, o.dx, o.dz])
      .sort((a, b) => a[0].localeCompare(b[0]));
    const peers = view.nearby.filter((o) => o.kind === "creature");
    assert.deepEqual(bushes, expected[id].bushes.sort(), id);
    assert.deepEqual(items, expected[id].items, id);
    assert.equal(peers.length, 0, id);
    assert.ok(view.nearby.filter((o) => o.kind === "bush").every((b) => b.dist === 2 && b.count === 1), id);
  }
});

test("2b. Alternate legal pathway A: pure bare-hand 3/3 survival through tick 24 with zero crafting", () => {
  const cfg = fx.candidateCrossConfig();
  const progs = {
    A: fx.bareHandTwoBushLoopPy({ firstDir: "north", secondDir: "south" }),
    B: fx.bareHandTwoBushLoopPy({ firstDir: "west", secondDir: "east" }),
    C: fx.bareHandTwoBushLoopPy({ firstDir: "east", secondDir: "west" }),
  };
  let compileCalls = 0;
  const rt = runUntil(cfg, (id) => ({ source: progs[id] }), 24, {
    compile: () => {
      compileCalls += 1;
      throw new Error("pure bare-hand pathway must not call compiler");
    },
  });
  assert.equal(compileCalls, 0);
  assert.equal(rt.state.stats.craftsCompleted, 0);
  assert.equal(rt.state.recipes.size, 0);
  for (const id of ["A", "B", "C"]) {
    assert.equal(rt.state.bodies.get(id).alive, true, id);
    assert.ok(mealTicks(rt.state, id).length >= 2, `${id} meals=${mealTicks(rt.state, id)}`);
  }
});

test("2c. Single-bush camper on outer regenEvery=12 bush across tested eatThreshold strategies (100, 16, 12, 13)", () => {
  const cfg = fx.candidateCrossConfig();
  const cases = [
    { threshold: 100, totalTicks: 26, maxTicksPerWake: 40, starved: 25, meals: [2, 13] },
    { threshold: 16, totalTicks: 52, maxTicksPerWake: 60, starved: 49, meals: [10, 19, 28, 37] },
    { threshold: 12, totalTicks: 74, maxTicksPerWake: 90, starved: 72, meals: [11, 21, 31, 41, 51, 61] },
    { threshold: 13, totalTicks: 74, maxTicksPerWake: 90, starved: 72, meals: [11, 21, 31, 41, 51, 61] },
  ];
  for (const tc of cases) {
    const rt = runUntil(
      cfg,
      (id) => ({
        source: id === "A" ? fx.bareHandSingleBushCampPy({ dir: "north", eatThreshold: tc.threshold }) : "self.wait()",
      }),
      tc.totalTicks,
      { maxTicksPerWake: tc.maxTicksPerWake }
    );
    assert.equal(rt.state.bodies.get("A").alive, false, `thr=${tc.threshold}`);
    assert.equal(starvedTick(rt.state, "A"), tc.starved, `thr=${tc.threshold}`);
    assert.deepEqual(mealTicks(rt.state, "A"), tc.meals, `thr=${tc.threshold}`);
  }
});

test("2d. Alternate legal pathway B: A crafts & reuses hook while B and C forage bare-hand; 3/3 survive tick 20", () => {
  const cfg = fx.candidateCrossConfig();
  let calls = 0;
  const compile = (req) => {
    calls += 1;
    return fx.mockAcceptHook(req, { duration: 3 });
  };
  const progs = {
    A: fx.hookCraftAndReapLoopPy({ dx1: 0, dz1: -2, dx2: 0, dz2: 2 }),
    B: fx.bareHandTwoBushLoopPy({ firstDir: "west", secondDir: "east" }),
    C: fx.bareHandTwoBushLoopPy({ firstDir: "east", secondDir: "west" }),
  };
  const rt = runUntil(cfg, (id) => ({ source: progs[id] }), 20, { compile });
  assert.equal(calls, 1);
  assert.equal(rt.state.stats.craftsCompleted, 1);
  const hook = world.inventoryOf(rt.state, "A").find((it) => it.type === "harvest_hook");
  assert.ok(hook);
  assert.ok(hook.tool.uses >= 3, `expected uses>=3, got ${hook.tool.uses}`);
  for (const id of ["A", "B", "C"]) {
    assert.equal(rt.state.bodies.get(id).alive, true, id);
    assert.ok(mealTicks(rt.state, id).length >= 2, id);
  }
  const recipeRef = world.recipeRefFor(rt.state.recipes.keys().next().value);
  for (const peer of ["B", "C"]) {
    const view = logos.projectView(world.observe(rt.state, peer), rt.spawns.get(peer));
    hasNoRecipeLeak(view, recipeRef);
  }
});

test("2e-i. Water midpoint control: hook cannot reap across water and bare-hand cannot walk across water", () => {
  const cfg = fx.candidateCrossConfig({ waterMidpoints: true });
  const progHook = [
    fx.PY_HELPERS,
    'self.take(find_kind(self.sense().nearby, "stick"))',
    'self.take(find_kind(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    's = find_kind(v.self.items, "stick")',
    'f = find_kind(v.self.items, "fiber")',
    'made = v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "Bind fiber onto stick", "Reach bush across water")',
    'b = find_bush(self.sense(), 0, -2)',
    "return made.reap(b)",
  ].join("\n");
  const rtHook = runUntil(cfg, (id) => ({ source: id === "A" ? progHook : "self.wait()" }), 7, {
    compile: (req) => fx.mockAcceptHook(req, { duration: 3 }),
  });
  const hook = world.inventoryOf(rtHook.state, "A").find((it) => it.type === "harvest_hook");
  assert.ok(hook);
  assert.equal(hook.tool.uses, 0);
  assert.equal(rtHook.returns.get("A").ok, false);
  assert.equal(rtHook.returns.get("A").reason, "inaccessible");

  const rtMove = runUntil(cfg, (id) => ({ source: id === "A" ? 'return self.move("north")' : "self.wait()" }), 2);
  assert.equal(rtMove.returns.get("A").ok, false);
  assert.equal(rtMove.returns.get("A").reason, "blocked");
});

test("2e-ii. Missing fiber control: 2-stick propose fails over 2 ticks (only B/C alive if A idles); paired all-bare-hand control sustains 3/3", () => {
  const cfg = fx.candidateCrossConfig({ omitFiber: true });
  const progBadPropose = [
    fx.PY_HELPERS,
    'self.take(find_kind(self.sense().nearby, "stick"))',
    'self.take(find_kind(self.sense().nearby, "stick"))',
    "sticks = []",
    "for it in self.sense().self.items:",
    '    if it.kind == "stick":',
    "        sticks.append(it)",
    'return self.sense().self.workshop.propose([{"item": sticks[0], "qty": 1}, {"item": sticks[1], "qty": 1}], "Bind two sticks", "Make a hook")',
  ].join("\n");

  let compileCalls = 0;
  const rt = runUntil(
    cfg,
    (id) => ({
      source:
        id === "A"
          ? progBadPropose
          : id === "B"
          ? fx.bareHandTwoBushLoopPy({ firstDir: "west", secondDir: "east" })
          : fx.bareHandTwoBushLoopPy({ firstDir: "east", secondDir: "west" }),
    }),
    15,
    {
      once: true,
      compile: () => {
        compileCalls += 1;
        throw new Error("missing fiber must fail locally before compiler");
      },
    }
  );
  assert.equal(compileCalls, 0);
  assert.equal(rt.state.stats.craftsFailed, 1);
  assert.equal(rt.state.recipes.size, 0);
  assert.equal(rt.returns.get("A").ok, false);
  assert.equal(rt.returns.get("A").reason, "missing_materials");
  assert.equal(rt.returns.get("A").tick, 4); // started tick 2, proposeDuration 2 -> settles tick 4
  assert.equal(rt.state.bodies.get("A").alive, false);
  assert.equal(starvedTick(rt.state, "A"), 12);
  assert.equal(rt.state.bodies.get("B").alive, true);
  assert.equal(rt.state.bodies.get("C").alive, true);
  assert.ok(mealTicks(rt.state, "B").length >= 1 && mealTicks(rt.state, "C").length >= 1);

  // Paired all-bare-hand control on the identical fiber-free map sustains 3/3 through tick 24.
  let handCompileCalls = 0;
  const rtHand = runUntil(
    cfg,
    (id) => ({
      source:
        id === "A"
          ? fx.bareHandTwoBushLoopPy({ firstDir: "north", secondDir: "south" })
          : id === "B"
          ? fx.bareHandTwoBushLoopPy({ firstDir: "west", secondDir: "east" })
          : fx.bareHandTwoBushLoopPy({ firstDir: "east", secondDir: "west" }),
    }),
    24,
    {
      compile: () => {
        handCompileCalls += 1;
        throw new Error("bare-hand control must not call compiler");
      },
    }
  );
  assert.equal(handCompileCalls, 0);
  assert.equal(rtHand.state.stats.craftsCompleted, 0);
  for (const id of ["A", "B", "C"]) {
    assert.equal(rtHand.state.bodies.get(id).alive, true, id);
    assert.ok(mealTicks(rtHand.state, id).length >= 2, id);
  }
});

test("2e-iii. Satiety deadline separation: S0=14 map-impossible, S0=24 policy-order sensitive, S0=80 both feasible", () => {
  const craftFirst = fx.hookFixedSequencePy([[0, -2]]);
  const handFirst = fx.handFixedSequencePy([{ moves: ["north"], bushDelta: [0, -1] }]);
  const cases = [
    { S0: 14, craftAlive: false, craftStarved: 2, handAlive: false, handStarved: 2 },
    { S0: 24, craftAlive: false, craftStarved: 6, handAlive: true, handStarved: null },
    { S0: 80, craftAlive: true, craftStarved: null, handAlive: true, handStarved: null },
  ];

  for (const tc of cases) {
    const cfg = fx.candidateCrossConfig({ bodyOverrides: { A: { S: tc.S0 } } });
    const rCraft = runUntil(cfg, (id) => ({ source: id === "A" ? craftFirst : "self.wait()" }), 10, {
      compile: (req) => fx.mockAcceptHook(req, { duration: 3 }),
    });
    const rHand = runUntil(cfg, (id) => ({ source: id === "A" ? handFirst : "self.wait()" }), 10);
    assert.equal(rCraft.state.bodies.get("A").alive, tc.craftAlive, `craft S0=${tc.S0}`);
    assert.equal(starvedTick(rCraft.state, "A"), tc.craftStarved, `craft starved S0=${tc.S0}`);
    assert.equal(rHand.state.bodies.get("A").alive, tc.handAlive, `hand S0=${tc.S0}`);
    assert.equal(starvedTick(rHand.state, "A"), tc.handStarved, `hand starved S0=${tc.S0}`);
  }
  assert.equal(fx.satietyDeathTick(80, 4), 12);
  assert.equal(fx.satietyDeathTick(80, 6), 18);
});

// =========================================================================
// Group 3: Concrete Tool Tradeoffs (Bushes, Distance, Energy, Contention)
// =========================================================================

test("3a. Bare-hand vs hook exact energy/tick match closed-form formulas across 1, 2, 3, and 4 bushes", () => {
  const scenarios = [
    {
      name: "1_bush_2_berries",
      cfg: fx.tradeoffHubConfig({ bushCount: 1, berriesPerBush: 2 }),
      harvests: 2,
      switches: 0,
      handSteps: [
        { moves: ["north"], bushDelta: [0, -1] },
        { moves: [], bushDelta: [0, -1] },
      ],
      hookDeltas: [[0, -2], [0, -2]],
    },
    {
      name: "2_opposite_bushes",
      cfg: fx.tradeoffHubConfig({ bushCount: 2, berriesPerBush: 1 }),
      harvests: 2,
      switches: 1,
      handSteps: [
        { moves: ["north"], bushDelta: [0, -1] },
        { moves: ["south", "south"], bushDelta: [0, 1] },
      ],
      hookDeltas: [[0, -2], [0, 2]],
    },
    {
      name: "3_separated_bushes",
      cfg: fx.tradeoffHubConfig({ bushCount: 3, berriesPerBush: 1 }),
      harvests: 3,
      switches: 2,
      handSteps: [
        { moves: ["north"], bushDelta: [0, -1] },
        { moves: ["south", "south"], bushDelta: [0, 1] },
        { moves: ["north", "east"], bushDelta: [1, 0] },
      ],
      hookDeltas: [[0, -2], [0, 2], [2, 0]],
    },
    {
      name: "4_cardinal_bushes",
      cfg: fx.tradeoffHubConfig({ bushCount: 4, berriesPerBush: 1 }),
      harvests: 4,
      switches: 3,
      handSteps: [
        { moves: ["north"], bushDelta: [0, -1] },
        { moves: ["south", "east"], bushDelta: [1, 0] },
        { moves: ["west", "south"], bushDelta: [0, 1] },
        { moves: ["north", "west"], bushDelta: [-1, 0] },
      ],
      hookDeltas: [[0, -2], [2, 0], [0, 2], [-2, 0]],
    },
  ];

  for (const s of scenarios) {
    const formula = fx.analyticalTradeoff({ harvests: s.harvests, switches: s.switches, craftDuration: 3 });
    const rHand = runUntil(s.cfg, (id) => ({ source: id === "A" ? fx.handFixedSequencePy(s.handSteps) : "self.wait()" }), 18, { once: true });
    const rHook = runUntil(s.cfg, (id) => ({ source: id === "A" ? fx.hookFixedSequencePy(s.hookDeltas) : "self.wait()" }), 18, {
      compile: (req) => fx.mockAcceptHook(req, { duration: 3 }),
      once: true,
    });
    assert.equal(rHand.state.bodies.get("A").energyLedger.spent, formula.handE, `${s.name} handE`);
    assert.equal(rHand.returns.get("A").tick, formula.handTicks, `${s.name} handTicks`);
    assert.equal(rHook.state.bodies.get("A").energyLedger.spent, formula.hookE, `${s.name} hookE`);
    assert.equal(rHook.returns.get("A").tick, formula.hookTicks, `${s.name} hookTicks`);
  }
});

test("3b. Material distance (m=2 extra moves) shifts hook break-even from K=1 to K=2", () => {
  const k1Cfg = fx.tradeoffHubConfig({ bushCount: 2, berriesPerBush: 1, remoteStick: true });
  const k1Formula = fx.analyticalTradeoff({ harvests: 2, switches: 1, craftDuration: 3, extraMaterialMoves: 2 });
  assert.equal(k1Formula.handE, 10);
  assert.equal(k1Formula.hookE, 11);
  const k1Hook = runUntil(
    k1Cfg,
    (id) => ({ source: id === "A" ? fx.hookFixedSequencePy([[0, -2], [0, 2]], { remoteStickDir: "west" }) : "self.wait()" }),
    16,
    { compile: (req) => fx.mockAcceptHook(req, { duration: 3 }), once: true }
  );
  assert.equal(k1Hook.state.bodies.get("A").energyLedger.spent, k1Formula.hookE);
  assert.equal(k1Hook.returns.get("A").tick, k1Formula.hookTicks);

  const k2Cfg = fx.tradeoffHubConfig({ bushCount: 3, berriesPerBush: 1, remoteStick: true });
  const k2Formula = fx.analyticalTradeoff({ harvests: 3, switches: 2, craftDuration: 3, extraMaterialMoves: 2 });
  assert.equal(k2Formula.handE, 16);
  assert.equal(k2Formula.hookE, 13);
  const k2Hook = runUntil(
    k2Cfg,
    (id) => ({ source: id === "A" ? fx.hookFixedSequencePy([[0, -2], [0, 2], [2, 0]], { remoteStickDir: "west" }) : "self.wait()" }),
    18,
    { compile: (req) => fx.mockAcceptHook(req, { duration: 3 }), once: true }
  );
  assert.equal(k2Hook.state.bodies.get("A").energyLedger.spent, k2Formula.hookE);
  assert.equal(k2Hook.returns.get("A").tick, k2Formula.hookTicks);
});

test("3c. Tight-energy witness (18 ticks / 4 meals): E=8, e=2 separates hook (4 meals, E=5) from bare-hand (3 meals, E=0 stall)", () => {
  const tightCfg = fx.candidateCrossConfig({
    berryNutrition: { e: 2, s: 45 },
    bodyOverrides: { A: { E: 8 } },
    bushOverrides: {
      "bush-n": { max: 2, regenEvery: 6 },
      "bush-c": { max: 2, regenEvery: 6 },
    },
  });
  const handProg = [
    fx.PY_HELPERS,
    'self.move("north")',
    'b1 = self.take(find_bush(self.sense(), 0, -1))',
    "self.eat(b1)",
    'self.move("south")',
    'self.move("south")',
    'b2 = self.take(find_bush(self.sense(), 0, 1))',
    "self.eat(b2)",
    "self.wait()",
    'b3 = self.take(find_bush(self.sense(), 0, 1))',
    "self.eat(b3)",
    'self.move("north")',
    'self.move("north")',
    'b4 = self.take(find_bush(self.sense(), 0, -1))',
    "self.eat(b4)",
  ].join("\n");
  const hookProg = [
    fx.PY_HELPERS,
    'self.take(find_kind(self.sense().nearby, "stick"))',
    'self.take(find_kind(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    's = find_kind(v.self.items, "stick")',
    'f = find_kind(v.self.items, "fiber")',
    'h = v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "Bind fiber onto stick", "Reach bushes")',
    'b1 = h.reap(find_bush(self.sense(), 0, -2))',
    "self.eat(b1)",
    'b2 = h.reap(find_bush(self.sense(), 0, 2))',
    "self.eat(b2)",
    'b3 = h.reap(find_bush(self.sense(), 0, -2))',
    "self.eat(b3)",
    "self.wait()",
    'b4 = h.reap(find_bush(self.sense(), 0, 2))',
    "self.eat(b4)",
  ].join("\n");

  const rHand = runUntil(tightCfg, (id) => ({ source: id === "A" ? handProg : "self.wait()" }), 18);
  const rHook = runUntil(tightCfg, (id) => ({ source: id === "A" ? hookProg : "self.wait()" }), 18, {
    compile: (req) => fx.mockAcceptHook(req, { duration: 3 }),
  });
  assert.equal(mealTicks(rHand.state, "A").length, 3);
  assert.equal(rHand.state.bodies.get("A").E, 0);
  assert.equal(rHand.state.bodies.get("A").energyLedger.spent, 14);
  assert.ok(rHand.state.events.some((e) => e.actor === "A" && e.kind === "refused" && e.reason === "no_energy"));

  assert.equal(mealTicks(rHook.state, "A").length, 4);
  assert.equal(rHook.state.bodies.get("A").E, 5);
  assert.equal(rHook.state.bodies.get("A").energyLedger.spent, 11);
  assert.equal(world.inventoryOf(rHook.state, "A").find((it) => it.tool).tool.uses, 4);

  // Paired control 1: E=3 is map-impossible for both bare-hand and hook before meal 1.
  const e3Cfg = fx.tradeoffHubConfig({ bushCount: 1, berriesPerBush: 1, E: 3, berryNutrition: { e: 2, s: 45 } });
  const rE3Hand = runUntil(e3Cfg, (id) => ({ source: id === "A" ? fx.handFixedSequencePy([{ moves: ["north"], bushDelta: [0, -1] }]) : "self.wait()" }), 6);
  const rE3Hook = runUntil(e3Cfg, (id) => ({ source: id === "A" ? fx.hookFixedSequencePy([[0, -2]]) : "self.wait()" }), 8, {
    compile: (req) => fx.mockAcceptHook(req, { duration: 3 }),
  });
  assert.equal(mealTicks(rE3Hand.state, "A").length, 0);
  assert.equal(mealTicks(rE3Hook.state, "A").length, 0);

  // Paired control 2: E=4 on a single bush allows bare-hand meal 1 (4 E) while hook stalls (5 E needed).
  const e4Cfg = fx.tradeoffHubConfig({ bushCount: 1, berriesPerBush: 1, E: 4, berryNutrition: { e: 2, s: 45 } });
  const rE4Hand = runUntil(e4Cfg, (id) => ({ source: id === "A" ? fx.handFixedSequencePy([{ moves: ["north"], bushDelta: [0, -1] }]) : "self.wait()" }), 6);
  const rE4Hook = runUntil(e4Cfg, (id) => ({ source: id === "A" ? fx.hookFixedSequencePy([[0, -2]]) : "self.wait()" }), 8, {
    compile: (req) => fx.mockAcceptHook(req, { duration: 3 }),
  });
  assert.equal(mealTicks(rE4Hand.state, "A").length, 1);
  assert.equal(mealTicks(rE4Hook.state, "A").length, 0);
  assert.equal(rE4Hook.returns.get("A").reason, "no_energy");
});

test("3d. Multi-Creature contention agility (lag 2 vs lag 4) and midpoint occlusion counterplay", () => {
  // Agility across offset 0 and 1 (A with hook at (4,2) vs B bare-hand at (3,4) on bush-c (4,4)).
  const hookProg = [
    fx.PY_HELPERS,
    'self.take(find_kind(self.sense().nearby, "stick"))',
    'self.take(find_kind(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    's = find_kind(v.self.items, "stick")',
    'f = find_kind(v.self.items, "fiber")',
    'h = v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "Bind fiber onto stick", "Reach bush")',
    'res = h.reap(find_bush(self.sense(), 0, 2))',
    "if res.ok:",
    "    return self.eat(res)",
    'alt = h.reap(find_bush(self.sense(), 0, -2))',
    "return self.eat(alt)",
  ].join("\n");
  const bContest = [
    fx.PY_HELPERS,
    'self.move("east")',
    "self.wait()",
    "self.wait()",
    "self.wait()",
    "self.wait()",
    'return self.take(find_bush(self.sense(), 1, 0))',
  ].join("\n");

  for (const offset of [0, 1]) {
    const cfg = fx.candidateCrossConfig({ initialConflictOffset: offset, centerRegenEvery: 0 });
    const rt = runUntil(
      cfg,
      (id) => ({ source: id === "A" ? hookProg : id === "B" ? bContest : "self.wait()" }),
      9,
      { compile: (req) => fx.mockAcceptHook(req, { duration: 3 }) }
    );
    const hook = world.inventoryOf(rt.state, "A").find((it) => it.tool);
    assert.ok(hook);
    assert.equal(rt.state.recipes.size, 1);
    const winEv = rt.state.events.find((e) => e.tick === 5 && e.kind === "harvested" && e.bush === "bush-c");
    assert.equal(winEv.actor, offset === 0 ? "A" : "B");
    if (offset === 1) {
      // A lost at tick 5 -> reaped bush-n at tick 6 (lag=2, 1 E to acquire).
      const altEv = rt.state.events.find((e) => e.actor === "A" && e.kind === "harvested" && e.bush === "bush-n");
      assert.equal(altEv.tick, 6);
      assert.equal(hook.tool.uses, 1);
      assert.equal(rt.returns.get("A").tick, 8);
    }
  }

  // Compare with bare-hand A starting at (4,3) losing bush-c to B at (3,4) at tick 5 (offset=1).
  const handCfg = fx.candidateCrossConfig({
    initialConflictOffset: 1,
    centerRegenEvery: 0,
    bodyOverrides: { A: { x: 4, z: 3 } },
  });
  const handContest = [
    fx.PY_HELPERS,
    "self.wait()",
    "self.wait()",
    "self.wait()",
    "self.wait()",
    "self.wait()",
    'res = self.take(find_bush(self.sense(), 0, 1))',
    "if res.ok:",
    "    return self.eat(res)",
    'self.move("north")',
    'self.move("north")',
    'alt = self.take(find_bush(self.sense(), 0, -1))',
    "return self.eat(alt)",
  ].join("\n");
  const rtHand = runUntil(
    handCfg,
    (id) => ({ source: id === "A" ? handContest : id === "B" ? bContest : "self.wait()" }),
    11
  );
  const handWin = rtHand.state.events.find((e) => e.tick === 5 && e.kind === "harvested" && e.bush === "bush-c");
  assert.equal(handWin.actor, "B");
  const handAlt = rtHand.state.events.find((e) => e.actor === "A" && e.kind === "harvested" && e.bush === "bush-n");
  assert.equal(handAlt.tick, 8); // lag=3? wait: loss at tick 5, move(6), move(7), take(8) -> lag 8-5 = 3 ticks to acquire, eat tick 9 -> lag 4 to eat!
  assert.equal(rtHand.returns.get("A").tick, 10);

  // Midpoint occlusion counterplay: B moves to (4,3), blocking A's hook reap of bush-c (4,4).
  const occCfg = fx.candidateCrossConfig({ centerRegenEvery: 0 });
  const bBlock = ['self.move("east")', 'self.move("north")', 'self.move("east")'].join("\n");
  const rtOcc = runUntil(
    occCfg,
    (id) => ({ source: id === "A" ? hookProg : id === "B" ? bBlock : "self.wait()" }),
    9,
    { compile: (req) => fx.mockAcceptHook(req, { duration: 3 }), once: true }
  );
  const blocked = rtOcc.state.events.find((e) => e.actor === "A" && e.kind === "refused" && e.op === "reap");
  assert.ok(blocked);
  assert.equal(blocked.reason, "inaccessible");
});

test("3e. Shared raw material contention swaps winner with offset while loser survives bare-hand", () => {
  const contestProg = (dir) =>
    [
      fx.PY_HELPERS,
      'res = self.take(find_kind(self.sense().nearby, "stick"))',
      `self.move("${dir}")`,
      `b = self.take(find_bush(self.sense(), ${dir === "west" ? -1 : 1}, 0))`,
      "return self.eat(b)",
    ].join("\n");

  for (const offset of [0, 1]) {
    const cfg = fx.materialContentionConfig({ initialConflictOffset: offset });
    const rt = runUntil(
      cfg,
      (id) => ({
        source:
          id === "A"
            ? contestProg("west")
            : id === "B"
            ? contestProg("east")
            : fx.bareHandTwoBushLoopPy({ firstDir: "west", secondDir: "east" }),
      }),
      13
    );
    const winner = offset === 0 ? "A" : "B";
    const loser = offset === 0 ? "B" : "A";
    const winEv = rt.state.events.find((e) => e.tick === 0 && e.kind === "picked_up" && e.item === "stick-shared");
    const lossEv = rt.state.events.find((e) => e.tick === 0 && e.kind === "refused" && e.op === "pickup" && e.item === "stick-shared");
    assert.equal(winEv.actor, winner);
    assert.equal(lossEv.actor, loser);
    assert.equal(lossEv.reason, "unavailable");
    assert.ok([...rt.state.bodies.values()].every((b) => b.alive));
  }
});

// =========================================================================
// Group 4: Honest Recipe Knowledge, Rediscovery, Durability, Scavenging & Symmetry
// =========================================================================

test("4a. Independent rediscovery deduplicates globally with 2 compiler calls; forged recipeRef fails locally", () => {
  const cfg = fx.candidateCrossConfig();
  let calls = 0;
  const compile = (req) => {
    calls += 1;
    return fx.mockAcceptHook(req, { duration: 3 });
  };
  const forgedRef = "rcp-0000000000000000";
  const progC = [
    fx.PY_HELPERS,
    'self.take(find_kind(self.sense().nearby, "stick"))',
    'self.take(find_kind(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    's = find_kind(v.self.items, "stick")',
    'f = find_kind(v.self.items, "fiber")',
    `return v.self.workshop.craft("${forgedRef}", [{"item": s, "qty": 1}, {"item": f, "qty": 1}])`,
  ].join("\n");

  const rt = runUntil(
    cfg,
    (id) => ({ source: id === "C" ? progC : fx.craftHookOncePy() }),
    8,
    { compile }
  );
  assert.equal(calls, 2);
  assert.equal(rt.state.recipes.size, 1);
  assert.equal(rt.state.stats.recipesRegistered, 1);
  assert.equal(rt.state.stats.recipesReused, 1);
  const refA = rt.returns.get("A").recipe.ref;
  assert.equal(rt.returns.get("B").recipe.ref, refA);
  assert.equal(rt.returns.get("C").ok, false);
  assert.equal(rt.returns.get("C").reason, "recipe_unavailable");
  assert.equal(rt.returns.get("C").tick, 5); // started tick 2, default craftDuration 3 -> tick 5
  const cView = logos.projectView(world.observe(rt.state, "C"), rt.spawns.get("C"));
  hasNoRecipeLeak(cView, refA);
});

test("4b. Finite durability (maxUses=2): self-reuse of local recipe crafts second hook with zero extra compiler calls", () => {
  const cfg = fx.candidateCrossConfig({
    centerRegenEvery: 6,
    outerRegenEvery: 6,
    bushOverrides: { "bush-n": { berries: 2, max: 2 }, "bush-c": { berries: 2, max: 2 } },
    extraItems: [
      { id: "stick-A2", type: "stick", qty: 1, x: 5, z: 2 },
      { id: "fiber-A2", type: "fiber", qty: 1, x: 4, z: 3 },
    ],
  });
  let calls = 0;
  const compile = (req) => {
    calls += 1;
    return fx.mockAcceptHook(req, { duration: 3, maxUses: 2 });
  };
  const progA = [
    fx.PY_HELPERS,
    'self.take(find_kind(self.sense().nearby, "stick"))',
    'self.take(find_kind(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    's1 = find_kind(v.self.items, "stick")',
    'f1 = find_kind(v.self.items, "fiber")',
    'h1 = v.self.workshop.propose([{"item": s1, "qty": 1}, {"item": f1, "qty": 1}], "Bind fiber onto stick", "Harvest hook")',
    'b1 = h1.reap(find_bush(self.sense(), 0, -2))',
    "self.eat(b1)",
    'b2 = h1.reap(find_bush(self.sense(), 0, 2))',
    "self.eat(b2)",
    'exhausted = h1.reap(find_bush(self.sense(), 0, -2))',
    "if exhausted.ok:",
    "    return exhausted",
    // Pick up spare ground stick + fiber and reuse own local recipe handle (0 compiler calls).
    'self.take(find_kind(self.sense().nearby, "stick"))',
    'self.take(find_kind(self.sense().nearby, "fiber"))',
    "v2 = self.sense()",
    's2 = find_kind(v2.self.items, "stick")',
    'f2 = find_kind(v2.self.items, "fiber")',
    'h2 = h1.recipe.craft([{"item": s2, "qty": 1}, {"item": f2, "qty": 1}])',
    'b3 = h2.reap(find_bush(self.sense(), 0, -2))',
    "return b3",
  ].join("\n");

  const rt = runUntil(cfg, (id) => ({ source: id === "A" ? progA : "self.wait()" }), 18, { compile });
  assert.equal(calls, 1);
  assert.equal(rt.state.stats.craftsCompleted, 2);
  assert.equal(rt.state.stats.recipesRegistered, 1);
  assert.equal(rt.state.stats.recipesReused, 1);
  assert.ok(rt.state.events.some((e) => e.actor === "A" && e.kind === "refused" && e.reason === "exhausted"));
  assert.equal(rt.returns.get("A").ok, true);
  assert.equal(rt.returns.get("A").uses, 1);
});

test("4c. Scavenging a dropped hook after maker starvation works without exposing recipeRef", () => {
  const cfg = fx.candidateCrossConfig({ bodyOverrides: { A: { S: 25 } } });
  const progA = fx.craftHookOncePy();
  const progB = [
    fx.PY_HELPERS,
    // Position adjacent to A (4,2) while A crafts (tick 5) and starves (S=25, h=4 -> tick 6).
    'self.move("north")',
    'self.move("north")',
    'self.move("east")',
    "while True:",
    "    v = self.sense()",
    "    if v.tick >= 6:",
    "        break",
    "    self.wait()",
    'self.take(find_kind(self.sense().nearby, "harvest_hook"))',
    'self.move("east")',
    "v2 = self.sense()",
    'hook = find_kind(v2.self.items, "harvest_hook")',
    'b = find_bush(v2, 0, -2)',
    "return hook.reap(b)",
  ].join("\n");

  const rt = runUntil(
    cfg,
    (id) => ({ source: id === "A" ? progA : id === "B" ? progB : "self.wait()" }),
    12,
    { compile: (req) => fx.mockAcceptHook(req, { duration: 3 }), once: true }
  );
  assert.equal(rt.state.bodies.get("A").alive, false);
  const dropped = rt.state.events.find((e) => e.actor === "A" && e.kind === "starved");
  assert.equal(dropped.dropped.length, 1);
  assert.equal(rt.returns.get("B").ok, true);
  assert.equal(rt.returns.get("B").uses, 1);
  const recipeRef = world.recipeRefFor(rt.state.recipes.keys().next().value);
  const bView = logos.projectView(world.observe(rt.state, "B"), rt.spawns.get("B"));
  hasNoRecipeLeak(bView, recipeRef);
});

test("4d. Label invariance across all 6 permutations of ['A','B','C'] for bare-hand and mixed cohorts", () => {
  const perms = permutations(["A", "B", "C"]);
  assert.equal(perms.length, 6);

  const bareFps = new Set();
  const mixedFps = new Set();
  for (const labels of perms) {
    const cfg = fx.candidateCrossConfig({ labels });
    const bareRt = runUntil(
      cfg,
      (id) => {
        if (id === labels[0]) return { source: fx.bareHandTwoBushLoopPy({ firstDir: "north", secondDir: "south" }) };
        if (id === labels[1]) return { source: fx.bareHandTwoBushLoopPy({ firstDir: "west", secondDir: "east" }) };
        return { source: fx.bareHandTwoBushLoopPy({ firstDir: "east", secondDir: "west" }) };
      },
      18
    );
    bareFps.add(world.fingerprint(bareRt.state, { labelInvariant: true }));

    const mixedRt = runUntil(
      cfg,
      (id) => {
        if (id === labels[0]) return { source: fx.hookCraftAndReapLoopPy({ dx1: 0, dz1: -2, dx2: 0, dz2: 2 }) };
        if (id === labels[1]) return { source: fx.bareHandTwoBushLoopPy({ firstDir: "west", secondDir: "east" }) };
        return { source: fx.bareHandTwoBushLoopPy({ firstDir: "east", secondDir: "west" }) };
      },
      18,
      { compile: (req) => fx.mockAcceptHook(req, { duration: 3 }) }
    );
    mixedFps.add(world.fingerprint(mixedRt.state, { labelInvariant: true }));
  }
  assert.equal(bareFps.size, 1);
  assert.equal(mixedFps.size, 1);
});

// =========================================================================
// Group 5: Persistent Dispatcher Timing Audit & Policy-Failure Witnesses
// =========================================================================

test("5a. Multi-action LOGOS through creature-dispatcher.cjs on candidate cross (halfLife=4): 3/3 alive, replay exact", () => {
  withTempDb((dbPath) => {
    const cfg = fx.candidateCrossConfig({ halfLife: 4 });
    dispatcher.initStore(dbPath, cfg);
    const db = dispatcher.openStore(dbPath);
    try {
      const aProg = fx.hookCraftAndReapLoopPy({ dx1: 0, dz1: -2, dx2: 0, dz2: 2 });
      const bProg = fx.bareHandTwoBushLoopPy({ firstDir: "west", secondDir: "east" });
      const cProg = fx.bareHandTwoBushLoopPy({ firstDir: "east", secondDir: "west" });

      for (const [actorId, source] of [["A", aProg], ["B", bProg], ["C", cProg]]) {
        const rec = dispatcher.dispatchWake(db, actorId, () => ({ source }));
        dispatcher.deliverWakeReply(db, rec, { verifyMockService: true });
      }

      // Tick 0->1 (take stick), 1->2 (take fiber), 2->3 (propose issued, compiling).
      dispatcher.tick(db);
      dispatcher.tick(db);
      dispatcher.tick(db);
      const compRec = dispatcher.dispatchCompiler(db, "A", (req) => fx.mockAcceptHook(req, { duration: 3 }));
      // Deliver reply at tick 3->4 boundary -> due = max(4, 2 + 3) = 5.
      dispatcher.deliverCompilerReply(db, compRec, { verifyMockService: true });
      while (dispatcher.inspectStore(db).runtime.state.tick < 15) {
        dispatcher.tick(db);
      }

      const { head, runtime } = dispatcher.inspectStore(db);
      assert.equal(runtime.state.tick, 15);
      assert.equal(runtime.state.stats.craftsCompleted, 1);
      assert.ok(world.inventoryOf(runtime.state, "A").find((it) => it.tool).tool.uses >= 2);
      assert.ok([...runtime.state.bodies.values()].every((b) => b.alive));
      assert.ok(mealTicks(runtime.state, "A").length >= 2);
      assert.ok(mealTicks(runtime.state, "B").length >= 1);
      assert.ok(mealTicks(runtime.state, "C").length >= 1);
      assert.equal(Object.keys(head.holds).length, 4); // 3 Wakes + 1 compiler proposal
      assertReplayExact(cfg, runtime.state);
    } finally {
      db.close();
    }
  });
});

test("5b. Dispatcher single-action RETURN-tick gap: minimal latency survives at halfLife=4; +2 compiler delay starves at halfLife=4 and survives at halfLife=6", () => {
  function runSingleActionWakeSequence(halfLife, extraCompilerDelay) {
    return withTempDb((dbPath) => {
      const cfg = fx.candidateCrossConfig({ halfLife });
      dispatcher.initStore(dbPath, cfg);
      const db = dispatcher.openStore(dbPath);
      try {
        function wakeAndSettle(source) {
          const rec = dispatcher.dispatchWake(db, "A", () => ({ source }));
          dispatcher.deliverWakeReply(db, rec, { verifyMockService: true });
          dispatcher.tick(db); // action settles
          dispatcher.tick(db); // RETURN flushes VM so next Wake is admitted
        }

        // Wake 1 (ticks 0->2): take stick
        wakeAndSettle([fx.PY_HELPERS, 'return self.take(find_kind(self.sense().nearby, "stick"))'].join("\n"));
        // Wake 2 (ticks 2->4): take fiber
        wakeAndSettle([fx.PY_HELPERS, 'return self.take(find_kind(self.sense().nearby, "fiber"))'].join("\n"));
        // Wake 3 (ticks 4->5): propose held stick + fiber issued at startedAt=4
        const proposeHeldPy = [
          fx.PY_HELPERS,
          "v = self.sense()",
          's = find_kind(v.self.items, "stick")',
          'f = find_kind(v.self.items, "fiber")',
          'return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "Bind fiber onto stick", "Reach berries two tiles away")',
        ].join("\n");
        const pRec = dispatcher.dispatchWake(db, "A", () => ({ source: proposeHeldPy }));
        dispatcher.deliverWakeReply(db, pRec, { verifyMockService: true });
        dispatcher.tick(db); // tick 4->5
        const cRec = dispatcher.dispatchCompiler(db, "A", (req) => fx.mockAcceptHook(req, { duration: 3 }));
        // extraCompilerDelay=0 delivers before tick 5->6 (admit=6, due=max(6,4+3)=7).
        // extraCompilerDelay=2 delivers before tick 8->9 (admit=9, due=max(9,4+3)=9).
        const deliverAtOpenTick = extraCompilerDelay === 0 ? 5 : 4 + 3 + extraCompilerDelay - 1;
        while (dispatcher.inspectStore(db).runtime.state.tick < deliverAtOpenTick) {
          dispatcher.tick(db);
        }
        dispatcher.deliverCompilerReply(db, cRec, { verifyMockService: true });
        const settleTick = Math.max(deliverAtOpenTick + 1, 4 + 3);
        while (dispatcher.inspectStore(db).runtime.state.tick < settleTick) {
          dispatcher.tick(db);
        }
        dispatcher.tick(db); // RETURN flushes Wake 3

        // Wake 4: reap bush-n
        const reapSrc = [
          fx.PY_HELPERS,
          "v = self.sense()",
          'h = find_kind(v.self.items, "harvest_hook")',
          'b = find_bush(v, 0, -2)',
          "return h.reap(b)",
        ].join("\n");
        wakeAndSettle(reapSrc);

        const mid = dispatcher.inspectStore(db).runtime.state;
        if (!mid.bodies.get("A").alive) {
          assertReplayExact(cfg, mid);
          return { alive: false, starved: starvedTick(mid, "A"), meals: mealTicks(mid, "A"), tick: mid.tick };
        }

        // Wake 5: eat berry
        const eatSrc = [
          fx.PY_HELPERS,
          'return self.eat(find_kind(self.sense().self.items, "berry"))',
        ].join("\n");
        wakeAndSettle(eatSrc);
        const end = dispatcher.inspectStore(db).runtime.state;
        assertReplayExact(cfg, end);
        return { alive: end.bodies.get("A").alive, starved: starvedTick(end, "A"), meals: mealTicks(end, "A"), tick: end.tick };
      } finally {
        db.close();
      }
    });
  }

  // Minimal latency (+0 past craftDuration=3, admit=6, due=7): RETURN gap alone does NOT kill at halfLife=4.
  const h4Min = runSingleActionWakeSequence(4, 0);
  assert.equal(h4Min.alive, true);
  assert.equal(h4Min.starved, null);
  assert.deepEqual(h4Min.meals, [10]); // opening tick 10, settled tick 11 (< tick-12 death)

  // RETURN gap + 2-tick compiler latency (admit=9, due=9): starves at halfLife=4 before eat runs.
  const h4Delayed = runSingleActionWakeSequence(4, 2);
  assert.equal(h4Delayed.alive, false);
  assert.equal(h4Delayed.starved, 12);
  assert.deepEqual(h4Delayed.meals, []);

  // Same RETURN gap + 2-tick compiler latency at halfLife=6: survives with 5 ticks margin.
  const h6Delayed = runSingleActionWakeSequence(6, 2);
  assert.equal(h6Delayed.alive, true);
  assert.equal(h6Delayed.starved, null);
  // eat issued at opening tick 12, settles at closing tick 13 (5 ticks before tick-18 death).
  assert.deepEqual(h6Delayed.meals, [12]);
  assert.ok(fx.satietyDeathTick(80, 6) - (h6Delayed.meals[0] + 1) >= 5);
});

test("5c. Hand-authored policy failure patterns on the feasible candidate cross are distinct from map impossibility", () => {
  const cfg = fx.candidateCrossConfig();

  // F1: Premature proposal with ground (unheld) items fails inaccessible over 2-tick cooldown; peers unaffected.
  const prematureProg = [
    fx.PY_HELPERS,
    "v = self.sense()",
    's = find_kind(v.nearby, "stick")',
    'f = find_kind(v.nearby, "fiber")',
    'return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "Bind ground items", "Make hook")',
  ].join("\n");
  let f1Calls = 0;
  const rF1 = runUntil(
    cfg,
    (id) => ({
      source:
        id === "A"
          ? prematureProg
          : id === "B"
          ? fx.bareHandTwoBushLoopPy({ firstDir: "west", secondDir: "east" })
          : fx.bareHandTwoBushLoopPy({ firstDir: "east", secondDir: "west" }),
    }),
    13,
    {
      once: true,
      compile: () => {
        f1Calls += 1;
        throw new Error("premature ground proposal must not call compiler");
      },
    }
  );
  assert.equal(f1Calls, 0);
  assert.equal(rF1.state.stats.craftsFailed, 1);
  assert.equal(rF1.returns.get("A").ok, false);
  assert.equal(rF1.returns.get("A").reason, "inaccessible");
  assert.equal(rF1.returns.get("A").tick, 2);
  assert.equal(rF1.state.bodies.get("B").alive, true);
  assert.equal(rF1.state.bodies.get("C").alive, true);

  // F2: Stubborn depleted-bush polling causes C to starve at tick 12 while bush-e still holds fruit.
  const cStubborn = [
    fx.PY_HELPERS,
    'self.move("west")',
    "while True:",
    '    self.take(find_bush(self.sense(), -1, 0))',
  ].join("\n");
  const rF2 = runUntil(
    cfg,
    (id) => ({
      source:
        id === "A"
          ? fx.bareHandTwoBushLoopPy({ firstDir: "south", secondDir: "north" })
          : id === "C"
          ? cStubborn
          : "self.wait()",
    }),
    13
  );
  assert.equal(rF2.state.bodies.get("C").alive, false);
  assert.equal(starvedTick(rF2.state, "C"), 12);
  assert.ok(rF2.state.bushes.get("bush-e").berries >= 1);
  assert.ok(rF2.state.events.filter((e) => e.actor === "C" && e.reason === "depleted").length >= 3);

  // F3: Compiler clarify/reject + graceful bare-hand fallback still survives.
  for (const status of ["clarify", "reject"]) {
    const fallbackProg = [
      fx.PY_HELPERS,
      'self.take(find_kind(self.sense().nearby, "stick"))',
      'self.take(find_kind(self.sense().nearby, "fiber"))',
      "v = self.sense()",
      's = find_kind(v.self.items, "stick")',
      'f = find_kind(v.self.items, "fiber")',
      'made = v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "Unclear bind", "Reach bush")',
      "if not made.ok:",
      '    self.move("north")',
      '    b = self.take(find_bush(self.sense(), 0, -1))',
      "    return self.eat(b)",
      "return made",
    ].join("\n");
    const rF3 = runUntil(cfg, (id) => ({ source: id === "A" ? fallbackProg : "self.wait()" }), 14, {
      once: true,
      compile: () => fx.mockRefuse(status),
    });
    assert.equal(rF3.state.stats.craftsFailed, 1, status);
    assert.equal(rF3.state.recipes.size, 0, status);
    assert.equal(rF3.state.bodies.get("A").alive, true, status);
    assert.equal(mealTicks(rF3.state, "A").length, 1, status);
    assert.equal(rF3.returns.get("A").ok, true, status);
    assert.equal(rF3.returns.get("A").op, "eat", status);
  }
});
