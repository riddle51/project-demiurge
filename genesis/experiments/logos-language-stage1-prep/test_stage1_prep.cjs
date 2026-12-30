// Offline verification suite for eval_world.cjs (fullStateDigest blind-spot fixes,
// 12/12 witness self-checks, negative oracle checks, subset_gap vs stdlib_gap vs syntax_error).
// Zero external dependencies, zero API calls.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const {
  TASKS,
  fullStateDigest,
  getInitialView,
  evaluateProgram,
} = require("./eval_world.cjs");

test("1. Fingerprint blind spots: fullStateDigest distinguishes held item types and unauthorized vs wait", () => {
  // (a) Held stick vs held fiber collides in repairSim.fingerprint(), differs in fullStateDigest().
  const mkHeld = (type) =>
    repairSim.createWorld({
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 2,
      bodies: [{ id: "A", x: 2, z: 1, E: 50, S: 90 }],
      items: [{ id: "it-only", type, holder: "A" }],
    });
  const wStick = mkHeld("stick");
  const wFiber = mkHeld("fiber");
  assert.equal(repairSim.fingerprint(wStick), repairSim.fingerprint(wFiber));
  assert.notEqual(fullStateDigest(wStick), fullStateDigest(wFiber));

  // (b) unauthorized (0 E) vs wait (0 E) collides in repairSim.fingerprint(), differs in fullStateDigest().
  const mkAuth = (grantHarvest) =>
    repairSim.createWorld({
      map: ["ggggg", "ggggg", "ggggg"],
      visibility: 2,
      bodies: [{ id: "A", x: 1, z: 1, E: 50, S: 90, grants: { harvest: grantHarvest } }],
      bushes: [{ id: "b1", x: 2, z: 1, berries: 1, max: 1 }],
    });
  const wUnauth = mkAuth(false);
  const wWait = mkAuth(true);
  repairSim.stepTick(wUnauth, { A: (obs) => ({ op: "harvest", bushRef: obs.bushes[0].ref }) });
  repairSim.stepTick(wWait, { A: () => ({ op: "wait" }) });
  assert.equal(wUnauth.bodies.get("A").lastResult.reason, "unauthorized");
  assert.equal(wWait.bodies.get("A").lastResult.op, "wait");
  assert.equal(repairSim.fingerprint(wUnauth), repairSim.fingerprint(wWait));
  assert.notEqual(fullStateDigest(wUnauth), fullStateDigest(wWait));
});

test("2. All 12/12 reference witnesses (T1-T6 x py/js) pass with replayMatch on both digests", () => {
  for (const task of TASKS) {
    for (const [lang, code] of [
      ["py", task.witnessPy],
      ["js", task.witnessJs],
    ]) {
      const res = evaluateProgram({ taskId: task.id, lang, code });
      assert.equal(res.logosParseOk, true, `${task.id}/${lang} parse failed: ${res.parseError}`);
      assert.equal(res.execClean, true, `${task.id}/${lang} exec unclean: ${res.faultError} preempt=${res.preemptedCount}`);
      assert.equal(res.replayMatch, true, `${task.id}/${lang} replay mismatch`);
      assert.equal(res.oraclePass, true, `${task.id}/${lang} oracle failed: ${JSON.stringify(res.oracleDetail)}`);
    }
  }
});

test("3. Negative behavioral checks fail each task oracle cleanly", () => {
  // T1: moving 3 times fails (must move exactly once).
  const t1Bad = evaluateProgram({
    taskId: "T1",
    lang: "py",
    code: `self.move("east")\nself.move("east")\nself.move("east")`,
  });
  assert.equal(t1Bad.execClean, true);
  assert.equal(t1Bad.oraclePass, false);

  // T2: picking up fiber instead of stick fails oracle even though load === 1.
  const t2Fiber = evaluateProgram({
    taskId: "T2",
    lang: "py",
    code: `for o in self.sense().nearby:\n    if o.kind == "fiber":\n        return self.take(o)`,
  });
  assert.equal(t2Fiber.execClean, true);
  assert.equal(t2Fiber.oraclePass, false);
  assert.deepEqual(t2Fiber.oracleDetail.bag, ["fiber"]);

  // T3: harvesting without eating fails oracle.
  const t3NoEat = evaluateProgram({
    taskId: "T3",
    lang: "py",
    code: `for o in self.sense().nearby:\n    if o.kind == "bush":\n        return self.take(o)`,
  });
  assert.equal(t3NoEat.execClean, true);
  assert.equal(t3NoEat.oraclePass, false);

  // T4: trying to walk straight east into water fails.
  const t4Water = evaluateProgram({
    taskId: "T4",
    lang: "js",
    code: `self.move("east");`,
  });
  assert.equal(t4Water.execClean, true);
  assert.equal(t4Water.oraclePass, false);

  // T5: only trying empty bush fails.
  const t5Empty = evaluateProgram({
    taskId: "T5",
    lang: "py",
    code: `for o in self.sense().nearby:\n    if o.kind == "bush" and o.count == 0:\n        return self.take(o)`,
  });
  assert.equal(t5Empty.execClean, true);
  assert.equal(t5Empty.oraclePass, false);

  // T6: taking only the first adjacent bush (west, stolen by rival B on tick 0) and returning fails.
  const t6Blind = evaluateProgram({
    taskId: "T6",
    lang: "py",
    code: `for o in self.sense().nearby:\n    if o.kind == "bush" and o.takeable:\n        return self.take(o)`,
  });
  assert.equal(t6Blind.execClean, true);
  assert.equal(t6Blind.oraclePass, false);
  assert.deepEqual(t6Blind.oracleDetail.bagA, []);
  assert.deepEqual(t6Blind.oracleDetail.bagB, ["berry"]);
});

