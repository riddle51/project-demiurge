// Comprehensive offline acceptance suite for genesis/creature-world.cjs and genesis/creature-logos.cjs.
// Tests exclusively through the canonical Genesis entry points with scripted/mock/offline inputs only.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Compared against genesis/experiments/multicreature-continuous/replay.json (3b9780f)
//   and genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs (f63fd71).
// - Adapted scenarios from genesis/experiments/structural-gaps/hook/{test.cjs,atomic/test.cjs} (remote 1c76183)
//   and tests/test_{deferred_craft_integration,checkpoint_rule_roundtrip}.py (remote 355fdcbe).
// - Original offline acceptance suite; zero external inference, zero credentials, zero edits to frozen experiments.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");
const logosRunner = require("../experiments/logos-creature-boundary/runner.cjs");
const continuousReplay = require("../experiments/multicreature-continuous/replay.json");

const RIVER_MAP = [
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggbgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
];

const HOOK_PROCESS = "Tie the fiber into a loop at the working end of the stick.";
const HOOK_GOAL = "Make a harvest hook to try picking berries from two cells away.";

function acceptReply({
  id = "harvest_hook",
  inputs = [{ type: "fiber", qty: 1 }, { type: "stick", qty: 1 }],
  steps = ["bind"],
  duration = 3,
  output = { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
} = {}) {
  return JSON.stringify({
    status: "accept",
    artifact: { id, inputs, steps, duration, output },
  });
}

function exp4Cfg(labels = ["A", "B", "C"], seed = 42) {
  return {
    seed,
    map: RIVER_MAP,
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

function mfgFixture({
  proposeDuration = 2,
  craftDuration = 3,
  berries = 2,
  offset = 0,
  stickQty = 1,
  fiberQty = 1,
  extraItems = [],
  extraBushes = [],
  bodyOverrides = {},
  map = Array(6).fill("......"),
} = {}) {
  const bodies = [
    ["A", 2, 2],
    ["B", 4, 3],
    ["C", 2, 3],
  ].map(([id, x, z]) => ({
    id,
    x,
    z,
    E: 40,
    S: 80,
    ...(bodyOverrides[id] || {}),
  }));
  return {
    map,
    visibility: 4,
    contact: 1,
    halfLife: 4,
    berryNutrition: { e: 20, s: 45 },
    initialConflictOffset: offset,
    manufacturing: { enabled: true, proposeDuration, craftDuration },
    bodies,
    items: [
      { id: "twig", type: "stick", qty: stickQty, x: 2, z: 2 },
      { id: "cord", type: "fiber", qty: fiberQty, x: 2, z: 1 },
      ...extraItems,
    ],
    bushes: [{ id: "bramble", x: 4, z: 2, berries }, ...extraBushes],
  };
}

function peerActivity(id, view) {
  if (id === "B") {
    const bush = view.nearby.find((o) => o.kind === "bush");
    if (bush && bush.dist === 1 && bush.takeable) return { op: "acquire", target: bush.ref };
    const berry = view.self.items.find((it) => it.kind === "berry");
    if (berry) return { op: "consume", target: berry.ref };
    return { op: "wait" };
  }
  if (id === "C") {
    return view.tick % 2 === 0 ? { op: "move", dir: "west" } : { op: "wait" };
  }
  return { op: "wait" };
}

function peerLogosProgram(id) {
  if (id === "B") {
    return [
      "while True:",
      "    v = self.sense()",
      '    berry = None',
      '    for it in v.self.items:',
      '        if it.kind == "berry":',
      "            berry = it",
      "    if berry != None:",
      "        self.eat(berry)",
      "    else:",
      "        acted = False",
      "        for o in v.nearby:",
      '            if o.kind == "bush" and o.dist == 1 and o.takeable:',
      "                self.take(o)",
      "                acted = True",
      "                break",
      "        if not acted:",
      "            self.wait()",
    ].join("\n");
  }
  return 'self.move("west")\nself.wait()\nself.move("east")\nself.wait()';
}

function acquireOnlyProgram() {
  return [
    "def find(objs, kind):",
    "    for o in objs:",
    "        if o.kind == kind:",
    "            return o",
    "    return None",
    'self.take(find(self.sense().nearby, "stick"))',
    'self.take(find(self.sense().nearby, "fiber"))',
  ].join("\n");
}

function fullHookPyProgram({ stickQty = 1, fiberQty = 1, process = HOOK_PROCESS, goal = HOOK_GOAL } = {}) {
  return [
    "def find(objs, kind):",
    "    for o in objs:",
    "        if o.kind == kind:",
    "            return o",
    "    return None",
    'self.take(find(self.sense().nearby, "stick"))',
    'self.take(find(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    'stick = find(v.self.items, "stick")',
    'cord = find(v.self.items, "fiber")',
    `made = v.self.workshop.propose([{"item": stick, "qty": ${stickQty}}, {"item": cord, "qty": ${fiberQty}}], ${JSON.stringify(process)}, ${JSON.stringify(goal)})`,
    "if not made.ok:",
    "    return made",
    'bush = find(self.sense().nearby, "bush")',
    "first = made.reap(bush)",
    "if first.ok:",
    '    self.eat(find(self.sense().self.items, "berry"))',
    "else:",
    "    self.wait()",
    'hook = find(self.sense().self.items, "harvest_hook")',
    "second = hook.reap(bush)",
    "if second.ok:",
    '    self.eat(find(self.sense().self.items, "berry"))',
    "return second",
  ].join("\n");
}

function fullHookJsProgram({ stickQty = 1, fiberQty = 1, process = HOOK_PROCESS, goal = HOOK_GOAL } = {}) {
  return [
    "function find(objs, kind) {",
    "  for (const o of objs) {",
    "    if (o.kind === kind) { return o; }",
    "  }",
    "  return null;",
    "}",
    'self.take(find(self.sense().nearby, "stick"));',
    'self.take(find(self.sense().nearby, "fiber"));',
    "let v = self.sense();",
    'let stick = find(v.self.items, "stick");',
    'let cord = find(v.self.items, "fiber");',
    `let made = v.self.workshop.propose([{ item: stick, qty: ${stickQty} }, { item: cord, qty: ${fiberQty} }], ${JSON.stringify(process)}, ${JSON.stringify(goal)});`,
    "if (!made.ok) { return made; }",
    'let bush = find(self.sense().nearby, "bush");',
    "let first = made.reap(bush);",
    'if (first.ok) { self.eat(find(self.sense().self.items, "berry")); } else { self.wait(); }',
    'let hook = find(self.sense().self.items, "harvest_hook");',
    "let second = hook.reap(bush);",
    'if (second.ok) { self.eat(find(self.sense().self.items, "berry")); }',
    "return second;",
  ].join("\n");
}

function snapNonBerryLedger(state) {
  return {
    items: world.canonicalJson(
      [...state.items.entries()]
        .filter(([, it]) => it.type !== "berry")
        .sort((a, b) => a[0].localeCompare(b[0]))
    ),
    recipes: world.canonicalJson(
      [...state.recipes.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    ),
  };
}

function snapLedger(state) {
  return {
    items: world.canonicalJson(
      [...state.items.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    ),
    recipes: world.canonicalJson(
      [...state.recipes.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    ),
    nextWorldItemSeq: state.nextWorldItemSeq,
  };
}

function snapPeerState(state, ids = ["B", "C"]) {
  return ids.map((id) => {
    const b = state.bodies.get(id);
    return {
      id: b.id,
      x: b.x,
      z: b.z,
      alive: b.alive,
      E: Math.round(b.E * 1e6) / 1e6,
      S: Math.round(b.S * 1e6) / 1e6,
      items: world.inventoryOf(state, id).map((it) => ({ id: it.id, type: it.type, qty: it.qty })).sort((a, c) => a.id.localeCompare(c.id)),
      lastResult: b.lastResult,
    };
  });
}

// =========================================================================
// 1. Baseline & 3b9780f Replay Parity (default mode)
// =========================================================================

test("1a. Default mode reproduces 3b9780f multicreature-continuous replay.json exactly", () => {
  const cfg = {
    map: Array(7).fill("......."),
    visibility: 2,
    initialConflictOffset: 0,
    bodies: [
      [2, 2],
      [4, 2],
      [3, 3],
    ].map(([x, z], i) => ({ id: "ABC"[i], x, z, S: 80, E: 40 })),
    bushes: [
      [3, 2],
      [2, 3],
      [4, 3],
    ].map(([x, z], i) => ({ id: "plant" + i, x, z, berries: 1 })),
  };
  const w = world.createWorld(cfg);
  assert.equal(w.manufacturing.enabled, false);
  const replayWorld = continuousReplay.status.world;

  for (const round of replayWorld.rounds) {
    const policies = {};
    for (const s of round.settlements) {
      const id = s.actor;
      policies[id] = (simObs) => {
        const view = logos.projectView(simObs, cfg.bodies.find((b) => b.id === id));
        assert.equal(Object.hasOwn(view.self, "workshop"), false);
        assert.equal(Object.hasOwn(view.self, "recipes"), false);
        if (s.action === "move") return logos.translateIntent({ op: "move", dir: s.target });
        if (s.action === "wait") return logos.translateIntent({ op: "wait" });
        const table = w.refs.get(id).toLocal;
        const prefix = s.action === "take" ? "bush" : "item";
        const ref = table.get(`${prefix}:${s.target}`);
        assert.ok(ref, `missing local ref for ${prefix}:${s.target} at tick ${w.tick}`);
        return logos.translateIntent({ op: s.action === "take" ? "acquire" : "consume", target: ref });
      };
    }
    world.stepTick(w, policies);
    assert.equal(w.tick, round.world.tick);
    assert.deepEqual(
      [...w.bodies.values()].map(({ id, x, z, alive, E, S }) => ({ id, x, z, alive, E, S })),
      round.world.bodies
    );
    assert.deepEqual(
      [...w.bushes.values()].map(({ id, x, z, berries }) => ({ id, x, z, berries })),
      round.world.bushes
    );
  }
  while (w.tick < 13) world.stepTick(w, {});
  assert.deepEqual(
    [...w.bodies.values()].map(({ id, x, z, alive, E, S }) => ({ id, x, z, alive, E, S })),
    replayWorld.end.bodies
  );
  assert.deepEqual(
    [...w.bushes.values()].map(({ id, x, z, berries }) => ({ id, x, z, berries })),
    replayWorld.end.bushes
  );
  assert.deepEqual(world.replay(cfg, w.journal), w);
});

test("1b. Default mode matches Exp 4 fingerprints (1e39c8ce) and 6/6 ID permutations (c748e8b3)", () => {
  const py = logos.runAdapted(exp4Cfg(), () => ({ source: logosRunner.FORAGER_PY, lang: "py" }), {
    totalTicks: 20,
    maxTicksPerWake: 20,
    fuel: 512,
  });
  const js = logos.runAdapted(exp4Cfg(), () => ({ source: logosRunner.FORAGER_JS, lang: "js" }), {
    totalTicks: 20,
    maxTicksPerWake: 20,
    fuel: 512,
  });
  const single = logos.runAdapted(
    exp4Cfg(),
    (_id, view) => ({ source: logosRunner.singleStepExpression(view), lang: "py" }),
    { totalTicks: 20, maxTicksPerWake: 1, fuel: 512 }
  );
  assert.equal(py.fp, "1e39c8ce");
  assert.equal(js.fp, py.fp);
  assert.equal(single.fp, py.fp);
  assert.equal(py.replayMatch, true);
  assert.equal(js.replayMatch, true);
  assert.equal(single.replayMatch, true);

  const perms = [
    ["A", "B", "C"],
    ["A", "C", "B"],
    ["B", "A", "C"],
    ["B", "C", "A"],
    ["C", "A", "B"],
    ["C", "B", "A"],
  ];
  const fps = perms.map((labels) =>
    logos.runAdapted(exp4Cfg(labels), () => ({ source: logosRunner.FORAGER_PY, lang: "py" }), {
      totalTicks: 20,
      maxTicksPerWake: 20,
      fuel: 512,
    }).fpLabelInv
  );
  assert.deepEqual([...new Set(fps)], ["c748e8b3"]);
});

test("1c. Default mode rejects invoke with invalid_op, preserves grants and vis=0 opacity", () => {
  const translated = logos.translateIntent({ op: "invoke", carrier: "it-1", method: "reap", args: ["b-1"] });
  assert.deepEqual(translated, { op: "invoke" });
  const w = world.createWorld({
    map: ["ggggg", "ggggg", "ggggg"],
    visibility: 0,
    tactileSense: false,
    bodies: [
      { id: "A", x: 1, z: 1, S: 90, E: 50, grants: { harvest: false } },
      { id: "B", x: 3, z: 2, S: 90, E: 50 },
    ],
    bushes: [{ id: "b1", x: 2, z: 1, berries: 1 }],
  });
  world.stepTick(w, {
    A: () => translated,
    B: () => ({ op: "move", dir: "west" }),
  });
  assert.equal(w.bodies.get("A").lastResult.reason, "invalid_op");
  assert.equal(w.bodies.get("B").lastResult.ok, true);

  const wAuth = world.createWorld({
    map: ["ggggg", "ggggg", "ggggg"],
    visibility: 0,
    bodies: [{ id: "A", x: 1, z: 1, S: 90, E: 50, grants: { harvest: false } }],
    bushes: [{ id: "b1", x: 2, z: 1, berries: 1 }],
  });
  world.stepTick(wAuth, { A: () => ({ op: "harvest", dir: "east" }) });
  assert.equal(wAuth.bodies.get("A").lastResult.reason, "unauthorized");
  assert.equal(wAuth.bodies.get("A").E, 50);

  const wRace = world.createWorld({
    map: RIVER_MAP,
    visibility: 0,
    bodies: [
      { id: "A", x: 1, z: 3, S: 90, E: 50 },
      { id: "B", x: 3, z: 3, S: 90, E: 50 },
    ],
  });
  world.stepTick(wRace, {
    A: () => ({ op: "move", dir: "east" }),
    B: () => ({ op: "move", dir: "west" }),
  });
  assert.equal(wRace.bodies.get("A").lastResult.ok, true);
  assert.equal(wRace.bodies.get("B").lastResult.reason, "blocked");
});

// =========================================================================
// 2. Paired Same-Duration Controls & Per-Tick Eligibility
// =========================================================================

test("2a. All early-failed propose modes match paired 2-tick controls with zero material/output/recipe change", () => {
  const cases = [
    { name: "missing_stick", expectedReason: "missing_materials", compilerCalls: 0, buildArgs: (_s, f) => [[{ item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "empty_inputs", expectedReason: "invalid_material_inputs", compilerCalls: 0, buildArgs: () => [[], HOOK_PROCESS, HOOK_GOAL] },
    { name: "excess_qty", expectedReason: "invalid_material_inputs", compilerCalls: 0, buildArgs: (s, f) => [[{ item: s, qty: 2 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "zero_qty", expectedReason: "invalid_material_inputs", compilerCalls: 0, buildArgs: (s, f) => [[{ item: s, qty: 0 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "negative_qty", expectedReason: "invalid_material_inputs", compilerCalls: 0, buildArgs: (s, f) => [[{ item: s, qty: -1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "duplicate_ref", expectedReason: "duplicate_input", compilerCalls: 0, buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: s, qty: 1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "unheld_rival_item", expectedReason: "inaccessible", compilerCalls: 0, rivalItem: true, buildArgs: (s, _f, rivalRef) => [[{ item: s, qty: 1 }, { item: rivalRef, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "empty_declaration", expectedReason: "invalid_declaration", compilerCalls: 0, buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: f, qty: 1 }], "   ", HOOK_GOAL] },
    { name: "unauthorized", expectedReason: "unauthorized", compilerCalls: 0, noMake: true, buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "provider_rejected", expectedReason: "provider_rejected", compilerCalls: 1, reply: '{"status":"reject"}', buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "clarify", expectedReason: "clarify", compilerCalls: 1, reply: '{"status":"clarify"}', buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "malformed_json", expectedReason: "invalid_reply", compilerCalls: 1, reply: "{not json", buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "duplicate_key_json", expectedReason: "invalid_reply", compilerCalls: 1, reply: '{"status":"clarify","status":"reject"}', buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "illegal_method", expectedReason: "illegal_method", compilerCalls: 1, reply: acceptReply({ steps: ["teleport"] }), buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "illegal_function", expectedReason: "illegal_function", compilerCalls: 1, reply: acceptReply({ output: { type: "harvest_hook", method: "teleport", target: "bush", reach: 2 } }), buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
    { name: "compiler_material_mismatch", expectedReason: "invalid_material_inputs", compilerCalls: 1, reply: acceptReply({ inputs: [{ type: "fiber", qty: 2 }, { type: "stick", qty: 1 }] }), buildArgs: (s, f) => [[{ item: s, qty: 1 }, { item: f, qty: 1 }], HOOK_PROCESS, HOOK_GOAL] },
  ];

  for (const c of cases) {
    const cfg = mfgFixture({
      proposeDuration: 2,
      craftDuration: 3,
      extraItems: c.rivalItem ? [{ id: "rival-cord", type: "fiber", qty: 1, x: 3, z: 2 }] : [],
      bodyOverrides: c.noMake ? { A: { grants: { make: false } } } : {},
    });

    // Run prefix: A acquires twig and cord on ticks 0-1 while B and C act normally.
    const buildPrefix = () => {
      const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
      const acq = acquireOnlyProgram();
      for (let t = 0; t < 2; t++) {
        logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : peerLogosProgram(id), lang: "py" }));
      }
      return rt;
    };

    const failRt = buildPrefix();
    const ctrlRt = buildPrefix();
    const beforeNonBerry = snapNonBerryLedger(failRt.state);
    let calls = 0;
    const compile = () => {
      calls += 1;
      return c.reply ?? acceptReply();
    };

    // Tick 2: A proposes failing craft; control A waits. B and C act identically.
    const policiesFail = {
      A: (obs) => {
        const s = obs.inventory.find((i) => i.type === "stick")?.ref;
        const f = obs.inventory.find((i) => i.type === "fiber")?.ref;
        const r = obs.items.find((i) => i.type === "fiber")?.ref;
        return logos.translateIntent(
          { op: "invoke", carrier: "self:workshop", method: "propose", args: c.buildArgs(s, f, r) },
          { manufacturing: true }
        );
      },
      B: (obs) => logos.translateIntent(peerActivity("B", logos.projectView(obs, cfg.bodies[1])), { manufacturing: true }),
      C: (obs) => logos.translateIntent(peerActivity("C", logos.projectView(obs, cfg.bodies[2])), { manufacturing: true }),
    };
    const policiesCtrl = {
      A: () => ({ op: "wait" }),
      B: (obs) => logos.translateIntent(peerActivity("B", logos.projectView(obs, cfg.bodies[1])), { manufacturing: true }),
      C: (obs) => logos.translateIntent(peerActivity("C", logos.projectView(obs, cfg.bodies[2])), { manufacturing: true }),
    };

    world.stepTick(failRt.state, policiesFail, { compile });
    world.stepTick(ctrlRt.state, policiesCtrl);

    assert.equal(failRt.state.tick, 3, c.name);
    assert.equal(calls, c.compilerCalls, `${c.name} compiler calls`);
    assert.equal(world.isReady(failRt.state, "A"), false, `${c.name} must be busy at tick 3`);
    assert.deepEqual(snapNonBerryLedger(failRt.state), beforeNonBerry, `${c.name} non-berry ledger unchanged at tick 3`);
    assert.deepEqual(snapLedger(failRt.state), snapLedger(ctrlRt.state), `${c.name} full ledger matches control at tick 3`);
    assert.deepEqual(snapPeerState(failRt.state), snapPeerState(ctrlRt.state), `${c.name} peer isolation at tick 3`);

    // Tick 3: A tries to sneak an extra action while busy -> rejected as not_ready, job preserved.
    world.stepTick(
      failRt.state,
      {
        A: () => ({ op: "move", dir: "east" }),
        B: (obs) => logos.translateIntent(peerActivity("B", logos.projectView(obs, cfg.bodies[1])), { manufacturing: true }),
        C: (obs) => logos.translateIntent(peerActivity("C", logos.projectView(obs, cfg.bodies[2])), { manufacturing: true }),
      },
      { compile }
    );
    world.stepTick(ctrlRt.state, policiesCtrl);

    assert.equal(failRt.state.tick, 4, c.name);
    assert.equal(world.isReady(failRt.state, "A"), true, `${c.name} ready again at tick 4`);
    assert.equal(failRt.state.bodies.get("A").lastResult.ok, false, c.name);
    assert.equal(failRt.state.bodies.get("A").lastResult.reason, c.expectedReason, c.name);
    assert.equal(
      failRt.state.events.some((e) => e.actor === "A" && e.kind === "refused" && e.reason === "not_ready"),
      true,
      `${c.name} not_ready refusal recorded`
    );
    assert.deepEqual(snapNonBerryLedger(failRt.state), beforeNonBerry, `${c.name} non-berry ledger unchanged at tick 4`);
    assert.deepEqual(snapLedger(failRt.state), snapLedger(ctrlRt.state), `${c.name} full ledger matches control at tick 4`);
    assert.deepEqual(snapPeerState(failRt.state), snapPeerState(ctrlRt.state), `${c.name} peer isolation at tick 4`);
    assert.equal(failRt.state.bodies.get("A").x, 2, `${c.name} sneak move blocked`);
    assert.deepEqual(world.replay(cfg, failRt.state.journal, { compile }), failRt.state, `${c.name} replay`);
  }
});

test("2b. Early-failed craft consumes normal craftDuration (3 ticks) with zero compiler calls or ledger change", () => {
  const cfg = mfgFixture({ craftDuration: 3 });
  const buildAndRegister = () => {
    const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
    const acq = acquireOnlyProgram();
    for (let t = 0; t < 2; t++) {
      logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : "self.wait()", lang: "py" }));
    }
    world.stepTick(
      rt.state,
      {
        A: (obs) => ({
          op: "invoke",
          carrier: "self:workshop",
          method: "propose",
          args: [
            [
              { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
              { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
            ],
            HOOK_PROCESS,
            HOOK_GOAL,
          ],
        }),
      },
      { compile: () => acceptReply() }
    );
    world.stepTick(rt.state, {});
    world.stepTick(rt.state, {});
    assert.equal(rt.state.recipes.size, 1);
    assert.equal(Object.hasOwn(world.observe(rt.state, "A"), "recipes"), false);
    assert.match(rt.state.bodies.get("A").lastResult.recipeRef, /^rcp-[0-9a-f]{16}$/);
    return rt;
  };

  for (const mode of ["unknown_recipe", "wrong_materials"]) {
    const rt = buildAndRegister();
    const ctrl = buildAndRegister();
    const acquiredRecipeRef = rt.state.bodies.get("A").lastResult.recipeRef;
    const beforeNonBerry = snapNonBerryLedger(rt.state);
    let calls = 0;
    const compile = () => {
      calls += 1;
      return acceptReply();
    };
    const startTick = rt.state.tick;

    world.stepTick(
      rt.state,
      {
        A: (obs) => ({
          op: "invoke",
          carrier: mode === "unknown_recipe" ? "rcp-999" : acquiredRecipeRef,
          method: "craft",
          args: [[{ item: obs.items[0]?.ref || "it-missing", qty: 1 }]],
        }),
        B: (obs) => logos.translateIntent(peerActivity("B", logos.projectView(obs, cfg.bodies[1])), { manufacturing: true }),
      },
      { compile }
    );
    world.stepTick(ctrl.state, {
      A: () => ({ op: "wait" }),
      B: (obs) => logos.translateIntent(peerActivity("B", logos.projectView(obs, cfg.bodies[1])), { manufacturing: true }),
    });

    assert.equal(calls, 0, mode);
    assert.equal(world.isReady(rt.state, "A"), false, mode);
    assert.deepEqual(snapNonBerryLedger(rt.state), beforeNonBerry, mode);
    assert.deepEqual(snapLedger(rt.state), snapLedger(ctrl.state), `${mode} full ledger matches control`);

    // Tick +2: still busy
    world.stepTick(rt.state, { A: () => ({ op: "wait" }) }, { compile });
    world.stepTick(ctrl.state, { A: () => ({ op: "wait" }) });
    assert.equal(world.isReady(rt.state, "A"), false, `${mode} still busy at +2`);
    assert.deepEqual(snapNonBerryLedger(rt.state), beforeNonBerry, mode);
    assert.deepEqual(snapLedger(rt.state), snapLedger(ctrl.state), `${mode} full ledger matches control at +2`);

    // Tick +3: ready with clean failure reason
    world.stepTick(rt.state, { A: () => ({ op: "wait" }) }, { compile });
    world.stepTick(ctrl.state, { A: () => ({ op: "wait" }) });
    assert.equal(rt.state.tick, startTick + 3, mode);
    assert.equal(world.isReady(rt.state, "A"), true, `${mode} ready at +3`);
    assert.equal(rt.state.bodies.get("A").lastResult.ok, false, mode);
    assert.equal(
      rt.state.bodies.get("A").lastResult.reason,
      mode === "unknown_recipe" ? "recipe_unavailable" : "missing_materials",
      mode
    );
    assert.deepEqual(snapNonBerryLedger(rt.state), beforeNonBerry, mode);
    assert.deepEqual(snapLedger(rt.state), snapLedger(ctrl.state), `${mode} full ledger matches control at +3`);
    assert.deepEqual(snapPeerState(rt.state, ["B"]), snapPeerState(ctrl.state, ["B"]), mode);
  }
});

test("2c. Admissible-at-start craft defers deduction, output, and recipe strictly until due tick", () => {
  const cfg = mfgFixture({ craftDuration: 3 });
  const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
  const acq = acquireOnlyProgram();
  for (let t = 0; t < 2; t++) {
    logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : "self.wait()", lang: "py" }));
  }
  const before = snapLedger(rt.state);
  const compile = () => acceptReply({ duration: 3 });

  // Start at tick 2 -> due at tick 5
  world.stepTick(
    rt.state,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
    },
    { compile }
  );
  assert.equal(rt.state.tick, 3);
  assert.equal(world.isReady(rt.state, "A"), false);
  assert.deepEqual(snapLedger(rt.state), before);

  // Tick 3 -> 4: still busy, not_ready refusal, zero material/recipe/output mutation
  world.stepTick(rt.state, { A: () => ({ op: "move", dir: "east" }) }, { compile });
  assert.equal(rt.state.tick, 4);
  assert.equal(world.isReady(rt.state, "A"), false);
  assert.deepEqual(snapLedger(rt.state), before);
  assert.equal(rt.state.events.some((e) => e.kind === "refused" && e.reason === "not_ready"), true);

  // Tick 4 -> 5: settles atomically once
  world.stepTick(rt.state, {}, { compile });
  assert.equal(rt.state.tick, 5);
  assert.equal(world.isReady(rt.state, "A"), true);
  assert.equal(rt.state.bodies.get("A").lastResult.ok, true);
  assert.equal(rt.state.recipes.size, 1);
  assert.equal(rt.state.items.get("twig").loc.kind, "crafted_into");
  assert.equal(rt.state.items.get("cord").loc.kind, "crafted_into");
  assert.equal(world.inventoryOf(rt.state, "A").length, 1);
  assert.equal(world.inventoryOf(rt.state, "A")[0].type, "harvest_hook");
});

// =========================================================================
// 3. Exact Materials / Quantities & Conservation
// =========================================================================

test("3a. Single-unit stick + fiber binds into harvest_hook; death drops only the single tool", () => {
  const cfg = mfgFixture({ craftDuration: 3 });
  const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
  const prog = fullHookPyProgram();
  const compile = () => acceptReply();
  for (let t = 0; t < 5; t++) {
    logos.stepRuntime(rt, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });
  }
  const hook = world.inventoryOf(rt.state, "A").find((it) => it.type === "harvest_hook");
  assert.ok(hook);
  assert.deepEqual(rt.state.items.get("twig").loc, { kind: "crafted_into", id: hook.id, tick: 5 });
  assert.deepEqual(rt.state.items.get("cord").loc, { kind: "crafted_into", id: hook.id, tick: 5 });

  // Induce starvation death on next tick -> only harvest_hook drops, never free stick/fiber
  world.stepTick(rt.state, {}, { interventions: [{ kind: "set_satiety", actor: "A", S: 5 }] });
  assert.equal(rt.state.bodies.get("A").alive, false);
  const ground = [...rt.state.items.values()].filter((it) => it.loc.kind === "ground");
  assert.deepEqual(ground.map((it) => it.id), [hook.id]);
  assert.equal(rt.state.items.get("twig").loc.kind, "crafted_into");
  assert.equal(rt.state.items.get("cord").loc.kind, "crafted_into");
  assert.equal(world.verifyInvariants(rt.state), true);
});

test("3b. Multi-unit exact quantities leave exact remainder (stick 3->2, fiber 2->crafted_into)", () => {
  const cfg = mfgFixture({ stickQty: 3, fiberQty: 2, craftDuration: 3 });
  const compile = (req) => {
    assert.deepEqual(req.inputs, [{ type: "fiber", qty: 2 }, { type: "stick", qty: 1 }]);
    return acceptReply({ inputs: [{ type: "fiber", qty: 2 }, { type: "stick", qty: 1 }] });
  };
  const res = logos.runCreatureLogos(
    cfg,
    (id) => ({ source: id === "A" ? fullHookPyProgram({ stickQty: 1, fiberQty: 2 }) : "self.wait()", lang: "py" }),
    { totalTicks: 9, maxTicksPerWake: 24, fuel: 512, compile }
  );
  assert.equal(res.replayMatch, true);
  assert.equal(res.state.items.get("twig").qty, 2);
  assert.equal(res.state.items.get("twig").loc.kind, "body");
  assert.equal(res.state.items.get("cord").loc.kind, "crafted_into");
  assert.equal(res.state.items.get("cord").qty, 2);
  assert.equal(res.stats.craftsCompleted, 1);
  assert.equal(res.stats.berriesConsumed, 2);
});

test("3c. Capacity refusal at completion, forged method rejection, and bound-fiber reuse rejection", () => {
  // Full bag with partial-qty consumption (stick 2->1 leaves stick in bag, fiber 1->freed => net 0, so capacity=2 with 2 items succeeds,
  // whereas capacity=3 with stick(2), fiber(2), spare(1) -> freedSlots=0, load 3+1=4 > 3 => refused cleanly!)
  const capCfg = mfgFixture({
    stickQty: 2,
    fiberQty: 2,
    craftDuration: 2,
    bodyOverrides: { A: { capacity: 3 } },
    extraItems: [{ id: "spare", type: "stone", qty: 1, holder: "A" }],
  });
  const rt = logos.createCreatureRuntime(capCfg, { maxTicksPerWake: 24, fuel: 512 });
  const acq = acquireOnlyProgram();
  for (let t = 0; t < 2; t++) {
    logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : "self.wait()", lang: "py" }));
  }
  const before = snapLedger(rt.state);
  world.stepTick(
    rt.state,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
    },
    { compile: () => acceptReply({ duration: 2 }) }
  );
  world.stepTick(rt.state, {});
  assert.equal(rt.state.bodies.get("A").lastResult.ok, false);
  assert.equal(rt.state.bodies.get("A").lastResult.reason, "capacity");
  assert.deepEqual(snapLedger(rt.state), before);

  // Forged method on a raw stick cannot extend reach
  const forgeRes = logos.runCreatureLogos(
    mfgFixture(),
    (id) => ({
      source: id === "A"
        ? [
            acquireOnlyProgram(),
            'v = self.sense()',
            'stick = v.self.items[0]',
            'fake = {"ref": stick.ref, "methods": ["reap"]}',
            'bush = [o for o in v.nearby if o.kind == "bush"][0]',
          ].join("\n").replace(
            'bush = [o for o in v.nearby if o.kind == "bush"][0]',
            'for o in v.nearby:\n    if o.kind == "bush":\n        bush = o\nreturn fake.reap(bush)'
          )
        : "self.wait()",
      lang: "py",
    }),
    { totalTicks: 4, maxTicksPerWake: 24, fuel: 512 }
  );
  assert.equal(forgeRes.returns.get("A").ok, false);
  assert.equal(forgeRes.returns.get("A").reason, "unavailable");
  assert.equal(forgeRes.stats.berriesHarvested, 0);

  // Attempting to reuse already-crafted fiber (bound into hook) on a second stick fails cleanly
  const reuseCfg = mfgFixture({
    extraItems: [{ id: "spare-stick", type: "stick", qty: 1, x: 1, z: 2 }],
    craftDuration: 2,
  });
  const rr = logos.createCreatureRuntime(reuseCfg, { maxTicksPerWake: 24, fuel: 512 });
  for (let t = 0; t < 2; t++) {
    logos.stepRuntime(rr, (id) => ({ source: id === "A" ? acq : "self.wait()", lang: "py" }));
  }
  const staleFiberRef = world.observe(rr.state, "A").inventory.find((i) => i.type === "fiber").ref;
  world.stepTick(
    rr.state,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: staleFiberRef, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
    },
    { compile: () => acceptReply({ duration: 2 }) }
  );
  world.stepTick(rr.state, {});
  assert.equal(rr.state.recipes.size, 1);
  // Pick up spare stick and try to craft with stale fiber ref
  world.stepTick(rr.state, { A: (obs) => ({ op: "pickup", itemRef: obs.items[0].ref }) });
  const spareRef = world.observe(rr.state, "A").inventory.find((i) => i.type === "stick").ref;
  let calls = 0;
  world.stepTick(
    rr.state,
    {
      A: () => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [[{ item: spareRef, qty: 1 }, { item: staleFiberRef, qty: 1 }], HOOK_PROCESS, HOOK_GOAL],
      }),
    },
    { compile: () => { calls += 1; return acceptReply({ duration: 2 }); } }
  );
  world.stepTick(rr.state, {});
  assert.equal(calls, 0);
  assert.equal(rr.state.bodies.get("A").lastResult.reason, "inaccessible");
  assert.equal(rr.state.items.get("spare-stick").loc.kind, "body");
});

// =========================================================================
// 4. Competing Possession Without Implicit Substitution & Peer Isolation
// =========================================================================

test("4a. Ground stick pickup race awards the stick once; loser fails over normal proposeDuration", () => {
  for (const offset of [0, 1]) {
    const cfg = mfgFixture({ offset, proposeDuration: 2 });
    const w = world.createWorld(cfg);
    world.stepTick(w, {
      A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "stick").ref }),
      C: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "stick").ref }),
    });
    const winner = offset ? "C" : "A";
    const loser = offset ? "A" : "C";
    assert.deepEqual(w.items.get("twig").loc, { kind: "body", id: winner });
    assert.equal(w.bodies.get(loser).lastResult.reason, "unavailable");
    assert.equal(w.stats.pickupConflicts, 1);

    // Loser tries proposing with its seen (now held-by-winner) stick ref -> fails over normal 2 ticks, winner untouched
    const staleStickRef = w.refs.get(loser).toLocal.get("item:twig");
    world.stepTick(w, {
      [loser]: () => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [[{ item: staleStickRef, qty: 1 }], HOOK_PROCESS, HOOK_GOAL],
      }),
    });
    assert.equal(world.isReady(w, loser), false);
    world.stepTick(w, {});
    assert.equal(world.isReady(w, loser), true);
    assert.equal(w.bodies.get(loser).lastResult.reason, "inaccessible");
    assert.deepEqual(w.items.get("twig").loc, { kind: "body", id: winner });
    assert.equal(w.recipes.size, 0);
  }
});

