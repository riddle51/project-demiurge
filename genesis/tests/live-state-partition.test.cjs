// Comprehensive offline acceptance, boundary, tamper, and Windows SIGKILL recovery tests
// for genesis/creature-live-store.cjs and the opt-in live-state hooks in
// genesis/creature-world.cjs and genesis/creature-logos.cjs.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original project test suite built on cfe3ea35c1665b5afd3b47e4e601e17176821bdf.
// - Reuses the real Windows child.kill("SIGKILL") + ARMED/Atomics.wait pattern from
//   genesis/tests/persistent-runtime.test.cjs.
// - Zero real LLM/compiler/provider calls, zero edits to frozen experiments.
"use strict";

const assert = require("node:assert/strict");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");
const liveStore = require("../creature-live-store.cjs");

const WORKER = path.join(__dirname, "live-state-worker.cjs");

function withTempDb(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-live-"));
  const dbPath = path.join(dir, "live.db");
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  let res;
  try {
    res = fn(dbPath, dir);
  } catch (err) {
    cleanup();
    throw err;
  }
  if (res && typeof res.then === "function") return res.finally(cleanup);
  cleanup();
  return res;
}

function runWorker(dbPath, command, arg = {}) {
  const res = cp.spawnSync(process.execPath, [WORKER, dbPath, command, JSON.stringify(arg)], {
    encoding: "utf8",
    timeout: 20000,
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP },
  });
  assert.equal(res.status, 0, `worker ${command} failed: ${res.stderr}`);
  return JSON.parse(res.stdout.trim());
}

function runWorkerKilled(dbPath, command, arg = {}) {
  return new Promise((resolve, reject) => {
    const child = cp.spawn(process.execPath, [WORKER, dbPath, command, JSON.stringify(arg)], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP },
    });
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = setTimeout(() => {
      if (!killed) child.kill("SIGKILL");
      reject(new Error(`Timed out waiting for ARMED: stdout=${stdout} stderr=${stderr}`));
    }, 10000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      if (!killed && stdout.includes("ARMED")) {
        killed = true;
        assert.equal(child.kill("SIGKILL"), true);
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, killed });
    });
  });
}

function acceptCompile({ duration = 3, maxUses = null } = {}) {
  return ({ inputs }) =>
    JSON.stringify({
      status: "accept",
      artifact: {
        id: "harvest_hook",
        inputs,
        steps: ["bind"],
        duration,
        output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses },
      },
    });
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

