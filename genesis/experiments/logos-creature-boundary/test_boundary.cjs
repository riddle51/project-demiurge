// Falsifiable offline verification suite for Capability-Direct LOGOS boundary prototype.
// Covers all core capabilities, Py/JS IR equivalence, all 1ae4797c audit counterexamples,
// sandbox/fuel preemption, open-world tool extensibility, G20 inert-prose boundary, and
// multi-tick vs 1-call-per-Wake comparison. Zero paid LLM calls, zero external dependencies.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createWorld,
  observe,
  stepTick,
  computeCapacity,
  verifyInvariants,
  inventoryOf,
  storedIn,
  fingerprint,
} = require("./world.cjs");
const VM = require("./vm.cjs");
const { parsePy } = require("./parse_py.cjs");
const { parseJs } = require("./parse_js.cjs");
const {
  compile,
  FORAGER_PY,
  FORAGER_JS,
  singleStepExpression,
  runMultiCreature,
  defaultScenario,
  runComparison,
} = require("./runner.cjs");

function permutations(arr) {
  if (arr.length <= 1) return [arr.slice()];
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = arr.slice(0, i).concat(arr.slice(i + 1));
    for (const p of permutations(rest)) out.push([arr[i]].concat(p));
  }
  return out;
}

test("1. Zero-boilerplate one-liners and core abilities work in both Py and JS syntax", () => {
  const baseCfg = () => ({
    map: [".....", ".....", "....."],
    visibility: 2,
    bodies: [{ id: "A", x: 1, z: 1, E: 50, S: 60 }],
    sources: [{ id: "b1", kind: "bush", x: 2, z: 1, resource: "berry", edible: true, count: 1, max: 1 }],
    items: [{ id: "s1", kind: "stick", edible: false, x: 1, z: 2 }],
  });

  // Py: move + wait + take bush + eat + take stick
  for (const lang of ["py", "js"]) {
    const moveSrc = lang === "py" ? `self.move("west")` : `self.move("west");`;
    const rMove = runMultiCreature(baseCfg(), () => ({ source: moveSrc, lang }), { totalTicks: 1 });
    assert.deepEqual(rMove.outcome.bodies[0].pos, [0, 1]);

    const waitSrc = `self.wait()`;
    const rWait = runMultiCreature(baseCfg(), () => ({ source: waitSrc, lang }), { totalTicks: 1 });
    assert.equal(rWait.stats.spentE, 1);

    const takeEatSrc = lang === "py"
      ? `
v = self.sense()
for o in v.nearby:
    if o.kind == "bush":
        b = self.take(o)
        if b.ok:
            e = self.eat(b)
            return e
`
      : `
let v = self.sense();
for (let o of v.nearby) {
  if (o.kind === "bush") {
    let b = self.take(o);
    if (b.ok) {
      let e = self.eat(b);
      return e;
    }
  }
}
`;
    const rEat = runMultiCreature(baseCfg(), () => ({ source: takeEatSrc, lang }), { totalTicks: 3 });
    assert.equal(rEat.stats.harvested, 1);
    assert.equal(rEat.stats.consumed, 1);
    assert.equal(rEat.returns.A.ok, true);
    assert.equal(rEat.returns.A.op, "eat");

    const takeStickSrc = lang === "py"
      ? `
v = self.sense()
for o in v.nearby:
    if o.kind == "stick":
        return self.take(o.ref)
`
      : `
let v = self.sense();
for (let o of v.nearby) {
  if (o.kind === "stick") { return self.take(o.ref); }
}
`;
    const rStick = runMultiCreature(baseCfg(), () => ({ source: takeStickSrc, lang }), { totalTicks: 1 });
    assert.deepEqual(rStick.outcome.bodies[0].bag, ["stick"]);
  }
});