test("4b. Mid-craft transfer + replacement fiber interrupts with zero implicit substitution", () => {
  const cfg = mfgFixture({ craftDuration: 3 });
  const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
  const acq = acquireOnlyProgram();
  for (let t = 0; t < 2; t++) {
    logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : "self.wait()", lang: "py" }));
  }
  const compile = () => acceptReply({ duration: 3 });
  world.stepTick(
    rt.state,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
    },
    { compile }
  );
  // Exogenous transfer of pinned cord to B PLUS fresh replacement cord-2 given to A!
  world.stepTick(rt.state, {}, {
    interventions: [
      { kind: "transfer_item", itemId: "cord", toBody: "B" },
      { kind: "add_item", id: "cord-2", type: "fiber", qty: 1, holder: "A" },
    ],
  });
  world.stepTick(rt.state, {});

  assert.equal(rt.state.bodies.get("A").lastResult.ok, false);
  assert.equal(rt.state.bodies.get("A").lastResult.reason, "inaccessible");
  assert.equal(rt.state.recipes.size, 0);
  assert.deepEqual(rt.state.items.get("twig").loc, { kind: "body", id: "A" });
  assert.deepEqual(rt.state.items.get("cord-2").loc, { kind: "body", id: "A" });
  assert.deepEqual(rt.state.items.get("cord").loc, { kind: "body", id: "B" });
  assert.equal(rt.state.events.some((e) => e.kind === "craft_interrupted" && e.reason === "inaccessible" && e.released.length === 0), true);
  assert.deepEqual(world.replay(cfg, rt.state.journal, { compile }), rt.state);
});

