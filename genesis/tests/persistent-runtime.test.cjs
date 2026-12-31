// Decisive offline acceptance, counterexample, and real Windows process-kill/restart tests
// for genesis/creature-dispatcher.cjs driving promoted genesis/creature-world.cjs and
// genesis/creature-logos.cjs. Zero real LLM/compiler/provider calls, zero edits to frozen files.
"use strict";

const assert = require("node:assert/strict");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { DatabaseSync } = require("node:sqlite");

const dispatcher = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");

const WORKER = path.join(__dirname, "persistent-runtime-worker.cjs");

function withTempDb(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-persist-"));
  const dbPath = path.join(dir, "runtime.db");
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  let res;
  try {
    res = fn(dbPath, dir);
  } catch (err) {
    cleanup();
    throw err;
  }
  if (res && typeof res.then === "function") {
    return res.finally(cleanup);
  }
  cleanup();
  return res;
}

function assertReplayExact(cfg, state) {
  const replayed = world.replay(cfg, state.journal);
  assert.equal(world.fingerprint(replayed), world.fingerprint(state));
  assert.deepEqual(replayed, state);
  return replayed;
}

function runWorker(dbPath, command, arg = undefined) {
  const args = [WORKER, dbPath, command];
  if (arg !== undefined) args.push(JSON.stringify(arg));
  const res = cp.spawnSync(process.execPath, args, {
    encoding: "utf8",
    timeout: 20000,
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP },
  });
  assert.equal(
    res.status,
    0,
    `worker ${command} failed (status=${res.status}, signal=${res.signal}): ${res.stderr}`
  );
  return JSON.parse(res.stdout.trim());
}

function runWorkerKilled(dbPath, command, arg) {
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
      reject(new Error(`Timed out waiting for ARMED in ${command}: stdout=${stdout} stderr=${stderr}`));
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

function acceptReply(request, { duration = 3, steps = ["bind"], output = null } = {}) {
  return JSON.stringify({
    status: "accept",
    artifact: {
      id: "harvest_hook",
      inputs: request.inputs,
      steps,
      duration,
      output: output || { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
    },
  });
}

// 7x7 scene for Test 1: A gathers stick+fiber, proposes hook, reaps plant0 at dist 2, eats berry.
// B is adjacent to plant0 (starts with 2 berries so B takes 1 and A later reaps 1).
function multiActionScene({ aSatiety = 80 } = {}) {
  return {
    map: Array(7).fill("......."),
    visibility: 2,
    halfLife: 4,
    initialConflictOffset: 0,
    manufacturing: { enabled: true, proposeDuration: 2, craftDuration: 3 },
    bodies: [
      { id: "A", x: 2, z: 2, S: aSatiety, E: 40 },
      { id: "B", x: 4, z: 3, S: 80, E: 40 },
      { id: "C", x: 2, z: 4, S: 80, E: 40 },
    ],
    bushes: [
      { id: "plant0", x: 4, z: 2, berries: 2 },
      { id: "plant1", x: 1, z: 4, berries: 1 },
    ],
    items: [
      { id: "twig", type: "stick", qty: 1, x: 2, z: 2 },
      { id: "cord", type: "fiber", qty: 1, x: 2, z: 1 },
    ],
  };
}

// 7x7 shared-bush 3-Creature scene matching unified-runtime.test.cjs / multicreature-continuous.
function sharedBushScene({ makers = [], aSatiety = 80 } = {}) {
  return {
    map: Array(7).fill("......."),
    visibility: 2,
    halfLife: 4,
    initialConflictOffset: 0,
    manufacturing: true,
    bodies: [
      { id: "A", x: 2, z: 2, S: aSatiety, E: 40 },
      { id: "B", x: 4, z: 2, S: 80, E: 40 },
      { id: "C", x: 3, z: 3, S: 80, E: 40 },
    ],
    bushes: [
      { id: "plant0", x: 3, z: 2, berries: 1 },
      { id: "plant1", x: 2, z: 3, berries: 1 },
      { id: "plant2", x: 4, z: 3, berries: 1 },
    ],
    items: makers.flatMap((holder) => ["stick", "fiber"].map((type) => ({ id: holder + type, holder, type }))),
  };
}

const MULTI_ACTION_HOOK_PY = [
  "def find(objs, kind):",
  "    for o in objs:",
  "        if o.kind == kind:",
  "            return o",
  "    return None",
  'self.take(find(self.sense().nearby, "stick"))',
  'self.take(find(self.sense().nearby, "fiber"))',
  "v = self.sense()",
  's = find(v.self.items, "stick")',
  'f = find(v.self.items, "fiber")',
  'made = v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")',
  "if not made.ok:",
  "    return made",
  'bush = find(self.sense().nearby, "bush")',
  "reaped = made.reap(bush)",
  "if not reaped.ok:",
  "    return reaped",
  'eaten = self.eat(find(self.sense().self.items, "berry"))',
  'return {"kind": made.kind, "recipeRef": made.recipe.ref, "reapedOk": reaped.ok, "eatenOk": eaten.ok, "uses": reaped.uses}',
].join("\n");

const PROPOSE_HELD_PY = [
  "v = self.sense()",
  "for it in v.self.items:",
  '    if it.kind == "stick":',
  "        s = it",
  '    if it.kind == "fiber":',
  "        f = it",
  'return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")',
].join("\n");

const HARVEST_WEST_PY = [
  "for o in self.sense().nearby:",
  '    if o.kind == "bush" and o.dx == -1 and o.dz == 0:',
  "        return self.take(o)",
].join("\n");

const HARVEST_NORTH_PY = [
  "for o in self.sense().nearby:",
  '    if o.kind == "bush" and o.dx == 0 and o.dz == -1:',
  "        return self.take(o)",
].join("\n");

const HARVEST_SOUTH_PY = [
  "for o in self.sense().nearby:",
  '    if o.kind == "bush" and o.dx == 0 and o.dz == 1:',
  "        return self.take(o)",
].join("\n");

const EAT_BERRY_PY = [
  "for it in self.sense().self.items:",
  '    if it.kind == "berry":',
  "        return self.eat(it)",
].join("\n");

function expectReject(fn, pattern = undefined) {
  assert.throws(fn, pattern);
}

// =========================================================================
// Test 1: Multi-action LOGOS path + fresh restarts + real Windows kill
// =========================================================================

test("1. multi-action LOGOS path persists pending ticket across restarts and Windows SIGKILL cut", async () => {
  await withTempDb(async (dbPath) => {
    const cfg = multiActionScene();
    dispatcher.initStore(dbPath, cfg);

    // Process 1: dispatch A1 (5-action program), B1 (harvest north), C1 (left sent, never delivered).
    const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: MULTI_ACTION_HOOK_PY } });
    const b1 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: HARVEST_NORTH_PY } });
    const c1 = runWorker(dbPath, "dispatch-wake", { actorId: "C", program: { source: HARVEST_SOUTH_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: a1, verifyMockService: true });
    runWorker(dbPath, "deliver-wake", { receipt: b1, verifyMockService: true });

    // Tick 0->1 (A takes stick, B harvests plant0 2->1)
    runWorker(dbPath, "tick");
    // Tick 1->2 (A takes fiber, B1 executes RETURN after harvest receipt delivery)
    runWorker(dbPath, "tick");
    // B2 eats berry while A issues propose (startedAt=2 -> compiling) on tick 2->3.
    const b2 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: EAT_BERRY_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: b2, verifyMockService: true });
    runWorker(dbPath, "tick");

    let s = runWorker(dbPath, "status");
    assert.equal(s.tick, 3);
    assert.equal(s.bodies.A.jobKind, "compiling");
    assert.equal(s.bodies.A.jobStartedAt, 2);
    assert.equal(s.bodies.A.busyUntil, null);
    assert.equal(s.compilers.A.status, "staged");
    assert.equal(s.compilers.A.key.startedAt, 2);
    assert.equal(s.compilers.A.key.epoch, 1);
    assert.equal(s.wakes.C.status, "sent");
    assert.equal(s.holdsCount, 5); // A1, B1, C1, B2, A-compiler1
    assert.equal(s.bodies.A.energySpent, 3); // take + take + propose; budget hold is separate

    // Dispatch A's compiler in Process 1 (staged -> sent), then exit cleanly.
    const compReceipt = runWorker(dbPath, "dispatch-compiler", { actorId: "A", duration: 3 });

    // Process 2 (fresh OS processes): advance ticks 3->4 and 4->5 while compiler reply is delayed.
    runWorker(dbPath, "tick");
    runWorker(dbPath, "tick");
    s = runWorker(dbPath, "status");
    assert.equal(s.tick, 5);
    assert.equal(s.bodies.A.jobKind, "compiling");
    assert.equal(s.recipesCount, 0);
    assert.equal(s.stats.craftsCompleted, 0);
    assert.equal(s.compilers.A.status, "sent");

    // Deliver A's persisted compiler receipt (sent -> ready) and check duplicate fails closed.
    runWorker(dbPath, "deliver-compiler", { receipt: compReceipt, verifyMockService: true });
    const dbDup = dispatcher.openStore(dbPath);
    try {
      expectReject(() => dispatcher.deliverCompilerReply(dbDup, compReceipt, { verifyMockService: true }), /inactive/);
    } finally {
      dbDup.close();
    }

    // Process 3: real Windows TerminateProcess (child.kill("SIGKILL")) BEFORE settlement commit.
    const killed = await runWorkerKilled(dbPath, "tick", { crashBeforeCommit: true });
    assert.equal(killed.killed, true);
    assert.equal(killed.code, null);
    assert.equal(killed.signal, "SIGKILL");

    // Rollback verified in fresh process: still at tick 5, nothing settled, C still sent.
    s = runWorker(dbPath, "status");
    assert.equal(s.tick, 5);
    assert.equal(s.recipesCount, 0);
    assert.equal(s.stats.craftsCompleted, 0);
    assert.equal(s.compilers.A.status, "ready");
    assert.equal(s.wakes.C.status, "sent");
    assert.equal(s.bodies.A.inv.some((i) => i.id === "twig"), true);
    assert.equal(s.bodies.A.inv.some((i) => i.id === "cord"), true);

    // Process 4: recover quarantines C1 (never resent), preserves A's ready compiler.
    const rec1 = runWorker(dbPath, "recover");
    assert.deepEqual(rec1.quarantined, [
      { kind: "wake_intent", actorId: "C", idempotencyKey: c1.key.idempotencyKey },
    ]);
    // Settle tick 5->6: max(6, 2 + 3) = 6.
    runWorker(dbPath, "tick");
    // Repeated recoveries are idempotent.
    assert.deepEqual(runWorker(dbPath, "recover").quarantined, []);
    assert.deepEqual(runWorker(dbPath, "recover").quarantined, []);

    s = runWorker(dbPath, "status");
    assert.equal(s.tick, 6);
    assert.equal(s.stats.craftsCompleted, 1);
    assert.equal(s.recipesCount, 1);
    assert.equal(s.compilers.A.status, "settled");
    assert.equal(s.wakes.C.status, "unknown");
    assert.equal(s.quarantineCount, 1);
    assert.equal(s.holdsCount, 5);

    // Reject duplicate/stale compiler delivery, C1 late delivery, C resubmission, and C replace.
    const dbChk = dispatcher.openStore(dbPath);
    try {
      expectReject(() => dispatcher.deliverCompilerReply(dbChk, compReceipt), /inactive/);
      expectReject(() => dispatcher.deliverWakeReply(dbChk, c1), /inactive/);
      expectReject(() => dispatcher.reserveWake(dbChk, "C"), /occupied/);
      expectReject(() => dispatcher.reserveWake(dbChk, "C", { replace: true }), /no deliberate interruption/);
      // B cannot see A's recipeRef or any recipe catalog in projectView.
      const { runtime } = dispatcher.inspectStore(dbChk);
      const bView = logos.projectView(world.observe(runtime.state, "B"), runtime.spawns.get("B"));
      const recipeRef = runtime.state.bodies.get("A").lastResult.recipeRef;
      assert.match(recipeRef, /^rcp-[0-9a-f]{16}$/);
      assert.equal(JSON.stringify(bView).includes(recipeRef), false);
      assert.equal(Object.hasOwn(bView, "recipes"), false);
      assert.equal(Object.hasOwn(bView.self, "recipes"), false);
    } finally {
      dbChk.close();
    }

    // Complete remaining LOGOS actions: tick 6->7 reap(dist 2), 7->8 eat, 8->9 return.
    runWorker(dbPath, "tick");
    runWorker(dbPath, "tick");
    runWorker(dbPath, "tick");

    s = runWorker(dbPath, "status");
    assert.equal(s.tick, 9);
    assert.equal(s.stats.craftsCompleted, 1);
    assert.equal(s.stats.berriesHarvested, 2);
    assert.equal(s.stats.berriesConsumed, 2);
    assert.equal(s.returns.A.kind, "harvest_hook");
    assert.equal(s.returns.A.reapedOk, true);
    assert.equal(s.returns.A.eatenOk, true);
    assert.equal(s.returns.A.uses, 1);
    assert.equal(s.bodies.A.inv.find((i) => i.type === "harvest_hook").uses, 1);
    assert.equal(s.bodies.A.energySpent, 5); // take + take + propose + reap + eat
    assert.equal(s.holdsCount, 5); // separate mock budget holds never billed to E
    assert.equal(s.mockCount, 5); // A1, B1, C1, B2, A-compiler1 (zero retries)

    // Verify callback-free world replay exact match and crafted_into provenance.
    const dbFinal = dispatcher.openStore(dbPath);
    try {
      const { head, runtime } = dispatcher.inspectStore(dbFinal);
      assertReplayExact(cfg, runtime.state);
      assert.equal(runtime.state.items.get("twig").loc.kind, "crafted_into");
      assert.equal(runtime.state.items.get("cord").loc.kind, "crafted_into");
      assert.equal(head.wakes.C.status, "unknown");
      assert.equal(head.holds[c1.key.idempotencyKey].mockUnits, 1);
    } finally {
      dbFinal.close();
    }
  });
});