test("4. Standard-JS syntax check & stdlib_gap detection never execute guest code", () => {
  const cLoop = evaluateProgram({
    taskId: "T1",
    lang: "js",
    code: `for (let i = 0; i < 2; i++) { self.move("east"); }`,
  });
  assert.equal(cLoop.logosParseOk, false);
  assert.equal(cLoop.stdJsSyntaxOk, true);

  const badJs = evaluateProgram({
    taskId: "T1",
    lang: "js",
    code: `function broken( { return 1; }`,
  });
  assert.equal(badJs.logosParseOk, false);
  assert.equal(badJs.stdJsSyntaxOk, false);

  const mathGap = evaluateProgram({
    taskId: "T1",
    lang: "js",
    code: `let x = Math.abs(-1); self.move("east");`,
  });
  assert.equal(mathGap.logosParseOk, true);
  assert.equal(mathGap.execClean, false);
  assert.equal(mathGap.stdlibGap, true);

  const arrPushGap = evaluateProgram({
    taskId: "T1",
    lang: "js",
    code: `let a = []; a.push(1);`,
  });
  assert.equal(arrPushGap.logosParseOk, true);
  assert.equal(arrPushGap.stdlibGap, true);
});

test("5. Initial projectView preserves egocentric coordinates and vis=0 isolation", () => {
  const t1View = getInitialView(TASKS[0]);
  assert.equal(t1View.self.x, 0);
  assert.equal(t1View.self.z, 0);
  assert.equal(t1View.tiles.length, 1);
  assert.equal(t1View.nearby.length, 0);

  const t6View = getInitialView(TASKS[5]);
  assert.equal(t6View.self.x, 0);
  assert.equal(t6View.self.z, 0);
  // Both bushes visible and appear full at tick 0; rival creature B is visible too.
  const bushes = t6View.nearby.filter((o) => o.kind === "bush");
  assert.equal(bushes.length, 2);
  assert.equal(bushes.every((b) => b.count === 1 && b.takeable), true);
  assert.equal(t6View.nearby.filter((o) => o.kind === "creature").length, 1);
});

test("6. CRLF guest code matches LF execution and fuel preemption stays distinct from VM fault", () => {
  for (const task of TASKS) {
    for (const [lang, code] of [
      ["py", task.witnessPy],
      ["js", task.witnessJs],
    ]) {
      const lfRes = evaluateProgram({ taskId: task.id, lang, code });
      const crlfRes = evaluateProgram({
        taskId: task.id,
        lang,
        code: code.replace(/\n/g, "\r\n"),
      });
      assert.equal(crlfRes.logosParseOk, true, `${task.id}/${lang} CRLF parse failed: ${crlfRes.parseError}`);
      assert.equal(crlfRes.oraclePass, true, `${task.id}/${lang} CRLF oracle failed`);
      assert.equal(crlfRes.fullStateDigest, lfRes.fullStateDigest, `${task.id}/${lang} CRLF digest diverged`);
    }
  }

  const loopRes = evaluateProgram({
    taskId: "T1",
    lang: "py",
    code: `while True:\n    x = 1`,
  });
  assert.equal(loopRes.logosParseOk, true);
  assert.equal(loopRes.faultError, null);
  assert.ok(loopRes.preemptedCount > 0);
  assert.equal(loopRes.execClean, false);
  assert.equal(loopRes.oracleOk, false);
  assert.equal(loopRes.oraclePass, false);
  assert.equal(loopRes.replayMatch, true);
});