test("4c. Mid-craft partial qty reduction + spare fiber interrupts without substitution", () => {
  const cfg = mfgFixture({ fiberQty: 2, craftDuration: 3 });
  const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
  const acq = acquireOnlyProgram();
  for (let t = 0; t < 2; t++) {
    logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : "self.wait()", lang: "py" }));
  }
  const compile = () => acceptReply({ inputs: [{ type: "fiber", qty: 2 }, { type: "stick", qty: 1 }], duration: 3 });
  world.stepTick(
    rt.state,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 2 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
    },
    { compile }
  );
  world.stepTick(rt.state, {}, {
    interventions: [
      { kind: "reduce_qty", itemId: "cord", amount: 1 },
      { kind: "add_item", id: "cord-spare", type: "fiber", qty: 1, holder: "A" },
    ],
  });
  world.stepTick(rt.state, {});

  assert.equal(rt.state.bodies.get("A").lastResult.reason, "invalid_material_inputs");
  assert.equal(rt.state.recipes.size, 0);
  assert.equal(rt.state.items.get("cord").qty, 1);
  assert.equal(rt.state.items.get("cord-spare").qty, 1);
  assert.deepEqual(rt.state.items.get("twig").loc, { kind: "body", id: "A" });
  assert.deepEqual(world.replay(cfg, rt.state.journal, { compile }), rt.state);
});

