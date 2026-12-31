// Focused offline tests for opt-in hungerProjection across world, LOGOS adapter, and dispatcher.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original test suite covering opt-in satiety black-box projection (`hungerProjection: true`).
// - Reuses genesis/creature-{world,logos,dispatcher}.cjs directly; zero edits to frozen experiments.
// - Informed by HUNGER.md, INTAKE.md, PROJECTION.md, and existing native-run/persistent-runtime test patterns.
// - Offline deterministic tests only; zero external models, APIs, credentials, or network calls.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");
const d = require("../creature-dispatcher.cjs");

const FORBIDDEN_SATIETY_KEYS = new Set([
  "S",
  "satiety",
  "sAnchor",
  "sAnchorTick",
  "halfLife",
  "berryNutrition",
  "sGain",
  "timeToStarve",
  "full",
  "notHungry",
]);
const FORBIDDEN_CITATIONS = ["SWM_HANDOFF", "HUNGER.md", "REFERENCES.md"];

function makeChoice(id, code) {
  return {
    finish_reason: "tool_calls",
    message: {
      role: "assistant",
      content: null,
      tool_calls: [{
        id,
        type: "function",
        function: { name: "run", arguments: JSON.stringify({ code }) },
      }],
    },
  };
}

function withTempDb(t, config, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-hunger-proj-"));
  const file = path.join(dir, "test.db");
  d.initStore(file, config);
  const db = d.openStore(file);
  t.after(() => {
    try { db.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return fn(db, file);
}

function assertNoPrivateSatiety(value, label = "root", { checkCitations = false } = {}) {
  const seen = new WeakSet();
  function walk(val, loc) {
    if (val === null || val === undefined) return;
    if (typeof val === "string") {
      if (checkCitations) {
        for (const key of FORBIDDEN_CITATIONS) {
          assert.equal(val.includes(key), false, `${loc} leaked citation ${key}`);
        }
      }
      const trimmed = val.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed);
          walk(parsed, `${loc}<json>`);
        } catch {}
      }
      return;
    }
    if (typeof val !== "object") return;
    if (seen.has(val)) return;
    seen.add(val);
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) walk(val[i], `${loc}[${i}]`);
      return;
    }
    for (const key of Object.keys(val)) {
      assert.equal(FORBIDDEN_SATIETY_KEYS.has(key), false, `${loc} leaked forbidden key '${key}'`);
      if (key === "hungry") {
        assert.equal(val[key], true, `${loc}.hungry must be strictly true when present, got ${String(val[key])}`);
      }
      walk(val[key], `${loc}.${key}`);
    }
  }
  walk(value, label);
}

function assertReplayExact(config, state) {
  const replayed = world.replay(config, state.journal);
  assert.deepEqual(replayed, state);
  assert.equal(world.fingerprint(replayed), world.fingerprint(state));
}

function runNativeWake(db, actorId, id, code, lang = "py") {
  const rec = d.dispatchNativeWake(db, actorId, () => makeChoice(id, code), { lang });
  const adm = d.deliverNativeWakeReply(db, rec);
  assert.equal(adm.accepted, true, `expected admission accepted for ${id}, got ${JSON.stringify(adm)}`);
  return rec;
}