// =========================================================================
// Test 2: Real Windows SIGKILL during in-flight compiler send (sent -> unknown)
// =========================================================================

test("2. Windows SIGKILL after compiler mark-sent quarantines ticket without resend; peers run and starvation clears", async () => {
  await withTempDb(async (dbPath) => {
    const cfg = sharedBushScene({ makers: ["A"], aSatiety: 15 });
    dispatcher.initStore(dbPath, cfg);

    const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: PROPOSE_HELD_PY } });
    const b1 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: HARVEST_WEST_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: a1 });
    runWorker(dbPath, "deliver-wake", { receipt: b1 });
    runWorker(dbPath, "tick"); // A staged compiling, B harvests plant0

    const killed = await runWorkerKilled(dbPath, "dispatch-compiler", {
      actorId: "A",
      duration: 3,
      crashAfterMarkSent: true,
    });
    assert.equal(killed.killed, true);
    assert.equal(killed.code, null);
    assert.equal(killed.signal, "SIGKILL");

    const rec = runWorker(dbPath, "recover");
    assert.equal(rec.quarantined.length, 1);
    assert.equal(rec.quarantined[0].kind, "compiler_proposal");

    let s = runWorker(dbPath, "status");
    const stuckKey = s.compilers.A.key;
    assert.equal(s.compilers.A.status, "unknown");
    assert.equal(s.quarantineCount, 1);
    assert.deepEqual(s.quarantineKeys, [stuckKey.idempotencyKey]);
    assert.equal(s.bodies.A.jobKind, "compiling");
    assert.equal(s.bodies.A.busyUntil, null);
    assert.equal(s.mockCount, 2); // A1, B1 only; compiler send outcome unknown
    assert.equal(s.holdsCount, 3); // A1, B1, A-compiler1

    // Re-dispatch and late delivery both fail closed.
    const db = dispatcher.openStore(dbPath);
    try {
      expectReject(() => dispatcher.dispatchCompiler(db, "A", () => acceptReply({ inputs: [] })), /not staged/);
      expectReject(
        () => dispatcher.deliverCompilerReply(db, { key: stuckKey, raw: acceptReply({ inputs: [{ type: "fiber", qty: 1 }, { type: "stick", qty: 1 }] }) }),
        /inactive/
      );
    } finally {
      db.close();
    }

    // B finishes B1 RETURN on tick 1->2, then eats on tick 2->3 while A starves (15*2^(-3/4)=8.92<=10).
    runWorker(dbPath, "tick"); // tick 2: B1 returns, A still alive & compiling
    s = runWorker(dbPath, "status");
    assert.equal(s.bodies.A.alive, true);
    assert.equal(s.compilers.A.status, "unknown");

    const b2 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: EAT_BERRY_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: b2 });
    runWorker(dbPath, "tick"); // tick 3: B eats, A starves, drops unconsumed stick/fiber, slot becomes dead
    s = runWorker(dbPath, "status");
    assert.equal(s.bodies.B.lastResult.op, "eat");
    assert.equal(s.bodies.B.lastResult.ok, true);
    assert.equal(s.bodies.A.alive, false);
    assert.equal(s.bodies.A.jobKind, null);
    assert.equal(s.compilers.A.status, "dead");
    assert.equal(s.recipesCount, 0);
    assert.equal(s.stats.craftsCompleted, 0);
    assert.equal(s.quarantineCount, 1);
    assert.equal(s.holdsCount, 4); // A1, B1, A-compiler1, B2 all retained

    const db2 = dispatcher.openStore(dbPath);
    try {
      const { runtime } = dispatcher.inspectStore(db2);
      assert.equal(runtime.state.items.get("Astick").loc.kind, "ground");
      assert.equal(runtime.state.items.get("Afiber").loc.kind, "ground");
      assertReplayExact(cfg, runtime.state);
    } finally {
      db2.close();
    }
  });
});

