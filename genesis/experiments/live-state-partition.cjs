// Original offline benchmark comparing live-state partitioned SQLite storage against
// the world-journal.cjs baseline (cfe3ea35c1665b5afd3b47e4e601e17176821bdf).
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Adapted from genesis/experiments/world-journal.cjs (cfe3ea35c1665b5afd3b47e4e601e17176821bdf)
//   for sustained/mixed three-Creature workloads and 3-tick DELETE/FULL timing methodology.
// - Directly drives genesis/creature-live-store.cjs, genesis/creature-logos.cjs, and
//   genesis/creature-world.cjs.
// - Zero external code, zero third-party deps, zero model calls, zero raised 4 MiB caps.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const logos = require("../creature-logos.cjs");
const world = require("../creature-world.cjs");
const liveStore = require("../creature-live-store.cjs");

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

function standardActorPrograms(mode) {
  return (id, _view, tick) => {
    if (mode === "mixed" && id === "C" && tick >= 4500) return null;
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
  };
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return +s[Math.floor(s.length / 2)].toFixed(2);
}

// Execute one real single-tick DELETE/FULL commit with component timings and close+reopen.
// Mirrors world-journal.cjs methodology while persisting all 5 archive tables atomically.
function timedSingleCommit(file, actorPrograms, compile, interventions = null) {
  let db = liveStore.openLiveStore(file);
  try {
    db.exec("BEGIN IMMEDIATE");
    const t0 = performance.now();
    const { runtime, archiveCursor } = liveStore.loadLiveStore(db);
    const t1 = performance.now();
    logos.stepRuntime(runtime, actorPrograms, { compile, interventions, preserveIdle: true });
    const t2 = performance.now();
    const delta = liveStore.partitionTickDelta(runtime, archiveCursor);
    const envelope = logos.saveLiveRuntimeCheckpoint(runtime, delta.nextCursor);
    const headBytes = Buffer.byteLength(envelope, "utf8");
    assert.ok(headBytes <= logos.MAX_RUNTIME_BYTES);
    logos.loadLiveRuntimeCheckpoint(envelope, { hasRetiredItemId: runtime.state.partition.hasRetiredItemId });
    const t3 = performance.now();

    db.prepare("INSERT INTO world_journal(tick, entry, chain_digest) VALUES (?, ?, ?)").run(
      delta.journalRow.tick, delta.journalRow.entry, delta.journalRow.chainDigest
    );
    const evStmt = db.prepare("INSERT INTO world_events(seq, tick, entry, chain_digest) VALUES (?, ?, ?, ?)");
    for (const r of delta.eventRows) evStmt.run(r.seq, r.tick, r.entry, r.chainDigest);
    const itStmt = db.prepare("INSERT INTO archived_items(seq, item_id, retired_at_tick, kind, entry, chain_digest) VALUES (?, ?, ?, ?, ?, ?)");
    for (const r of delta.itemRows) itStmt.run(r.seq, r.itemId, r.retiredAtTick, r.kind, r.entry, r.chainDigest);
    const rfStmt = db.prepare("INSERT INTO archived_refs(seq, body_id, local_ref, world_id, retired_at_tick, chain_digest) VALUES (?, ?, ?, ?, ?, ?)");
    for (const r of delta.refRows) rfStmt.run(r.seq, r.bodyId, r.localRef, r.worldId, r.retiredAtTick, r.chainDigest);
    const cfStmt = db.prepare("INSERT INTO archived_conflicts(seq, target_key, count, retired_at_tick, chain_digest) VALUES (?, ?, ?, ?, ?)");
    for (const r of delta.conflictRows) cfStmt.run(r.seq, r.targetKey, r.count, r.retiredAtTick, r.chainDigest);
    db.prepare("UPDATE live_head SET envelope = ? WHERE id = 1").run(envelope);

    const rollbackPath = file + "-journal";
    const rollbackBytes = fs.existsSync(rollbackPath) ? fs.statSync(rollbackPath).size : 0;
    db.exec("COMMIT");
    const t4 = performance.now();
    db.close();

    const r0 = performance.now();
    db = liveStore.openLiveStore(file);
    const restored = liveStore.loadLiveStore(db);
    const r1 = performance.now();
    assert.equal(restored.headBytes, headBytes);
    assert.equal(restored.runtime.state.tick, runtime.state.tick);

    return {
      tick: runtime.state.tick,
      headBytes,
      dbBytes: fs.statSync(file).size,
      rollbackBytes,
      loadMs: t1 - t0,
      stepMs: t2 - t1,
      partEncodeMs: t3 - t2,
      sqlMs: t4 - t3,
      restoreMs: r1 - r0,
    };
  } finally {
    try { db.close(); } catch {}
  }
}