test("1. legacy mode preserves self.S identically and opt-in validation rejects non-booleans", (t) => {
  const baseCfg = {
    map: Array(5).fill("....."),
    visibility: 2,
    halfLife: 4,
    bodies: [{ id: "A", x: 2, z: 2, S: 40, E: 40 }],
  };

  for (const bad of ["true", 1, 0, null, {}]) {
    assert.throws(() => world.createWorld({ ...baseCfg, hungerProjection: bad }), /hungerProjection must be a boolean/);
  }
  const legacyObs = world.observe(world.createWorld(baseCfg), "A");
  assert.throws(() => logos.projectView(legacyObs, { x: 2, z: 2 }, { hungerProjection: "yes" }), /hungerProjection must be a boolean/);

  // Omitted and explicit false stay identical and emit S with no hungry key.
  for (const opt of [{}, { hungerProjection: false }]) {
    const cfg = { ...baseCfg, ...opt };
    const state = world.createWorld(cfg);
    assert.equal(Object.hasOwn(state, "hungerProjection"), false);
    const obs = world.observe(state, "A");
    assert.equal(obs.self.S, 40);
    assert.equal(Object.hasOwn(obs.self, "hungry"), false);

    const view = logos.projectView(obs, { x: 2, z: 2 });
    assert.equal(view.self.S, 40);
    assert.equal(Object.hasOwn(view.self, "hungry"), false);

    const ckpt = JSON.parse(world.saveCheckpoint(state));
    assert.equal(Object.hasOwn(ckpt.payload, "hungerProjection"), false);
    const restored = world.loadCheckpoint(ckpt);
    assert.equal(Object.hasOwn(restored, "hungerProjection"), false);
  }

  // projectView opt-in strips S from a legacy simObs and sets hungry iff alive && S < 50.
  const strippedHungry = logos.projectView(legacyObs, { x: 2, z: 2 }, { hungerProjection: true });
  assert.equal(Object.hasOwn(strippedHungry.self, "S"), false);
  assert.equal(strippedHungry.self.hungry, true);
  assertNoPrivateSatiety(strippedHungry, "strippedHungry");

  const fullObs = world.observe(world.createWorld({ ...baseCfg, bodies: [{ id: "A", x: 2, z: 2, S: 50, E: 40 }] }), "A");
  const strippedFull = logos.projectView(fullObs, { x: 2, z: 2 }, { hungerProjection: true });
  assert.equal(Object.hasOwn(strippedFull.self, "S"), false);
  assert.equal(Object.hasOwn(strippedFull.self, "hungry"), false);
  assertNoPrivateSatiety(strippedFull, "strippedFull");

  // Dispatcher legacy Wake, native Wake, and human inspectCreatureView preserve S when disabled.
  withTempDb(t, baseCfg, (db) => {
    const rt = logos.createCreatureRuntime(baseCfg);
    assert.equal(logos.projectLocalView(rt, "A").self.S, 40);
    assert.equal(Object.hasOwn(logos.projectLocalView(rt, "A").self, "hungry"), false);

    const human = d.inspectCreatureView(db, "A");
    assert.equal(human.view.self.S, 40);
    assert.equal(Object.hasOwn(human.view.self, "hungry"), false);

    let legacyReq;
    d.dispatchWake(db, "A", (req) => {
      legacyReq = req;
      return { source: "return self.wait()" };
    });
    assert.equal(legacyReq.view.self.S, 40);
    assert.equal(Object.hasOwn(legacyReq.view.self, "hungry"), false);
  });

  withTempDb(t, baseCfg, (db) => {
    let nativeReq;
    d.dispatchNativeWake(db, "A", (req) => {
      nativeReq = req;
      return makeChoice("leg-1", "return self.sense().self.S");
    });
    const parsedUser = JSON.parse(nativeReq.messages[0].content);
    assert.equal(parsedUser.view.self.S, 40);
    assert.equal(Object.hasOwn(parsedUser.view.self, "hungry"), false);
  });
});

test("2. threshold S=50, RC decay, dead body omission, and legacy vs opt-in world parity", () => {
  assert.equal(world.HUNGER_THRESHOLD_S, 50);
  assert.equal(world.isHungrySatiety(50), false);
  assert.equal(world.isHungrySatiety(49.99), true);

  const mkCfg = (hungerProjection) => ({
    map: Array(5).fill("....."),
    visibility: 2,
    halfLife: 4,
    hungerProjection,
    bodies: [{ id: "A", x: 2, z: 2, S: 100, E: 50 }],
  });

  const legacy = world.createWorld(mkCfg(false));
  const hidden = world.createWorld(mkCfg(true));

  for (let tick = 0; tick <= 5; tick++) {
    const obs = world.observe(hidden, "A");
    const view = logos.projectView(obs, { x: 2, z: 2 });
    const body = hidden.bodies.get("A");
    assertNoPrivateSatiety(obs, `obs@${tick}`);
    assertNoPrivateSatiety(view, `view@${tick}`);

    if (tick <= 4) {
      assert.ok(body.S >= 50, `tick ${tick}: expected S>=50, got ${body.S}`);
      assert.equal(body.C, body.L);
      assert.equal(Object.hasOwn(view.self, "hungry"), false);
    } else {
      assert.ok(body.S < 50, `tick ${tick}: expected S<50, got ${body.S}`);
      assert.ok(body.C < body.L);
      assert.equal(view.self.hungry, true);
    }

    assert.equal(world.fingerprint(hidden), world.fingerprint(legacy));
    assert.equal(hidden.bodies.get("A").S, legacy.bodies.get("A").S);
    assert.equal(hidden.bodies.get("A").C, legacy.bodies.get("A").C);
    assert.equal(hidden.bodies.get("A").E, legacy.bodies.get("A").E);
    assert.deepEqual(hidden.events, legacy.events);
    assert.deepEqual(hidden.stats, legacy.stats);

    if (tick < 5) {
      world.stepTick(legacy, { A: () => ({ op: "wait" }) });
      world.stepTick(hidden, { A: () => ({ op: "wait" }) });
    }
  }

  // Direct boundary S=50 vs S=49.99 vs dead (S<=10)
  for (const [S, expectAlive, expectHungry] of [[50, true, false], [49.99, true, true], [10, false, false]]) {
    const w = world.createWorld({
      map: Array(3).fill("..."),
      hungerProjection: true,
      bodies: [{ id: "A", x: 1, z: 1, S, E: 10 }],
    });
    const view = logos.projectView(world.observe(w, "A"), { x: 1, z: 1 });
    assert.equal(view.self.alive, expectAlive);
    assert.equal(Object.hasOwn(view.self, "S"), false);
    assert.equal(Object.hasOwn(view.self, "hungry"), expectHungry);
    if (expectHungry) assert.equal(view.self.hungry, true);
    assertNoPrivateSatiety(view, `boundary-S=${S}`);
  }
});