test("4d. Mid-craft late grant revocation and starvation drop originals once (released=[])", () => {
  for (const mode of ["revoke", "starve"]) {
    const cfg = mfgFixture({ craftDuration: 3 });
    const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
    const acq = acquireOnlyProgram();
    for (let t = 0; t < 2; t++) {
      logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : "self.wait()", lang: "py" }));
    }
    const compile = () => acceptReply({ duration: 3 });
    world.stepTick(
      rt.state,
      {
        A: (obs) => ({
          op: "invoke",
          carrier: "self:workshop",
          method: "propose",
          args: [
            [
              { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
              { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
            ],
            HOOK_PROCESS,
            HOOK_GOAL,
          ],
        }),
      },
      { compile }
    );
    if (mode === "revoke") {
      world.stepTick(rt.state, {}, { interventions: [{ kind: "revoke_grant", actor: "A", grant: "make" }] });
      world.stepTick(rt.state, {});
      assert.equal(rt.state.bodies.get("A").lastResult.reason, "unauthorized");
      assert.deepEqual(rt.state.items.get("twig").loc, { kind: "body", id: "A" });
      assert.deepEqual(rt.state.items.get("cord").loc, { kind: "body", id: "A" });
    } else {
      world.stepTick(rt.state, {}, { interventions: [{ kind: "set_satiety", actor: "A", S: 5 }] });
      assert.equal(rt.state.bodies.get("A").alive, false);
      assert.deepEqual(rt.state.items.get("twig").loc, { kind: "ground", x: 2, z: 2 });
      assert.deepEqual(rt.state.items.get("cord").loc, { kind: "ground", x: 2, z: 2 });
      const intr = rt.state.events.find((e) => e.kind === "craft_interrupted");
      assert.equal(intr.reason, "starvation");
      assert.deepEqual(intr.released, []);
    }
    assert.equal(rt.state.recipes.size, 0);
    assert.deepEqual(world.replay(cfg, rt.state.journal, { compile }), rt.state);
  }
});

test("4e. Same-tick competing incompatible recipe candidates register once; loser keeps materials", () => {
  const cfg = mfgFixture({
    craftDuration: 2,
    extraItems: [
      { id: "b-twig", type: "stick", qty: 1, holder: "B" },
      { id: "b-cord", type: "fiber", qty: 1, holder: "B" },
    ],
  });
  const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
  const acq = acquireOnlyProgram();
  for (let t = 0; t < 2; t++) {
    logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : "self.wait()", lang: "py" }));
  }
  let n = 0;
  const compile = () => {
    n += 1;
    return acceptReply({
      duration: 2,
      output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: n === 1 ? 4 : 5 },
    });
  };
  world.stepTick(
    rt.state,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
      B: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
    },
    { compile }
  );
  world.stepTick(rt.state, {});

  assert.equal(rt.state.recipes.size, 1);
  assert.equal(rt.state.stats.craftsCompleted, 1);
  assert.equal(rt.state.stats.craftsInterrupted, 1);
  assert.equal(rt.state.bodies.get("A").lastResult.ok, true);
  assert.equal(rt.state.bodies.get("B").lastResult.ok, false);
  assert.equal(rt.state.bodies.get("B").lastResult.reason, "recipe_conflict");
  assert.deepEqual(rt.state.items.get("b-twig").loc, { kind: "body", id: "B" });
  assert.deepEqual(rt.state.items.get("b-cord").loc, { kind: "body", id: "B" });
  let blockedCalls = 0;
  const blocked = () => {
    blockedCalls += 1;
    throw new Error("replay must not call compiler");
  };
  assert.deepEqual(world.replay(cfg, rt.state.journal, { compile: blocked }), rt.state);
  assert.equal(blockedCalls, 0);
});

// =========================================================================
// 5. Manufacture, Actual Instance Use, Contest Loss & Recipe Reuse via LOGOS
// =========================================================================

test("5a. End-to-end Python LOGOS: acquire, propose, made.reap(bush) at dist 2, eat x2, replay exact", () => {
  const cfg = mfgFixture({ craftDuration: 3, berries: 2 });
  let calls = 0;
  const compile = () => {
    calls += 1;
    return acceptReply({ duration: 3 });
  };
  const res = logos.runCreatureLogos(
    cfg,
    (id) => ({ source: id === "A" ? fullHookPyProgram() : "self.wait()", lang: "py" }),
    { totalTicks: 10, maxTicksPerWake: 24, fuel: 512, compile }
  );
  // runCreatureLogos must invoke compile exactly once (replay must NOT re-invoke compile).
  assert.equal(calls, 1);
  assert.equal(res.replayMatch, true);
  assert.equal(res.stats.craftsCompleted, 1);
  assert.equal(res.stats.recipesRegistered, 1);
  assert.equal(res.stats.toolUses, 2);
  assert.equal(res.stats.berriesConsumed, 2);
  assert.equal(res.state.bushes.get("bramble").berries, 0);
  const hook = world.inventoryOf(res.state, "A").find((it) => it.type === "harvest_hook");
  assert.ok(hook);
  assert.equal(hook.tool.uses, 2);
  assert.equal(res.returns.get("A").ok, true);
  assert.equal(res.returns.get("A").op, "reap");
});

test("5b. JS-like LOGOS (parse_js.cjs) produces identical state fingerprint and return value as Python-like", () => {
  const cfg = mfgFixture({ craftDuration: 3, berries: 2 });
  const pyRes = logos.runCreatureLogos(
    cfg,
    (id) => ({ source: id === "A" ? fullHookPyProgram() : "self.wait()", lang: "py" }),
    { totalTicks: 9, maxTicksPerWake: 24, fuel: 512, compile: () => acceptReply({ duration: 3 }) }
  );
  const jsRes = logos.runCreatureLogos(
    cfg,
    (id) => ({ source: id === "A" ? fullHookJsProgram() : "self.wait();", lang: "js" }),
    { totalTicks: 9, maxTicksPerWake: 24, fuel: 512, compile: () => acceptReply({ duration: 3 }) }
  );
  assert.equal(jsRes.fp, pyRes.fp);
  assert.equal(jsRes.replayMatch, true);
  assert.deepEqual(jsRes.returns.get("A"), pyRes.returns.get("A"));
});

test("5c. Losing subsequent harvest contest does not invalidate hook instance, bindings, or recipe", () => {
  for (const offset of [0, 1]) {
    const cfg = mfgFixture({ craftDuration: 3, berries: 1, offset });
    const bProg = [
      "self.wait()",
      "self.wait()",
      "self.wait()",
      "self.wait()",
      "self.wait()",
      "for o in self.sense().nearby:",
      '    if o.kind == "bush":',
      "        return self.take(o)",
    ].join("\n");
    const res = logos.runCreatureLogos(
      cfg,
      (id) => ({
        source: id === "A" ? fullHookPyProgram() : id === "B" ? bProg : "self.wait()",
        lang: "py",
      }),
      { totalTicks: 7, maxTicksPerWake: 24, fuel: 512, compile: () => acceptReply({ duration: 3 }) }
    );
    assert.equal(res.replayMatch, true);
    const winner = offset ? "B" : "A";
    const loser = offset ? "A" : "B";
    const berry = [...res.state.items.values()].find((it) => it.type === "berry");
    assert.ok(berry);
    if (winner === "A") {
      assert.deepEqual(berry.loc, { kind: "consumed", by: "A", tick: 6 });
    } else {
      assert.deepEqual(berry.loc, { kind: "body", id: "B" });
    }
    const contestWin = res.state.events.find((e) => e.tick === 5 && e.kind === "harvested");
    const contestLoss = res.state.events.find((e) => e.tick === 5 && e.kind === "refused" && e.reason === "depleted");
    assert.ok(contestWin && contestLoss);
    assert.equal(contestWin.actor, winner);
    assert.equal(contestLoss.actor, loser);
    const hook = world.inventoryOf(res.state, "A").find((it) => it.type === "harvest_hook");
    assert.ok(hook);
    assert.equal(hook.tool.uses, 1 - offset);
    assert.deepEqual(res.state.items.get("twig").loc, { kind: "crafted_into", id: hook.id, tick: 5 });
    assert.deepEqual(res.state.items.get("cord").loc, { kind: "crafted_into", id: hook.id, tick: 5 });
    assert.equal(res.state.recipes.size, 1);
  }
});

test("5d. Reach/LOS/grant negative controls block hook reap cleanly", () => {
  const reachCases = [
    { name: "water_midpoint", alter: (c) => { c.map[2] = "...w.."; }, reason: "inaccessible" },
    { name: "occupied_midpoint", alter: (c) => { Object.assign(c.bodies[2], { x: 3, z: 2 }); }, reason: "inaccessible" },
    { name: "diagonal", alter: (c) => { Object.assign(c.bushes[0], { x: 3, z: 1 }); }, reason: "inaccessible" },
    { name: "distance_3", alter: (c) => { c.bushes[0].x = 5; }, reason: "inaccessible" },
    { name: "revoked_use", alter: (c) => { c.bodies[0].grants = { use: false }; }, reason: "unauthorized" },
    { name: "revoked_harvest", alter: (c) => { c.bodies[0].grants = { harvest: false }; }, reason: "unauthorized" },
  ];
  for (const rc of reachCases) {
    const cfg = mfgFixture({ craftDuration: 2, berries: 1 });
    rc.alter(cfg);
    const res = logos.runCreatureLogos(
      cfg,
      (id) => ({ source: id === "A" ? fullHookPyProgram() : "self.wait()", lang: "py" }),
      { totalTicks: 6, maxTicksPerWake: 24, fuel: 512, compile: () => acceptReply({ duration: 2 }) }
    );
    const hook = world.inventoryOf(res.state, "A").find((it) => it.type === "harvest_hook");
    assert.ok(hook, rc.name);
    assert.equal(hook.tool.uses, 0, rc.name);
    assert.equal(res.stats.berriesHarvested, 0, rc.name);
    const refused = res.state.events.find((e) => e.actor === "A" && e.kind === "refused" && e.op === "reap");
    assert.ok(refused, rc.name);
    assert.equal(refused.reason, rc.reason, rc.name);
  }
});