test("2. Multi-tick composition with helper def and bounded PTC return runs in 1 Wake", () => {
  const cfg = {
    map: ["......."],
    visibility: 5,
    bodies: [{ id: "A", x: 0, z: 0, E: 50, S: 45 }],
    sources: [{ id: "b1", kind: "bush", x: 3, z: 0, resource: "berry", edible: true, count: 1, max: 1 }],
  };
  const src = `
def find_bush(objs):
    for o in objs:
        if o.kind == "bush":
            return o
    return None

steps = 0
while steps < 5:
    steps += 1
    v = self.sense()
    b = find_bush(v.nearby)
    if b != None and b.dist == 1:
        item = self.take(b)
        if item.ok:
            res = self.eat(item)
            return {"steps": steps, "ate": res.ok, "kind": res.kind}
    self.move("east")
return {"steps": steps, "ate": False}
`;
  const r = runMultiCreature(cfg, () => ({ source: src, lang: "py" }), { totalTicks: 5, maxTicksPerWake: 10 });
  assert.equal(r.wakes.A, 1);
  assert.equal(r.stats.harvested, 1);
  assert.equal(r.stats.consumed, 1);
  assert.equal(r.returns.A.ate, true);
  assert.equal(r.returns.A.kind, "berry");
});

test("3. Exact Python-like vs JS-like bytecode IR equivalence across 3-Creature run", () => {
  const pyRun = runMultiCreature(defaultScenario(), () => ({ source: FORAGER_PY, lang: "py" }), { totalTicks: 20 });
  const jsRun = runMultiCreature(defaultScenario(), () => ({ source: FORAGER_JS, lang: "js" }), { totalTicks: 20 });
  assert.equal(pyRun.fingerprint, jsRun.fingerprint);
  assert.deepEqual(pyRun.outcome, jsRun.outcome);
  assert.deepEqual(pyRun.returns, jsRun.returns);
});

test("4. Pre-observation regeneration causality (closes Audit 4)", () => {
  const state = createWorld({
    map: ["..."],
    visibility: 2,
    bodies: [{ id: "A", x: 0, z: 0, E: 50, S: 80 }],
    sources: [{ id: "b1", kind: "bush", x: 1, z: 0, resource: "berry", edible: true, count: 0, max: 1, regenEvery: 1, phase: 0 }],
  });
  let sawCount = null;
  let ref = null;
  const receipts = stepTick(state, (_id, obs) => {
    sawCount = obs.nearby[0].count;
    ref = obs.nearby[0].ref;
    return { op: "acquire", target: ref };
  });
  assert.equal(sawCount, 1, "Observation must reflect regeneration BEFORE settlement");
  assert.equal(receipts.get("A").ok, true);
});

test("5. Deep-frozen perception and authoritative re-check (closes Audit 6)", () => {
  const state = createWorld({
    map: ["....."],
    visibility: 0,
    bodies: [{ id: "A", x: 0, z: 0, E: 50, S: 80 }],
    sources: [{ id: "b1", kind: "bush", x: 1, z: 0, resource: "berry", edible: true, count: 1, max: 1 }],
  });
  const obs = observe(state, "A");
  assert.throws(() => { obs.nearby.push({ ref: "r99", kind: "bush" }); }, TypeError);
  assert.throws(() => { obs.self.E = 9999; }, TypeError);
  assert.equal(obs.nearby.length, 0);

  // Attempting to forge an unseen ref fails cleanly.
  const receipts = stepTick(state, () => ({ op: "acquire", target: "r99" }));
  assert.equal(receipts.get("A").ok, false);
  assert.equal(receipts.get("A").reason, "unavailable");

  // Guest VM cannot mutate frozen observation lists either.
  const compiled = compile(`v = self.sense()\nv.nearby.append("fake")`, "py");
  const proc = VM.start(compiled);
  const res = VM.resume(proc, { sense: () => observe(state, "A") });
  assert.equal(res.status, "fault");
  assert.match(proc.error, /frozen/i);
});

