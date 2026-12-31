// Original offline field-audit and counterfactual ablation experiment against
// cfe3ea35c1665b5afd3b47e4e601e17176821bdf.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Adapted from genesis/experiments/world-journal.cjs (cfe3ea35c1665b5afd3b47e4e601e17176821bdf)
//   for the sustained, mixed, and idle three-Creature trajectories.
// - Directly drives unchanged genesis/creature-world.cjs and genesis/creature-logos.cjs.
// - Compared against PZ_PARALLEL (atomic simultaneous step settlement) and SWARM_STEP
//   (resumable bounded VM state).
// - Original project experiment; zero external code, zero third-party deps, zero model calls.
"use strict";

const assert = require("node:assert/strict");
const logos = require("../creature-logos.cjs");
const world = require("../creature-world.cjs");

const size = (x) => Buffer.byteLength(JSON.stringify(x), "utf8");

function baseScene() {
  return {
    map: Array(7).fill("......."),
    visibility: 2,
    initialConflictOffset: 0,
    manufacturing: true,
    bodies: [
      [2, 2],
      [4, 2],
      [3, 3],
    ].map(([x, z], i) => ({ id: "ABC"[i], x, z, S: 80, E: 40 })),
    bushes: [
      [3, 2],
      [2, 1],
      [4, 1],
      [3, 4],
    ].map(([x, z], i) => ({ id: "plant" + i, x, z, berries: 1, regenEvery: 3 })),
    items: ["stick", "fiber"].map((type) => ({ id: "C" + type, holder: "C", type })),
  };
}

function craftActiveScene() {
  return {
    map: Array(7).fill("......."),
    visibility: 2,
    initialConflictOffset: 0,
    manufacturing: true,
    bodies: [
      [2, 2],
      [4, 2],
      [3, 3],
    ].map(([x, z], i) => ({ id: "ABC"[i], x, z, S: 80, E: 40 })),
    bushes: [
      [3, 2],
      [2, 1],
      [4, 1],
      [3, 4],
    ].map(([x, z], i) => ({ id: "plant" + i, x, z, berries: 2, regenEvery: 2 })),
    items: [
      { id: "A-stick-0", holder: "A", type: "stick", qty: 3 },
      { id: "A-fiber-0", holder: "A", type: "fiber", qty: 2 },
      { id: "B-stick-0", holder: "B", type: "stick", qty: 1 },
      { id: "B-fiber-0", holder: "B", type: "fiber", qty: 1 },
    ],
  };
}

const HOOK_PROPOSE = `v = self.sense()
s = None
f = None
for it in v.self.items:
    if it.kind == "stick" and s == None:
        s = it
    if it.kind == "fiber" and f == None:
        f = it
return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")`;

function compileAccept({ inputs }) {
  return JSON.stringify({
    status: "accept",
    artifact: {
      id: "harvest_hook",
      inputs,
      steps: ["bind"],
      duration: 3,
      output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
    },
  });
}

function standardProgram(id, _view, tick) {
  if (id === "C" && !tick) return { source: HOOK_PROPOSE };
  const shared = id !== "C" && tick % 9 < 3;
  const dx = shared ? (id === "A" ? 1 : -1) : 0;
  const dz = shared ? 0 : id === "C" ? 1 : -1;
  return {
    source: `for o in self.sense().nearby:
    if o.kind == "bush" and o.dx == ${dx} and o.dz == ${dz}:
        picked = self.take(o)
        if picked.ok:
            return self.eat(picked)
        return None`,
  };
}

function stepStandard(rt, mode) {
  logos.stepRuntime(
    rt,
    (id, view, t) => {
      if (mode === "idle" || (mode === "mixed" && id === "C" && t >= 4500)) return null;
      return standardProgram(id, view, t);
    },
    { compile: compileAccept, preserveIdle: true }
  );
  for (const proc of rt.procs.values()) {
    assert.notEqual(proc.status, "fault", proc.error);
  }
}