test("5e. Recipe reuse by same Creature and by sibling Creature: 0 extra compiler calls, independent uses", () => {
  const cfg = mfgFixture({
    craftDuration: 2,
    berries: 3,
    extraItems: [
      { id: "twig-2", type: "stick", qty: 1, holder: "A" },
      { id: "cord-2", type: "fiber", qty: 1, holder: "A" },
      { id: "twig-b", type: "stick", qty: 1, holder: "B" },
      { id: "cord-b", type: "fiber", qty: 1, holder: "B" },
    ],
  });
  let calls = 0;
  const compile = () => {
    calls += 1;
    return acceptReply({ duration: 2 });
  };
  const progA = [
    "def find(objs, kind):",
    "    for o in objs:",
    "        if o.kind == kind:",
    "            return o",
    "    return None",
    'self.take(find(self.sense().nearby, "stick"))',
    'self.take(find(self.sense().nearby, "fiber"))',
    "items = self.sense().self.items",
    's1 = None',
    'f1 = None',
    's2 = None',
    'f2 = None',
    "for it in items:",
    '    if it.kind == "stick":',
    "        if s1 == None:",
    "            s1 = it",
    "        else:",
    "            s2 = it",
    '    if it.kind == "fiber":',
    "        if f1 == None:",
    "            f1 = it",
    "        else:",
    "            f2 = it",
    `h1 = self.sense().self.workshop.propose([{"item": s1, "qty": 1}, {"item": f1, "qty": 1}], ${JSON.stringify(HOOK_PROCESS)}, ${JSON.stringify(HOOK_GOAL)})`,
    'h2 = h1.recipe.craft([{"item": s2, "qty": 1}, {"item": f2, "qty": 1}])',
    'bush = find(self.sense().nearby, "bush")',
    "return h2.reap(bush)",
  ].join("\n");

  // Fixture representing a genuinely acquired exact identifier supplied explicitly to B
  // (no global catalog, teaching, or per-Creature knowledge DB).
  const acquiredRef = world.recipeRefFor(
    world.signatureFor([{ type: "fiber", qty: 1 }, { type: "stick", qty: 1 }], ["bind"], "harvest_hook")
  );
  const progB = [
    "self.wait()",
    "self.wait()",
    "self.wait()",
    "self.wait()",
    "v = self.sense()",
    'sb = None',
    'fb = None',
    "for it in v.self.items:",
    '    if it.kind == "stick":',
    "        sb = it",
    '    if it.kind == "fiber":',
    "        fb = it",
    `hb = v.self.workshop.craft(${JSON.stringify(acquiredRef)}, [{"item": sb, "qty": 1}, {"item": fb, "qty": 1}])`,
    "for o in self.sense().nearby:",
    '    if o.kind == "bush":',
    "        return hb.reap(o)",
  ].join("\n");

  const res = logos.runCreatureLogos(
    cfg,
    (id) => ({ source: id === "A" ? progA : id === "B" ? progB : "self.wait()", lang: "py" }),
    { totalTicks: 10, maxTicksPerWake: 24, fuel: 512, compile }
  );

  // runCreatureLogos must invoke compile once total across manufacture, reuse, and replay.
  assert.equal(calls, 1);
  assert.equal(res.replayMatch, true);
  assert.equal(res.state.recipes.size, 1);
  assert.equal(res.stats.recipesRegistered, 1);
  assert.equal(res.stats.recipesReused, 2);
  assert.equal(res.stats.craftsCompleted, 3);
  const hooksA = world.inventoryOf(res.state, "A").filter((it) => it.type === "harvest_hook");
  const hooksB = world.inventoryOf(res.state, "B").filter((it) => it.type === "harvest_hook");
  assert.equal(hooksA.length, 2);
  assert.equal(hooksB.length, 1);
  assert.deepEqual(hooksA.map((h) => h.tool.uses).sort(), [0, 1]);
  assert.equal(hooksB[0].tool.uses, 1);
  assert.equal(res.returns.get("A").ok, true);
  assert.equal(res.returns.get("B").ok, true);
});

// =========================================================================
// 6. Interruption / Checkpoint Recovery Compared with Unchanged Execution
// =========================================================================

test("6a. Mid-craft runtime checkpoint round-trip matches unchanged execution (completion, use, reuse)", () => {
  const cfg = mfgFixture({ craftDuration: 3, berries: 2 });
  const prog = fullHookPyProgram();
  const compile = () => acceptReply({ duration: 3 });

  const uninterrupted = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
  const primary = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });

  // Run 3 ticks -> A is mid-craft (started at tick 2, due at tick 5)
  for (let t = 0; t < 3; t++) {
    logos.stepRuntime(uninterrupted, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });
    logos.stepRuntime(primary, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });
  }
  assert.equal(world.isReady(primary.state, "A"), false);
  assert.equal(primary.state.bodies.get("A").job.kind, "craft");
  assert.equal(primary.procs.get("A").status, "awaiting_settlement");

  const saved = logos.saveRuntimeCheckpoint(primary);
  const restored = logos.loadRuntimeCheckpoint(saved);

  for (let t = 3; t < 10; t++) {
    logos.stepRuntime(uninterrupted, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });
    logos.stepRuntime(restored, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });
    assert.equal(world.fingerprint(restored.state), world.fingerprint(uninterrupted.state), `tick ${t + 1}`);
    assert.deepEqual(restored.state.events, uninterrupted.state.events, `events at tick ${t + 1}`);
  }
  assert.deepEqual(
    JSON.parse(JSON.stringify(restored.returns.get("A"))),
    JSON.parse(JSON.stringify(uninterrupted.returns.get("A")))
  );
  assert.deepEqual(restored.state.stats, uninterrupted.state.stats);
  assert.equal(restored.state.recipes.size, 1);
  assert.equal(restored.state.stats.berriesConsumed, 2);
});

test("6b. Mid-craft checkpoint recovery matches unchanged execution under interruption and recipe conflict", () => {
  // Case 1: exogenous fiber transfer + replacement fiber
  const cfg = mfgFixture({ craftDuration: 3 });
  const prog = fullHookPyProgram();
  const compile = () => acceptReply({ duration: 3 });

  const rtA = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
  for (let t = 0; t < 3; t++) {
    logos.stepRuntime(rtA, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });
  }
  const rtB = logos.loadRuntimeCheckpoint(logos.saveRuntimeCheckpoint(rtA));
  const iv = [
    { kind: "transfer_item", itemId: "cord", toBody: "B" },
    { kind: "add_item", id: "cord-new", type: "fiber", qty: 1, holder: "A" },
  ];
  logos.stepRuntime(rtA, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile, interventions: iv });
  logos.stepRuntime(rtB, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile, interventions: iv });
  logos.stepRuntime(rtA, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });
  logos.stepRuntime(rtB, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });
  // One more tick lets the VM execute `if not made.ok: return made` after receipt delivery at tick 5.
  logos.stepRuntime(rtA, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });
  logos.stepRuntime(rtB, (id) => ({ source: id === "A" ? prog : "self.wait()", lang: "py" }), { compile });

  assert.equal(world.fingerprint(rtB.state), world.fingerprint(rtA.state));
  assert.deepEqual(rtB.state.events, rtA.state.events);
  assert.equal(rtB.state.recipes.size, 0);
  assert.equal(rtB.returns.get("A").reason, "inaccessible");

  // Case 2: same-tick competing recipe conflict
  const cCfg = mfgFixture({
    craftDuration: 2,
    extraItems: [
      { id: "b-twig", type: "stick", qty: 1, holder: "B" },
      { id: "b-cord", type: "fiber", qty: 1, holder: "B" },
    ],
  });
  let seq = 0;
  const conflictCompile = () => {
    seq += 1;
    return acceptReply({
      duration: 2,
      output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: seq === 1 ? 4 : 5 },
    });
  };
  const cA = logos.createCreatureRuntime(cCfg, { maxTicksPerWake: 24, fuel: 512 });
  for (let t = 0; t < 2; t++) {
    logos.stepRuntime(cA, (id) => ({ source: id === "A" ? acquireOnlyProgram() : "self.wait()", lang: "py" }));
  }
  world.stepTick(
    cA.state,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
      B: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
    },
    { compile: conflictCompile }
  );
  const cB = logos.loadRuntimeCheckpoint(logos.saveRuntimeCheckpoint(cA));
  world.stepTick(cA.state, {});
  world.stepTick(cB.state, {});
  assert.equal(world.fingerprint(cB.state), world.fingerprint(cA.state));
  assert.deepEqual(cB.state.events, cA.state.events);
  assert.equal(cB.state.stats.craftsInterrupted, 1);
});

test("6c. Checkpoint loader rejects tampered capabilities, reach, parts, and signature even with recomputed digest", () => {
  const cfg = mfgFixture({ craftDuration: 3 });
  const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
  for (let t = 0; t < 3; t++) {
    logos.stepRuntime(rt, (id) => ({ source: id === "A" ? fullHookPyProgram() : "self.wait()", lang: "py" }), {
      compile: () => acceptReply({ duration: 3 }),
    });
  }
  const baseJson = logos.saveRuntimeCheckpoint(rt);
  const resign = (mutator) => {
    const obj = JSON.parse(baseJson);
    mutator(obj.payload.worldCheckpoint.payload);
    obj.payload.worldCheckpoint.digest = world.sha256Hex(world.canonicalJson(obj.payload.worldCheckpoint.payload));
    obj.digest = world.sha256Hex(world.canonicalJson(obj.payload));
    return JSON.stringify(obj);
  };

  assert.throws(() => logos.loadRuntimeCheckpoint(resign((wp) => {
    const bodyA = wp.bodies.find(([id]) => id === "A")[1];
    bodyA.job.candidate.output.method = "teleport";
  })), /illegal_function/);

  assert.throws(() => logos.loadRuntimeCheckpoint(resign((wp) => {
    const bodyA = wp.bodies.find(([id]) => id === "A")[1];
    bodyA.job.candidate.output.reach = 5;
  })), /illegal_function/);

  assert.throws(() => logos.loadRuntimeCheckpoint(resign((wp) => {
    const bodyA = wp.bodies.find(([id]) => id === "A")[1];
    bodyA.job.parts.push({ ...bodyA.job.parts[0] });
  })), /Duplicate|invalid/i);

  assert.throws(() => logos.loadRuntimeCheckpoint(resign((wp) => {
    const bodyA = wp.bodies.find(([id]) => id === "A")[1];
    bodyA.job.candidate.signature = "forged-sig";
  })), /invalid_reply|signature/i);
});

// =========================================================================
// 7. Audit Repairs: Throwing Compiler Atomicity & Zero-Callback Replay
// =========================================================================