test("6. Observer-local opaque refs and zero cross-actor side channel (closes Audit 5)", () => {
  const makeCfg = () => ({
    map: ["........."],
    visibility: 2,
    bodies: [
      { id: "A", x: 0, z: 0, E: 50, S: 80 },
      { id: "Z", x: 8, z: 0, E: 50, S: 80 },
    ],
    sources: [
      { id: "near-a", kind: "bush", x: 1, z: 0, resource: "berry", edible: true, count: 1, max: 1 },
      { id: "near-z", kind: "bush", x: 7, z: 0, resource: "berry", edible: true, count: 1, max: 1 },
    ],
  });

  const w1 = createWorld(makeCfg());
  const w2 = createWorld(makeCfg());
  // In w2, out-of-sight Z harvests its bush BEFORE A observes.
  const obsZ = observe(w2, "Z");
  const zRef = obsZ.nearby.find((o) => o.kind === "bush").ref;
  const rZ = stepTick(w2, (id) => (id === "Z" ? { op: "acquire", target: zRef } : { op: "wait" }));
  assert.equal(rZ.get("Z").ok, true);

  // Align tick for A comparison (w1 waits 1 tick without Z harvesting).
  stepTick(w1, () => ({ op: "wait" }));
  const obsA1 = observe(w1, "A");
  const obsA2 = observe(w2, "A");
  assert.equal(JSON.stringify(obsA1), JSON.stringify(obsA2), "Out-of-sight harvest must not alter A's observation bytes");

  // Also ensure A cannot steal Z's acquired item by guessing a ref string.
  const rSteal = stepTick(w2, (id) => (id === "A" ? { op: "consume", target: rZ.get("Z").ref } : { op: "wait" }));
  assert.equal(rSteal.get("A").ok, false);
  assert.equal(rSteal.get("A").reason, "unavailable");

  // Check stale/replaced item ref rejection (generation mismatch).
  const w3 = createWorld({
    map: ["..."],
    visibility: 2,
    bodies: [{ id: "A", x: 0, z: 0, E: 50, S: 80 }],
    items: [{ id: "orig", kind: "stick", edible: false, x: 1, z: 0 }],
  });
  const oldRef = observe(w3, "A").nearby[0].ref;
  w3.items.get("orig").gen = 2; // Simulate item replacement with incremented generation
  const rStale = stepTick(w3, () => ({ op: "acquire", target: oldRef }));
  assert.equal(rStale.get("A").ok, false);
  assert.equal(rStale.get("A").reason, "unavailable");
});

test("7. Label-permutation invariance across all 6 permutations of ['A','B','C'] (closes Audit 2)", () => {
  const perms = permutations(["A", "B", "C"]);
  const baselines = perms.map((labels) => {
    const r = runMultiCreature(defaultScenario(labels, 42), () => ({ source: FORAGER_PY, lang: "py" }), { totalTicks: 30, maxTicksPerWake: 20 });
    return { labels, fp: r.fingerprint, alive: r.alive, harvested: r.stats.harvested, consumed: r.stats.consumed };
  });
  for (let i = 1; i < baselines.length; i++) {
    assert.equal(baselines[i].fp, baselines[0].fp, `Permutation ${baselines[i].labels} diverged from ${baselines[0].labels}`);
    assert.equal(baselines[i].alive, baselines[0].alive);
  }
});

test("8. Dead and out-of-sight body immunity in contention tie-breaking (closes Audit 7)", () => {
  for (let startTick = 0; startTick < 12; startTick++) {
    const make = (extraBodies) => createWorld({
      startTick,
      seed: 99,
      map: [".........."],
      visibility: 2,
      bodies: [
        { id: "A", x: 1, z: 0, E: 50, S: 80 },
        { id: "B", x: 3, z: 0, E: 50, S: 80 },
        ...extraBodies,
      ],
      sources: [{ id: "b1", kind: "bush", x: 2, z: 0, resource: "berry", edible: true, count: 1, max: 1 }],
    });
    const wBase = make([]);
    const wAlive = make([{ id: "Z", x: 9, z: 0, E: 50, S: 80 }]);
    const wDead = make([{ id: "Z", x: 9, z: 0, E: 0, S: 5 }]);

    const runOne = (w) => {
      const refA = observe(w, "A").nearby.find((o) => o.kind === "bush").ref;
      const refB = observe(w, "B").nearby.find((o) => o.kind === "bush").ref;
      const rec = stepTick(w, (id) => (
        id === "A" ? { op: "acquire", target: refA }
          : id === "B" ? { op: "acquire", target: refB }
          : { op: "wait" }
      ));
      return rec.get("A").ok ? "A" : "B";
    };
    const winner = runOne(wBase);
    assert.equal(runOne(wAlive), winner, `Alive distant body flipped tie-break at tick ${startTick}`);
    assert.equal(runOne(wDead), winner, `Dead distant body flipped tie-break at tick ${startTick}`);
  }
});

test("9. Visibility=0 isolates adjacent bush while permitting legal blind move (closes Audit 6a)", () => {
  const w = createWorld({
    map: ["...."],
    visibility: 0,
    bodies: [{ id: "A", x: 1, z: 0, E: 50, S: 80 }],
    sources: [{ id: "b1", kind: "bush", x: 2, z: 0, resource: "berry", edible: true, count: 1, max: 1 }],
  });
  const obs = observe(w, "A");
  assert.equal(obs.tiles.length, 1);
  assert.equal(obs.nearby.length, 0);
  assert.equal(Object.hasOwn(obs, "sense"), false);

  const recBlocked = stepTick(w, () => ({ op: "move", dir: "east" }));
  assert.equal(recBlocked.get("A").ok, false);
  assert.equal(recBlocked.get("A").reason, "blocked");

  const recOk = stepTick(w, () => ({ op: "move", dir: "west" }));
  assert.equal(recOk.get("A").ok, true);
});