// =========================================================================
// Test 3: Staged-before-send fresh process restart (zero duplicate hold)
// =========================================================================

test("3. staged compiler proposal survives restart and recover() without quarantine or duplicate hold", () => {
  withTempDb((dbPath) => {
    const cfg = sharedBushScene({ makers: ["A"] });
    dispatcher.initStore(dbPath, cfg);

    const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: PROPOSE_HELD_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: a1 });
    runWorker(dbPath, "tick"); // stages compiler ticket

    // Fresh process calls recover(): staged was never sent externally, so it stays staged.
    const rec = runWorker(dbPath, "recover");
    assert.deepEqual(rec.quarantined, []);
    let s = runWorker(dbPath, "status");
    assert.equal(s.compilers.A.status, "staged");
    assert.equal(s.holdsCount, 2); // A1 + A-compiler1

    // Dispatch once, deliver, settle at tick 3.
    const comp = runWorker(dbPath, "dispatch-compiler", { actorId: "A", duration: 3 });
    runWorker(dbPath, "deliver-compiler", { receipt: comp, verifyMockService: true });
    runWorker(dbPath, "tick");
    runWorker(dbPath, "tick");
    s = runWorker(dbPath, "status");
    assert.equal(s.tick, 3);
    assert.equal(s.stats.craftsCompleted, 1);
    assert.equal(s.holdsCount, 2);
    assert.equal(s.mockCount, 2);
  });
});

// =========================================================================
// Test 4: Parallel timing max(compile, work) & refusal modes across restarts
// =========================================================================

for (const [admitAt, duration, expectedDue] of [[2, 3, 3], [4, 3, 4], [2, 5, 5]]) {
  test(`4a. parallel timing across restarts: admit=${admitAt}, duration=${duration} -> settle=${expectedDue}`, () => {
    withTempDb((dbPath) => {
      const cfg = sharedBushScene({ makers: ["A"] });
      dispatcher.initStore(dbPath, cfg);

      const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: PROPOSE_HELD_PY } });
      runWorker(dbPath, "deliver-wake", { receipt: a1 });
      runWorker(dbPath, "tick"); // tick 1 (startedAt=0)
      const comp = runWorker(dbPath, "dispatch-compiler", { actorId: "A", duration });

      while (runWorker(dbPath, "status").tick + 1 < admitAt) {
        runWorker(dbPath, "tick");
      }
      runWorker(dbPath, "deliver-compiler", { receipt: comp, verifyMockService: true });

      while (runWorker(dbPath, "status").tick < expectedDue) {
        runWorker(dbPath, "tick");
        const cur = runWorker(dbPath, "status");
        if (cur.tick < expectedDue) {
          assert.equal(cur.stats.craftsCompleted, 0);
          assert.equal(cur.recipesCount, 0);
          assert.equal(cur.bodies.A.busy, true);
        }
      }
      const s = runWorker(dbPath, "status");
      assert.equal(s.bodies.A.lastResult.tick, expectedDue);
      assert.equal(s.bodies.A.lastResult.type, "harvest_hook");
      assert.equal(s.bodies.A.energySpent, 1);
      assert.equal(s.stats.craftsCompleted, 1);
      assert.equal(s.recipesCount, 1);

      const db = dispatcher.openStore(dbPath);
      try {
        const { runtime } = dispatcher.inspectStore(db);
        assertReplayExact(cfg, runtime.state);
      } finally {
        db.close();
      }
    });
  });
}

for (const [mode, expectedReason, admitAt] of [
  ["reject", "provider_rejected", 2],
  ["clarify", "clarify", 4],
  ["invalid", "invalid_reply", 2],
  ["illegal_method", "illegal_method", 4],
  ["illegal_function", "illegal_function", 4],
  ["error", "compiler_error", 4],
]) {
  test(`4b. compiler refusal ${mode} (${expectedReason}) at admit=${admitAt} pays ordinary time/energy only`, () => {
    withTempDb((dbPath) => {
      const cfg = sharedBushScene({ makers: ["A"] });
      dispatcher.initStore(dbPath, cfg);

      const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: PROPOSE_HELD_PY } });
      runWorker(dbPath, "deliver-wake", { receipt: a1 });
      runWorker(dbPath, "tick"); // tick 1
      const comp = runWorker(dbPath, "dispatch-compiler", { actorId: "A", mode });

      const expectedDue = Math.max(admitAt, 2); // default proposeDuration = 2
      while (runWorker(dbPath, "status").tick + 1 < admitAt) {
        runWorker(dbPath, "tick");
      }
      runWorker(dbPath, "deliver-compiler", { receipt: comp, verifyMockService: true });
      while (runWorker(dbPath, "status").tick < expectedDue) {
        runWorker(dbPath, "tick");
      }

      const s = runWorker(dbPath, "status");
      assert.equal(s.tick, expectedDue);
      assert.equal(s.bodies.A.busy, false);
      assert.equal(s.bodies.A.lastResult.ok, false);
      assert.equal(s.bodies.A.lastResult.reason, expectedReason);
      assert.equal(s.bodies.A.energySpent, 1);
      assert.equal(s.stats.craftsFailed, 1);
      assert.equal(s.stats.craftsCompleted, 0);
      assert.equal(s.recipesCount, 0);
      assert.equal(s.bodies.A.inv.some((i) => i.id === "Astick"), true);
      assert.equal(s.bodies.A.inv.some((i) => i.id === "Afiber"), true);

      const db = dispatcher.openStore(dbPath);
      try {
        const { runtime } = dispatcher.inspectStore(db);
        assertReplayExact(cfg, runtime.state);
      } finally {
        db.close();
      }
    });
  });
}

// =========================================================================
// Test 5: Pinned materials & grant revalidation across fresh restart
// =========================================================================