test("3. hungry -> insufficient eat -> sufficient eat -> decay hungry parity across Wake, VM, and human (py & js)", (t) => {
  const cfg = {
    map: Array(5).fill("....."),
    visibility: 2,
    halfLife: 4,
    hungerProjection: true,
    berryNutrition: { e: 10, s: 25 },
    bodies: [{ id: "A", x: 2, z: 2, S: 20, E: 40 }],
    items: [
      { id: "b1", type: "berry", holder: "A" },
      { id: "b2", type: "berry", holder: "A" },
    ],
  };

  const pyCode = [
    "v0 = self.sense()",
    "r1 = self.eat(v0.self.items[0])",
    "v1 = self.sense()",
    "r2 = self.eat(v1.self.items[0])",
    "v2 = self.sense()",
    'return {"v0_hungry": v0.self.get("hungry"), "r1": r1, "v1_hungry": v1.self.get("hungry"), "v1_last": v1.self.last, "r2": r2, "v2_hungry": v2.self.get("hungry"), "v2_has_hungry": "hungry" in v2.self, "v2_last": v2.self.last}',
  ].join("\n");

  const jsCode = [
    "let v0 = self.sense();",
    "let r1 = self.eat(v0.self.items[0]);",
    "let v1 = self.sense();",
    "let r2 = self.eat(v1.self.items[0]);",
    "let v2 = self.sense();",
    'return { v0_hungry: v0.self.get("hungry"), r1: r1, v1_hungry: v1.self.get("hungry"), v1_last: v1.self.last, r2: r2, v2_hungry: v2.self.get("hungry"), v2_has_hungry: v2.self.get("hungry") !== null, v2_last: v2.self.last };',
  ].join("\n");

  const results = {};
  for (const [lang, code] of [["py", pyCode], ["js", jsCode]]) {
    withTempDb(t, cfg, (db) => {
      const human0 = d.inspectCreatureView(db, "A");
      assert.equal(human0.view.self.hungry, true);
      assertNoPrivateSatiety(human0, `${lang}-human0`);

      runNativeWake(db, "A", `eat-seq-${lang}`, code, lang);
      // Native wake request 0 sees hungry: true, no S.
      const req0 = JSON.parse(d.listMockAcceptances(db)[0].request.messages[0].content);
      assert.equal(req0.view.self.hungry, true);
      assertNoPrivateSatiety(d.listMockAcceptances(db)[0].request, `${lang}-req0`, { checkCitations: true });

      // Tick 0->1: eat berry 1 -> S ~= 41.82 < 50 (still hungry!)
      d.tick(db);
      const s1 = d.inspectStore(db).runtime.state.bodies.get("A");
      assert.ok(s1.S > 41 && s1.S < 42, `expected S~41.82, got ${s1.S}`);
      const human1 = d.inspectCreatureView(db, "A");
      assert.equal(human1.view.self.hungry, true);
      assert.deepEqual(human1.view.self.last, { ok: true, op: "eat" });
      assertNoPrivateSatiety(human1, `${lang}-human1`);

      // Tick 1->2: eat berry 2 -> S ~= 60.16 >= 50 (hunger disappears!)
      d.tick(db);
      const s2 = d.inspectStore(db).runtime.state.bodies.get("A");
      assert.ok(s2.S > 60 && s2.S < 61, `expected S~60.16, got ${s2.S}`);
      const human2 = d.inspectCreatureView(db, "A");
      assert.equal(Object.hasOwn(human2.view.self, "hungry"), false);
      assert.deepEqual(human2.view.self.last, { ok: true, op: "eat" });
      assertNoPrivateSatiety(human2, `${lang}-human2`);

      // Tick 2->3: return dict; S ~= 50.59 >= 50 (still not hungry)
      d.tick(db);
      const { head, runtime } = d.inspectStore(db);
      const ret = JSON.parse(head.nativeHistory[0].messages[2].content).value;
      assert.equal(ret.v0_hungry, true);
      assert.deepEqual(ret.r1, { ok: true, op: "eat", tick: 1 });
      assert.equal(ret.v1_hungry, true);
      assert.deepEqual(ret.v1_last, { ok: true, op: "eat" });
      assert.deepEqual(ret.r2, { ok: true, op: "eat", tick: 2 });
      assert.equal(ret.v2_hungry, null);
      assert.equal(ret.v2_has_hungry, false);
      assert.deepEqual(ret.v2_last, { ok: true, op: "eat" });
      results[lang] = { ret, fp: world.fingerprint(runtime.state) };

      // Wake at tick 3 sees no hungry and no S.
      runNativeWake(db, "A", `wait-${lang}`, "return self.wait()", lang);
      const req1 = JSON.parse(d.listMockAcceptances(db)[1].request.messages.at(-1).content);
      assert.equal(Object.hasOwn(req1.view.self, "hungry"), false);
      assertNoPrivateSatiety(req1, `${lang}-req1`);

      // Tick 3->4: RC decay crosses below 50 (S ~= 42.54 < 50)
      d.tick(db);
      assert.ok(d.inspectStore(db).runtime.state.bodies.get("A").S < 50);
      assert.equal(d.inspectCreatureView(db, "A").view.self.hungry, true);

      // Tick 4->5: return from wait; next native Wake sees hungry: true again.
      d.tick(db);
      d.dispatchNativeWake(db, "A", () => makeChoice(`after-decay-${lang}`, "return self.sense().self.get(\"hungry\")"), { lang });
      const req2 = JSON.parse(d.listMockAcceptances(db)[2].request.messages.at(-1).content);
      assert.equal(req2.view.self.hungry, true);

      const finalStore = d.inspectStore(db);
      assertNoPrivateSatiety(finalStore.head.nativeHistory, `${lang}-nativeHistory`, { checkCitations: true });
      assertNoPrivateSatiety(d.listMockAcceptances(db).map((r) => r.request), `${lang}-mockRequests`, { checkCitations: true });
      assert.equal(typeof finalStore.runtime.state.bodies.get("A").sAnchor, "number");
      assert.equal(typeof finalStore.runtime.state.bodies.get("A").sAnchorTick, "number");
      assert.equal(finalStore.runtime.state.bodies.get("A").L, 100);
      assert.ok(finalStore.runtime.state.bodies.get("A").energyLedger.intake === 20);
      assertReplayExact(cfg, finalStore.runtime.state);
    });
  }
  assert.deepEqual(results.js, results.py);

  // Default berryNutrition ({ e: 20, s: 45 }) from S=40 clears hunger in a single eat.
  const defCfg = {
    map: Array(5).fill("....."),
    visibility: 2,
    halfLife: 4,
    hungerProjection: true,
    bodies: [{ id: "A", x: 2, z: 2, S: 40, E: 40 }],
    items: [{ id: "b1", type: "berry", holder: "A" }],
  };
  withTempDb(t, defCfg, (db) => {
    assert.equal(d.inspectCreatureView(db, "A").view.self.hungry, true);
    runNativeWake(db, "A", "single-default", 'r = self.eat(self.sense().self.items[0])\nreturn {"r": r, "h": self.sense().self.get("hungry")}');
    d.tick(db);
    assert.ok(d.inspectStore(db).runtime.state.bodies.get("A").S > 78);
    assert.equal(Object.hasOwn(d.inspectCreatureView(db, "A").view.self, "hungry"), false);
    d.tick(db);
    const { head, runtime } = d.inspectStore(db);
    const val = JSON.parse(head.nativeHistory[0].messages[2].content).value;
    assert.deepEqual(val, { r: { ok: true, op: "eat", tick: 1 }, h: null });
    assert.equal(Object.hasOwn(d.inspectCreatureView(db, "A").view.self, "hungry"), false);
    assert.ok(runtime.state.bodies.get("A").S > 66 && runtime.state.bodies.get("A").S < 67);
    assertReplayExact(defCfg, runtime.state);
  });
});