test("10. Strict S<=10 lethal boundary, anchor RC decay, full conservation & placement checks (closes Audits 8 & 9)", () => {
  assert.ok(computeCapacity(100, 10.0001) > 0, "S=10.0001 must survive strictly above S<=10");
  assert.equal(computeCapacity(100, 10), 0, "S=10 must die");

  // Pre-placed berry item and non-berry items conserve cleanly.
  const w = createWorld({
    map: ["..w.."],
    visibility: 3,
    bodies: [{ id: "A", x: 0, z: 0, E: 50, S: 10.5 }],
    sources: [{ id: "b1", kind: "bush", x: 1, z: 0, resource: "berry", edible: true, count: 1, max: 1 }],
    items: [
      { id: "pre-berry", kind: "berry", edible: true, holder: "A" },
      { id: "stick-1", kind: "stick", edible: false, holder: "A" },
      { id: "fiber-1", kind: "fiber", edible: false, x: 3, z: 0 },
    ],
  });
  assert.equal(verifyInvariants(w), true);

  // Invalid water placement must throw.
  assert.throws(() => createWorld({
    map: [".w."],
    bodies: [],
    items: [{ id: "bad", kind: "stick", edible: false, x: 1, z: 0 }],
  }));

  // Tampering with non-berry item count must fail verifyInvariants.
  w.items.delete("fiber-1");
  assert.throws(() => verifyInvariants(w), /Item conservation violated/);

  // Restore fiber-1 and verify drop-on-death.
  w.items.set("fiber-1", { id: "fiber-1", gen: 1, kind: "fiber", edible: false, nutrition: null, toolSpec: null, loc: { kind: "ground", x: 3, z: 0 }, fromSource: false });
  stepTick(w, () => ({ op: "wait" }));
  assert.equal(w.bodies.get("A").alive, false);
  assert.equal(inventoryOf(w, "A").length, 0);
  assert.equal(w.items.get("stick-1").loc.kind, "ground");
  assert.equal(w.items.get("pre-berry").loc.kind, "ground");
  assert.equal(verifyInvariants(w), true);
});

test("11. VM fuel preemption (SWARM_STEP) and sandbox escapes fault safely", () => {
  // Infinite pure loop preempts to wait while peer moves normally.
  const r = runMultiCreature(
    {
      map: ["....."],
      visibility: 2,
      bodies: [
        { id: "A", x: 0, z: 0, E: 50, S: 80 },
        { id: "B", x: 2, z: 0, E: 50, S: 80 },
      ],
    },
    (id) => ({ source: id === "A" ? `while True:\n    x = 1` : `self.move("east")\nself.move("east")`, lang: "py" }),
    { totalTicks: 2, fuel: 16 }
  );
  assert.deepEqual(r.outcome.bodies[0].pos, [0, 0]);
  assert.deepEqual(r.outcome.bodies[1].pos, [4, 0]);
  assert.equal(r.stats.spentE, 6); // A paid 2 slice E; B paid 4 E (slice+move x2)

  // Sandbox escapes rejected cleanly at compile time or runtime fault.
  assert.throws(() => compile(`x = self.__proto__`, "py"), /Forbidden/);
  assert.throws(() => compile(`x = a.constructor`, "js"), /Forbidden/);
  assert.throws(() => compile(`x = 9999999999`, "py"), /bounds/);

  const badMethod = compile(`self.teleport()`, "py");
  const procBad = VM.start(badMethod);
  assert.equal(VM.resume(procBad, { sense: () => ({}) }).status, "fault");

  const rec = compile(`def f(n):\n    return f(n + 1)\nf(0)`, "py");
  const procRec = VM.start(rec);
  assert.equal(VM.resume(procRec, { sense: () => ({}) }).status, "fault");
  assert.match(procRec.error, /Call depth/i);
});