for (const reason of ["inaccessible", "unauthorized"]) {
  test(`5. pinned proposal revalidates ${reason} across fresh restart without substitution`, () => {
    withTempDb((dbPath) => {
      const cfg = sharedBushScene({ makers: ["A", "C"] });
      dispatcher.initStore(dbPath, cfg);

      const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: PROPOSE_HELD_PY } });
      runWorker(dbPath, "deliver-wake", { receipt: a1 });
      runWorker(dbPath, "tick"); // tick 1
      const comp = runWorker(dbPath, "dispatch-compiler", { actorId: "A", duration: 3 });

      const interventions = reason === "unauthorized"
        ? [{ kind: "revoke_grant", actor: "A", grant: "make" }]
        : [
            { kind: "transfer_item", itemId: "Afiber", toBody: "B" },
            { kind: "transfer_item", itemId: "Cfiber", toBody: "A" },
          ];
      runWorker(dbPath, "tick", { interventions }); // tick 2
      runWorker(dbPath, "tick"); // tick 3
      runWorker(dbPath, "deliver-compiler", { receipt: comp, verifyMockService: true });
      runWorker(dbPath, "tick"); // tick 4: rechecks exact pinned parts / make grant

      const s = runWorker(dbPath, "status");
      assert.equal(s.bodies.A.lastResult.ok, false);
      assert.equal(s.bodies.A.lastResult.reason, reason);
      assert.equal(s.stats.craftsInterrupted, 1);
      assert.equal(s.stats.craftsCompleted, 0);
      assert.equal(s.recipesCount, 0);

      const db = dispatcher.openStore(dbPath);
      try {
        const { runtime } = dispatcher.inspectStore(db);
        if (reason === "inaccessible") {
          assert.deepEqual(runtime.state.items.get("Cfiber").loc, { kind: "body", id: "A" });
          assert.deepEqual(runtime.state.items.get("Afiber").loc, { kind: "body", id: "B" });
        }
        assertReplayExact(cfg, runtime.state);
      } finally {
        db.close();
      }
    });
  });
}

// =========================================================================
// Test 6: Two-threshold passive sensing for in-flight cognition ONLY
// =========================================================================

for (const strength of [0, 1, 2]) {
  test(`6a. passive local east bush edge strength ${strength} queues edge only when >=1 without interrupting A1`, () => {
    withTempDb((dbPath) => {
      const cfg = sharedBushScene();
      dispatcher.initStore(dbPath, cfg);

      const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: HARVEST_SOUTH_PY } });
      const b1 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: HARVEST_WEST_PY } });
      runWorker(dbPath, "deliver-wake", { receipt: b1 });

      // Tick 0->1: B harvests shared plant0 (count 1 -> 0).
      runWorker(dbPath, "tick", { stimulus: { strength, senseThreshold: 1, interruptThreshold: 3 } });
      // Tick 1->2: held level (count 0 -> 0) must NOT emit a duplicate edge.
      runWorker(dbPath, "tick", { stimulus: { strength, senseThreshold: 1, interruptThreshold: 3 } });

      let s = runWorker(dbPath, "status");
      assert.equal(s.wakes.A.status, "sent");
      assert.equal(s.quarantineCount, 0);
      assert.deepEqual(s.sensedEdges.A, strength >= 1 ? [{ tick: 1, ref: "b-1", count: 0 }] : []);

      // A1 remains eligible and settles normally; one extra tick runs A1's RETURN opcode.
      runWorker(dbPath, "deliver-wake", { receipt: a1, verifyMockService: true });
      runWorker(dbPath, "tick");
      s = runWorker(dbPath, "status");
      assert.equal(s.bodies.A.lastResult.ok, true);
      assert.equal(s.bodies.A.lastResult.op, "harvest");
      runWorker(dbPath, "tick");

      // A2 receives the queued edge once and clears it; zero cause/peer ID leakage.
      const db = dispatcher.openStore(dbPath);
      try {
        let capturedRequest;
        dispatcher.dispatchWake(db, "A", (req) => {
          capturedRequest = req;
          return { source: EAT_BERRY_PY };
        });
        assert.deepEqual(capturedRequest.sensed, strength >= 1 ? [{ tick: 1, ref: "b-1", count: 0 }] : []);
        const rawText = JSON.stringify(capturedRequest.sensed);
        assert.equal(rawText.includes("B"), false);
        assert.equal(rawText.includes("harvest"), false);
        assert.deepEqual(dispatcher.inspectStore(db).head.sensedEdges.A, []);
      } finally {
        db.close();
      }
    });
  });
}

test("6b. strength 3 supersedes in-flight Wake A1, permits one replacement A2 with Windows SIGKILL recovery, blocks C", async () => {
  await withTempDb(async (dbPath) => {
    const cfg = sharedBushScene();
    dispatcher.initStore(dbPath, cfg);

    const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: "return self.wait()" } });
    const b1 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: HARVEST_WEST_PY } });
    const c1 = runWorker(dbPath, "dispatch-wake", { actorId: "C", program: { source: HARVEST_NORTH_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: b1 });

    // Tick 0->1: B harvests shared plant0; strength 3 on A's local sensor supersedes in-flight A1 atomically.
    // C is outside the stimulus actor scope so C1 enters unknown via crash recovery (not supersession).
    runWorker(dbPath, "tick", { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 3, actors: ["A"] } });
    // Restart + recover: C1 becomes unknown (NOT superseded); A1 stays unknown (superseded).
    runWorker(dbPath, "recover");

    let s = runWorker(dbPath, "status");
    assert.equal(s.wakes.A.status, "unknown");
    assert.equal(s.wakes.A.superseded, true);
    assert.equal(s.wakes.C.status, "unknown");
    assert.equal(s.wakes.C.superseded, false);
    assert.equal(s.holdsCount, 3);
    assert.equal(s.quarantineCount, 2);

    // Block C replacement/resubmit/late delivery, block normal A resubmit & late A1.
    const db = dispatcher.openStore(dbPath);
    let a2;
    try {
      expectReject(() => dispatcher.reserveWake(db, "C"), /occupied/);
      expectReject(() => dispatcher.reserveWake(db, "C", { replace: true }), /no deliberate interruption/);
      expectReject(() => dispatcher.deliverWakeReply(db, c1), /inactive/);
      expectReject(() => dispatcher.reserveWake(db, "A"), /occupied/);
      expectReject(() => dispatcher.deliverWakeReply(db, a1), /inactive/);

      // Deliberate replacement A2 consumes sensed edge, preserves A1 in quarantine, suppresses implicit wait.
      let a2Request;
      a2 = dispatcher.dispatchWake(
        db,
        "A",
        (req) => {
          a2Request = req;
          return { source: HARVEST_SOUTH_PY };
        },
        { replace: true }
      );
      assert.notEqual(a2.key.jobId, a1.key.jobId);
      assert.equal(a2.key.epoch, 2);
      assert.equal(a2Request.view.self.last, null);
      assert.deepEqual(a2Request.sensed, [{ tick: 1, ref: "b-1", count: 0 }]);
      assert.equal(JSON.stringify(a2Request.sensed).includes("B"), false);

      // Second replacement without new supersession blocked; swapped envelopes blocked.
      expectReject(() => dispatcher.reserveWake(db, "A", { replace: true }), /no deliberate interruption/);
      expectReject(() => dispatcher.deliverWakeReply(db, { key: a2.key, program: a1.program }, { verifyMockService: true }), /mock mismatch/);
      expectReject(() => dispatcher.deliverWakeReply(db, { key: a1.key, program: a2.program }, { verifyMockService: true }), /inactive/);
    } finally {
      db.close();
    }

    // B finishes B1 RETURN on tick 1->2 while A2 is out.
    runWorker(dbPath, "tick");

    // B2 eats and A2 harvests at tick 2->3; kill child via Windows SIGKILL BEFORE commit.
    const b2 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: EAT_BERRY_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: b2, verifyMockService: true });
    runWorker(dbPath, "deliver-wake", { receipt: a2, verifyMockService: true });
    const before = runWorker(dbPath, "status");
    const killed = await runWorkerKilled(dbPath, "tick", { crashBeforeCommit: true });
    assert.equal(killed.killed, true);
    assert.equal(killed.code, null);
    assert.equal(killed.signal, "SIGKILL");
    assert.deepEqual(runWorker(dbPath, "status"), before);

    // Fresh process recovers & settles A2 once at tick 3; repeated recovers stay idempotent.
    runWorker(dbPath, "recover");
    runWorker(dbPath, "tick");
    runWorker(dbPath, "recover");
    runWorker(dbPath, "recover");

    s = runWorker(dbPath, "status");
    assert.equal(s.tick, 3);
    assert.equal(s.stats.berriesHarvested, 2);
    assert.equal(s.stats.berriesConsumed, 1);
    assert.equal(s.bodies.A.lastResult.ok, true);
    assert.equal(s.bodies.A.lastResult.op, "harvest");
    assert.equal(s.wakes.A.status, "settled");
    assert.equal(s.wakes.C.status, "unknown");
    assert.equal(s.quarantineCount, 2); // A1 and C1 both preserved distinctly
    assert.equal(s.holdsCount, 5); // A1, B1, C1, A2, B2 all retained separately
    assert.equal(s.mockCount, 5);
  });
});