function summarizeWindow(label, file, samples) {
  const db = liveStore.openLiveStore(file);
  try {
    const info = liveStore.inspectLiveStore(db);
    const last = samples.at(-1);
    console.log(
      JSON.stringify({
        phase: label,
        tick: last.tick,
        headBytes: info.headBytes,
        liveItems: info.runtime.state.items.size,
        dbBytes: last.dbBytes,
        rollbackBytes: last.rollbackBytes,
        counts: info.counts,
        logicalArchiveBytes: info.logicalArchiveBytes,
        medianMs: {
          step: median(samples.map((s) => s.stepMs)),
          partEncode: median(samples.map((s) => s.partEncodeMs)),
          sql: median(samples.map((s) => s.sqlMs)),
          restore: median(samples.map((s) => s.restoreMs)),
        },
        allSamples: samples.map((s) => ({
          tick: s.tick,
          headBytes: s.headBytes,
          dbBytes: s.dbBytes,
          rollbackBytes: s.rollbackBytes,
          ms: [s.stepMs, s.partEncodeMs, s.sqlMs, s.restoreMs].map((x) => +x.toFixed(2)),
        })),
      })
    );
  } finally {
    db.close();
  }
}

function runVerifyAndReplays(label, file) {
  const db = liveStore.openLiveStore(file);
  try {
    let t0 = performance.now();
    const v = liveStore.verifyLiveArchive(db);
    const verifyMs = Math.round(performance.now() - t0);
    t0 = performance.now();
    const full = liveStore.replayLiveArchive(db, { mode: "full" });
    const fullMs = Math.round(performance.now() - t0);
    t0 = performance.now();
    const stream = liveStore.replayLiveArchive(db, { mode: "streaming" });
    const streamMs = Math.round(performance.now() - t0);
    assert.equal(full.fingerprint, stream.fingerprint);
    const info = liveStore.inspectLiveStore(db);
    console.log(
      JSON.stringify({
        audit: label,
        tick: info.runtime.state.tick,
        ok: v.ok && full.ok && stream.ok,
        headBytes: info.headBytes,
        dbBytes: fs.statSync(file).size,
        counts: v.counts,
        logicalArchiveBytes: v.logicalArchiveBytes,
        stats: info.runtime.state.stats,
        ms: { verifyMs, fullReplayMs: fullMs, streamingReplayMs: streamMs },
      })
    );
  } finally {
    db.close();
  }
}