function sustainedScene() {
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

function sustainedProgram(id, _view, tick) {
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

function canonicalComparable(state) {
  const mapSorted = (m) => [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return {
    tick: state.tick,
    bodies: [...state.bodies.entries()],
    bushes: [...state.bushes.entries()],
    recipes: state.manufacturing?.enabled ? mapSorted(state.recipes) : [],
    craftOutcomes: state.manufacturing?.enabled ? state.craftOutcomes : [],
    nextWorldItemSeq: state.nextWorldItemSeq,
    stats: state.stats,
  };
}

// 1. Sustained 3-body parity & flat live head
test("1. active three-body sustained run matches unmodified runtime with flat live head and full/streaming replay", () => {
  withTempDb((dbPath) => {
    const cfg = sustainedScene();
    const compile = acceptCompile();
    const init = liveStore.initLiveStore(dbPath, cfg);
    const ref = logos.createCreatureRuntime(cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      let maxHeadBytes = init.headBytes;
      for (let t = 0; t < 120; t++) {
        logos.stepRuntime(ref, sustainedProgram, { compile, preserveIdle: true });
        const step = liveStore.stepLiveStore(db, sustainedProgram, { compile, preserveIdle: true });
        if (step.headBytes > maxHeadBytes) maxHeadBytes = step.headBytes;
        assert.ok(step.headBytes < 12000, `head grew unexpectedly: ${step.headBytes}`);
      }
      assert.ok(maxHeadBytes < 12000);
      const info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.tick, 120);
      assert.deepEqual(canonicalComparable(info.runtime.state), canonicalComparable(ref.state));
      assert.equal(world.fingerprint(info.runtime.state), world.fingerprint(ref.state));
      assert.ok(info.runtime.state.items.size <= 3);
      assert.ok(info.counts.retiredItems >= 100);
      assert.equal(info.counts.retiredItems, info.counts.retiredRefs);

      const v = liveStore.verifyLiveArchive(db);
      assert.equal(v.ok, true);
      const full = liveStore.replayLiveArchive(db, { mode: "full" });
      assert.equal(full.ok, true);
      assert.equal(full.fingerprint, world.fingerprint(ref.state));
      const stream = liveStore.replayLiveArchive(db, { mode: "streaming" });
      assert.equal(stream.ok, true);
      assert.equal(stream.fingerprint, world.fingerprint(ref.state));
    } finally {
      db.close();
    }
  });
});

// 2. Manufacturing, partial+full consumption, multi-craft stack retirement, corpse drop, survivor reuse, pickup conflict
test("2. partial/full multi-craft stack retirement, corpse drop, survivor tool/berry reuse, and pickup conflict archiving", () => {
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      halfLife: 16,
      initialConflictOffset: 0,
      manufacturing: true,
      bodies: [
        { id: "A", x: 2, z: 2, S: 80, E: 40 },
        { id: "B", x: 4, z: 2, S: 80, E: 40 },
        { id: "C", x: 3, z: 3, S: 80, E: 40 },
      ],
      bushes: [
        { id: "plant0", x: 4, z: 1, berries: 2, regenEvery: 3 },
        { id: "plant1", x: 2, z: 4, berries: 2, regenEvery: 3 },
      ],
      items: [
        { id: "twig", type: "stick", qty: 3, holder: "A" },
        { id: "cord1", type: "fiber", qty: 2, holder: "A" },
        { id: "A-berry-keep", type: "berry", qty: 1, holder: "A" },
        { id: "ground-berry", type: "berry", qty: 1, x: 3, z: 2 },
      ],
    };
    const compile = acceptCompile({ duration: 2 });
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      // Tick 0->1: A proposes hook1 using stick(1) + fiber(2) (partial stick, full fiber).
      // B and C contest ground-berry at (3,2) -> pickup conflict on item:ground-berry!
      liveStore.stepLiveStore(
        db,
        (id) => {
          if (id === "A") {
            return {
              source: `v = self.sense()
for it in v.self.items:
    if it.kind == "stick":
        s = it
    if it.kind == "fiber":
        f = it
return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 2}], "bind", "hook1")`,
            };
          }
          if (id === "B" || id === "C") {
            const dx = id === "B" ? -1 : 0;
            const dz = id === "B" ? 0 : -1;
            return {
              source: `for o in self.sense().nearby:
    if o.kind == "berry" and o.dx == ${dx} and o.dz == ${dz}:
        return self.take(o)`,
            };
          }
          return null;
        },
        {
          compile: ({ inputs }) =>
            JSON.stringify({
              status: "accept",
              artifact: {
                id: "harvest_hook",
                inputs,
                steps: ["bind"],
                duration: 2,
                output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
              },
            }),
        }
      );

      // Tick 1->2: A's hook1 completes (due 2). cord1 retires; twig (qty=2) stays LIVE!
      // B returns from take on tick 1->2, then eats ground-berry on tick 2->3 and returns on tick 3->4.
      liveStore.stepLiveStore(db, () => null, { compile });
      liveStore.stepLiveStore(
        db,
        (id) => {
          if (id === "B") {
            return {
              source: `for it in self.sense().self.items:
    if it.kind == "berry":
        return self.eat(it)`,
            };
          }
          return null;
        },
        { compile }
      );
      // Let B's VM return so ground-berry unpins and retires with its conflictCount
      liveStore.stepLiveStore(db, () => null, { compile });

      let info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.stats.pickupConflicts, 1);
      assert.equal(info.runtime.state.items.has("cord1"), false, "cord1 must retire after full consumption");
      assert.equal(info.runtime.state.items.get("twig").qty, 2, "twig must stay live with remainder 2");
      assert.equal(info.runtime.state.items.has("ground-berry"), false, "contested ground-berry must retire after eating");
      assert.equal(info.counts.retiredConflicts, 1, "item:ground-berry conflictCount must archive");
      assert.equal(info.runtime.state.conflictCounts.has("item:ground-berry"), false);
      const hook1 = world.inventoryOf(info.runtime.state, "A").find((it) => it.tool);
      assert.ok(hook1);
      const recipeRef = world.recipeRefFor(hook1.tool.signature);
      const hook1Id = hook1.id;

      // Add cord2 (fiber qty=1) on tick 4 so A can observe it on tick 5, then craft hook2 using remaining twig(qty=2).
      liveStore.stepLiveStore(db, () => null, {
        compile,
        interventions: [{ kind: "add_item", id: "cord2", type: "fiber", qty: 1, holder: "A" }],
      });
      liveStore.stepLiveStore(
        db,
        (id) => {
          if (id === "A") {
            return {
              source: `v = self.sense()
for it in v.self.items:
    if it.kind == "stick":
        s = it
    if it.kind == "fiber":
        f = it
return v.self.workshop.propose([{"item": s, "qty": 2}, {"item": f, "qty": 1}], "bind", "hook2")`,
            };
          }
          return null;
        },
        { compile }
      );
      // Tick to complete hook2: twig (qty=2) AND cord2 (qty=1) both retire!
      liveStore.stepLiveStore(db, () => null, { compile });
      liveStore.stepLiveStore(db, () => null, { compile });
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.stats.craftsCompleted, 2);
      assert.equal(info.runtime.state.items.has("twig"), false, "twig must retire after hook2 consumes remainder");
      assert.equal(info.runtime.state.items.has("cord2"), false);
      assert.equal(info.runtime.state.partition.archivedCraftedCount, 3); // cord1, twig, cord2
      assert.ok(recipeRef);

      // Move A east to (3,2) so corpse drop at (3,2) is adjacent to B at (4,2)?
      // Actually place a berry in A, then force A starvation at (2,2) -> drops hook1, hook2, A-berry-keep!
      // Verify NONE of the dropped items retire.
      liveStore.stepLiveStore(db, () => null, {
        compile,
        interventions: [{ kind: "set_satiety", actor: "A", S: 5 }],
      });
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.bodies.get("A").alive, false);
      const hook2 = [...info.runtime.state.items.values()].find((it) => it.tool && it.id !== hook1Id);
      assert.ok(hook2);
      assert.deepEqual(info.runtime.state.items.get(hook1Id).loc, { kind: "ground", x: 2, z: 2 });
      assert.deepEqual(info.runtime.state.items.get(hook2.id).loc, { kind: "ground", x: 2, z: 2 });
      assert.deepEqual(info.runtime.state.items.get("A-berry-keep").loc, { kind: "ground", x: 2, z: 2 });
      const deadASeqBefore = info.runtime.state.refs.get("A").seq.item;

      // Move C from (3,3) -> (2,3) -> (2,2) is wait: C at (3,3), move west to (2,3), distance 1 to (2,2)!
      liveStore.stepLiveStore(
        db,
        (id) => (id === "C" ? { source: 'return self.move("west")' } : null),
        { compile }
      );
      liveStore.stepLiveStore(db, () => null, { compile });

      // C picks up dropped hook1 at (2,2) (dist 1) AND picks up A-berry-keep and eats it!
      liveStore.stepLiveStore(
        db,
        (id) => {
          if (id === "C") {
            return {
              source: `for o in self.sense().nearby:
    if o.kind == "harvest_hook" and o.dx == 0 and o.dz == -1:
        return self.take(o)`,
            };
          }
          return null;
        },
        { compile }
      );
      // C uses hook1 to reap plant1 at (2,4)? C is at (2,3), plant1 is at (2,4) (dist 1); let's reap plant1 with hook1!
      liveStore.stepLiveStore(db, () => null, { compile });
      liveStore.stepLiveStore(
        db,
        (id) => {
          if (id === "C") {
            return {
              source: `v = self.sense()
h = None
for it in v.self.items:
    if it.kind == "harvest_hook":
        h = it
for o in v.nearby:
    if o.kind == "bush" and o.dx == 0 and o.dz == 1:
        return h.reap(o)`,
            };
          }
          return null;
        },
        { compile }
      );
      liveStore.stepLiveStore(db, () => null, { compile });
      // C picks up A-berry-keep and eats it -> A-berry-keep retires, retiring dead A's ref too while preserving A.seq!
      liveStore.stepLiveStore(
        db,
        (id) => {
          if (id === "C") {
            return {
              source: `for o in self.sense().nearby:
    if o.kind == "berry" and o.dx == 0 and o.dz == -1:
        b = self.take(o)
        if b.ok:
            return self.eat(b)
        return b`,
            };
          }
          return null;
        },
        { compile }
      );
      liveStore.stepLiveStore(db, () => null, { compile });
      liveStore.stepLiveStore(db, () => null, { compile });

      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.items.has("A-berry-keep"), false, "dropped berry eaten by survivor must retire");
      assert.equal(info.runtime.state.items.get(hook1Id).loc.kind, "body");
      assert.equal(info.runtime.state.items.get(hook1Id).loc.id, "C");
      assert.equal(info.runtime.state.items.get(hook1Id).tool.uses, 1);
      assert.equal(info.runtime.state.refs.get("A").seq.item, deadASeqBefore, "dead actor seq must remain monotonic");
      assert.equal(info.runtime.state.refs.get("A").toLocal.has("item:A-berry-keep"), false);

      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);
    } finally {
      db.close();
    }
  });
});