test("4. already full body emits no redundant state before or after eating", (t) => {
  const cfg = {
    map: Array(5).fill("....."),
    visibility: 2,
    halfLife: 4,
    hungerProjection: true,
    bodies: [{ id: "A", x: 2, z: 2, S: 80, E: 40 }],
    items: [{ id: "b1", type: "berry", holder: "A" }],
  };
  withTempDb(t, cfg, (db) => {
    const before = d.inspectCreatureView(db, "A");
    assert.equal(Object.hasOwn(before.view.self, "S"), false);
    assert.equal(Object.hasOwn(before.view.self, "hungry"), false);
    assertNoPrivateSatiety(before, "full-before");

    runNativeWake(db, "A", "eat-full", [
      "v0 = self.sense()",
      "r = self.eat(v0.self.items[0])",
      "v1 = self.sense()",
      'return {"r": r, "v0_has_h": "hungry" in v0.self, "v1_has_h": "hungry" in v1.self, "v1_has_S": "S" in v1.self, "last": v1.self.last}',
    ].join("\n"));
    d.tick(db);
    const afterEat = d.inspectStore(db).runtime.state.bodies.get("A");
    assert.equal(afterEat.S, 100);
    assert.equal(afterEat.sAnchor, 100);
    assert.equal(afterEat.sAnchorTick, 1);
    assert.equal(Object.hasOwn(d.inspectCreatureView(db, "A").view.self, "hungry"), false);
    d.tick(db);

    const { head, runtime } = d.inspectStore(db);
    const val = JSON.parse(head.nativeHistory[0].messages[2].content).value;
    assert.deepEqual(val, {
      r: { ok: true, op: "eat", tick: 1 },
      v0_has_h: false,
      v1_has_h: false,
      v1_has_S: false,
      last: { ok: true, op: "eat" },
    });
    assert.equal(runtime.state.bodies.get("A").sAnchor, 100);
    assert.equal(runtime.state.bodies.get("A").sAnchorTick, 1);
    assert.ok(Math.abs(runtime.state.bodies.get("A").S - 100 * Math.pow(2, -1 / 4)) < 1e-9);
    assert.equal(Object.hasOwn(d.inspectCreatureView(db, "A").view.self, "hungry"), false);
    assertNoPrivateSatiety(head.nativeHistory, "full-history", { checkCitations: true });
    assertNoPrivateSatiety(d.listMockAcceptances(db).map((r) => r.request), "full-mock", { checkCitations: true });
    assertReplayExact(cfg, runtime.state);
  });
});