// Active manufacturing trajectory: repeated partial+full crafting, distance-2 reap,
// eating, corpse drop of tool+berry, survivor pickup+use, ground pickup conflicts,
// and stale-ref calls. Note: A/B/C each have capacity=4, so limit live tools held
// to keep inventory slots free for berries; retire stale raw stacks via multi-craft.
function runCraftActive(sampleTicks) {
  const scene = craftActiveScene();
  const rt = logos.createCreatureRuntime(scene);
  const { state } = rt;
  let seq = 1;
  let A_lastStaleRef = null;
  let A_recipeRef = null;
  let droppedToolPicked = false;
  let cStarved = false;
  const samples = [];

  const target = sampleTicks.at(-1);
  while (state.tick < target) {
    const t = state.tick;
    const interventions = [];

    // Periodically spawn a ground stick contested by A/B (at tick % 60 === 20)
    // and replenish crafting materials for A before it starves / runs out.
    if (t === 15) {
      // Drop A's hook onto ground via starving C later; first give C a spare stick+fiber+berry-eating run
      interventions.push(
        { kind: "add_item", id: `C-stick-${seq}`, type: "stick", qty: 1, holder: "C" },
        { kind: "add_item", id: `C-fiber-${seq}`, type: "fiber", qty: 1, holder: "C" }
      );
      seq++;
    }
    if (t === 30) {
      // Force C starvation so C drops its crafted hook onto (3,3) while B is alive
      interventions.push({ kind: "set_satiety", actor: "C", S: 5 });
      cStarved = true;
    }
    if (t > 40 && t % 50 === 0 && state.bodies.get("A").alive) {
      const invA = world.inventoryOf(state, "A");
      const hasHookA = invA.filter((it) => it.tool).length;
      const hasStickA = invA.some((it) => it.type === "stick");
      const hasFiberA = invA.some((it) => it.type === "fiber");
      if (hasHookA < 2 && !hasStickA && !hasFiberA && invA.length <= 1) {
        interventions.push(
          { kind: "add_item", id: `ex-stick-${seq}`, type: "stick", qty: 3, holder: "A" },
          { kind: "add_item", id: `ex-fiber-${seq}`, type: "fiber", qty: 2, holder: "A" }
        );
        seq++;
      } else if (invA.length <= 2 && !hasFiberA && hasStickA) {
        interventions.push(
          { kind: "add_item", id: `ex-fiber-${seq}`, type: "fiber", qty: 1, holder: "A" }
        );
        seq++;
      }
      if (t === 100) {
        interventions.push({ kind: "add_item", id: `ex-drop-${seq++}`, type: "stick", qty: 1, x: 2, z: 2 });
      }
    }

    // Track a stale item ref from A (first consumed berry or crafted fiber)
    if (A_lastStaleRef === null) {
      const tbl = state.refs.get("A");
      for (const [key, local] of tbl.toLocal.entries()) {
        if (key.startsWith("item:")) {
          const it = state.items.get(key.slice(5));
          if (it && (it.loc.kind === "consumed" || it.loc.kind === "crafted_into")) {
            A_lastStaleRef = local;
            break;
          }
        }
      }
    }

    logos.stepRuntime(
      rt,
      (id, view, curTick) => {
        if (id === "A" && view.self.last?.recipeRef) {
          A_recipeRef = view.self.last.recipeRef;
        }
        const stick = view.self.items.find((it) => it.kind === "stick");
        const fiber = view.self.items.find((it) => it.kind === "fiber");
        const berry = view.self.items.find((it) => it.kind === "berry");
        const tool = view.self.items.find((it) => it.methods?.includes("reap"));

        if (id === "A" && curTick === 0) return { source: HOOK_PROPOSE };
        if (berry) {
          return {
            source: `for it in self.sense().self.items:
    if it.kind == "berry":
        return self.eat(it)`,
          };
        }
        if (id === "A" && A_lastStaleRef && curTick % 47 === 5 && view.self.S >= 35) {
          return { source: `return self.eat(${JSON.stringify(A_lastStaleRef)})` };
        }
        if (stick && fiber && view.self.items.length <= 3 && view.self.S >= 45) {
          if (id === "A" && A_recipeRef && curTick % 2 === 0) {
            return {
              source: `v = self.sense()
s = None
f = None
for it in v.self.items:
    if it.kind == "stick" and s == None:
        s = it
    if it.kind == "fiber" and f == None:
        f = it
return v.self.workshop.craft(${JSON.stringify(A_recipeRef)}, [{"item": s, "qty": 1}, {"item": f, "qty": 1}])`,
            };
          }
          if (curTick < 30 || id === "A") {
            return { source: HOOK_PROPOSE };
          }
        }
        if (id === "C" && curTick === 16) {
          return { source: HOOK_PROPOSE };
        }
        // Check if A should use its hook to reap distant bush (plant2 at (4,1) is dist 3; plant3 at (3,4) dist 3;
        // plant0 at (3,2) is dist 1; plant1 at (2,1) is dist 1). Use reap on plant0/plant1/plant2 as appropriate.
        // Wait: B(4,2) can reap plant0(3,2) at dist 1 or plant1(2,1) dist 3; A(2,2) can reap plant1(2,1) dist 1.
        // To exercise dist-2 reap, A can reap (4,2)? That's occupied. Let's have C(3,3) reap plant0? (3,3)->(3,2) is dist 1.
        // (2,2) with tool harvesting (3,2) exercises reap + toolUses!
        if (tool && curTick % 6 === 1) {
          const dx = id === "A" ? 1 : id === "B" ? -1 : 0;
          const dz = id === "C" ? 1 : 0;
          return {
            source: `v = self.sense()
t = None
for it in v.self.items:
    if it.kind == "harvest_hook":
        t = it
for o in v.nearby:
    if o.kind == "bush" and o.dx == ${dx} and o.dz == ${dz}:
        if t != None:
            r = t.reap(o)
            if r.ok:
                return self.eat(r)
            return r
return None`,
          };
        }
        if (id === "A" && !droppedToolPicked && cStarved) {
          const g = view.nearby.find((o) => o.kind === "stick" && o.dx === 0 && o.dz === 0);
          if (g) {
            droppedToolPicked = true;
            return { source: `for o in self.sense().nearby:\n    if o.kind == "stick" and o.dx == 0 and o.dz == 0:\n        return self.take(o)` };
          }
        }
        const dx = id === "A" ? 0 : id === "B" ? 0 : 0;
        const dz = id === "C" ? 1 : -1;
        return {
          source: `for o in self.sense().nearby:
    if o.kind == "bush" and o.dx == ${dx} and o.dz == ${dz}:
        picked = self.take(o)
        if picked.ok:
            return self.eat(picked)
        return None`,
        };
      },
      { compile: compileAccept, interventions, preserveIdle: true }
    );
    for (const proc of rt.procs.values()) {
      assert.notEqual(proc.status, "fault", proc.error);
    }

    if (sampleTicks.includes(state.tick)) {
      samples.push(analyze(rt, "craft_active"));
    }
  }

  const start = performance.now();
  const replayed = world.replay(scene, JSON.parse(JSON.stringify(state.journal)));
  const replayMs = Math.round(performance.now() - start);
  assert.deepEqual(replayed, state);
  return { samples, replayMs, stats: { ...state.stats } };
}