// 3. Grants, pending craft jobs, and exhausted tools
test("3. revoked grants, pending craft jobs, and exhausted tools preserve exact lifecycle and stay live when required", () => {
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      initialConflictOffset: 0,
      manufacturing: { enabled: true, proposeDuration: 2, craftDuration: 3 },
      bodies: [
        { id: "A", x: 2, z: 2, S: 80, E: 40 },
        { id: "B", x: 4, z: 2, S: 80, E: 40 },
      ],
      bushes: [{ id: "plant0", x: 3, z: 2, berries: 2, regenEvery: 5 }],
      items: [
        { id: "s1", type: "stick", qty: 1, holder: "A" },
        { id: "f1", type: "fiber", qty: 1, holder: "A" },
        { id: "b1", type: "berry", qty: 1, holder: "A" },
      ],
    };
    const compile = acceptCompile({ duration: 3, maxUses: 1 });
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      // Tick 0->1: A starts crafting hook with maxUses=1
      liveStore.stepLiveStore(db, (id) => (id === "A" ? { source: HOOK_PROPOSE } : null), { compile });
      // Tick 1->2: Exogenously transfer A's pinned berry b1 to B and have B eat b1 while A's job is active?
      // Even better: check pinned craft parts s1/f1 stay live, revoke make on A -> job interrupts at due tick 3.
      liveStore.stepLiveStore(db, () => null, {
        compile,
        interventions: [
          { kind: "transfer_item", itemId: "b1", toBody: "B" },
          { kind: "revoke_grant", actor: "A", grant: "make" },
        ],
      });
      // B eats b1 while A is still busy; A's craft interrupts at tick 3 with unauthorized.
      liveStore.stepLiveStore(
        db,
        (id) => (id === "B" ? { source: 'for it in self.sense().self.items:\n    if it.kind == "berry":\n        return self.eat(it)' } : null),
        { compile }
      );
      // Let B's VM finish RETURN so b1 unpins and retires.
      let info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.items.has("b1"), true, "b1 must stay pinned until B's VM returns");
      liveStore.stepLiveStore(db, () => null, { compile });
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.bodies.get("A").lastResult.reason, "unauthorized");
      assert.equal(info.runtime.state.items.has("s1"), true);
      assert.equal(info.runtime.state.items.has("f1"), true);
      assert.equal(info.runtime.state.items.has("b1"), false);

      // Now test compiling job pinned part across transfer & eat on a separate fresh DB below.
      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);
    } finally {
      db.close();
    }
  });

  // Exhausted tool (maxUses: 1) stays LIVE and returns "exhausted" on reuse; revoke_grant("use") returns "unauthorized".
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      manufacturing: { enabled: true, proposeDuration: 2, craftDuration: 2 },
      bodies: [
        { id: "A", x: 2, z: 2, S: 80, E: 40 },
        { id: "B", x: 4, z: 2, S: 80, E: 40 },
      ],
      bushes: [{ id: "plant0", x: 3, z: 2, berries: 3, regenEvery: 5 }],
      items: [
        { id: "s1", type: "stick", qty: 1, holder: "A" },
        { id: "f1", type: "fiber", qty: 1, holder: "A" },
      ],
    };
    const compile = acceptCompile({ duration: 2, maxUses: 1 });
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      liveStore.stepLiveStore(db, (id) => (id === "A" ? { source: HOOK_PROPOSE } : null), { compile });
      liveStore.stepLiveStore(db, () => null, { compile });
      liveStore.stepLiveStore(db, () => null, { compile });
      // Use once -> reaches maxUses=1
      liveStore.stepLiveStore(
        db,
        (id) =>
          id === "A"
            ? {
                source: `v = self.sense()
for it in v.self.items:
    if it.kind == "harvest_hook":
        h = it
for o in v.nearby:
    if o.kind == "bush":
        return h.reap(o)`,
              }
            : null,
        { compile }
      );
      liveStore.stepLiveStore(db, () => null, { compile });
      let info = liveStore.inspectLiveStore(db);
      const tool = world.inventoryOf(info.runtime.state, "A").find((it) => it.tool);
      assert.ok(tool, "exhausted tool must remain live");
      assert.equal(tool.tool.uses, 1);
      assert.equal(tool.tool.maxUses, 1);

      // Reuse -> exhausted
      liveStore.stepLiveStore(
        db,
        (id) =>
          id === "A"
            ? {
                source: `v = self.sense()
for it in v.self.items:
    if it.kind == "harvest_hook":
        h = it
for o in v.nearby:
    if o.kind == "bush":
        return h.reap(o)`,
              }
            : null,
        { compile }
      );
      liveStore.stepLiveStore(db, () => null, { compile });
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.bodies.get("A").lastResult.reason, "exhausted");
      assert.equal(info.runtime.state.items.has(tool.id), true);

      // Revoke use -> unauthorized
      liveStore.stepLiveStore(
        db,
        (id) =>
          id === "A"
            ? {
                source: `v = self.sense()
for it in v.self.items:
    if it.kind == "harvest_hook":
        h = it
for o in v.nearby:
    if o.kind == "bush":
        return h.reap(o)`,
              }
            : null,
        { compile, interventions: [{ kind: "revoke_grant", actor: "A", grant: "use" }] }
      );
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.bodies.get("A").lastResult.reason, "unauthorized");
      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);
    } finally {
      db.close();
    }
  });

  // Cross-actor pinned craft job part: A's pending craft pins s1; s1 is transferred to B
  // and B crafts it into B's tool (loc.kind="crafted_into"). s1 must stay live until A's job interrupts.
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      halfLife: 16,
      manufacturing: { enabled: true, proposeDuration: 2, craftDuration: 4 },
      bodies: [
        { id: "A", x: 2, z: 2, S: 80, E: 40 },
        { id: "B", x: 4, z: 2, S: 80, E: 40 },
      ],
      bushes: [{ id: "plant0", x: 3, z: 2, berries: 2, regenEvery: 5 }],
      items: [
        { id: "shared-s", type: "stick", qty: 1, holder: "A" },
        { id: "a-f", type: "fiber", qty: 1, holder: "A" },
        { id: "b-f", type: "fiber", qty: 1, holder: "B" },
      ],
    };
    const compileFastB = (() => {
      let n = 0;
      return ({ inputs }) => {
        n += 1;
        return JSON.stringify({
          status: "accept",
          artifact: {
            id: "harvest_hook",
            inputs,
            steps: n === 1 ? ["bind"] : ["shape", "bind"],
            duration: n === 1 ? 4 : 1,
            output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
          },
        });
      };
    })();
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      // Tick 0->1: A proposes (duration 4, due tick 4) pinning shared-s + a-f.
      liveStore.stepLiveStore(db, (id) => (id === "A" ? { source: HOOK_PROPOSE } : null), { compile: compileFastB });
      // Tick 1->2: transfer shared-s from A to B while A is mid-craft (due tick 4).
      liveStore.stepLiveStore(db, () => null, {
        compile: compileFastB,
        interventions: [{ kind: "transfer_item", itemId: "shared-s", toBody: "B" }],
      });
      // Tick 2->3: B proposes using shared-s + b-f (duration 1, due tick 3 -> completes on tick 3!).
      liveStore.stepLiveStore(db, (id) => (id === "B" ? { source: HOOK_PROPOSE } : null), { compile: compileFastB });
      let info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.items.get("shared-s").loc.kind, "crafted_into");
      assert.equal(info.runtime.state.bodies.get("A").job.kind, "craft");
      assert.equal(info.runtime.state.items.has("shared-s"), true, "shared-s must stay pinned by A's pending craft job");

      // Tick 3->4: A's craft job settles and interrupts (inaccessible); shared-s stays pinned by A's VM locals until A executes RETURN.
      liveStore.stepLiveStore(db, () => null, { compile: compileFastB });
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.bodies.get("A").lastResult.reason, "inaccessible");
      assert.equal(info.runtime.state.items.has("shared-s"), true, "shared-s must stay pinned until A's VM returns");

      // Tick 4->5: A's VM executes RETURN -> shared-s now unpins and retires!
      liveStore.stepLiveStore(db, () => null, { compile: compileFastB });
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.items.has("shared-s"), false, "shared-s must retire after A's job interrupts and VM returns");
      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);
    } finally {
      db.close();
    }
  });
});