test("6c. negative control: strength 3 edge does NOT interrupt executing LOGOS VM or compiling/crafting job", () => {
  withTempDb((dbPath) => {
    const cfg = multiActionScene();
    dispatcher.initStore(dbPath, cfg);

    const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: MULTI_ACTION_HOOK_PY } });
    const b1 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: HARVEST_NORTH_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: a1 });
    runWorker(dbPath, "deliver-wake", { receipt: b1 });

    // Tick 0->1: A is mid-executing VM (just took stick), B harvests plant0 -> bush edge (2 -> 1) in A's view.
    runWorker(dbPath, "tick", { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 3, actors: ["A"] } });
    let s = runWorker(dbPath, "status");
    assert.equal(s.quarantineCount, 0);
    assert.equal(s.wakes.A.status, "settled");

    // Tick 1->2: A takes fiber, B1 executes RETURN.
    runWorker(dbPath, "tick");
    // Tick 2->3: A proposes -> compiling, B2 eats berry.
    const b2 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: EAT_BERRY_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: b2 });
    runWorker(dbPath, "tick");
    const comp = runWorker(dbPath, "dispatch-compiler", { actorId: "A", duration: 3 });
    // Tick 3->4: B2 executes RETURN while A compiles.
    runWorker(dbPath, "tick");
    // Tick 4->5: B harvests plant0 (1 -> 0) triggering a strength-3 edge while A is compiling.
    const b3 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: HARVEST_NORTH_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: b3 });
    runWorker(dbPath, "tick", { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 3, actors: ["A"] } });

    s = runWorker(dbPath, "status");
    assert.equal(s.compilers.A.status, "sent"); // NOT interrupted!
    assert.equal(s.quarantineCount, 0);
    assert.equal(s.bodies.A.jobKind, "compiling");

    // Deliver compiler -> settles at tick 6 (max(6, 2+3) = 6).
    runWorker(dbPath, "deliver-compiler", { receipt: comp, verifyMockService: true });
    runWorker(dbPath, "tick");
    assert.equal(runWorker(dbPath, "status").stats.craftsCompleted, 1);
    assert.equal(runWorker(dbPath, "status").quarantineCount, 0);
  });
});

// =========================================================================
// Test 7: Binding tamper, prior-epoch compiler replay, head tamper, recipe reuse
// =========================================================================

test("7a. every mutated binding field on Wake and compiler receipts is rejected", () => {
  withTempDb((dbPath) => {
    const cfg = sharedBushScene({ makers: ["A"] });
    dispatcher.initStore(dbPath, cfg);
    const db = dispatcher.openStore(dbPath);
    try {
      const a1 = dispatcher.dispatchWake(db, "A", () => ({ source: PROPOSE_HELD_PY }));
      const wakeMutations = [
        ["incarnationId", "other-run"],
        ["runGeneration", 2],
        ["actorId", "B"],
        ["jobId", "other-job"],
        ["epoch", 2],
        ["kind", "compiler_proposal"],
        ["idempotencyKey", "other/key"],
      ];
      for (const [field, val] of wakeMutations) {
        const bad = { ...a1, key: { ...a1.key, [field]: val } };
        expectReject(() => dispatcher.deliverWakeReply(db, bad));
      }
      dispatcher.deliverWakeReply(db, a1, { verifyMockService: true });
      dispatcher.tick(db);

      const comp = dispatcher.dispatchCompiler(db, "A", (req) => acceptReply(req));
      const compMutations = [...wakeMutations.filter(([f]) => f !== "kind"), ["kind", "wake_intent"], ["startedAt", 1]];
      for (const [field, val] of compMutations) {
        const bad = { ...comp, key: { ...comp.key, [field]: val } };
        expectReject(() => dispatcher.deliverCompilerReply(db, bad));
      }
      // Valid delivery succeeds once.
      dispatcher.deliverCompilerReply(db, comp, { verifyMockService: true });
      expectReject(() => dispatcher.deliverCompilerReply(db, comp), /inactive/);
    } finally {
      db.close();
    }
  });
});

test("7b. prior compiler epoch reply cannot settle later proposal from same maker", () => {
  withTempDb((dbPath) => {
    const cfg = sharedBushScene({ makers: ["A"] });
    dispatcher.initStore(dbPath, cfg);
    const db = dispatcher.openStore(dbPath);
    try {
      const a1 = dispatcher.dispatchWake(db, "A", () => ({ source: PROPOSE_HELD_PY }));
      dispatcher.deliverWakeReply(db, a1);
      dispatcher.tick(db); // tick 1, startedAt=0
      const comp1 = dispatcher.dispatchCompiler(db, "A", () => '{"status":"reject"}');
      dispatcher.deliverCompilerReply(db, comp1);
      dispatcher.tick(db); // tick 2: refused settled
      dispatcher.tick(db); // tick 3: A1 executes RETURN

      const a2 = dispatcher.dispatchWake(db, "A", () => ({ source: PROPOSE_HELD_PY }));
      dispatcher.deliverWakeReply(db, a2);
      dispatcher.tick(db); // tick 4, startedAt=3
      const comp2 = dispatcher.dispatchCompiler(db, "A", (req) => acceptReply(req, { duration: 3 }));
      assert.equal(comp2.key.epoch, 2);
      assert.equal(comp2.key.startedAt, 3);

      // Replay forged accept using epoch-1 key against epoch-2 proposal -> rejected!
      const stale = {
        key: comp1.key,
        raw: acceptReply({ inputs: [{ type: "fiber", qty: 1 }, { type: "stick", qty: 1 }] }),
      };
      expectReject(() => dispatcher.deliverCompilerReply(db, stale), /inactive/);
      dispatcher.deliverCompilerReply(db, comp2, { verifyMockService: true });
      dispatcher.tick(db); // tick 5: crafting due at max(5, 3+3) = 6
      assert.equal(dispatcher.inspectStore(db).runtime.state.bodies.get("A").job.kind, "craft");
      dispatcher.tick(db); // tick 6: completes
      const { runtime } = dispatcher.inspectStore(db);
      assert.equal(runtime.state.stats.craftsCompleted, 1);
      assert.equal(runtime.state.bodies.get("A").lastResult.tick, 6);
    } finally {
      db.close();
    }
  });
});