test("12. Open-world resource/tool extensibility (apple + pouch) & G20 inert-prose boundary", () => {
  // Brand-new edible resource (apple_tree -> apple) and container tool (pouch with put/take)
  // require ZERO syntax changes and ZERO new model tools.
  const cfg = {
    map: ["....."],
    visibility: 3,
    bodies: [{ id: "A", x: 1, z: 0, E: 50, S: 80, bagLimit: 3 }],
    sources: [{ id: "tree-1", kind: "apple_tree", x: 0, z: 0, resource: "apple", edible: true, count: 1, max: 1 }],
    items: [{
      id: "pouch-1",
      kind: "pouch",
      edible: false,
      x: 2,
      z: 0,
      toolSpec: { kind: "container", capacity: 2, methods: ["put", "take"] },
    }],
  };
  const src = `
v = self.sense()
pouch = None
tree = None
for o in v.nearby:
    if o.kind == "pouch":
        pouch = o
    if o.kind == "apple_tree":
        tree = o
rp = self.take(pouch)
ra = self.take(tree)
if rp.ok and ra.ok:
    put_r = pouch.put(ra)
    v2 = self.sense()
    stored_ref = None
    for it in v2.self.items:
        if it.kind == "pouch" and len(it.stored) > 0:
            stored_ref = it.stored[0]
    got_r = pouch.take(stored_ref)
    return {"put": put_r.ok, "got": got_r.ok, "kind": got_r.kind}
return {"put": False, "got": False}
`;
  const r = runMultiCreature(cfg, () => ({ source: src, lang: "py" }), { totalTicks: 5, maxTicksPerWake: 10 });
  assert.equal(r.returns.A.put, true);
  assert.equal(r.returns.A.got, true);
  assert.equal(r.returns.A.kind, "apple");
  assert.equal(storedIn(r.state, "pouch-1").length, 0);
  assert.deepEqual(r.outcome.bodies[0].bag, ["apple", "pouch"]);
  assert.equal(verifyInvariants(r.state), true);

  // Self-containment cycle must be rejected cleanly.
  const wCycle = createWorld({
    map: ["..."],
    visibility: 2,
    bodies: [{ id: "A", x: 0, z: 0, E: 50, S: 80 }],
    items: [{ id: "pouch-1", kind: "pouch", edible: false, holder: "A", toolSpec: { kind: "container", capacity: 1, methods: ["put", "take"] } }],
  });
  const pRef = observe(wCycle, "A").self.items[0].ref;
  const rCycle = stepTick(wCycle, () => ({ op: "invoke", carrier: pRef, method: "put", args: [pRef] }));
  assert.equal(rCycle.get("A").ok, false);
  assert.equal(rCycle.get("A").reason, "cycle");

  // G20 anti-regression: natural crafting prose inside invent(process=...) is inert string data.
  const g20Src = `
res = invent(
    goal="Hold one small bead with retrieval.",
    process="""def build(first, second):
    fold first into a pouch
    seal edges with second
    return pouch"""
)
return res
`;
  const compiledG20 = compile(g20Src, "py");
  const procG20 = VM.start(compiledG20);
  const resG20 = VM.resume(procG20, { sense: () => ({}), allowInvent: true });
  assert.equal(resG20.status, "return");
  assert.equal(procG20.returnValue.ok, true);
  assert.equal(procG20.returnValue.parsedAsCode, false);

  // Outer syntax error still fails cleanly with line number.
  assert.throws(() => parsePy(`def broken(\n    x = 1`), { message: /^L\d+:/ });
  assert.throws(() => parseJs(`function broken( { let x = 1; }`), { message: /^L\d+:/ });
});

test("13. Multi-tick Capability-Direct LOGOS uses strictly fewer Wakes/action than 1-call-per-Wake", () => {
  const cmp = runComparison();
  assert.equal(cmp.py_vs_js_exact_match, true);
  assert.equal(cmp.multi_vs_single_exact_match, true);
  const multi = cmp.arms.capability_direct_py;
  const single = cmp.arms.single_call_per_wake;
  assert.equal(multi.alive, single.alive);
  assert.ok(multi.totalWakes < single.totalWakes, `Expected fewer wakes (${multi.totalWakes} vs ${single.totalWakes})`);
  assert.ok(multi.actionsPerWake > single.actionsPerWake);
  // Also record that fuel=128 causes preemption on a radius-4 linear tile scan (fuel calibration finding).
  assert.ok(cmp.fuel_sensitivity_py128_harvested < multi.harvested);
});
