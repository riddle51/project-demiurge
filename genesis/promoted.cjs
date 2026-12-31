// Original console adapter. Scenario and mock adapted from tests/unified-runtime.test.cjs.
// See console/creature-runtime/promoted.md for scope and provenance.
"use strict";
const world = require("./creature-world.cjs");
const logos = require("./creature-logos.cjs");
const C = require("./creature-contract.js");

const makeHook = `v = self.sense()
for it in v.self.items:
    if it.kind == "stick":
        s = it
    if it.kind == "fiber":
        f = it
return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")`;

// Both reach for the north/left bush first. Sense again after each settlement.
const forage = `for turn in [1, 2, 3]:
    v = self.sense()
    for it in v.self.items:
        if it.kind == "berry":
            return self.eat(it)
    for o in v.nearby:
        if o.kind == "bush" and o.dist == 1 and o.count > 0:
            self.take(o)
            break`;

function submitCompiler({ inputs }) {
  return JSON.stringify({ status: "accept", artifact: {
    id: "harvest_hook", inputs, steps: ["bind"], duration: 3,
    output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
  } });
}

function create(compiler = submitCompiler) {
  const config = {
    map: Array(7).fill("......."), visibility: 2, initialConflictOffset: 0,
    bodies: [[2, 2], [4, 2], [3, 3]].map(([x, z], i) => ({ id: "ABC"[i], x, z, S: 80, E: 40 })),
    bushes: [[3, 2], [2, 3], [4, 3]].map(([x, z], i) => ({ id: "plant" + i, x, z, berries: 1 })),
    manufacturing: true,
    items: ["stick", "fiber"].map(type => ({ id: "A" + type, holder: "A", type })),
  };
  const runtime = logos.createCreatureRuntime(config);
  const { state, spawns, wakes, actions, procs } = runtime;
  const frames = [];
  function capture(prevEventCount) {
    // observe allocates opaque refs. Inspect a copy so the observer never
    // changes the next Wake or the journal-replayable world.
    const snapshot = structuredClone(state);
    const frame = C.captureFrame(world, snapshot, { prevEventCount, spawns: Object.fromEntries(spawns) });
    for (const b of frame.bodies) {
      b.localObs = logos.projectView(world.observe(snapshot, b.id), spawns.get(b.id));
      const intent = state.journal.at(-1)?.intents[b.id];
      b.logos = { intentOp: intent?.method || intent?.op, lang: "LOGOS Py", phase: procs.get(b.id)?.status,
        wakes: wakes.get(b.id), actions: actions.get(b.id), receipt: b.localObs.self.last };
    }
    frames.push(frame);
  }
  capture(0);
  function verify() {
    const replayed = world.replay(config, state.journal);
    const actualFp = world.fingerprint(replayed);
    const expectedFp = frames.at(-1).fingerprint;
    return { verifiable: true, match: actualFp === expectedFp, tick: replayed.tick, actualFp, expectedFp,
      actualFpLabelInv: world.fingerprint(replayed, { labelInvariant: true }) };
  }
  function toWitness() {
    const last = frames.at(-1);
    return structuredClone({
      schemaVersion: C.SCHEMA_VERSION, witnessId: "promoted", title: "离线脚本 · 争果与制造",
      provenance: { sourceKind: C.SOURCE_KINDS.SCRIPTED_OFFLINE, autonomousCreature: false,
        live: false, redacted: true, kernel: "CreatureWorld@a5b184f", vm: "LOGOS Py", model: null },
      world: { width: state.width, height: state.height, map: state.map, visibility: state.visibility,
        halfLife: state.halfLife, berryNutrition: state.berryNutrition },
      actors: config.bodies.map(({ id }, i) => ({ id, label: "Creature " + id,
        palette: ["ceramic", "ochre", "plum"][i], soulKind: "scripted_offline",
        driverLabel: i ? "LOGOS · 采果进食" : "LOGOS · 制造采果钩" })),
      frames, summary: { totalTicks: state.tick, finalAlive: last.bodies.filter(b => b.alive).length,
        finalFingerprint: last.fingerprint, finalFingerprintLabelInv: last.fingerprintLabelInv,
        stats: last.stats, totalWakes: [...wakes.values()].reduce((a,b) => a+b),
        totalActions: [...actions.values()].reduce((a,b) => a+b), replayVerified: verify().match },
    });
  }
  function step() {
    if (state.tick < 3) {
      const before = state.events.length;
      logos.stepRuntime(runtime, id => wakes.get(id) ? null : { source: id === "A" ? makeHook : forage },
        { submitCompiler: compiler });
      capture(before);
    }
    return toWitness();
  }
  return { step, toWitness, verify, runtime, get finished() { return state.tick >= 3; } };
}
module.exports = { create };