test("7a. Throwing compiler settles normal timed compiler_error with no leaks or partial advance", () => {
  for (const thrown of [new Error("simulated failure SECRET_ERR_TOKEN"), "SECRET_PAYLOAD_123"]) {
    const cfg = mfgFixture({ proposeDuration: 2, craftDuration: 3 });
    const buildPrefix = () => {
      const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
      const acq = acquireOnlyProgram();
      for (let t = 0; t < 2; t++) {
        logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : peerLogosProgram(id), lang: "py" }));
      }
      return rt;
    };

    const failRt = buildPrefix();
    const ctrlRt = buildPrefix();
    const beforeNonBerry = snapNonBerryLedger(failRt.state);
    let calls = 0;
    const throwingCompile = () => {
      calls += 1;
      throw thrown;
    };

    const proposeIntent = (obs) => ({
      op: "invoke",
      carrier: "self:workshop",
      method: "propose",
      args: [
        [
          { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
          { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
        ],
        HOOK_PROCESS,
        HOOK_GOAL,
      ],
    });
    const peerB = (obs) => logos.translateIntent(peerActivity("B", logos.projectView(obs, cfg.bodies[1])), { manufacturing: true });
    const peerC = (obs) => logos.translateIntent(peerActivity("C", logos.projectView(obs, cfg.bodies[2])), { manufacturing: true });

    world.stepTick(failRt.state, { A: proposeIntent, B: peerB, C: peerC }, { compile: throwingCompile });
    world.stepTick(ctrlRt.state, { A: () => ({ op: "wait" }), B: peerB, C: peerC });

    assert.equal(calls, 1);
    assert.equal(failRt.state.tick, 3);
    assert.equal(failRt.state.journal.length, 3);
    assert.equal(world.isReady(failRt.state, "A"), false);
    assert.equal(failRt.state.bodies.get("A").energyLedger.spent, 3);
    assert.deepEqual(snapNonBerryLedger(failRt.state), beforeNonBerry);
    assert.deepEqual(snapLedger(failRt.state), snapLedger(ctrlRt.state));
    assert.deepEqual(snapPeerState(failRt.state), snapPeerState(ctrlRt.state));

    // Tick 3 -> 4: sneak action refused as not_ready; B and C still match control.
    world.stepTick(failRt.state, { A: () => ({ op: "move", dir: "east" }), B: peerB, C: peerC }, { compile: throwingCompile });
    world.stepTick(ctrlRt.state, { A: () => ({ op: "wait" }), B: peerB, C: peerC });

    assert.equal(calls, 1);
    assert.equal(failRt.state.tick, 4);
    assert.equal(failRt.state.journal.length, 4);
    assert.equal(world.isReady(failRt.state, "A"), true);
    assert.equal(failRt.state.bodies.get("A").lastResult.ok, false);
    assert.equal(failRt.state.bodies.get("A").lastResult.reason, "compiler_error");
    assert.equal(failRt.state.bodies.get("A").x, 2);
    assert.deepEqual(failRt.state.journal[2].compilerDecisions, {
      A: { status: "refused", reason: "compiler_error" },
    });
    assert.deepEqual(snapNonBerryLedger(failRt.state), beforeNonBerry);
    assert.deepEqual(snapLedger(failRt.state), snapLedger(ctrlRt.state));
    assert.deepEqual(snapPeerState(failRt.state), snapPeerState(ctrlRt.state));

    const ckpt = world.saveCheckpoint(failRt.state);
    const leaked = JSON.stringify({
      journal: failRt.state.journal,
      events: failRt.state.events,
      lastResult: failRt.state.bodies.get("A").lastResult,
      ckpt,
    });
    assert.equal(leaked.includes("SECRET_ERR_TOKEN"), false);
    assert.equal(leaked.includes("SECRET_PAYLOAD_123"), false);

    let replayCalls = 0;
    const blocked = () => {
      replayCalls += 1;
      throw new Error("blocked");
    };
    assert.deepEqual(world.replay(cfg, failRt.state.journal, { compile: blocked }), failRt.state);
    assert.equal(replayCalls, 0);
  }

  // Full LOGOS path receives normalized compiler_error receipt with 1 call and exact replay.
  let logosCalls = 0;
  const logosRes = logos.runCreatureLogos(
    mfgFixture({ proposeDuration: 2, craftDuration: 3 }),
    (id) => ({ source: id === "A" ? fullHookPyProgram() : "self.wait()", lang: "py" }),
    {
      totalTicks: 5,
      maxTicksPerWake: 24,
      fuel: 512,
      compile: () => {
        logosCalls += 1;
        throw new Error("boom SECRET_LOGOS_ERR");
      },
    }
  );
  assert.equal(logosCalls, 1);
  assert.equal(logosRes.replayMatch, true);
  assert.equal(logosRes.returns.get("A").ok, false);
  assert.equal(logosRes.returns.get("A").op, "propose");
  assert.equal(logosRes.returns.get("A").reason, "compiler_error");
  assert.equal(logosRes.state.recipes.size, 0);
  assert.equal(JSON.stringify(logosRes.state.journal).includes("SECRET_LOGOS_ERR"), false);
});

test("7b. Invalid replies record only normalized refusal codes with no raw payload leakage", () => {
  const invalidCases = [
    ["null_reply", null, "invalid_reply"],
    ["undefined_reply", undefined, "invalid_reply"],
    ["object_reply", { status: "clarify", secret: "RAW_OBJ_SECRET" }, "invalid_reply"],
    ["malformed_json", "{RAW_MALFORMED_SECRET", "invalid_reply"],
    ["duplicate_key", '{"status":"clarify","status":"reject"}', "invalid_reply"],
    ["extra_field", '{"status":"clarify","note":"RAW_EXTRA_SECRET"}', "invalid_reply"],
    ["illegal_method", acceptReply({ steps: ["teleport"] }), "illegal_method"],
    ["illegal_function", acceptReply({ output: { type: "harvest_hook", method: "teleport", target: "bush", reach: 2 } }), "illegal_function"],
    ["clarify", '{"status":"clarify"}', "clarify"],
    ["reject", '{"status":"reject"}', "provider_rejected"],
  ];

  for (const [name, reply, expectedReason] of invalidCases) {
    const cfg = mfgFixture({ proposeDuration: 2, craftDuration: 3 });
    const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
    const acq = acquireOnlyProgram();
    for (let t = 0; t < 2; t++) {
      logos.stepRuntime(rt, (id) => ({ source: id === "A" ? acq : "self.wait()", lang: "py" }));
    }
    const beforeNonBerry = snapNonBerryLedger(rt.state);
    world.stepTick(
      rt.state,
      {
        A: (obs) => ({
          op: "invoke",
          carrier: "self:workshop",
          method: "propose",
          args: [
            [
              { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
              { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
            ],
            HOOK_PROCESS,
            HOOK_GOAL,
          ],
        }),
      },
      { compile: () => reply }
    );
    world.stepTick(rt.state, {});

    assert.deepEqual(rt.state.journal[2].compilerDecisions, {
      A: { status: "refused", reason: expectedReason },
    }, name);
    assert.equal(rt.state.bodies.get("A").lastResult.reason, expectedReason, name);
    assert.deepEqual(snapNonBerryLedger(rt.state), beforeNonBerry, name);
    const dumped = JSON.stringify(rt.state.journal) + JSON.stringify(rt.state.events);
    assert.equal(dumped.includes("RAW_OBJ_SECRET"), false, name);
    assert.equal(dumped.includes("RAW_MALFORMED_SECRET"), false, name);
    assert.equal(dumped.includes("RAW_EXTRA_SECRET"), false, name);

    let replayCalls = 0;
    const blocked = () => {
      replayCalls += 1;
      throw new Error("blocked");
    };
    assert.deepEqual(world.replay(cfg, rt.state.journal, { compile: blocked }), rt.state, name);
    assert.equal(replayCalls, 0, name);
  }
});

test("7c. Replay ignores alternate/nondeterministic compilers and fails closed if decisions missing", () => {
  const cfg = mfgFixture({ proposeDuration: 2, craftDuration: 2 });
  const verdicts = [
    () => { throw new Error("transient"); },
    () => '{"status":"clarify"}',
    () => '{"status":"reject"}',
    () => acceptReply({ duration: 2 }),
  ];
  let idx = 0;
  const statefulCompile = () => verdicts[idx++]();
  const w = world.createWorld(cfg);
  world.stepTick(w, {
    A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "stick").ref }),
  });
  world.stepTick(w, {
    A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "fiber").ref }),
  });
  const proposeA = (obs) => ({
    op: "invoke",
    carrier: "self:workshop",
    method: "propose",
    args: [
      [
        { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
        { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
      ],
      HOOK_PROCESS,
      HOOK_GOAL,
    ],
  });
  for (let round = 0; round < 4; round++) {
    world.stepTick(w, { A: proposeA }, { compile: statefulCompile });
    world.stepTick(w, {});
  }
  assert.equal(idx, 4);
  assert.equal(w.stats.craftsFailed, 3);
  assert.equal(w.stats.craftsCompleted, 1);

  // 1) No callback, 2) throwing blocked callback, 3) alternate nondeterministic compiler.
  assert.deepEqual(world.replay(cfg, w.journal), w);
  let altCalls = 0;
  const blocked = () => {
    altCalls += 1;
    throw new Error("must not be invoked");
  };
  const flipFlop = () => {
    altCalls += 1;
    return altCalls % 2 === 0 ? acceptReply({ duration: 2 }) : '{"status":"reject"}';
  };
  assert.deepEqual(world.replay(cfg, w.journal, { compile: blocked }), w);
  assert.deepEqual(world.replay(cfg, w.journal, { compile: flipFlop }), w);
  assert.equal(altCalls, 0);

  // Stripping compilerDecisions from a propose tick fails closed without calling compile.
  const stripped = JSON.parse(JSON.stringify(w.journal));
  delete stripped[2].compilerDecisions;
  assert.throws(
    () => world.replay(cfg, stripped, { compile: blocked }),
    /missing recorded compiler decision/i
  );
  assert.equal(altCalls, 0);
});

test("7d. Same-tick competition: A throw + B accept + C harvest; incompatible candidates replay cleanly", () => {
  // Part 1: A throws, B accepts, C harvests on the exact same tick.
  const cfg = mfgFixture({
    proposeDuration: 2,
    craftDuration: 2,
    berries: 2,
    extraItems: [
      { id: "b-twig", type: "stick", qty: 1, holder: "B" },
      { id: "b-cord", type: "fiber", qty: 1, holder: "B" },
    ],
  });
  const w = world.createWorld(cfg);
  world.stepTick(w, {
    A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "stick").ref }),
  });
  world.stepTick(w, {
    A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "fiber").ref }),
    C: () => ({ op: "move", dir: "east" }),
  });
  // Tick 2: A proposes (throws), B proposes (accepts), C moves north to be adjacent to bush (4,2)? C is at (3,3), bush at (4,2) — move north to (3,2) then harvest east.
  world.stepTick(w, { C: () => ({ op: "move", dir: "north" }) });
  let callNum = 0;
  const mixedCompile = () => {
    callNum += 1;
    if (callNum === 1) throw new Error("A compiler crash");
    return acceptReply({ duration: 2 });
  };
  world.stepTick(
    w,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
      B: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
      C: (obs) => ({ op: "harvest", bushRef: obs.bushes.find((b) => b.dx === 1 && b.dz === 0).ref }),
    },
    { compile: mixedCompile }
  );
  assert.equal(w.tick, 4);
  assert.equal(callNum, 2);
  assert.equal(w.stats.berriesHarvested, 1);
  assert.equal(world.isReady(w, "A"), false);
  assert.equal(world.isReady(w, "B"), false);
  assert.deepEqual(w.journal[3].compilerDecisions.A, { status: "refused", reason: "compiler_error" });
  assert.equal(w.journal[3].compilerDecisions.B.status, "accept");

  // Tick 4 -> 5: A settles compiler_error; B completes hook; C retains its berry.
  world.stepTick(w, {});
  assert.equal(w.bodies.get("A").lastResult.reason, "compiler_error");
  assert.equal(w.bodies.get("B").lastResult.ok, true);
  assert.equal(w.recipes.size, 1);
  assert.deepEqual(w.items.get("twig").loc, { kind: "body", id: "A" });
  assert.deepEqual(w.items.get("cord").loc, { kind: "body", id: "A" });
  assert.equal(world.inventoryOf(w, "B").filter((i) => i.type === "harvest_hook").length, 1);
  assert.equal(world.inventoryOf(w, "C").filter((i) => i.type === "berry").length, 1);

  let replayCalls = 0;
  const blocked = () => {
    replayCalls += 1;
    throw new Error("blocked");
  };
  assert.deepEqual(world.replay(cfg, w.journal, { compile: blocked }), w);
  assert.equal(replayCalls, 0);

  // Part 2: Same-tick competing incompatible candidates replay identically under alternate compiler.
  const cCfg = mfgFixture({
    craftDuration: 2,
    extraItems: [
      { id: "b-twig", type: "stick", qty: 1, holder: "B" },
      { id: "b-cord", type: "fiber", qty: 1, holder: "B" },
    ],
  });
  const cw = world.createWorld(cCfg);
  world.stepTick(cw, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "stick").ref }) });
  world.stepTick(cw, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "fiber").ref }) });
  let seq = 0;
  world.stepTick(
    cw,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
      B: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
    },
    {
      compile: () => {
        seq += 1;
        return acceptReply({
          duration: 2,
          output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: seq === 1 ? 4 : 5 },
        });
      },
    }
  );
  world.stepTick(cw, {});
  assert.equal(cw.stats.craftsInterrupted, 1);
  assert.deepEqual(world.replay(cCfg, cw.journal, { compile: blocked }), cw);
  assert.equal(replayCalls, 0);
});

