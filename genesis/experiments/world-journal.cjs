// Original offline experiment. See world-journal.md for provenance and limitations.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const logos = require("../creature-logos.cjs");
const world = require("../creature-world.cjs");
const size = x => Buffer.byteLength(JSON.stringify(x));

const scene = {
  map: Array(7).fill("......."), visibility: 2, initialConflictOffset: 0, manufacturing: true,
  bodies: [[2, 2], [4, 2], [3, 3]].map(([x, z], i) => ({ id: "ABC"[i], x, z, S: 80, E: 40 })),
  bushes: [[3, 2], [2, 1], [4, 1], [3, 4]].map(([x, z], i) =>
    ({ id: "plant" + i, x, z, berries: 1, regenEvery: 3 })),
  items: ["stick", "fiber"].map(type => ({ id: "C" + type, holder: "C", type })),
};
const hook = `v = self.sense()
for it in v.self.items:
    if it.kind == "stick":
        s = it
    if it.kind == "fiber":
        f = it
return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")`;
function compile({ inputs }) {
  return JSON.stringify({ status: "accept", artifact: {
    id: "harvest_hook", inputs, steps: ["bind"], duration: 3,
    output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
  } });
}
function program(id, view, tick) {
  if (id === "C" && !tick) return { source: hook };

  const shared = id !== "C" && tick % 9 < 3;
  const dx = shared ? (id === "A" ? 1 : -1) : 0;
  const dz = shared ? 0 : (id === "C" ? 1 : -1);
  return { source: `for o in self.sense().nearby:
    if o.kind == "bush" and o.dx == ${dx} and o.dz == ${dz}:
        picked = self.take(o)
        if picked.ok:
            return self.eat(picked)
        return None` };
}
function step(rt, mode) {
  logos.stepRuntime(rt, (id, view, t) => {
    if (mode === "idle" || (mode === "mixed" && id === "C" && t >= 4500)) return null;
    return program(id, view, t);
  }, { compile, preserveIdle: true });
  for (const proc of rt.procs.values()) assert.notEqual(proc.status, "fault", proc.error);
}

// Isolate checkpoint cost. Seed a disposable single-row DB with the actual
// preceding checkpoint, then time consecutive replacements and warm reopens.
function open(file) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
  return db;
}
function sample(rt, mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "world-journal-"));
  const file = path.join(dir, "runtime.db");
  let db = open(file);
  try {
    db.exec("CREATE TABLE snapshot(id INTEGER PRIMARY KEY, raw TEXT NOT NULL)");
    db.prepare("INSERT INTO snapshot VALUES(1,?)").run(logos.saveRuntimeCheckpoint(rt));
    let restored;
    for (let n = 0; n < 3; n++) {
      const start = performance.now();
      step(rt, mode);
      const t = performance.now();
      const raw = logos.saveRuntimeCheckpoint(rt);
      const encoded = performance.now();
      assert(Buffer.byteLength(raw) <= logos.MAX_RUNTIME_BYTES);
      db.exec("BEGIN IMMEDIATE");
      db.prepare("UPDATE snapshot SET raw=? WHERE id=1").run(raw);
      const rollback = fs.statSync(file + "-journal").size;
      db.exec("COMMIT");
      const end = performance.now();
      db.close();
      const reopen = performance.now();
      db = open(file);
      restored = logos.loadRuntimeCheckpoint(db.prepare("SELECT raw FROM snapshot").get().raw);
      const recovered = performance.now();
      assert(logos.saveRuntimeCheckpoint(restored) === raw);
      const w = JSON.parse(raw).payload.worldCheckpoint.payload;
      console.log(JSON.stringify({ mode, tick: w.tick, runtime: Buffer.byteLength(raw),
        journal: size(w.journal), events: size(w.events), items: size(w.items), refs: size(w.refs),
        append: size(w.journal.at(-1)) + 1, db: fs.statSync(file).size, rollback,
        ms: [t-start, encoded-t, end-encoded, recovered-reopen].map(x => +x.toFixed(2)) }));
    }
    return restored;
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function run(mode, last, beyond) {
  const rt = logos.createCreatureRuntime(scene);
  const { state } = rt;
  const advance = target => {
    while (state.tick < target) step(rt, mode);
  };
  for (const tick of [1000, 4500, last]) {
    advance(tick - 3);
    const restored = sample(rt, mode);
    if (tick === 4500 && mode !== "idle") {
      assert([...state.bodies.values()].every(b => b.alive));
      assert.equal(state.stats.craftsCompleted, 1);
      assert(state.stats.harvestConflicts > 0);
    }
    if (tick !== last) continue;
    console.log(mode, state.stats, rt.actions, state.events.filter(e => e.kind === "starved"));
    assert.equal([...state.bodies.values()].filter(b => b.alive).length,
      { sustained: 3, mixed: 2, idle: 0 }[mode]);
    step(rt, mode);
    step(restored, mode);
    const next = logos.saveRuntimeCheckpoint(rt);
    assert(next === logos.saveRuntimeCheckpoint(restored));
    assert.throws(() => logos.loadRuntimeCheckpoint(next), /JSON exceeds 4194304 bytes/);
    console.log(mode, "rejected", state.tick, Buffer.byteLength(next));
    if (mode === "mixed") {
      step(rt, mode);
      const after = logos.saveRuntimeCheckpoint(rt);
      console.log(mode, "in memory only", state.tick, Buffer.byteLength(after));
      assert.equal(logos.loadRuntimeCheckpoint(after).state.tick, state.tick);
    }
  }
  // Continue in memory only. Even an ideal zero-overhead journal split
  // cannot fit when all the remaining facts already exceed the reader cap.
  if (beyond) {
    advance(beyond);
    const total = Buffer.byteLength(logos.saveRuntimeCheckpoint(rt));
    const remainder = total - size(state.journal) + 2;
    console.log(mode, state.tick, { total, remainder });
    assert(remainder > logos.MAX_RUNTIME_BYTES);
  }
  const start = performance.now();
  const replayed = world.replay(scene, JSON.parse(JSON.stringify(state.journal)));
  console.log(mode, "full replay ms", Math.round(performance.now() - start));
  assert.deepEqual(replayed, state);
}
console.log(process.version, process.versions.sqlite);
run("sustained", 7798, 10100);
run("mixed", 9486, 13200);
run("idle", 148257);