test("5. direct self.S probe faults cleanly without leaking S or value", (t) => {
  const cfg = {
    map: Array(5).fill("....."),
    visibility: 2,
    halfLife: 4,
    hungerProjection: true,
    bodies: [{ id: "A", x: 2, z: 2, S: 40, E: 40 }],
  };
  withTempDb(t, cfg, (db) => {
    runNativeWake(db, "A", "probe-attr", "return self.sense().self.S");
    d.tick(db);

    runNativeWake(db, "A", "probe-get", 'return [self.sense().self.get("S"), "S" in self.sense().self]');
    d.tick(db);

    const { head, runtime } = d.inspectStore(db);
    const r0 = JSON.parse(head.nativeHistory[0].messages[2].content);
    assert.equal(r0.status, "fault");
    assert.deepEqual(r0.error, { stage: "runtime", line: 1 });
    assert.equal(Object.hasOwn(r0, "value"), false);
    assertNoPrivateSatiety(r0, "probe-attr-tool");

    const r1 = JSON.parse(head.nativeHistory[1].messages[2].content);
    assert.equal(r1.status, "return");
    assert.deepEqual(r1.value, [null, false]);
    assertNoPrivateSatiety(head.nativeHistory, "probe-history", { checkCitations: true });
    assertReplayExact(cfg, runtime.state);
  });
});