test("7e. Checkpoint restart continues with blocked compiler (0 calls) and rejects tampered journal decisions", () => {
  // Part 1: A mid-cooldown after compiler_error while B is mid-craft.
  const cfg1 = mfgFixture({
    proposeDuration: 2,
    craftDuration: 3,
    extraItems: [
      { id: "b-twig", type: "stick", qty: 1, holder: "B" },
      { id: "b-cord", type: "fiber", qty: 1, holder: "B" },
    ],
  });
  let seq1 = 0;
  const compile1 = () => {
    seq1 += 1;
    if (seq1 === 1) throw new Error("A failed");
    return acceptReply({ duration: 3 });
  };
  const rtA = logos.createCreatureRuntime(cfg1, { maxTicksPerWake: 24, fuel: 512 });
  const progA = fullHookPyProgram();
  const progB = [
    "v = self.sense()",
    'sb = None',
    'fb = None',
    "for it in v.self.items:",
    '    if it.kind == "stick":',
    "        sb = it",
    '    if it.kind == "fiber":',
    "        fb = it",
    `made = v.self.workshop.propose([{"item": sb, "qty": 1}, {"item": fb, "qty": 1}], ${JSON.stringify(HOOK_PROCESS)}, ${JSON.stringify(HOOK_GOAL)})`,
    "return made",
  ].join("\n");
  for (let t = 0; t < 2; t++) {
    logos.stepRuntime(rtA, (id) => ({ source: id === "A" ? progA : "self.wait()", lang: "py" }), { compile: compile1 });
  }
  logos.stepRuntime(rtA, (id) => ({ source: id === "A" ? progA : id === "B" ? progB : "self.wait()", lang: "py" }), { compile: compile1 });
  assert.equal(seq1, 2);
  const rtB = logos.loadRuntimeCheckpoint(logos.saveRuntimeCheckpoint(rtA));

  let postRestartCalls = 0;
  const blocked = () => {
    postRestartCalls += 1;
    throw new Error("no compiler after restart");
  };
  for (let t = 3; t < 6; t++) {
    logos.stepRuntime(rtA, (id) => ({ source: id === "A" ? progA : id === "B" ? progB : "self.wait()", lang: "py" }), { compile: blocked });
    logos.stepRuntime(rtB, (id) => ({ source: id === "A" ? progA : id === "B" ? progB : "self.wait()", lang: "py" }), { compile: blocked });
    assert.equal(world.fingerprint(rtB.state), world.fingerprint(rtA.state));
  }
  assert.equal(postRestartCalls, 0);
  assert.equal(rtB.returns.get("A").reason, "compiler_error");
  assert.equal(rtB.returns.get("B").ok, true);
  assert.deepEqual(world.replay(cfg1, rtB.state.journal, { compile: blocked }), rtB.state);
  assert.equal(postRestartCalls, 0);

  // Part 2: Mid-craft restart through completion, reap, eat, and recipe reuse with blocked compiler.
  const cfg2 = mfgFixture({
    craftDuration: 3,
    berries: 3,
    extraItems: [
      { id: "twig-2", type: "stick", qty: 1, holder: "A" },
      { id: "cord-2", type: "fiber", qty: 1, holder: "A" },
    ],
  });
  const progReuse = [
    "def find(objs, kind):",
    "    for o in objs:",
    "        if o.kind == kind:",
    "            return o",
    "    return None",
    'self.take(find(self.sense().nearby, "stick"))',
    'self.take(find(self.sense().nearby, "fiber"))',
    "s1 = None",
    "f1 = None",
    "s2 = None",
    "f2 = None",
    "for it in self.sense().self.items:",
    '    if it.kind == "stick":',
    "        if s1 == None:",
    "            s1 = it",
    "        else:",
    "            s2 = it",
    '    if it.kind == "fiber":',
    "        if f1 == None:",
    "            f1 = it",
    "        else:",
    "            f2 = it",
    `h1 = self.sense().self.workshop.propose([{"item": s1, "qty": 1}, {"item": f1, "qty": 1}], ${JSON.stringify(HOOK_PROCESS)}, ${JSON.stringify(HOOK_GOAL)})`,
    'bush = find(self.sense().nearby, "bush")',
    "h1.reap(bush)",
    'self.eat(find(self.sense().self.items, "berry"))',
    'h2 = h1.recipe.craft([{"item": s2, "qty": 1}, {"item": f2, "qty": 1}])',
    "return h2.reap(bush)",
  ].join("\n");
  const u = logos.createCreatureRuntime(cfg2, { maxTicksPerWake: 24, fuel: 512 });
  let c2 = 0;
  for (let t = 0; t < 3; t++) {
    logos.stepRuntime(u, (id) => ({ source: id === "A" ? progReuse : "self.wait()", lang: "py" }), {
      compile: () => { c2 += 1; return acceptReply({ duration: 3 }); },
    });
  }
  assert.equal(c2, 1);
  const r = logos.loadRuntimeCheckpoint(logos.saveRuntimeCheckpoint(u));
  for (let t = 3; t < 12; t++) {
    logos.stepRuntime(u, (id) => ({ source: id === "A" ? progReuse : "self.wait()", lang: "py" }), { compile: blocked });
    logos.stepRuntime(r, (id) => ({ source: id === "A" ? progReuse : "self.wait()", lang: "py" }), { compile: blocked });
    assert.equal(world.fingerprint(r.state), world.fingerprint(u.state));
  }
  assert.equal(postRestartCalls, 0);
  assert.equal(r.returns.get("A").ok, true);
  assert.equal(r.state.stats.recipesRegistered, 1);
  assert.equal(r.state.stats.recipesReused, 1);
  assert.deepEqual(world.replay(cfg2, r.state.journal, { compile: blocked }), r.state);
  assert.equal(postRestartCalls, 0);

  // Part 3: Tamper rejection on journal[*].compilerDecisions even with recomputed digests.
  const baseJson = logos.saveRuntimeCheckpoint(r);
  const resign = (mutator) => {
    const obj = JSON.parse(baseJson);
    mutator(obj.payload.worldCheckpoint.payload);
    obj.payload.worldCheckpoint.digest = world.sha256Hex(world.canonicalJson(obj.payload.worldCheckpoint.payload));
    obj.digest = world.sha256Hex(world.canonicalJson(obj.payload));
    return JSON.stringify(obj);
  };
  assert.throws(() => logos.loadRuntimeCheckpoint(resign((wp) => {
    wp.journal[2].compilerDecisions.A.candidate.output.method = "teleport";
  })), /Invalid recorded compiler candidate/);
  assert.throws(() => logos.loadRuntimeCheckpoint(resign((wp) => {
    wp.journal[2].compilerDecisions.A = { status: "refused", reason: "hacked" };
  })), /Invalid recorded compiler refusal decision/);
});

test("7f. Frozen request isolation, no busy duplicate compile, and re-entrant stepTick caught cleanly", () => {
  const cfg = mfgFixture({ proposeDuration: 2, craftDuration: 3 });
  const w = world.createWorld(cfg);
  world.stepTick(w, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "stick").ref }) });
  world.stepTick(w, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "fiber").ref }) });

  let calls = 0;
  let sawFrozen = false;
  let sawReentryBlocked = false;
  const proposeA = (obs) => ({
    op: "invoke",
    carrier: "self:workshop",
    method: "propose",
    args: [
      [
        { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
        { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
      ],
      HOOK_PROCESS,
      HOOK_GOAL,
    ],
  });
  const compile = (req) => {
    calls += 1;
    sawFrozen = Object.isFrozen(req) && Object.isFrozen(req.inputs) && Object.isFrozen(req.inputs[0]);
    try {
      world.stepTick(w, {});
    } catch (err) {
      if (/Re-entrant stepTick/i.test(err.message)) {
        sawReentryBlocked = true;
      }
      throw err;
    }
    return acceptReply();
  };

  world.stepTick(w, { A: proposeA }, { compile });
  // Busy tick attempt must NOT invoke compile again.
  world.stepTick(w, { A: proposeA }, { compile });

  assert.equal(calls, 1);
  assert.equal(sawFrozen, true);
  assert.equal(sawReentryBlocked, true);
  assert.equal(w.tick, 4);
  assert.equal(w.journal.length, 4);
  assert.equal(w.bodies.get("A").lastResult.reason, "compiler_error");
  assert.equal(world.isReady(w, "A"), true);
  assert.deepEqual(world.replay(cfg, w.journal), w);
});

// =========================================================================
// 8. Local Recipe Knowledge Exposure Boundary
// =========================================================================

test("8a. No global recipe catalog or tool recipeRef leak; physical tool methods remain usable", () => {
  const cfg = mfgFixture({
    craftDuration: 3,
    berries: 2,
    bodyOverrides: { B: { x: 3, z: 2 } },
    map: Array(6).fill("......"),
  });
  cfg.bushes[0].x = 5;
  const rt = logos.createCreatureRuntime(cfg, { maxTicksPerWake: 24, fuel: 512 });
  const progA = [
    "def find(objs, kind):",
    "    for o in objs:",
    "        if o.kind == kind:",
    "            return o",
    "    return None",
    'self.take(find(self.sense().nearby, "stick"))',
    'self.take(find(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    `made = v.self.workshop.propose([{"item": find(v.self.items, "stick"), "qty": 1}, {"item": find(v.self.items, "fiber"), "qty": 1}], ${JSON.stringify(HOOK_PROCESS)}, ${JSON.stringify(HOOK_GOAL)})`,
    "return made",
  ].join("\n");

  let calls = 0;
  const compile = () => {
    calls += 1;
    return acceptReply({ duration: 3, output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: 4 } });
  };
  for (let t = 0; t < 6; t++) {
    logos.stepRuntime(rt, (id) => ({ source: id === "A" ? progA : "self.wait()", lang: "py" }), { compile });
  }
  assert.equal(calls, 1);
  assert.equal(rt.state.recipes.size, 1);

  const receipt = rt.returns.get("A");
  assert.equal(receipt.ok, true);
  assert.match(receipt.recipeRef, /^rcp-[0-9a-f]{16}$/);
  assert.equal(receipt.recipeId, "harvest_hook");
  assert.deepEqual(JSON.parse(JSON.stringify(receipt.recipe)), {
    ref: receipt.recipeRef,
    id: "harvest_hook",
    outputKind: "harvest_hook",
    inputs: [{ type: "fiber", qty: 1 }, { type: "stick", qty: 1 }],
    steps: ["bind"],
    duration: 3,
    methods: ["craft"],
  });

  // Neither A nor B/C get a recipe catalog or recipeRef on observed items.
  for (const id of ["A", "B", "C"]) {
    const obs = world.observe(rt.state, id);
    const view = logos.projectView(obs, cfg.bodies.find((b) => b.id === id));
    assert.equal(Object.hasOwn(obs, "recipes"), false, id);
    assert.equal(Object.hasOwn(view.self, "recipes"), false, id);
    for (const it of [...obs.inventory, ...obs.items]) {
      assert.equal(Object.hasOwn(it, "recipeRef"), false, id);
    }
    for (const it of [...view.self.items, ...view.nearby]) {
      assert.equal(Object.hasOwn(it, "recipeRef"), false, id);
    }
    if (id !== "A") {
      assert.equal(JSON.stringify(obs).includes(receipt.recipeRef), false, id);
      assert.equal(JSON.stringify(view).includes(receipt.recipeRef), false, id);
    }
  }

  // Drop A's hook onto the ground; B can physically observe methods/uses/reach/maxUses without recipeRef,
  // pick it up, and call hook.reap(bush) while still never seeing recipeRef in observation.
  const hookItem = world.inventoryOf(rt.state, "A").find((it) => it.type === "harvest_hook");
  world.stepTick(rt.state, {}, { interventions: [{ kind: "drop_item", itemId: hookItem.id }] });
  const obsB = world.observe(rt.state, "B");
  const seenGround = obsB.items.find((it) => it.type === "harvest_hook");
  assert.ok(seenGround);
  assert.deepEqual(seenGround.methods, ["reap"]);
  assert.equal(seenGround.uses, 0);
  assert.equal(seenGround.reach, 2);
  assert.equal(seenGround.maxUses, 4);
  assert.equal(Object.hasOwn(seenGround, "recipeRef"), false);
  assert.equal(JSON.stringify(obsB).includes(receipt.recipeRef), false);

  const progB = [
    "for o in self.sense().nearby:",
    '    if o.kind == "harvest_hook":',
    "        self.take(o)",
    "hook = None",
    "for it in self.sense().self.items:",
    '    if it.kind == "harvest_hook":',
    "        hook = it",
    "for o in self.sense().nearby:",
    '    if o.kind == "bush":',
    "        return hook.reap(o)",
  ].join("\n");
  for (let t = 0; t < 3; t++) {
    logos.stepRuntime(rt, (id) => ({ source: id === "B" ? progB : "self.wait()", lang: "py" }));
  }
  assert.equal(rt.returns.get("B").ok, true);
  assert.equal(rt.returns.get("B").op, "reap");
  assert.equal(Object.hasOwn(world.observe(rt.state, "B"), "recipes"), false);
  assert.equal(JSON.stringify(world.observe(rt.state, "B")).includes(receipt.recipeRef), false);
});