test("7c. tampered SQLite head digest and recomputed-digest ticket mismatch both fail closed", () => {
  withTempDb((dbPath) => {
    const cfg = sharedBushScene({ makers: ["A"] });
    dispatcher.initStore(dbPath, cfg);
    const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: PROPOSE_HELD_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: a1 });
    runWorker(dbPath, "tick");

    const db = new DatabaseSync(dbPath);
    try {
      const row = db.prepare("SELECT envelope FROM head WHERE id = 1").get();
      const env = JSON.parse(row.envelope);

      // Case 1: mutate payload without updating digest.
      const badDigest = JSON.parse(JSON.stringify(env));
      badDigest.payload.compilers.A.key.startedAt = 99;
      db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(JSON.stringify(badDigest));
      expectReject(() => dispatcher.inspectStore(db), /digest mismatch/);

      // Case 2: mutate compiler ticket startedAt WITH recomputed head digest.
      const badTicket = JSON.parse(JSON.stringify(env));
      badTicket.payload.compilers.A.key.startedAt = 1;
      badTicket.payload.holds[badTicket.payload.compilers.A.key.idempotencyKey].key.startedAt = 1;
      badTicket.digest = world.sha256Hex(world.canonicalJson(badTicket.payload));
      db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(JSON.stringify(badTicket));
      expectReject(() => dispatcher.inspectStore(db), /startedAt mismatch/);
    } finally {
      db.close();
    }
  });
});

test("7d. local recipe reuse executes with 0 extra compiler calls and 0 extra compiler holds", () => {
  withTempDb((dbPath) => {
    const cfg = sharedBushScene({ makers: ["A"] });
    cfg.items.push(
      { id: "Astick2", holder: "A", type: "stick" },
      { id: "Afiber2", holder: "A", type: "fiber" }
    );
    dispatcher.initStore(dbPath, cfg);

    const reuseProg = [
      "v = self.sense()",
      "s1 = None",
      "s2 = None",
      "f1 = None",
      "f2 = None",
      "for it in v.self.items:",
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
      'h1 = v.self.workshop.propose([{"item": s1, "qty": 1}, {"item": f1, "qty": 1}], "bind", "harvest hook")',
      'h2 = h1.recipe.craft([{"item": s2, "qty": 1}, {"item": f2, "qty": 1}])',
      'return {"h1Ok": h1.ok, "h2Ok": h2.ok, "reused": h2.reused, "ref": h2.recipe.ref}',
    ].join("\n");

    const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: reuseProg } });
    runWorker(dbPath, "deliver-wake", { receipt: a1 });
    runWorker(dbPath, "tick"); // tick 1: propose staged
    const comp = runWorker(dbPath, "dispatch-compiler", { actorId: "A", duration: 2 });
    runWorker(dbPath, "deliver-compiler", { receipt: comp, verifyMockService: true });
    runWorker(dbPath, "tick"); // tick 2: h1 completes
    // Ticks 2->3 (craft starts), 3->4 (completes), 4->5 (returns)
    runWorker(dbPath, "tick");
    runWorker(dbPath, "tick");
    runWorker(dbPath, "tick");

    const s = runWorker(dbPath, "status");
    assert.equal(s.stats.craftsCompleted, 2);
    assert.equal(s.stats.recipesRegistered, 1);
    assert.equal(s.stats.recipesReused, 1);
    assert.equal(s.returns.A.h1Ok, true);
    assert.equal(s.returns.A.h2Ok, true);
    assert.equal(s.returns.A.reused, true);
    assert.equal(s.holdsCount, 2); // 1 Wake hold + 1 compiler hold total (0 extra for craft reuse)
    assert.equal(s.mockCount, 2);
    assert.equal(s.compilers.A.key.epoch, 1);
  });
});

// =========================================================================
// Test 8: Blocker (1) - Malformed Wake source & unsupported VM values
// =========================================================================

test("8a. malformed Wake source 'def (' fails at delivery without wedging B or fabricating execution", () => {
  return withTempDb((dbPath) => {
    const cfg = sharedBushScene();
    dispatcher.initStore(dbPath, cfg);

    const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: "def (" } });
    const b1 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: HARVEST_WEST_PY } });
    const dA = runWorker(dbPath, "deliver-wake", { receipt: a1, verifyMockService: true });
    assert.equal(dA.accepted, false);
    assert.equal(dA.reason, "invalid_program");
    assert.deepEqual(runWorker(dbPath, "deliver-wake", { receipt: b1, verifyMockService: true }).accepted, true);

    let s = runWorker(dbPath, "status");
    assert.equal(s.wakes.A.status, "failed");
    assert.equal(s.wakes.A.failureReason, "invalid_program");
    assert.equal(s.wakes.A.receipt, null);
    assert.equal(s.holdsCount, 2); // prior failed hold retained

    // Duplicate delivery of the failed receipt fails closed; recover leaves failed intact.
    const db = dispatcher.openStore(dbPath);
    try {
      expectReject(() => dispatcher.deliverWakeReply(db, a1), /inactive/);
    } finally {
      db.close();
    }
    assert.deepEqual(runWorker(dbPath, "recover").quarantined, []);

    // Tick 0->1: B harvests, A is strictly idle (no wake/action/energy/wait event).
    runWorker(dbPath, "tick");
    // Tick 1->2: B1 returns; fresh restart + recover still clean; B2 eats.
    runWorker(dbPath, "tick");
    assert.deepEqual(runWorker(dbPath, "recover").quarantined, []);
    const b2 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: EAT_BERRY_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: b2, verifyMockService: true });
    runWorker(dbPath, "tick");

    s = runWorker(dbPath, "status");
    assert.equal(s.tick, 3);
    assert.equal(s.wakes.A.status, "failed");
    assert.equal(s.bodies.A.lastResult, null);
    assert.equal(s.bodies.A.energySpent, 0);
    assert.equal(s.bodies.B.lastResult.ok, true);
    assert.equal(s.bodies.B.lastResult.op, "eat");
    assert.equal(s.stats.berriesHarvested, 1);
    assert.equal(s.stats.berriesConsumed, 1);
    assert.equal(s.mockCount, 3); // A1 (no auto-retry), B1, B2

    const db2 = dispatcher.openStore(dbPath);
    try {
      const { runtime } = dispatcher.inspectStore(db2);
      assert.equal(runtime.wakes.get("A"), 0);
      assert.equal(runtime.actions.get("A"), 0);
      assert.deepEqual(runtime.state.journal[0].intents.A, { op: "__idle__" });
      assert.equal(runtime.state.events.some((e) => e.actor === "A"), false);
      assertReplayExact(cfg, runtime.state);
    } finally {
      db2.close();
    }

    // Direct stepRuntime(..., { preserveIdle: true }) also confines malformed source without throwing.
    const direct = logos.createCreatureRuntime(cfg);
    logos.stepRuntime(
      direct,
      (id) => (id === "A" ? { source: "def (" } : id === "B" ? { source: HARVEST_WEST_PY } : null),
      { preserveIdle: true }
    );
    assert.equal(direct.wakes.get("A"), 0);
    assert.equal(direct.actions.get("A"), 0);
    assert.equal(direct.state.bodies.get("A").lastResult, null);
    assert.equal(direct.state.bodies.get("B").lastResult.ok, true);
    assert.doesNotThrow(() => logos.loadRuntimeCheckpoint(logos.saveRuntimeCheckpoint(direct)));
  });
});