test("6. three-body independent run, ordinary failures, bush-edge stimulus, child exit, single-field consistency, and exact replay", (t) => {
  const cfg = {
    map: Array(7).fill("......."),
    visibility: 2,
    halfLife: 4,
    manufacturing: true,
    hungerProjection: true,
    initialConflictOffset: 0,
    bodies: [
      { id: "A", x: 2, z: 2, S: 40, E: 40 },
      { id: "B", x: 4, z: 2, S: 100, E: 40 },
      { id: "C", x: 0, z: 1, S: 16, E: 20 },
    ],
    bushes: [
      { id: "shared-bush", x: 3, z: 2, berries: 1 },
      { id: "block-bush", x: 0, z: 0, berries: 1 },
    ],
    items: [{ id: "c-stick", type: "stick", holder: "C" }],
  };

  let savedFile;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-hunger-3b-"));
  savedFile = path.join(dir, "three.db");
  d.initStore(savedFile, cfg);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const db = d.openStore(savedFile);
  try {
    // A has an in-flight "sent" native Wake (NOT delivered).
    const a1 = d.dispatchNativeWake(db, "A", () => makeChoice("a1", "return self.wait()"));
    // B harvests shared-bush, triggering a bush edge in A's local view.
    runNativeWake(db, "B", "b1", 'return self.take(self.sense().nearby[0])');
    // C hits blocked move north, then probes self.sense().self.S and faults.
    runNativeWake(db, "C", "c1", 'self.move("north")\nreturn self.sense().self.S');

    const t1 = d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 3, actors: ["A"] } });
    assert.ok(t1.sensedNow.some((e) => e.actor === "A" && e.ref === "b-1" && e.count === 0));
    assert.equal(d.inspectStore(db).head.wakes.A.status, "unknown");
    assert.equal(d.inspectStore(db).head.wakes.A.superseded, true);

    // Peer entries in B's view expose no S or hungry for A.
    const bView = d.inspectCreatureView(db, "B");
    const peerA = bView.view.nearby.find((o) => o.kind === "creature");
    assert.ok(peerA);
    assert.deepEqual(Object.keys(peerA).sort(), ["dist", "dx", "dz", "kind", "ref"]);
    assertNoPrivateSatiety(bView, "three-body-bView");

    // Replacement Wake for A receives the bush edge and hungry: true (no S).
    const a2 = d.dispatchNativeWake(db, "A", () => makeChoice("a2", "return self.wait()"), { replace: true });
    assert.equal(d.deliverNativeWakeReply(db, a2).accepted, true);
    assert.throws(() => d.deliverNativeWakeReply(db, a1), /inactive/);
    const a2User = JSON.parse(d.listMockAcceptances(db).at(-1).request.messages.at(-1).content);
    assert.deepEqual(a2User.sensed, [{ tick: 1, ref: "b-1", count: 0 }]);
    assert.equal(a2User.view.self.hungry, true);
    assertNoPrivateSatiety(a2User, "three-body-a2User");

    // Tick 1->2: C faults on self.sense().self.S; B finishes return.
    d.tick(db);
    assert.equal(d.inspectStore(db).runtime.procs.get("C").status, "fault");
    assert.deepEqual(d.inspectStore(db).runtime.state.bodies.get("C").lastResult, {
      ok: false, op: "move", dir: "north", reason: "blocked",
    });

    // B attempts to eat an unavailable item.
    runNativeWake(db, "B", "b2-bad-eat", 'return self.eat("it-999")');
    // Tick 2->3: C starves (S <= 10), drops c-stick to (0, 1); B gets unavailable refusal.
    d.tick(db);
  } finally {
    db.close();
  }

  // Real child-process reopen + recover + verify persistence and exact replay.
  const child = spawnSync(process.execPath, ["-e", `
    const assert = require("node:assert/strict");
    const d = require("./creature-dispatcher.cjs");
    const world = require("./creature-world.cjs");
    const db = d.openStore(process.argv[1]);
    d.recover(db);
    const { head, runtime } = d.inspectStore(db);
    assert.equal(runtime.state.hungerProjection, true);
    assert.equal(runtime.state.bodies.get("C").alive, false);
    assert.deepEqual(runtime.state.items.get("c-stick").loc, { kind: "ground", x: 0, z: 1 });
    const cView = d.inspectCreatureView(db, "C");
    assert.equal(cView.view.self.alive, false);
    assert.equal(Object.hasOwn(cView.view.self, "S"), false);
    assert.equal(Object.hasOwn(cView.view.self, "hungry"), false);
    const bView = d.inspectCreatureView(db, "B");
    assert.deepEqual(bView.view.self.last, { ok: false, op: "eat", reason: "unavailable" });
    assert.equal(Object.hasOwn(bView.view.self, "hungry"), false);
    assert.equal(runtime.state.bodies.get("A").alive, true);
    assert.equal(runtime.state.bodies.get("B").alive, true);
    const replayed = world.replay(runtime.state.config, runtime.state.journal);
    assert.deepEqual(replayed, runtime.state);
    db.close();
  `, savedFile], { cwd: path.join(__dirname, ".."), encoding: "utf8", timeout: 15000, env: { SystemRoot: process.env.SystemRoot } });
  assert.equal(child.status, 0, child.stderr || child.stdout);

  const db2 = d.openStore(savedFile);
  try {
    const { head, runtime } = d.inspectStore(db2);
    assertNoPrivateSatiety(head.nativeHistory, "three-body-nativeHistory", { checkCitations: true });
    assertNoPrivateSatiety(d.listMockAcceptances(db2).map((r) => r.request), "three-body-mockRequests", { checkCitations: true });

    // Single-field checkpoint consistency check (non-cryptographic corruption detection):
    // flipping payload.hungerProjection alone with recomputed digest fails closed.
    const ckpt = JSON.parse(world.saveCheckpoint(runtime.state));
    assert.equal(ckpt.payload.hungerProjection, true);
    ckpt.payload.hungerProjection = false;
    ckpt.digest = world.sha256Hex(world.canonicalJson(ckpt.payload));
    assert.throws(() => world.loadCheckpoint(ckpt), /Checkpoint hungerProjection mismatch/);

    delete ckpt.payload.hungerProjection;
    ckpt.digest = world.sha256Hex(world.canonicalJson(ckpt.payload));
    assert.throws(() => world.loadCheckpoint(ckpt), /Checkpoint hungerProjection mismatch/);
  } finally {
    db2.close();
  }

  // Hunger crossing alone (no bush edge) produces sensedNow: [] and does NOT auto-supersede a sent Wake.
  const crossCfg = {
    map: Array(5).fill("....."),
    visibility: 2,
    halfLife: 4,
    hungerProjection: true,
    bodies: [{ id: "A", x: 2, z: 2, S: 55, E: 40 }],
  };
  withTempDb(t, crossCfg, (crossDb) => {
    d.dispatchNativeWake(crossDb, "A", () => makeChoice("wait-cross", "return self.wait()"));
    assert.equal(Object.hasOwn(d.inspectCreatureView(crossDb, "A").view.self, "hungry"), false);
    const res = d.tick(crossDb, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 3 } });
    assert.deepEqual(res.sensedNow, []);
    const { head, runtime } = d.inspectStore(crossDb);
    assert.ok(runtime.state.bodies.get("A").S < 50);
    assert.deepEqual(head.sensedEdges.A, []);
    assert.equal(head.wakes.A.status, "sent");
    assert.equal(d.inspectCreatureView(crossDb, "A").view.self.hungry, true);
    assertReplayExact(crossCfg, runtime.state);
  });
});