// 4. VM-suspended references NEVER prematurely retired (single-actor and cross-actor)
test("4. single-actor and cross-actor active VM locals pin retired items and refs until VM terminates", () => {
  // 4a. Single-actor: VM holds s, f, picked across craft completion and eat -> retire only on return tick.
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      manufacturing: { enabled: true, proposeDuration: 2, craftDuration: 2 },
      bodies: [{ id: "A", x: 2, z: 2, S: 80, E: 40 }],
      bushes: [{ id: "plant0", x: 3, z: 2, berries: 2, regenEvery: 5 }],
      items: [
        { id: "twig", type: "stick", qty: 1, holder: "A" },
        { id: "cord", type: "fiber", qty: 1, holder: "A" },
      ],
    };
    const compile = acceptCompile({ duration: 2 });
    const prog = `v = self.sense()
for it in v.self.items:
    if it.kind == "stick":
        s = it
    if it.kind == "fiber":
        f = it
made = v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "hook")
for o in self.sense().nearby:
    if o.kind == "bush":
        picked = made.reap(o)
self.eat(picked)
return [s.ref, f.ref, picked.ref]`;
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      // tick 0->1: propose (awaiting_settlement)
      liveStore.stepLiveStore(db, () => ({ source: prog }), { compile });
      // tick 1->2: craft completes! twig/cord become crafted_into, BUT s/f are still in A's active VM locals!
      liveStore.stepLiveStore(db, () => null, { compile });
      let info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.items.get("twig").loc.kind, "crafted_into");
      assert.equal(info.runtime.state.items.get("cord").loc.kind, "crafted_into");
      assert.equal(info.runtime.state.refs.get("A").toLocal.has("item:twig"), true);
      assert.equal(info.runtime.state.refs.get("A").toLocal.has("item:cord"), true);
      assert.equal(info.counts.retiredItems, 0, "twig/cord must stay pinned while VM is active");

      // tick 2->3: reap
      liveStore.stepLiveStore(db, () => null, { compile });
      // tick 3->4: eat (berry becomes consumed, STILL pinned because VM runs return on next tick!)
      liveStore.stepLiveStore(db, () => null, { compile });
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.counts.retiredItems, 0, "berry+twig+cord must stay pinned until VM finishes");

      // tick 4->5: VM executes RETURN -> now twig, cord, AND berry retire together!
      liveStore.stepLiveStore(db, () => null, { compile });
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.procs.get("A").status, "return");
      assert.equal(info.counts.retiredItems, 3);
      assert.equal(info.counts.retiredRefs, 3);
      assert.equal(info.runtime.state.items.has("twig"), false);
      assert.equal(info.runtime.state.items.has("cord"), false);

      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);
    } finally {
      db.close();
    }
  });

  // 4b. Cross-actor: B's suspended VM holds ground-berry ref in locals; A picks up and eats it.
  // Berry + B's ref must remain pinned while B's VM is active, and retire once B's VM terminates.
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      manufacturing: true,
      bodies: [
        { id: "A", x: 2, z: 2, S: 80, E: 40 },
        { id: "B", x: 4, z: 2, S: 80, E: 40 },
      ],
      bushes: [],
      items: [{ id: "shared-berry", type: "berry", qty: 1, x: 3, z: 2 }],
    };
    const bProg = `for o in self.sense().nearby:
    if o.kind == "berry":
        held = o
self.wait()
self.wait()
return held.ref`;
    const aProg = `for o in self.sense().nearby:
    if o.kind == "berry":
        p = self.take(o)
        if p.ok:
            return self.eat(p)
        return p`;
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      // Tick 0->1: B saves ground-berry into `held` and waits; A takes shared-berry.
      liveStore.stepLiveStore(db, (id) => (id === "B" ? { source: bProg } : { source: aProg }));
      // Tick 1->2: A eats shared-berry; B still waiting with `held` in locals!
      liveStore.stepLiveStore(db, () => null);
      let info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.items.get("shared-berry").loc.kind, "consumed");
      assert.equal(info.runtime.state.refs.get("B").toLocal.has("item:shared-berry"), true);
      assert.equal(info.counts.retiredItems, 0, "cross-actor VM ref must pin consumed berry");

      // Tick 2->3: B executes return -> shared-berry and BOTH A/B refs retire!
      liveStore.stepLiveStore(db, () => null);
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.procs.get("B").status, "return");
      assert.equal(info.counts.retiredItems, 1);
      assert.equal(info.counts.retiredRefs, 2);
      assert.equal(info.runtime.state.items.has("shared-berry"), false);
      assert.equal(info.runtime.state.refs.get("A").toLocal.has("item:shared-berry"), false);
      assert.equal(info.runtime.state.refs.get("B").toLocal.has("item:shared-berry"), false);

      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);
    } finally {
      db.close();
    }
  });
});