test("8b. unsupported VM values (__logos_self__) are confined to originating actor across restart", () => {
  const cases = [
    { name: "return self", source: "return self", expectPriorHarvest: false },
    { name: "local x = self", source: "x = self", expectPriorHarvest: false },
    {
      name: "x = self before take",
      source: 'x = self\nfor o in self.sense().nearby:\n    if o.kind == "bush":\n        return self.take(o)',
      expectPriorHarvest: false,
    },
    { name: "x = self before 1/0", source: "x = self\n1 / 0", expectPriorHarvest: false },
    {
      name: "committed harvest then return self",
      source: 'for o in self.sense().nearby:\n    if o.kind == "bush" and o.dx == 0 and o.dz == 1:\n        self.take(o)\n        break\nreturn self',
      expectPriorHarvest: true,
    },
  ];

  for (const c of cases) {
    withTempDb((dbPath) => {
      const cfg = sharedBushScene();
      dispatcher.initStore(dbPath, cfg);

      const a1 = runWorker(dbPath, "dispatch-wake", { actorId: "A", program: { source: c.source } });
      const b1 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: HARVEST_WEST_PY } });
      assert.equal(runWorker(dbPath, "deliver-wake", { receipt: a1, verifyMockService: true }).accepted, true);
      assert.equal(runWorker(dbPath, "deliver-wake", { receipt: b1, verifyMockService: true }).accepted, true);

      // Tick 0->1: A either faults immediately or commits its real harvest.
      runWorker(dbPath, "tick");
      // Tick 1->2: multi-tick case hits `return self` and faults without undoing tick-0 harvest; B1 returns.
      runWorker(dbPath, "tick");
      // Fresh restart + recover must succeed cleanly (no checkpoint wedge).
      assert.deepEqual(runWorker(dbPath, "recover").quarantined, []);

      // B2 eats on tick 2->3 while A remains faulted with no auto-retry.
      const b2 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: EAT_BERRY_PY } });
      runWorker(dbPath, "deliver-wake", { receipt: b2, verifyMockService: true });
      runWorker(dbPath, "tick");

      const s = runWorker(dbPath, "status");
      assert.equal(s.tick, 3, c.name);
      assert.equal(s.wakes.A.status, "settled", c.name);
      assert.match(s.wakes.A.vmError || "", /unsupported_vm_value.*__logos_self__/, `${c.name}: vmError`);
      assert.equal(Object.hasOwn(s.returns, "A"), false, c.name);
      assert.equal(s.bodies.B.lastResult.ok, true, c.name);
      assert.equal(s.bodies.B.lastResult.op, "eat", c.name);
      assert.equal(s.stats.berriesConsumed, 1, c.name);
      assert.equal(s.mockCount, 3, c.name); // no auto-retry

      if (c.expectPriorHarvest) {
        assert.equal(s.stats.berriesHarvested, 2, c.name);
        assert.equal(s.bodies.A.lastResult.ok, true, c.name);
        assert.equal(s.bodies.A.lastResult.op, "harvest", c.name);
        assert.equal(s.bodies.A.inv.some((i) => i.type === "berry"), true, c.name);
        assert.equal(s.bodies.A.energySpent, 1, c.name);
      } else {
        assert.equal(s.stats.berriesHarvested, 1, c.name);
        assert.equal(s.bodies.A.lastResult, null, c.name);
        assert.equal(s.bodies.A.energySpent, 0, c.name);
      }

      const db = dispatcher.openStore(dbPath);
      try {
        const { runtime } = dispatcher.inspectStore(db);
        assert.equal(runtime.procs.get("A").status, "fault", c.name);
        assert.equal(runtime.state.events.some((e) => e.actor === "A" && e.kind === "wait"), false, c.name);
        if (!c.expectPriorHarvest) {
          assert.deepEqual(runtime.state.journal[0].intents.A, { op: "__idle__" }, c.name);
        } else {
          assert.deepEqual(runtime.state.journal[1].intents.A, { op: "__idle__" }, c.name);
        }
        assertReplayExact(cfg, runtime.state);
      } finally {
        db.close();
      }
    });
  }
});

// =========================================================================
// Test 9: Blocker (2) - Identical honest self.last for model view & VM sense
// =========================================================================

test("9. model view and VM self.sense().self.last agree across idle, explicit wait, and harvest", () => {
  return withTempDb((dbPath) => {
    const cfg = sharedBushScene();
    dispatcher.initStore(dbPath, cfg);

    // Tick 0->1: A has no Wake (idle); B acts.
    const b1 = runWorker(dbPath, "dispatch-wake", { actorId: "B", program: { source: HARVEST_WEST_PY } });
    runWorker(dbPath, "deliver-wake", { receipt: b1, verifyMockService: true });
    runWorker(dbPath, "tick");

    const db = dispatcher.openStore(dbPath);
    try {
      const rt0 = dispatcher.inspectStore(db).runtime;
      assert.deepEqual(rt0.state.journal[0].intents.A, { op: "__idle__" });
      assert.equal(rt0.state.events.some((e) => e.actor === "A" && e.kind === "wait"), false);
      assert.equal(rt0.state.bodies.get("A").lastResult, null);

      // Wake A1 sees self.last === null; VM executing return self.sense().self.last also sees null.
      let req1;
      const a1 = dispatcher.dispatchWake(db, "A", (req) => {
        req1 = req;
        return { source: "return self.sense().self.last" };
      });
      assert.equal(req1.view.self.last, null);
      dispatcher.deliverWakeReply(db, a1, { verifyMockService: true });
      dispatcher.tick(db);
      assert.equal(dispatcher.inspectStore(db).runtime.returns.get("A"), null);
      assert.equal(dispatcher.inspectStore(db).runtime.state.bodies.get("A").lastResult, null);

      // Explicit self.wait() produces real { op: "wait" } intent, event, and preserved lastResult across idle tick.
      const a2 = dispatcher.dispatchWake(db, "A", () => ({ source: "self.wait()\nreturn self.sense().self.last" }));
      dispatcher.deliverWakeReply(db, a2, { verifyMockService: true });
      dispatcher.tick(db); // explicit wait runs
      dispatcher.tick(db); // return reads self.sense().self.last
      dispatcher.tick(db); // idle tick must not erase wait
      const rtWait = dispatcher.inspectStore(db).runtime;
      assert.deepEqual(JSON.parse(JSON.stringify(rtWait.returns.get("A"))), { ok: true, op: "wait" });
      assert.deepEqual(rtWait.state.bodies.get("A").lastResult, { ok: true, op: "wait" });
      assert.deepEqual(rtWait.state.journal[2].intents.A, { op: "wait" });
      assert.equal(rtWait.state.events.some((e) => e.tick === 2 && e.actor === "A" && e.kind === "wait"), true);
      assert.deepEqual(rtWait.state.journal[3].intents.A, { op: "__idle__" });
      assert.deepEqual(rtWait.state.journal[4].intents.A, { op: "__idle__" });

      let req3;
      const a3 = dispatcher.dispatchWake(db, "A", (req) => {
        req3 = req;
        return { source: HARVEST_SOUTH_PY };
      });
      assert.deepEqual(req3.view.self.last, { ok: true, op: "wait" });
      dispatcher.deliverWakeReply(db, a3, { verifyMockService: true });
      dispatcher.tick(db); // harvest runs
      dispatcher.tick(db); // return runs (idle)
      dispatcher.tick(db); // extra idle tick must preserve harvest receipt

      let req4;
      const a4 = dispatcher.dispatchWake(db, "A", (req) => {
        req4 = req;
        return { source: "return self.sense().self.last" };
      });
      const expectedHarvest = { ok: true, op: "harvest", itemRef: "it-1" };
      assert.deepEqual(req4.view.self.last, expectedHarvest);
      dispatcher.deliverWakeReply(db, a4, { verifyMockService: true });
      dispatcher.tick(db);
      const rtEnd = dispatcher.inspectStore(db).runtime;
      assert.deepEqual(JSON.parse(JSON.stringify(rtEnd.returns.get("A"))), expectedHarvest);
      assert.deepEqual(rtEnd.state.bodies.get("A").lastResult, expectedHarvest);
      assertReplayExact(cfg, rtEnd.state);
    } finally {
      db.close();
    }
  });
});

// =========================================================================
// Test 10: Blocker (3) - Stable entity references across checkpoint & replay
// =========================================================================