test("8b. Explicit exact identifier reuses recipe (0 compile calls); wrong/missing IDs leak zero metadata", () => {
  const cfg = mfgFixture({
    craftDuration: 3,
    proposeDuration: 2,
    berries: 2,
    extraItems: [
      { id: "twig-b", type: "stick", qty: 1, holder: "B" },
      { id: "cord-b", type: "fiber", qty: 1, holder: "B" },
      { id: "twig-c", type: "stick", qty: 1, holder: "C" },
      { id: "cord-c", type: "fiber", qty: 1, holder: "C" },
    ],
  });
  // Keep actors alive through 30 ticks of sequential negative-control checks.
  cfg.halfLife = 40;
  let calls = 0;
  const compile = () => {
    calls += 1;
    // Custom recipe duration 5 (distinct from default craftDuration 3) to prove timing cannot leak!
    return acceptReply({ duration: 5 });
  };
  const w = world.createWorld(cfg);
  world.stepTick(w, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "stick").ref }) });
  world.stepTick(w, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "fiber").ref }) });
  world.stepTick(
    w,
    {
      A: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "propose",
        args: [
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
          HOOK_PROCESS,
          HOOK_GOAL,
        ],
      }),
    },
    { compile }
  );
  for (let t = 0; t < 4; t++) world.stepTick(w, {});
  assert.equal(calls, 1);
  assert.equal(w.tick, 7);
  const acquiredRef = w.bodies.get("A").lastResult.recipeRef;
  assert.match(acquiredRef, /^rcp-[0-9a-f]{16}$/);
  assert.equal(w.bodies.get("A").lastResult.recipeDuration, 5);

  // Creature B supplies exact acquiredRef with valid materials -> succeeds over recipe duration (5), 0 compile calls.
  // Creature C guesses unacquired/wrong IDs -> recipe_unavailable over default craftDuration (3), zero metadata leak.
  const flippedHex = acquiredRef.endsWith("0") ? acquiredRef.slice(0, -1) + "1" : acquiredRef.slice(0, -1) + "0";
  for (const guessed of ["rcp-1", "harvest_hook", "rcp-0000000000000000", flippedHex]) {
    const startTick = w.tick;
    const beforeC = snapNonBerryLedger(w);
    const evStart = w.events.length;
    world.stepTick(w, {
      C: (obs) => ({
        op: "invoke",
        carrier: "self:workshop",
        method: "craft",
        args: [
          guessed,
          [
            { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
            { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
          ],
        ],
      }),
    });
    assert.equal(world.isReady(w, "C"), false, guessed);
    world.stepTick(w, {});
    assert.equal(world.isReady(w, "C"), false, guessed);
    world.stepTick(w, {});
    assert.equal(w.tick, startTick + 3, guessed);
    assert.equal(world.isReady(w, "C"), true, guessed);
    assert.deepEqual(w.bodies.get("C").lastResult, {
      ok: false,
      op: "craft",
      reason: "recipe_unavailable",
      tick: w.tick,
    }, guessed);
    const newEvents = w.events.slice(evStart);
    assert.equal(JSON.stringify(newEvents).includes(acquiredRef), false, guessed);
    assert.equal(JSON.stringify(newEvents).includes("harvest_hook"), false, guessed);
    assert.equal(JSON.stringify(w.journal[startTick]).includes(acquiredRef), false, guessed);
    if (guessed !== "harvest_hook") {
      assert.equal(JSON.stringify(w.journal[startTick]).includes("harvest_hook"), false, guessed);
    }
    assert.equal(Object.hasOwn(w.journal[startTick], "compilerDecisions"), false, guessed);
    assert.deepEqual(snapNonBerryLedger(w), beforeC, guessed);
  }

  // Exact acquiredRef with wrong/missing materials fails over default craftDuration (3), NOT recipe duration (5).
  const wrongStart = w.tick;
  const wrongEvStart = w.events.length;
  world.stepTick(w, {
    C: (obs) => ({
      op: "invoke",
      carrier: acquiredRef,
      method: "craft",
      args: [[{ item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 }]],
    }),
  });
  world.stepTick(w, {});
  assert.equal(world.isReady(w, "C"), false);
  world.stepTick(w, {});
  assert.equal(w.tick, wrongStart + 3);
  assert.deepEqual(w.bodies.get("C").lastResult, {
    ok: false,
    op: "craft",
    reason: "invalid_material_inputs",
    tick: w.tick,
  });
  assert.equal(JSON.stringify(w.events.slice(wrongEvStart)).includes("harvest_hook"), false);

  // Now B reuses acquiredRef with valid materials -> completes in 5 ticks with 0 compiler calls.
  const bStart = w.tick;
  world.stepTick(w, {
    B: (obs) => ({
      op: "invoke",
      carrier: "self:workshop",
      method: "craft",
      args: [
        acquiredRef,
        [
          { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
          { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
        ],
      ],
    }),
  });
  for (let t = 0; t < 4; t++) world.stepTick(w, {});
  assert.equal(calls, 1);
  assert.equal(w.tick, bStart + 5);
  assert.equal(w.bodies.get("B").lastResult.ok, true);
  assert.equal(w.bodies.get("B").lastResult.reused, true);
  assert.equal(w.bodies.get("B").lastResult.recipeRef, acquiredRef);
  assert.equal(w.recipes.size, 1);
  assert.equal(w.stats.recipesRegistered, 1);
  assert.equal(w.stats.recipesReused, 1);
  assert.equal(world.inventoryOf(w, "B").filter((it) => it.type === "harvest_hook").length, 1);
  assert.deepEqual(world.replay(cfg, w.journal), w);
});

test("8c. Independent rediscovery of identical recipe deduplicates globally in kernel", () => {
  const cfg = mfgFixture({
    craftDuration: 2,
    extraItems: [
      { id: "twig-c", type: "stick", qty: 1, holder: "C" },
      { id: "cord-c", type: "fiber", qty: 1, holder: "C" },
    ],
  });
  let calls = 0;
  const compile = () => {
    calls += 1;
    return acceptReply({ duration: 2 });
  };
  const w = world.createWorld(cfg);
  world.stepTick(w, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "stick").ref }) });
  world.stepTick(w, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "fiber").ref }) });
  const propose = (obs) => ({
    op: "invoke",
    carrier: "self:workshop",
    method: "propose",
    args: [
      [
        { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
        { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
      ],
      HOOK_PROCESS,
      HOOK_GOAL,
    ],
  });
  // A discovers first.
  world.stepTick(w, { A: propose }, { compile });
  world.stepTick(w, {});
  const refA = w.bodies.get("A").lastResult.recipeRef;
  assert.equal(calls, 1);
  assert.equal(w.bodies.get("A").lastResult.reused, false);
  assert.equal(Object.hasOwn(world.observe(w, "C"), "recipes"), false);

  // C independently proposes without knowing refA -> kernel deduplicates globally.
  world.stepTick(w, { C: propose }, { compile });
  world.stepTick(w, {});
  assert.equal(calls, 2);
  assert.equal(w.bodies.get("C").lastResult.ok, true);
  assert.equal(w.bodies.get("C").lastResult.reused, true);
  assert.equal(w.bodies.get("C").lastResult.recipeRef, refA);
  assert.equal(w.recipes.size, 1);
  assert.equal(w.stats.recipesRegistered, 1);
  assert.equal(w.stats.recipesReused, 1);
  assert.equal(w.events.some((e) => e.actor === "C" && e.kind === "recipe_reused"), true);

  let blockedCalls = 0;
  assert.deepEqual(world.replay(cfg, w.journal, { compile: () => { blockedCalls += 1; throw new Error("blocked"); } }), w);
  assert.equal(blockedCalls, 0);
});

test("8d. Independent conflicting rediscovery fails cleanly without leaking remote recipe details", () => {
  const cfg = mfgFixture({
    proposeDuration: 2,
    craftDuration: 2,
    extraItems: [
      { id: "twig-c", type: "stick", qty: 1, holder: "C" },
      { id: "cord-c", type: "fiber", qty: 1, holder: "C" },
    ],
  });
  let calls = 0;
  const compile = () => {
    calls += 1;
    return acceptReply({
      duration: 2,
      output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: calls === 1 ? 4 : 5 },
    });
  };
  const w = world.createWorld(cfg);
  world.stepTick(w, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "stick").ref }) });
  world.stepTick(w, { A: (obs) => ({ op: "pickup", itemRef: obs.items.find((i) => i.type === "fiber").ref }) });
  const propose = (obs) => ({
    op: "invoke",
    carrier: "self:workshop",
    method: "propose",
    args: [
      [
        { item: obs.inventory.find((i) => i.type === "stick").ref, qty: 1 },
        { item: obs.inventory.find((i) => i.type === "fiber").ref, qty: 1 },
      ],
      HOOK_PROCESS,
      HOOK_GOAL,
    ],
  });
  world.stepTick(w, { A: propose }, { compile });
  world.stepTick(w, {});
  const refA = w.bodies.get("A").lastResult.recipeRef;
  const evStart = w.events.length;
  const beforeC = snapNonBerryLedger(w);

  world.stepTick(w, { C: propose }, { compile });
  assert.equal(world.isReady(w, "C"), false);
  world.stepTick(w, {});
  assert.equal(world.isReady(w, "C"), true);
  assert.deepEqual(w.bodies.get("C").lastResult, {
    ok: false,
    op: "propose",
    reason: "recipe_conflict",
    tick: w.tick,
  });
  assert.equal(w.recipes.size, 1);
  assert.deepEqual(snapNonBerryLedger(w), beforeC);
  const cEvents = w.events.slice(evStart);
  assert.equal(JSON.stringify(cEvents).includes(refA), false);
  assert.equal(JSON.stringify(cEvents).includes("maxUses"), false);
  assert.deepEqual(world.replay(cfg, w.journal), w);
});