function analyze(rt, mode) {
  const raw = logos.saveRuntimeCheckpoint(rt);
  const env = JSON.parse(raw);
  const p = env.payload;
  const w = p.worldCheckpoint.payload;

  const retiredItemIds = new Set();
  const liveItems = [];
  const consumedItems = [];
  const craftedIntoItems = [];

  for (const [id, it] of w.items) {
    if (it.loc.kind === "consumed") {
      retiredItemIds.add(id);
      consumedItems.push([id, it]);
    } else if (it.loc.kind === "crafted_into") {
      retiredItemIds.add(id);
      craftedIntoItems.push([id, it]);
    } else {
      assert.ok(it.loc.kind === "body" || it.loc.kind === "ground", `Unexpected loc.kind ${it.loc.kind}`);
      liveItems.push([id, it]);
    }
  }

  // Assert zero live items, tools, bushes, bodies, or recipes are classified as retired.
  for (const [id, it] of w.items) {
    if (it.tool) assert.equal(retiredItemIds.has(id), false, `Tool ${id} must never retire`);
    if (it.loc.kind === "body" || it.loc.kind === "ground") {
      assert.equal(retiredItemIds.has(id), false, `Live item ${id} must never retire`);
    }
  }

  const liveRefs = [];
  const retiredLocalRefEntries = [];
  const retiredWorldRefEntries = [];
  for (const [bodyId, tbl] of w.refs) {
    const keptLocal = [];
    for (const entry of tbl.toLocal) {
      const [key] = entry;
      if (key.startsWith("item:") && retiredItemIds.has(key.slice(5))) {
        retiredLocalRefEntries.push(entry);
      } else {
        keptLocal.push(entry);
      }
    }
    const keptWorld = [];
    for (const entry of tbl.toWorld) {
      const [, target] = entry;
      if (target.kind === "item" && retiredItemIds.has(target.worldId)) {
        retiredWorldRefEntries.push(entry);
      } else {
        assert.ok(
          target.kind === "bush" || target.kind === "body" || !retiredItemIds.has(target.worldId),
          `Non-retired ref classified retired`
        );
        keptWorld.push(entry);
      }
    }
    assert.equal(keptLocal.length, keptWorld.length, `Ref bijection mismatch for ${bodyId}`);
    liveRefs.push([bodyId, { seq: tbl.seq, toLocal: keptLocal, toWorld: keptWorld }]);
  }

  const liveConflicts = [];
  const retiredConflicts = [];
  for (const entry of w.conflictCounts) {
    const [key] = entry;
    if (key.startsWith("item:") && retiredItemIds.has(key.slice(5))) {
      retiredConflicts.push(entry);
    } else {
      liveConflicts.push(entry);
    }
  }

  const totalItemsBytes = size(w.items);
  const liveItemsBytes = size(liveItems);
  const consumedItemsBytes = size(consumedItems);
  const craftedIntoItemsBytes = size(craftedIntoItems);

  const totalRefsBytes = size(w.refs);
  const liveRefsBytes = size(liveRefs);
  const retiredRefsBytes = totalRefsBytes - liveRefsBytes;

  const totalConflictBytes = size(w.conflictCounts);
  const liveConflictBytes = size(liveConflicts);
  const retiredConflictBytes = totalConflictBytes - liveConflictBytes;

  const journalBytes = size(w.journal);
  const eventsBytes = size(w.events);

  // Exact counterfactual ablations L0-L4 (keeping envelope structure & 64-char digests intact)
  const L0 = Buffer.byteLength(raw, "utf8");
  const wL1 = { ...w, journal: [] };
  const L1 = Buffer.byteLength(
    JSON.stringify({ ...env, payload: { ...p, worldCheckpoint: { ...p.worldCheckpoint, payload: wL1 } } }),
    "utf8"
  );
  const wL2 = { ...wL1, events: [] };
  const L2 = Buffer.byteLength(
    JSON.stringify({ ...env, payload: { ...p, worldCheckpoint: { ...p.worldCheckpoint, payload: wL2 } } }),
    "utf8"
  );
  const wL3 = { ...wL2, items: liveItems };
  const L3 = Buffer.byteLength(
    JSON.stringify({ ...env, payload: { ...p, worldCheckpoint: { ...p.worldCheckpoint, payload: wL3 } } }),
    "utf8"
  );
  const wL4 = { ...wL3, refs: liveRefs, conflictCounts: liveConflicts };
  const L4 = Buffer.byteLength(
    JSON.stringify({ ...env, payload: { ...p, worldCheckpoint: { ...p.worldCheckpoint, payload: wL4 } } }),
    "utf8"
  );

  // Decompose remaining L4 components
  const remaining = {
    config: size(w.config),
    bodies: size(w.bodies),
    bushes: size(w.bushes),
    recipes: size(w.recipes),
    craftOutcomes: size(w.craftOutcomes),
    ledger: size(w.ledger),
    stats: size(w.stats),
    procs: size(p.procs),
    runtimeMeta: size({ spawns: p.spawns, wakes: p.wakes, actions: p.actions, returns: p.returns }),
  };

  return {
    mode,
    tick: w.tick,
    fits4MiB: L0 <= logos.MAX_RUNTIME_BYTES,
    counts: {
      totalItems: w.items.length,
      liveItems: liveItems.length,
      consumedItems: consumedItems.length,
      craftedIntoItems: craftedIntoItems.length,
      retiredRefs: retiredLocalRefEntries.length,
      liveConflicts: liveConflicts.length,
      retiredConflicts: retiredConflicts.length,
      journal: w.journal.length,
      events: w.events.length,
    },
    bytes: {
      runtime: L0,
      journal: journalBytes,
      events: eventsBytes,
      items: totalItemsBytes,
      liveItems: liveItemsBytes,
      consumedItems: consumedItemsBytes,
      craftedIntoItems: craftedIntoItemsBytes,
      refs: totalRefsBytes,
      liveRefs: liveRefsBytes,
      retiredRefs: retiredRefsBytes,
      conflicts: totalConflictBytes,
      liveConflicts: liveConflictBytes,
      retiredConflicts: retiredConflictBytes,
      L0,
      L1,
      L2,
      L3,
      L4,
      l4ReductionPct: +((1 - L4 / L0) * 100).toFixed(3),
    },
    remaining,
  };
}