// 5. Stale ref non-reusability & exact reason-code parity vs unmodified world.stepTick
test("5. stale ref reason-code parity, monotonic non-reuse of IDs/refs, and add_item retired ID rejection", () => {
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      halfLife: 64,
      manufacturing: { enabled: true, proposeDuration: 2, craftDuration: 2 },
      bodies: [
        { id: "A", x: 2, z: 2, S: 80, E: 40 },
        { id: "B", x: 4, z: 2, S: 80, E: 40 },
      ],
      bushes: [{ id: "plant0", x: 3, z: 2, berries: 2, regenEvery: 5 }],
      items: [
        { id: "twig", type: "stick", qty: 1, holder: "A" },
        { id: "cord", type: "fiber", qty: 1, holder: "A" },
        { id: "spare-stick", type: "stick", qty: 1, holder: "A" },
      ],
    };
    const compile = acceptCompile({ duration: 2 });
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      // Harvest & eat a berry, and craft hook from twig+cord in BOTH worlds identically.
      const setupProg = (id) => {
        if (id !== "A") return null;
        return {
          source: `for o in self.sense().nearby:
    if o.kind == "bush":
        p = self.take(o)
        return self.eat(p)`,
        };
      };
      const refRt = logos.createCreatureRuntime(cfg);
      for (let i = 0; i < 3; i++) {
        logos.stepRuntime(refRt, setupProg, { compile, preserveIdle: true });
        liveStore.stepLiveStore(db, setupProg, { compile, preserveIdle: true });
      }
      const craftProgClean = (id) =>
        id === "A"
          ? {
              source: `v = self.sense()
s = None
f = None
for it in v.self.items:
    if it.kind == "stick" and s == None:
        s = it
    if it.kind == "fiber":
        f = it
return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "hook")`,
            }
          : null;
      for (let i = 0; i < 3; i++) {
        logos.stepRuntime(refRt, craftProgClean, { compile, preserveIdle: true });
        liveStore.stepLiveStore(db, craftProgClean, { compile, preserveIdle: true });
      }

      const info = liveStore.inspectLiveStore(db);
      const staleBerryRef = refRt.state.refs.get("A").toLocal.get("item:wberry-0001");
      const staleStickRef = refRt.state.refs.get("A").toLocal.get("item:twig");
      const staleFiberRef = refRt.state.refs.get("A").toLocal.get("item:cord");
      assert.ok(staleBerryRef && staleStickRef && staleFiberRef);
      assert.equal(info.runtime.state.items.has("wberry-0001"), false);
      assert.equal(info.runtime.state.items.has("twig"), false);
      assert.equal(info.runtime.state.items.has("cord"), false);

      const recipeRef = world.recipeRefFor([...info.runtime.state.recipes.keys()][0]);
      const seqBefore = info.runtime.state.refs.get("A").seq.item;
      const worldSeqBefore = info.runtime.state.nextWorldItemSeq;

      const checks = [
        { name: "pickup(stale)", prog: `return self.take(${JSON.stringify(staleBerryRef)})`, expected: "unavailable" },
        { name: "pickup(unassigned)", prog: `return self.take("it-999")`, expected: "no_target" },
        { name: "eat(stale)", prog: `return self.eat(${JSON.stringify(staleBerryRef)})`, expected: "unavailable" },
        {
          name: "stale.reap(bush)",
          prog: `for o in self.sense().nearby:\n    if o.kind == "bush":\n        return {"ref": ${JSON.stringify(staleStickRef)}, "methods": ["reap"]}.reap(o)`,
          expected: "unavailable",
        },
        {
          name: "propose(stale)",
          prog: `return self.sense().self.workshop.propose([{"item": ${JSON.stringify(staleFiberRef)}, "qty": 1}], "bind", "x")`,
          expected: "inaccessible",
        },
        {
          name: "propose(unassigned)",
          prog: `return self.sense().self.workshop.propose([{"item": "it-999", "qty": 1}], "bind", "x")`,
          expected: "missing_materials",
        },
        {
          name: "craft(stale)",
          prog: `return self.sense().self.workshop.craft(${JSON.stringify(recipeRef)}, [{"item": ${JSON.stringify(staleStickRef)}, "qty": 1}])`,
          expected: "inaccessible",
        },
      ];

      for (const c of checks) {
        // Run up to 3 ticks so any cooldown/return clears cleanly in both worlds
        for (let step = 0; step < 3; step++) {
          const fn = (id) => (id === "A" && step === 0 ? { source: c.prog } : null);
          logos.stepRuntime(refRt, fn, { compile, preserveIdle: true });
          liveStore.stepLiveStore(db, fn, { compile, preserveIdle: true });
        }
        const liveRes = liveStore.inspectLiveStore(db).runtime.state.bodies.get("A").lastResult;
        const refRes = refRt.state.bodies.get("A").lastResult;
        assert.equal(liveRes.reason, c.expected, c.name);
        assert.equal(refRes.reason, c.expected, `${c.name} must match unpartitioned world`);
      }

      // Next harvested berry must get seqBefore + 1 and worldSeqBefore (zero ID/ref reuse)
      liveStore.stepLiveStore(
        db,
        (id) => (id === "A" ? { source: 'for o in self.sense().nearby:\n    if o.kind == "bush":\n        return self.take(o)' } : null),
        { compile, preserveIdle: true }
      );
      const afterHarvest = liveStore.inspectLiveStore(db).runtime.state;
      const expectedWorldId = `wberry-${String(worldSeqBefore).padStart(4, "0")}`;
      assert.equal(afterHarvest.items.has(expectedWorldId), true);
      assert.equal(afterHarvest.refs.get("A").toLocal.get(`item:${expectedWorldId}`), `it-${seqBefore + 1}`);

      // Exogenous add_item attempting to reuse retired IDs must throw
      for (const retiredId of ["twig", "cord", "wberry-0001"]) {
        assert.throws(
          () =>
            liveStore.stepLiveStore(db, () => null, {
              compile,
              interventions: [{ kind: "add_item", id: retiredId, type: "stick", qty: 1, x: 1, z: 1 }],
            }),
          /Duplicate item in add_item/
        );
      }

      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);
    } finally {
      db.close();
    }
  });
});