function runPartASustained() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "live-part-a-sus-"));
  const file = path.join(dir, "run.db");
  try {
    const cfg = baseScene();
    const prog = standardActorPrograms("sustained");
    liveStore.initLiveStore(file, cfg);
    const sampleTicks = new Set([1, 250, 500, 750, 1000]);
    const recent = [];
    for (let t = 0; t < 1000; t++) {
      const s = timedSingleCommit(file, prog, compileAccept);
      recent.push(s);
      if (recent.length > 3) recent.shift();
      if (sampleTicks.has(s.tick)) {
        summarizeWindow("partA_sustained_1tick", file, recent.slice());
      }
    }
    runVerifyAndReplays("partA_sustained_1000", file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runPartACraftActive() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "live-part-a-craft-"));
  const file = path.join(dir, "run.db");
  try {
    const cfg = craftActiveScene();
    liveStore.initLiveStore(file, cfg);
    let seq = 1;
    let A_lastStaleRef = null;
    let A_recipeRef = null;
    let cStarved = false;
    let grantRevoked = false;
    let droppedPicked = false;

    const interventionsFn = (state) => {
      const t = state.tick;
      const out = [];
      if (t === 15 && state.bodies.get("C").alive) {
        out.push(
          { kind: "add_item", id: `C-stick-${seq}`, type: "stick", qty: 1, holder: "C" },
          { kind: "add_item", id: `C-fiber-${seq}`, type: "fiber", qty: 1, holder: "C" }
        );
        seq++;
      }
      if (t === 30 && state.bodies.get("C").alive) {
        out.push({ kind: "set_satiety", actor: "C", S: 5 });
        cStarved = true;
      }
      if (t === 80 && !grantRevoked && state.bodies.get("B").alive) {
        out.push({ kind: "revoke_grant", actor: "B", grant: "make" });
        grantRevoked = true;
      }
      if (t > 40 && t % 50 === 0 && state.bodies.get("A").alive) {
        const invA = world.inventoryOf(state, "A");
        const hasHookA = invA.filter((it) => it.tool).length;
        const hasStickA = invA.some((it) => it.type === "stick");
        const hasFiberA = invA.some((it) => it.type === "fiber");
        if (hasHookA < 2 && !hasStickA && !hasFiberA && invA.length <= 1) {
          out.push(
            { kind: "add_item", id: `ex-stick-${seq}`, type: "stick", qty: 3, holder: "A" },
            { kind: "add_item", id: `ex-fiber-${seq}`, type: "fiber", qty: 2, holder: "A" }
          );
          seq++;
        } else if (invA.length <= 2 && !hasFiberA && hasStickA) {
          out.push({ kind: "add_item", id: `ex-fiber-${seq}`, type: "fiber", qty: 1, holder: "A" });
          seq++;
        }
        if (t === 100) {
          out.push({ kind: "add_item", id: `ex-drop-${seq++}`, type: "stick", qty: 1, x: 2, z: 2 });
        }
      }
      // Record first retired local ref from A once available
      if (A_lastStaleRef === null) {
        const tbl = state.refs.get("A");
        if (tbl.seq.item > 0) {
          for (let k = 1; k <= tbl.seq.item; k++) {
            const candidate = `it-${k}`;
            if (!tbl.toWorld.has(candidate)) {
              A_lastStaleRef = candidate;
              break;
            }
          }
        }
      }
      return out.length > 0 ? out : null;
    };

    const prog = (id, view, curTick) => {
      if (id === "A" && view.self.last?.recipeRef) A_recipeRef = view.self.last.recipeRef;
      const stick = view.self.items.find((it) => it.kind === "stick");
      const fiber = view.self.items.find((it) => it.kind === "fiber");
      const berry = view.self.items.find((it) => it.kind === "berry");
      const tool = view.self.items.find((it) => it.methods?.includes("reap"));
      if (id === "A" && curTick === 0) return { source: HOOK_PROPOSE };
      if (berry) {
        return { source: `for it in self.sense().self.items:\n    if it.kind == "berry":\n        return self.eat(it)` };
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
        if (curTick < 30 || id === "A") return { source: HOOK_PROPOSE };
      }
      if (id === "C" && curTick === 16) return { source: HOOK_PROPOSE };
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
      if (id === "A" && !droppedPicked && cStarved) {
        const g = view.nearby.find((o) => o.kind === "stick" && o.dx === 0 && o.dz === 0);
        if (g) {
          droppedPicked = true;
          return { source: `for o in self.sense().nearby:\n    if o.kind == "stick" and o.dx == 0 and o.dz == 0:\n        return self.take(o)` };
        }
      }
      const dz = id === "C" ? 1 : -1;
      return {
        source: `for o in self.sense().nearby:
    if o.kind == "bush" and o.dx == 0 and o.dz == ${dz}:
        picked = self.take(o)
        if picked.ok:
            return self.eat(picked)
        return None`,
      };
    };

    const sampleTicks = new Set([1, 100, 250, 500]);
    const recent = [];
    for (let t = 0; t < 500; t++) {
      // Load current state briefly to compute deterministic interventions for this tick
      const dbPeek = liveStore.openLiveStore(file);
      let iv = null;
      try {
        iv = interventionsFn(liveStore.loadLiveStore(dbPeek).runtime.state);
      } finally {
        dbPeek.close();
      }
      const s = timedSingleCommit(file, prog, compileAccept, iv);
      recent.push(s);
      if (recent.length > 3) recent.shift();
      if (sampleTicks.has(s.tick)) {
        summarizeWindow("partA_craft_active_1tick", file, recent.slice());
      }
    }
    runVerifyAndReplays("partA_craft_active_500", file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runPartBLongHorizon(mode, endpoints) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `live-part-b-${mode}-`));
  const file = path.join(dir, "run.db");
  try {
    const cfg = baseScene();
    const prog = standardActorPrograms(mode);
    liveStore.initLiveStore(file, cfg);
    let cur = 0;
    for (const end of endpoints) {
      const remaining = end - cur;
      const singleCount = Math.min(3, remaining);
      const gap = remaining - singleCount;
      if (gap > 0) {
        const db = liveStore.openLiveStore(file);
        try {
          liveStore.stepLiveStoreBatch(db, gap, prog, { compile: compileAccept, preserveIdle: true });
        } finally {
          db.close();
        }
        cur += gap;
      }
      const samples = [];
      for (let i = 0; i < singleCount; i++) {
        samples.push(timedSingleCommit(file, prog, compileAccept));
        cur += 1;
      }
      const label = gap > 0 ? `partB_${mode}_batched_to_${end - singleCount}_plus_${singleCount}x1tick` : `partB_${mode}_${singleCount}x1tick_to_${end}`;
      summarizeWindow(label, file, samples);
    }
    runVerifyAndReplays(`partB_${mode}_${endpoints.at(-1)}`, file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(JSON.stringify({ node: process.version, sqlite: process.versions.sqlite, maxRuntimeBytes: logos.MAX_RUNTIME_BYTES }));
runPartASustained();
runPartACraftActive();
runPartBLongHorizon("sustained", [1000, 4500, 7798, 7799, 10100, 15000]);
runPartBLongHorizon("mixed", [1000, 4500, 9486, 9487, 13200, 15000]);