test("7. Creature/public legal commands cannot alter mode or read raw state; trusted-host full-archive resign counterexample", (t) => {
  const cfg = {
    map: Array(5).fill("....."),
    visibility: 2,
    halfLife: 4,
    hungerProjection: true,
    bodies: [{ id: "A", x: 2, z: 2, S: 40, E: 40 }],
  };

  // Direct world / adapter legal-interface checks.
  const state = world.createWorld(cfg);
  const obs = world.observe(state, "A");
  assert.throws(() => { obs.self.S = 99; }, TypeError);
  assert.throws(() => { obs.hungerProjection = false; }, TypeError);

  const forcedOffView = logos.projectView(obs, { x: 2, z: 2 }, { hungerProjection: false });
  assert.equal(Object.hasOwn(forcedOffView.self, "S"), false);
  assert.equal(forcedOffView.self.hungry, true);
  assertNoPrivateSatiety(forcedOffView, "forcedOffView");

  const rt = logos.createCreatureRuntime(cfg);
  const forcedOffLocal = logos.projectLocalView(rt, "A", { hungerProjection: false });
  assert.equal(Object.hasOwn(forcedOffLocal.self, "S"), false);
  assert.equal(forcedOffLocal.self.hungry, true);
  assertNoPrivateSatiety(forcedOffLocal, "forcedOffLocal");

  world.stepTick(state, { A: () => ({ op: "disable_hunger_projection" }) });
  assert.deepEqual(state.bodies.get("A").lastResult, {
    ok: false,
    op: "disable_hunger_projection",
    reason: "invalid_op",
  });
  assert.equal(state.hungerProjection, true);

  // Dispatcher / VM legal-command isolation + trusted-host full-resign counterexample.
  withTempDb(t, cfg, (db, file) => {
    assert.throws(() => d.inspectCreatureView(db, "__proto__"), /Unknown actor/);
    assert.throws(() => d.inspectCreatureView(db, "missing"), /Unknown actor/);
    const human = d.inspectCreatureView(db, "A");
    assert.deepEqual(Object.keys(human).sort(), ["sensed", "view"]);
    assert.throws(() => { human.view.self.S = 99; }, TypeError);
    assert.equal(Object.hasOwn(human.view.self, "S"), false);
    assert.equal(human.view.self.hungry, true);
    assertNoPrivateSatiety(human, "inspectCreatureView-A");

    // Enumerate visible keys from inside the VM.
    runNativeWake(db, "A", "enum-keys", [
      "v = self.sense()",
      "self_keys = []",
      "for k in v.self:",
      "    self_keys.append(k)",
      "top_keys = []",
      "for k in v:",
      "    top_keys.append(k)",
      'return {"self_keys": self_keys, "top_keys": top_keys}',
    ].join("\n"));
    d.tick(db);

    // Probe blocked/illegal VM operations; each must fail closed without changing mode or leaking S.
    const probes = [
      ["idx-S", 'return self.sense().self["S"]'],
      ["get-proto", 'return self.sense().self.get("__proto__")'],
      ["mut-items", 'self.sense().self.items.append("x")\nreturn 1'],
      ["set-mode", "self.setMode()\nreturn 1"],
    ];
    for (const [id, code] of probes) {
      runNativeWake(db, "A", id, code);
      d.tick(db);
    }

    const { head, runtime } = d.inspectStore(db);
    assert.equal(runtime.state.hungerProjection, true);
    const keyResult = JSON.parse(head.nativeHistory[0].messages[2].content);
    assert.equal(keyResult.status, "return");
    assert.deepEqual(keyResult.value.top_keys.slice().sort(), ["nearby", "self", "tick", "tiles"]);
    assert.equal(keyResult.value.self_keys.includes("hungry"), true);
    for (const forbidden of ["S", "hungerProjection", "config", "sAnchor", "sAnchorTick", "L"]) {
      assert.equal(keyResult.value.self_keys.includes(forbidden), false, `unexpected self key ${forbidden}`);
      assert.equal(keyResult.value.top_keys.includes(forbidden), false, `unexpected top key ${forbidden}`);
    }
    for (let i = 1; i <= probes.length; i++) {
      const r = JSON.parse(head.nativeHistory[i].messages[2].content);
      assert.equal(r.status, "fault", `probe ${probes[i - 1][0]} should fault`);
      assert.equal(Object.hasOwn(r, "value"), false);
      assertNoPrivateSatiety(r, `probe-${probes[i - 1][0]}`);
    }
    assertNoPrivateSatiety(head.nativeHistory, "isolation-nativeHistory", { checkCitations: true });

    // Trusted-host full-archive rewrite counterexample:
    // Rewriting BOTH payload.hungerProjection and payload.config.hungerProjection and recomputing
    // all unsigned SHA-256 digests cleanly loads and re-exposes self.S.
    const row = db.prepare("SELECT envelope FROM head WHERE id = 1").get();
    const headEnv = JSON.parse(row.envelope);
    const rtEnv = JSON.parse(headEnv.payload.runtimeCheckpoint);
    const worldEnv = rtEnv.payload.worldCheckpoint;
    delete worldEnv.payload.hungerProjection;
    worldEnv.payload.config.hungerProjection = false;
    worldEnv.digest = world.sha256Hex(world.canonicalJson(worldEnv.payload));
    rtEnv.digest = world.sha256Hex(world.canonicalJson(rtEnv.payload));
    headEnv.payload.runtimeCheckpoint = JSON.stringify(rtEnv);
    headEnv.digest = world.sha256Hex(world.canonicalJson(headEnv.payload));
    db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(JSON.stringify(headEnv));

    const db2 = d.openStore(file);
    try {
      const reopened = d.inspectStore(db2);
      assert.equal(reopened.runtime.state.hungerProjection, undefined);
      const humanAfterHostRewrite = d.inspectCreatureView(db2, "A");
      assert.equal(humanAfterHostRewrite.view.self.S, reopened.runtime.state.bodies.get("A").S);
      assert.ok(Math.abs(humanAfterHostRewrite.view.self.S - 40 * Math.pow(2, -5 / 4)) < 1e-9);
      assert.equal(Object.hasOwn(humanAfterHostRewrite.view.self, "hungry"), false);
    } finally {
      db2.close();
    }
  });
});