// 6. Format isolation (no forged v1 checkpoint) & tamper rejection on live_head and all 5 archive tables
test("6. format isolation and fail-closed tamper rejection across live head and all five archive tables", () => {
  withTempDb((dbPath) => {
    const cfg = sustainedScene();
    const compile = acceptCompile();
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      for (let i = 0; i < 15; i++) {
        liveStore.stepLiveStore(db, sustainedProgram, { compile, preserveIdle: true });
      }
      const rawLiveHead = db.prepare("SELECT envelope FROM live_head WHERE id = 1").get().envelope;
      const parsedLiveHead = JSON.parse(rawLiveHead);
      const rawLiveWorld = JSON.stringify(parsedLiveHead.payload.liveWorldState);

      // Cross-format rejection
      assert.throws(() => logos.loadRuntimeCheckpoint(rawLiveHead), /Invalid runtime checkpoint format/);
      assert.throws(() => world.loadCheckpoint(rawLiveWorld), /Invalid checkpoint format/);

      const v1Rt = logos.createCreatureRuntime(cfg);
      const v1Raw = logos.saveRuntimeCheckpoint(v1Rt);
      const v1WorldRaw = world.saveCheckpoint(v1Rt.state);
      assert.throws(() => logos.loadLiveRuntimeCheckpoint(v1Raw), /Invalid live runtime checkpoint format/);
      assert.throws(() => world.loadLiveWorldState(v1WorldRaw), /Invalid live world format/);

      // saveLiveWorldState refuses undrained events/journal
      const dirty = world.createWorld(cfg);
      dirty.partition = { archivedConsumedBerries: 0, archivedCraftedCount: 0, archivedCraftedUnits: new Map(), hasRetiredItemId: null };
      world.stepTick(dirty, {}, { compile });
      assert.throws(() => world.saveLiveWorldState(dirty, liveStore.createEmptyCursor()), /undrained/);

      // Recomputed-digest tamper checks on live_head
      const resign = (obj) => {
        const w = obj.payload.liveWorldState;
        w.digest = world.sha256Hex(world.canonicalJson(w.payload));
        obj.digest = world.sha256Hex(world.canonicalJson(obj.payload));
        return JSON.stringify(obj);
      };

      const badConsumed = structuredClone(parsedLiveHead);
      badConsumed.payload.liveWorldState.payload.partition.archivedConsumedBerries += 1;
      assert.throws(() => logos.loadLiveRuntimeCheckpoint(resign(badConsumed)), /conservation|mismatch/i);

      const badRef = structuredClone(parsedLiveHead);
      badRef.payload.liveWorldState.payload.refs[0][1].toWorld.push(["it-9999", { kind: "item", worldId: "nope" }]);
      assert.throws(() => logos.loadLiveRuntimeCheckpoint(resign(badRef)), /Ref bijection/i);

      const badRecipe = structuredClone(parsedLiveHead);
      badRecipe.payload.liveWorldState.payload.recipes[0][1].output.reach = 9;
      assert.throws(() => logos.loadLiveRuntimeCheckpoint(resign(badRecipe)), /Invalid live world recipe/i);

      const badSentinel = structuredClone(parsedLiveHead);
      badSentinel.payload.returns = [["A", { __logos_self__: true }]];
      assert.throws(() => logos.loadLiveRuntimeCheckpoint(resign(badSentinel)), /Sentinel leak/);

      // Oversized > 4 MiB payload rejected (4 MiB cap NOT raised)
      const huge = "x".repeat(logos.MAX_RUNTIME_BYTES + 16);
      assert.throws(() => logos.loadLiveRuntimeCheckpoint(huge), /JSON exceeds 4194304 bytes/);
      assert.throws(() => world.loadLiveWorldState(huge), /JSON exceeds 4194304 bytes/);
    } finally {
      db.close();
    }
  });

  // Archive tamper tests on all 5 tables (delete, modify middle, swap two rows, truncate tail)
  const buildTamperDb = (fn) =>
    withTempDb((dbPath) => {
      const cfg2 = {
        map: Array(7).fill("......."),
        visibility: 2,
        initialConflictOffset: 0,
        manufacturing: true,
        bodies: [
          { id: "A", x: 2, z: 2, S: 80, E: 40 },
          { id: "B", x: 4, z: 2, S: 80, E: 40 },
        ],
        bushes: [{ id: "plant0", x: 0, z: 0, berries: 1, regenEvery: 2 }],
        items: [
          { id: "gb1", type: "berry", qty: 1, x: 3, z: 2 },
          { id: "gb2", type: "berry", qty: 1, x: 3, z: 2 },
        ],
      };
      liveStore.initLiveStore(dbPath, cfg2);
      const db = liveStore.openLiveStore(dbPath);
      try {
        const contestPickup = () => ({
          source: 'for o in self.sense().nearby:\n    if o.kind == "berry":\n        return self.take(o)',
        });
        const eatAll = () => ({ source: 'for it in self.sense().self.items:\n    if it.kind == "berry":\n        return self.eat(it)' });
        liveStore.stepLiveStore(db, contestPickup);
        liveStore.stepLiveStore(db, () => null);
        liveStore.stepLiveStore(db, eatAll);
        liveStore.stepLiveStore(db, () => null);
        // Second contested ground berry -> archived_conflicts has >= 2 rows!
        liveStore.stepLiveStore(db, contestPickup);
        liveStore.stepLiveStore(db, () => null);
        liveStore.stepLiveStore(db, eatAll);
        liveStore.stepLiveStore(db, () => null);
        assert.equal(liveStore.verifyLiveArchive(db).ok, true);
        fn(db);
      } finally {
        db.close();
      }
    });

  const tables = [
    ["world_journal", "tick", "entry", 0, 1, 5],
    ["world_events", "seq", "entry", 1, 2, null],
    ["archived_items", "seq", "entry", 1, 2, null],
    ["archived_refs", "seq", "local_ref", 1, 2, null],
    ["archived_conflicts", "seq", "count", 1, 2, null],
  ];

  for (const [table, pk, col] of tables) {
    for (const op of ["delete", "modify", "swap", "truncate"]) {
      buildTamperDb((db) => {
        const rows = db.prepare(`SELECT * FROM ${table} ORDER BY ${pk} ASC`).all();
        assert.ok(rows.length >= 2, `${table} needs >=2 rows, got ${rows.length}`);
        if (op === "delete") {
          db.prepare(`DELETE FROM ${table} WHERE ${pk} = ?`).run(rows[0][pk]);
        } else if (op === "modify") {
          const mid = rows[Math.floor(rows.length / 2)];
          let bad;
          if (col === "count") bad = mid[col] + 1;
          else if (col === "local_ref") bad = "it-9999";
          else {
            const parsed = JSON.parse(mid[col]);
            parsed.tampered = true;
            bad = JSON.stringify(parsed);
          }
          db.prepare(`UPDATE ${table} SET ${col} = ? WHERE ${pk} = ?`).run(bad, mid[pk]);
        } else if (op === "swap") {
          const r0 = rows[0];
          const r1 = rows[1];
          db.prepare(`UPDATE ${table} SET chain_digest = ? WHERE ${pk} = ?`).run(r1.chain_digest, r0[pk]);
          db.prepare(`UPDATE ${table} SET chain_digest = ? WHERE ${pk} = ?`).run(r0.chain_digest, r1[pk]);
        } else if (op === "truncate") {
          db.prepare(`DELETE FROM ${table} WHERE ${pk} = ?`).run(rows.at(-1)[pk]);
        }
        assert.throws(() => liveStore.verifyLiveArchive(db), `${table}:${op} must fail closed`);
        assert.throws(() => liveStore.replayLiveArchive(db, { mode: "full" }), `${table}:${op} full replay must fail`);
        if (op === "delete" || op === "truncate") {
          assert.throws(() => liveStore.loadLiveStore(db), `${table}:${op} loadLiveStore must fail`);
        }
      });
    }
  }

  // Trailing whitespace tampering on JSON entry column must also fail closed.
  buildTamperDb((db) => {
    const row = db.prepare("SELECT tick, entry FROM world_journal ORDER BY tick ASC LIMIT 1").get();
    db.prepare("UPDATE world_journal SET entry = ? WHERE tick = ?").run(row.entry + " ", row.tick);
    assert.throws(() => liveStore.verifyLiveArchive(db), /non-canonical JSON/);
  });
});