test("10. unsorted initial held items preserve exact local refs and eat behavior across checkpoint and replay", () => {
  const scenarios = [
    {
      name: "zberry then afiber, eat it-1 (zberry) succeeds",
      items: [
        { id: "zberry", holder: "A", type: "berry" },
        { id: "afiber", holder: "A", type: "fiber" },
      ],
      targetRef: "it-1",
      expectIt1: "zberry",
      expectIt2: "afiber",
      expectOk: true,
      expectReason: undefined,
    },
    {
      name: "zberry then afiber, eat it-2 (afiber) fails unavailable",
      items: [
        { id: "zberry", holder: "A", type: "berry" },
        { id: "afiber", holder: "A", type: "fiber" },
      ],
      targetRef: "it-2",
      expectIt1: "zberry",
      expectIt2: "afiber",
      expectOk: false,
      expectReason: "unavailable",
    },
    {
      name: "afiber then zberry, eat it-2 (zberry) succeeds",
      items: [
        { id: "afiber", holder: "A", type: "fiber" },
        { id: "zberry", holder: "A", type: "berry" },
      ],
      targetRef: "it-2",
      expectIt1: "afiber",
      expectIt2: "zberry",
      expectOk: true,
      expectReason: undefined,
    },
  ];

  for (const sc of scenarios) {
    withTempDb((dbPath) => {
      const cfg = sharedBushScene();
      cfg.items = sc.items;
      dispatcher.initStore(dbPath, cfg);

      const db = dispatcher.openStore(dbPath);
      let reqView;
      let a1;
      try {
        a1 = dispatcher.dispatchWake(db, "A", (req) => {
          reqView = req.view;
          return { source: `return self.eat(${JSON.stringify(sc.targetRef)})` };
        });
      } finally {
        db.close();
      }
      assert.equal(reqView.self.items[0].ref, "it-1", sc.name);
      assert.equal(reqView.self.items[1].ref, "it-2", sc.name);
      assert.equal(reqView.self.items[0].kind, sc.expectIt1 === "zberry" ? "berry" : "fiber", sc.name);
      assert.equal(reqView.self.items[1].kind, sc.expectIt2 === "zberry" ? "berry" : "fiber", sc.name);

      runWorker(dbPath, "deliver-wake", { receipt: a1, verifyMockService: true });
      runWorker(dbPath, "tick"); // executes eat on sc.targetRef
      runWorker(dbPath, "tick"); // executes RETURN

      const db2 = dispatcher.openStore(dbPath);
      try {
        const { runtime } = dispatcher.inspectStore(db2);
        const aRefs = runtime.state.refs.get("A").toWorld;
        assert.equal(aRefs.get("it-1").worldId, sc.expectIt1, sc.name);
        assert.equal(aRefs.get("it-2").worldId, sc.expectIt2, sc.name);
        assert.equal(runtime.state.bodies.get("A").lastResult.ok, sc.expectOk, sc.name);
        if (!sc.expectOk) {
          assert.equal(runtime.state.bodies.get("A").lastResult.reason, sc.expectReason, sc.name);
        } else {
          assert.equal(runtime.state.items.get("zberry").loc.kind, "consumed", sc.name);
        }
        const replayed = assertReplayExact(cfg, runtime.state);
        assert.equal(replayed.refs.get("A").toWorld.get("it-1").worldId, sc.expectIt1, sc.name);
        assert.equal(replayed.refs.get("A").toWorld.get("it-2").worldId, sc.expectIt2, sc.name);
        assert.deepEqual(replayed.bodies.get("A").lastResult, runtime.state.bodies.get("A").lastResult, sc.name);
      } finally {
        db2.close();
      }
    });
  }
});

// =========================================================================
// Test 11: Spawn-relative projection of self.last move coordinates
// =========================================================================

test("11. projectView projects self.last move coordinates spawn-relatively in VM and Wake views", () => {
  function shiftedConfig(dx, dz) {
    return {
      map: Array(12).fill("............"),
      visibility: 1,
      halfLife: 4,
      initialConflictOffset: 0,
      manufacturing: true,
      bodies: [{ id: "A", x: 2 + dx, z: 2 + dz, S: 80, E: 40 }],
      bushes: [{ id: "wallbush", x: 0 + dx, z: 1 + dz, berries: 1 }],
      items: [],
    };
  }

  function runPair(dx, dz) {
    return withTempDb((dbPath) => {
      const cfg = shiftedConfig(dx, dz);
      dispatcher.initStore(dbPath, cfg);
      const db = dispatcher.openStore(dbPath);
      try {
        const plain = (v) => JSON.parse(JSON.stringify(v));

        // 1) Direct counterexample: self.move("west"); return self.sense()
        const a1 = dispatcher.dispatchWake(db, "A", () => ({
          source: 'self.move("west")\nreturn self.sense()',
        }));
        dispatcher.deliverWakeReply(db, a1, { verifyMockService: true });
        dispatcher.tick(db); // move west
        dispatcher.tick(db); // return self.sense()

        const s1 = dispatcher.inspectStore(db).runtime;
        const vmView1 = plain(s1.returns.get("A"));
        assert.equal(vmView1.self.x, -1);
        assert.equal(vmView1.self.z, 0);
        assert.deepEqual(vmView1.self.last, { ok: true, op: "move", from: [0, 0], to: [-1, 0] });
        assert.deepEqual(s1.state.bodies.get("A").lastResult, {
          ok: true,
          op: "move",
          from: [2 + dx, 2 + dz],
          to: [1 + dx, 2 + dz],
        });

        let wakeView1;
        const a2 = dispatcher.dispatchWake(db, "A", (req) => {
          wakeView1 = plain(req.view);
          return { source: 'self.move("north")\nreturn self.sense()' };
        });
        assert.equal(wakeView1.tick, vmView1.tick + 1);
        assert.equal(wakeView1.self.x, vmView1.self.x);
        assert.equal(wakeView1.self.z, vmView1.self.z);
        assert.deepEqual(wakeView1.self.last, vmView1.self.last);
        assert.deepEqual(wakeView1.tiles, vmView1.tiles);
        assert.deepEqual(wakeView1.nearby, vmView1.nearby);

        // 2) Second consecutive move: north from (-1, 0) to (-1, -1)
        dispatcher.deliverWakeReply(db, a2, { verifyMockService: true });
        dispatcher.tick(db); // move north
        dispatcher.tick(db); // return self.sense()

        const s2 = dispatcher.inspectStore(db).runtime;
        const vmView2 = plain(s2.returns.get("A"));
        assert.equal(vmView2.self.x, -1);
        assert.equal(vmView2.self.z, -1);
        assert.deepEqual(vmView2.self.last, { ok: true, op: "move", from: [-1, 0], to: [-1, -1] });
        assert.deepEqual(s2.state.bodies.get("A").lastResult, {
          ok: true,
          op: "move",
          from: [1 + dx, 2 + dz],
          to: [1 + dx, 1 + dz],
        });

        let wakeView2;
        const a3 = dispatcher.dispatchWake(db, "A", (req) => {
          wakeView2 = plain(req.view);
          return { source: 'self.move("west")\nreturn self.sense()' };
        });
        assert.equal(wakeView2.tick, vmView2.tick + 1);
        assert.equal(wakeView2.self.x, vmView2.self.x);
        assert.equal(wakeView2.self.z, vmView2.self.z);
        assert.deepEqual(wakeView2.self.last, vmView2.self.last);
        assert.deepEqual(wakeView2.tiles, vmView2.tiles);
        assert.deepEqual(wakeView2.nearby, vmView2.nearby);

        // 3) Blocked move negative check: preserves reason without adding coordinates
        dispatcher.deliverWakeReply(db, a3, { verifyMockService: true });
        dispatcher.tick(db); // blocked by wallbush
        dispatcher.tick(db); // return self.sense()

        const s3 = dispatcher.inspectStore(db).runtime;
        const vmView3 = plain(s3.returns.get("A"));
        assert.deepEqual(vmView3.self.last, { ok: false, op: "move", dir: "west", reason: "blocked" });
        assertReplayExact(cfg, s3.state);

        return { vmView1, wakeView1, vmView2, wakeView2, vmView3 };
      } finally {
        db.close();
      }
    });
  }

  const base = runPair(0, 0);
  const shifted = runPair(4, 3);
  assert.deepEqual(shifted.vmView1, base.vmView1);
  assert.deepEqual(shifted.wakeView1, base.wakeView1);
  assert.deepEqual(shifted.vmView2, base.vmView2);
  assert.deepEqual(shifted.wakeView2, base.wakeView2);
  assert.deepEqual(shifted.vmView3, base.vmView3);
});
