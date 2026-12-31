// Offline feasibility fixtures, analytical tradeoff helpers, and witness program builders
// for evaluating candidate multi-Creature starting environments on the promoted Genesis runtime.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Consumes promoted genesis/creature-world.cjs, genesis/creature-logos.cjs, and
//   genesis/creature-dispatcher.cjs at commit 32c47b9 without modification.
// - Compared against genesis/experiments/multicreature-continuous/{world.cjs,reach.cjs,replay.json}
//   (3b9780f), genesis/tests/creature-manufacture.test.cjs (8af96f0),
//   genesis/tests/persistent-runtime.test.cjs (32c47b9), and SWM_HANDOFF.
// - Inspired by PZ_PARALLEL (simultaneous start-of-tick observation and atomic settlement),
//   SWARM_STEP (bounded deterministic tick execution), and TOONTALK_LOGO / WOT_TD11
//   (object-bound callable methods).
// - Original project research module. Zero third-party code, zero network or model calls,
//   zero research citations placed inside model/compiler request payloads.
// - Limit: deterministic hand-authored programs are existence and cost witnesses only,
//   never estimates of model success probability or spontaneous invention.
"use strict";

function priorContinuousConfig({ manufacturing = false, offset = 0 } = {}) {
  return {
    map: Array(7).fill("......."),
    visibility: 2,
    halfLife: 4,
    initialConflictOffset: offset,
    manufacturing,
    bodies: [
      { id: "A", x: 2, z: 2, S: 80, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
      { id: "C", x: 3, z: 3, S: 80, E: 40 },
    ],
    bushes: [
      { id: "plant0", x: 3, z: 2, berries: 1, max: 1, regenEvery: 0 },
      { id: "plant1", x: 2, z: 3, berries: 1, max: 1, regenEvery: 0 },
      { id: "plant2", x: 4, z: 3, berries: 1, max: 1, regenEvery: 0 },
    ],
  };
}

function candidateCrossConfig({
  labels = ["A", "B", "C"],
  halfLife = 4,
  initialConflictOffset = 0,
  berryNutrition = { e: 20, s: 45 },
  bodyOverrides = {},
  bushOverrides = {},
  extraItems = [],
  omitFiber = false,
  waterMidpoints = false,
  remoteMaterials = false,
  centerRegenEvery = 6,
  outerRegenEvery = 12,
  proposeDuration = 2,
  craftDuration = 3,
} = {}) {
  const map = Array(5).fill(".........");
  if (waterMidpoints) {
    // Isolate bush-n (4,0) behind water at (4,1), (3,0), and (5,0).
    map[0] = "...w.w...";
    map[1] = "....w....";
  }

  const bodies = [
    [labels[0], 4, 2],
    [labels[1], 2, 4],
    [labels[2], 6, 4],
  ].map(([id, x, z]) => ({
    id,
    x,
    z,
    S: 80,
    E: 40,
    ...(bodyOverrides[id] || {}),
  }));

  const bushes = [
    { id: "bush-c", x: 4, z: 4, berries: 1, max: 2, regenEvery: centerRegenEvery, phase: 0 },
    { id: "bush-n", x: 4, z: 0, berries: 1, max: 1, regenEvery: outerRegenEvery, phase: 0 },
    { id: "bush-w", x: 0, z: 4, berries: 1, max: 1, regenEvery: outerRegenEvery, phase: 0 },
    { id: "bush-e", x: 8, z: 4, berries: 1, max: 1, regenEvery: outerRegenEvery, phase: 0 },
  ].map((b) => ({ ...b, ...(bushOverrides[b.id] || {}) }));

  const items = [
    { id: "stick-A", type: "stick", qty: 1, x: remoteMaterials ? 2 : 3, z: 2 },
    { id: "stick-B", type: "stick", qty: 1, x: 2, z: 3 },
    { id: "stick-C", type: "stick", qty: 1, x: 6, z: 3 },
  ];

  if (omitFiber) {
    // Extra stick near A enables a clean wrong-material proposal witness without fiber.
    items.push({ id: "stick-A2", type: "stick", qty: 1, x: 5, z: 2 });
  } else {
    items.push(
      { id: "fiber-A", type: "fiber", qty: 1, x: waterMidpoints ? 5 : 4, z: waterMidpoints ? 2 : 1 },
      { id: "fiber-B", type: "fiber", qty: 1, x: 1, z: 4 },
      { id: "fiber-C", type: "fiber", qty: 1, x: 7, z: 4 }
    );
  }

  for (const extra of extraItems) items.push({ ...extra });

  return {
    map,
    visibility: 2,
    contact: 1,
    halfLife,
    sliceCost: 1,
    moveCost: 1,
    baseCapacity: 4,
    berryNutrition,
    initialConflictOffset,
    manufacturing: { enabled: true, proposeDuration, craftDuration },
    bodies,
    bushes,
    items,
  };
}

function tradeoffHubConfig({
  bushCount = 1,
  berriesPerBush = 2,
  regenEvery = 0,
  E = 40,
  S = 80,
  berryNutrition = { e: 20, s: 45 },
  remoteStick = false,
  proposeDuration = 2,
  craftDuration = 3,
} = {}) {
  const bushDefs = [
    { id: "bN", x: 4, z: 1 },
    { id: "bS", x: 4, z: 5 },
    { id: "bE", x: 6, z: 3 },
    { id: "bW", x: 2, z: 3 },
  ];
  const bushes = bushDefs.slice(0, bushCount).map((b) => ({
    ...b,
    berries: berriesPerBush,
    max: Math.max(2, berriesPerBush),
    regenEvery,
    phase: 0,
  }));

  return {
    map: Array(7).fill("........."),
    visibility: 2,
    contact: 1,
    halfLife: 4,
    sliceCost: 1,
    moveCost: 1,
    baseCapacity: 4,
    berryNutrition,
    initialConflictOffset: 0,
    manufacturing: { enabled: true, proposeDuration, craftDuration },
    bodies: [
      { id: "A", x: 4, z: 3, S, E },
      { id: "B", x: 0, z: 0, S: 80, E: 40 },
      { id: "C", x: 8, z: 6, S: 80, E: 40 },
    ],
    bushes,
    items: [
      { id: "stick-A", type: "stick", qty: 1, x: remoteStick ? 2 : 3, z: 3 },
      { id: "fiber-A", type: "fiber", qty: 1, x: 4, z: 2 },
    ],
  };
}

function materialContentionConfig({ initialConflictOffset = 0 } = {}) {
  return {
    map: Array(5).fill("........."),
    visibility: 2,
    contact: 1,
    halfLife: 4,
    sliceCost: 1,
    moveCost: 1,
    baseCapacity: 4,
    berryNutrition: { e: 20, s: 45 },
    initialConflictOffset,
    manufacturing: { enabled: true, proposeDuration: 2, craftDuration: 3 },
    bodies: [
      { id: "A", x: 3, z: 2, S: 80, E: 40 },
      { id: "B", x: 5, z: 2, S: 80, E: 40 },
      { id: "C", x: 4, z: 4, S: 80, E: 40 },
    ],
    bushes: [
      { id: "bush-a", x: 1, z: 2, berries: 1, max: 1, regenEvery: 6, phase: 0 },
      { id: "bush-b", x: 7, z: 2, berries: 1, max: 1, regenEvery: 6, phase: 0 },
      { id: "bush-c1", x: 2, z: 4, berries: 1, max: 1, regenEvery: 6, phase: 0 },
      { id: "bush-c2", x: 6, z: 4, berries: 1, max: 1, regenEvery: 6, phase: 0 },
    ],
    items: [
      { id: "stick-shared", type: "stick", qty: 1, x: 4, z: 2 },
      { id: "fiber-A", type: "fiber", qty: 1, x: 3, z: 1 },
      { id: "fiber-B", type: "fiber", qty: 1, x: 5, z: 1 },
    ],
  };
}

function mockAcceptHook(request, { duration = 3, maxUses = null, steps = ["bind"] } = {}) {
  return JSON.stringify({
    status: "accept",
    artifact: {
      id: "harvest_hook",
      inputs: request.inputs,
      steps,
      duration,
      output: {
        type: "harvest_hook",
        method: "reap",
        target: "bush",
        reach: 2,
        maxUses,
      },
    },
  });
}

function mockRefuse(status = "clarify") {
  if (status !== "clarify" && status !== "reject") {
    throw new Error(`Unsupported mock refusal status: ${status}`);
  }
  return JSON.stringify({ status });
}

function analyticalTradeoff({
  harvests,
  switches,
  craftDuration = 3,
  extraMaterialMoves = 0,
  includeEats = true,
}) {
  const eatE = includeEats ? harvests : 0;
  const eatT = includeEats ? harvests : 0;
  const handE = 2 + 4 * switches + harvests + eatE;
  const hookE = 3 + 2 * extraMaterialMoves + harvests + eatE;
  const handTicks = 1 + 2 * switches + harvests + eatT;
  const hookTicks = 2 + craftDuration + extraMaterialMoves + harvests + eatT;
  return {
    handE,
    hookE,
    deltaE: handE - hookE,
    handTicks,
    hookTicks,
    deltaTicks: handTicks - hookTicks,
  };
}

function satietyDeathTick(S0, halfLife) {
  return Math.ceil(halfLife * Math.log2(S0 / 10));
}

// Reusable Python LOGOS helpers (multi-line blocks for parse_py.cjs; never nest suspending calls).
const PY_HELPERS = [
  "def find_kind(objs, kind):",
  "    for o in objs:",
  "        if o.kind == kind:",
  "            return o",
  "    return None",
  "def find_bush(v, dx, dz):",
  "    for o in v.nearby:",
  '        if o.kind == "bush" and o.dx == dx and o.dz == dz:',
  "            return o",
  "    return None",
].join("\n");

// Pure bare-hand patrol alternating between two opposite cardinal dist-2 bushes
// specified by dir1 ("north"/"west"/"east") and dir2 ("south"/"east"/"west").
function bareHandTwoBushLoopPy({ firstDir, secondDir, eatThreshold = 100 }) {
  const reverse = { north: "south", south: "north", east: "west", west: "east" };
  const dirDelta = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
  const [d1x, d1z] = dirDelta[firstDir];
  const [d2x, d2z] = dirDelta[secondDir];
  const back1 = reverse[firstDir];
  const back2 = reverse[secondDir];
  return [
    PY_HELPERS,
    // Start adjacent to first bush (step 1 toward firstDir).
    `self.move("${firstDir}")`,
    `at_first = True`,
    "while True:",
    "    v = self.sense()",
    '    berry = find_kind(v.self.items, "berry")',
    `    if berry != None and v.self.S <= ${eatThreshold}:`,
    "        self.eat(berry)",
    "    else:",
    "        if at_first:",
    `            b = find_bush(v, ${d1x}, ${d1z})`,
    "        else:",
    `            b = find_bush(v, ${d2x}, ${d2z})`,
    "        if b != None and b.takeable:",
    "            self.take(b)",
    "        else:",
    "            if at_first:",
    `                self.move("${back1}")`,
    `                self.move("${secondDir}")`,
    "                at_first = False",
    "            else:",
    `                self.move("${back2}")`,
    `                self.move("${firstDir}")`,
    "                at_first = True",
  ].join("\n");
}

function bareHandSingleBushCampPy({ dir, eatThreshold = 100 }) {
  const dirDelta = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
  const [dx, dz] = dirDelta[dir];
  return [
    PY_HELPERS,
    `self.move("${dir}")`,
    "while True:",
    "    v = self.sense()",
    '    berry = find_kind(v.self.items, "berry")',
    `    if berry != None and v.self.S <= ${eatThreshold}:`,
    "        self.eat(berry)",
    "    else:",
    `        b = find_bush(v, ${dx}, ${dz})`,
    "        if b != None and b.takeable:",
    "            self.take(b)",
    "        else:",
    "            self.wait()",
  ].join("\n");
}

function hookCraftAndReapLoopPy({
  dx1 = 0,
  dz1 = -2,
  dx2 = 0,
  dz2 = 2,
  process = "Bind fiber onto stick",
  goal = "Reach berries two tiles away",
  eatImmediately = true,
} = {}) {
  const lines = [
    PY_HELPERS,
    'self.take(find_kind(self.sense().nearby, "stick"))',
    'self.take(find_kind(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    's = find_kind(v.self.items, "stick")',
    'f = find_kind(v.self.items, "fiber")',
    `made = v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], ${JSON.stringify(process)}, ${JSON.stringify(goal)})`,
    "if not made.ok:",
    "    return made",
    "use_first = True",
    "while True:",
    "    v = self.sense()",
    '    berry = find_kind(v.self.items, "berry")',
    eatImmediately ? "    if berry != None:" : "    if berry != None and v.self.S <= 40:",
    "        self.eat(berry)",
    "    else:",
    "        if use_first:",
    `            b = find_bush(v, ${dx1}, ${dz1})`,
    `            other = find_bush(v, ${dx2}, ${dz2})`,
    "        else:",
    `            b = find_bush(v, ${dx2}, ${dz2})`,
    `            other = find_bush(v, ${dx1}, ${dz1})`,
    "        if b != None and b.takeable:",
    "            made.reap(b)",
    "            use_first = not use_first",
    "        else:",
    "            if other != None and other.takeable:",
    "                made.reap(other)",
    "            else:",
    "                self.wait()",
  ];
  return lines.join("\n");
}

function craftHookOncePy({
  process = "Bind fiber onto stick",
  goal = "Reach berries two tiles away",
  remoteStickDir = null,
} = {}) {
  const reverse = { north: "south", south: "north", east: "west", west: "east" };
  const lines = [PY_HELPERS];
  if (remoteStickDir) {
    lines.push(`self.move("${remoteStickDir}")`);
    lines.push('self.take(find_kind(self.sense().nearby, "stick"))');
    lines.push(`self.move("${reverse[remoteStickDir]}")`);
  } else {
    lines.push('self.take(find_kind(self.sense().nearby, "stick"))');
  }
  lines.push(
    'self.take(find_kind(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    's = find_kind(v.self.items, "stick")',
    'f = find_kind(v.self.items, "fiber")',
    `return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], ${JSON.stringify(process)}, ${JSON.stringify(goal)})`
  );
  return lines.join("\n");
}

function hookFixedSequencePy(bushDeltas, { remoteStickDir = null } = {}) {
  const reverse = { north: "south", south: "north", east: "west", west: "east" };
  const lines = [PY_HELPERS];
  if (remoteStickDir) {
    lines.push(`self.move("${remoteStickDir}")`);
    lines.push('self.take(find_kind(self.sense().nearby, "stick"))');
    lines.push(`self.move("${reverse[remoteStickDir]}")`);
  } else {
    lines.push('self.take(find_kind(self.sense().nearby, "stick"))');
  }
  lines.push(
    'self.take(find_kind(self.sense().nearby, "fiber"))',
    "v = self.sense()",
    's = find_kind(v.self.items, "stick")',
    'f = find_kind(v.self.items, "fiber")',
    'made = v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "Bind fiber onto stick", "Reach berries two tiles away")',
    "if not made.ok:",
    "    return made"
  );
  for (let i = 0; i < bushDeltas.length; i++) {
    const [dx, dz] = bushDeltas[i];
    const isLast = i === bushDeltas.length - 1;
    lines.push(`b${i} = made.reap(find_bush(self.sense(), ${dx}, ${dz}))`);
    if (isLast) {
      lines.push(`return self.eat(b${i})`);
    } else {
      lines.push(`self.eat(b${i})`);
    }
  }
  return lines.join("\n");
}

function handFixedSequencePy(steps) {
  // Each step is { moves: [...dirs], bushDelta: [dx, dz] }
  const lines = [PY_HELPERS];
  for (let i = 0; i < steps.length; i++) {
    const { moves, bushDelta } = steps[i];
    for (const dir of moves) lines.push(`self.move("${dir}")`);
    const isLast = i === steps.length - 1;
    lines.push(`b${i} = self.take(find_bush(self.sense(), ${bushDelta[0]}, ${bushDelta[1]}))`);
    if (isLast) {
      lines.push(`return self.eat(b${i})`);
    } else {
      lines.push(`self.eat(b${i})`);
    }
  }
  return lines.join("\n");
}

module.exports = {
  priorContinuousConfig,
  candidateCrossConfig,
  tradeoffHubConfig,
  materialContentionConfig,
  mockAcceptHook,
  mockRefuse,
  analyticalTradeoff,
  satietyDeathTick,
  PY_HELPERS,
  bareHandTwoBushLoopPy,
  bareHandSingleBushCampPy,
  hookCraftAndReapLoopPy,
  craftHookOncePy,
  hookFixedSequencePy,
  handFixedSequencePy,
};