// 7. Real Windows SIGKILL crash-before-commit & fresh OS process recovery
test("7. real Windows SIGKILL before commit rolls back all tables atomically and resumes identically to reference", async () => {
  await withTempDb(async (dbPath) => {
    const refDir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-live-ref-"));
    const refDbPath = path.join(refDir, "ref.db");
    try {
      const cfg = {
        map: Array(7).fill("......."),
        visibility: 2,
        initialConflictOffset: 0,
        manufacturing: true,
        bodies: [
          { id: "A", x: 2, z: 2, S: 80, E: 40 },
          { id: "B", x: 4, z: 2, S: 80, E: 40 },
          { id: "C", x: 3, z: 3, S: 80, E: 40 },
        ],
        bushes: [
          { id: "plant0", x: 3, z: 2, berries: 2, regenEvery: 2 },
          { id: "plant1", x: 4, z: 1, berries: 2, regenEvery: 2 },
        ],
        items: [
          { id: "Astick", type: "stick", qty: 1, holder: "A" },
          { id: "Afiber", type: "fiber", qty: 1, holder: "A" },
          { id: "Cstick", type: "stick", qty: 1, holder: "C" },
          { id: "Cfiber", type: "fiber", qty: 1, holder: "C" },
        ],
      };
      liveStore.initLiveStore(dbPath, cfg);
      liveStore.initLiveStore(refDbPath, cfg);

      // Advance both through tick 3 in fresh OS processes (A crafting/suspended VM, B eating, C crafting).
      for (let t = 0; t < 3; t++) {
        runWorker(dbPath, "step", { scenario: "crash_seq" });
        runWorker(refDbPath, "step", { scenario: "crash_seq" });
      }
      const before = runWorker(dbPath, "verify");
      assert.equal(before.tick, 3);

      // Kill child via real Windows SIGKILL inside stepLiveStore onBeforeCommit (tick 3->4)!
      const killed = await runWorkerKilled(dbPath, "step", { scenario: "crash_seq", crashBeforeCommit: true });
      assert.equal(killed.killed, true);
      assert.equal(killed.code, null);
      assert.equal(killed.signal, "SIGKILL");

      // Fresh process verifies atomic rollback across live_head AND all 5 archive tables!
      const afterCrash = runWorker(dbPath, "verify");
      assert.deepEqual(afterCrash, before);

      // Resume to tick 8 (including C starvation drop on tick 5) in fresh processes, matching refDbPath!
      for (let t = 3; t < 8; t++) {
        const opts = t === 5 ? { scenario: "crash_seq", interventions: [{ kind: "set_satiety", actor: "C", S: 5 }] } : { scenario: "crash_seq" };
        runWorker(dbPath, "step", opts);
        runWorker(refDbPath, "step", opts);
      }

      const db = liveStore.openLiveStore(dbPath);
      const refDb = liveStore.openLiveStore(refDbPath);
      try {
        const headA = db.prepare("SELECT envelope FROM live_head WHERE id = 1").get().envelope;
        const headRef = refDb.prepare("SELECT envelope FROM live_head WHERE id = 1").get().envelope;
        assert.equal(headA, headRef, "recovered live_head must be byte-identical to uninterrupted reference");
        assert.equal(liveStore.verifyLiveArchive(db).ok, true);
        const full = liveStore.replayLiveArchive(db, { mode: "full" });
        const stream = liveStore.replayLiveArchive(db, { mode: "streaming" });
        assert.equal(full.ok, true);
        assert.equal(stream.ok, true);
        assert.equal(full.fingerprint, stream.fingerprint);
      } finally {
        db.close();
        refDb.close();
      }
    } finally {
      fs.rmSync(refDir, { recursive: true, force: true });
    }
  });
});

// 8. Non-manufacturing default mode
test("8. non-manufacturing default mode retires consumed berries and refs while conserving non-berries", () => {
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      initialConflictOffset: 0,
      bodies: [
        { id: "A", x: 2, z: 2, S: 80, E: 40 },
        { id: "B", x: 4, z: 2, S: 80, E: 40 },
      ],
      bushes: [{ id: "plant0", x: 3, z: 2, berries: 1, regenEvery: 2 }],
      items: [{ id: "stone-A", type: "stone", holder: "A" }],
    };
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      for (let t = 0; t < 20; t++) {
        liveStore.stepLiveStore(db, (id) => {
          const dx = id === "A" ? 1 : -1;
          return {
            source: `for o in self.sense().nearby:
    if o.kind == "bush" and o.dx == ${dx} and o.dz == 0:
        p = self.take(o)
        if p.ok:
            return self.eat(p)
        return None`,
          };
        });
      }
      const info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.manufacturing.enabled, false);
      assert.equal(info.runtime.state.items.has("stone-A"), true);
      assert.ok(info.counts.retiredItems >= 4);
      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);
    } finally {
      db.close();
    }
  });
});