function runStandard(mode, sampleTicks) {
  const scene = baseScene();
  const rt = logos.createCreatureRuntime(scene);
  const { state } = rt;
  const samples = [];
  for (const target of sampleTicks) {
    while (state.tick < target) stepStandard(rt, mode);
    samples.push(analyze(rt, mode));
  }
  const start = performance.now();
  const replayed = world.replay(scene, JSON.parse(JSON.stringify(state.journal)));
  const replayMs = Math.round(performance.now() - start);
  assert.deepEqual(replayed, state);
  return { samples, replayMs, stats: { ...state.stats } };
}

console.log(JSON.stringify({ node: process.version, sqlite: process.versions.sqlite, maxRuntimeBytes: logos.MAX_RUNTIME_BYTES }));

for (const fn of [
  () => runStandard("sustained", [1000, 4500, 7798, 10100, 15000]),
  () => runStandard("mixed", [1000, 4500, 9486, 13200, 15000]),
  () => runStandard("idle", [4500, 148257]),
  () => runCraftActive([50, 500, 2000]),
]) {
  const res = fn();
  for (const s of res.samples) {
    console.log(JSON.stringify(s));
  }
  console.log(JSON.stringify({ summary: res.samples[0].mode, replayMs: res.replayMs, stats: res.stats }));
}