// 9. Independent audit boundary hardening regressions
test("9. reverse v1 save rejection, negative initialConflictOffset, pickup dir precedence, and VM dict-key pinning", () => {
  // 9a. Reverse v1 save rejection at tick 0 and after an idle tick
  withTempDb((dbPath) => {
    const cfg = sustainedScene();
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      const rt0 = liveStore.loadLiveStore(db).runtime;
      assert.throws(() => world.saveCheckpoint(rt0.state), /Cannot save partitioned live/);
      assert.throws(() => logos.saveRuntimeCheckpoint(rt0), /Cannot save partitioned live/);

      liveStore.stepLiveStore(db, () => null, { preserveIdle: true });
      const rt1 = liveStore.loadLiveStore(db).runtime;
      assert.throws(() => world.saveCheckpoint(rt1.state), /Cannot save partitioned live/);
      assert.throws(() => logos.saveRuntimeCheckpoint(rt1), /Cannot save partitioned live/);
    } finally {
      db.close();
    }
  });

  // 9b. Legal negative initialConflictOffset (-2) archives count=-1 and rejects < initialConflictOffset+1
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      initialConflictOffset: -2,
      manufacturing: true,
      bodies: [
        { id: "A", x: 2, z: 2, S: 80, E: 40 },
        { id: "B", x: 4, z: 2, S: 80, E: 40 },
      ],
      bushes: [],
      items: [{ id: "gb1", type: "berry", qty: 1, x: 3, z: 2 }],
    };
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      const contest = () => ({ source: 'for o in self.sense().nearby:\n    if o.kind == "berry":\n        return self.take(o)' });
      const eat = (id) => (id === "A" ? { source: 'for it in self.sense().self.items:\n    if it.kind == "berry":\n        return self.eat(it)' } : null);
      liveStore.stepLiveStore(db, contest);
      liveStore.stepLiveStore(db, () => null);
      liveStore.stepLiveStore(db, eat);
      liveStore.stepLiveStore(db, () => null);

      const row = db.prepare("SELECT seq, target_key, count FROM archived_conflicts").get();
      assert.ok(row);
      assert.equal(row.target_key, "item:gb1");
      assert.equal(row.count, -1);
      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);

      // Out-of-domain count (< initialConflictOffset + 1 = -1) must fail closed
      db.prepare("UPDATE archived_conflicts SET count = -2 WHERE seq = ?").run(row.seq);
      assert.throws(() => liveStore.verifyLiveArchive(db), /archived_conflicts/);
    } finally {
      db.close();
    }
  });

  // 9c. Direct Kernel pickup with both dir and retired itemRef preserves dir-first "no_target"
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      halfLife: 64,
      manufacturing: true,
      bodies: [{ id: "A", x: 2, z: 2, S: 80, E: 40 }],
      bushes: [{ id: "plant0", x: 3, z: 2, berries: 1 }],
      items: [],
    };
    liveStore.initLiveStore(dbPath, cfg);
    const refRt = logos.createCreatureRuntime(cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      const prog = () => ({ source: 'for o in self.sense().nearby:\n    if o.kind == "bush":\n        p = self.take(o)\n        return self.eat(p)' });
      for (let i = 0; i < 3; i++) {
        logos.stepRuntime(refRt, prog, { preserveIdle: true });
        liveStore.stepLiveStore(db, prog, { preserveIdle: true });
      }
      const staleRef = refRt.state.refs.get("A").toLocal.get("item:wberry-0001");
      assert.ok(staleRef);
      const liveState = liveStore.loadLiveStore(db).runtime.state;
      assert.equal(liveState.items.has("wberry-0001"), false);

      // Both dir="west" (empty) and retired itemRef -> "no_target" matching unpartitioned Kernel
      world.stepTick(refRt.state, { A: () => ({ op: "pickup", dir: "west", itemRef: staleRef }) });
      world.stepTick(liveState, { A: () => ({ op: "pickup", dir: "west", itemRef: staleRef }) });
      assert.equal(refRt.state.bodies.get("A").lastResult.reason, "no_target");
      assert.equal(liveState.bodies.get("A").lastResult.reason, "no_target");

      // Without dir, retired itemRef still returns "unavailable" on both
      world.stepTick(refRt.state, { A: () => ({ op: "pickup", itemRef: staleRef }) });
      world.stepTick(liveState, { A: () => ({ op: "pickup", itemRef: staleRef }) });
      assert.equal(refRt.state.bodies.get("A").lastResult.reason, "unavailable");
      assert.equal(liveState.bodies.get("A").lastResult.reason, "unavailable");
    } finally {
      db.close();
    }
  });

  // 9d. Active VM dict key holding a consumed item ref pins that item and ref until VM returns
  withTempDb((dbPath) => {
    const cfg = {
      map: Array(7).fill("......."),
      visibility: 2,
      manufacturing: true,
      bodies: [{ id: "A", x: 2, z: 2, S: 80, E: 40 }],
      bushes: [{ id: "plant0", x: 3, z: 2, berries: 1 }],
      items: [],
    };
    const prog = `for o in self.sense().nearby:
    if o.kind == "bush":
        p = self.take(o)
d = {p.ref: 1}
self.eat(p)
p = None
self.wait()
return d`;
    liveStore.initLiveStore(dbPath, cfg);
    const db = liveStore.openLiveStore(dbPath);
    try {
      liveStore.stepLiveStore(db, () => ({ source: prog })); // tick 1: take
      liveStore.stepLiveStore(db, () => null); // tick 2: eat (p still in locals, d key set)
      liveStore.stepLiveStore(db, () => null); // tick 3: p=None, wait (ONLY dict key in d retains ref)
      let info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.state.items.get("wberry-0001").loc.kind, "consumed");
      assert.equal(info.runtime.state.refs.get("A").toLocal.has("item:wberry-0001"), true);
      assert.equal(info.counts.retiredItems, 0, "dict key ref must pin consumed berry while VM is active");

      liveStore.stepLiveStore(db, () => null); // tick 4: return d -> unpins and retires
      info = liveStore.inspectLiveStore(db);
      assert.equal(info.runtime.procs.get("A").status, "return");
      assert.equal(info.runtime.state.items.has("wberry-0001"), false);
      assert.equal(info.counts.retiredItems, 1);
      assert.equal(info.counts.retiredRefs, 1);
      assert.equal(liveStore.verifyLiveArchive(db).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "full" }).ok, true);
      assert.equal(liveStore.replayLiveArchive(db, { mode: "streaming" }).ok, true);
    } finally {
      db.close();
    }
  });
});
