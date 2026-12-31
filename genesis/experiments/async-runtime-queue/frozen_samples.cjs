// Frozen offline 3-Creature scenarios, LOGOS programs, and deterministic / wall-clock mock workers.
// All workers and fixtures in this file are strictly offline mocks (isRealModel: false).
// Workers receive strictly (frozenRequest, deliver) — never rt/world/other Creatures/grants.
// ZERO paid model calls, ZERO network requests, ZERO credentials, ZERO citations in mock prompts.
//
// Provenance (per AGENTS.md):
// - Reuses FORAGER_PY, FORAGER_JS, and singleStepExpression directly from
//   genesis/experiments/logos-creature-boundary/runner.cjs (040f092bd30b212e86d1be48236653fbd0a71558).
// - Reuses exact Exp 4 repaired world config from
//   genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs (f63fd713e8e7454d7b9c19773f81bf3fd04b5253).
// - Central-contention 9x9 open map layout inspired by the shared 3-Creature central-berry race design;
//   written cleanly as an original frozen offline scenario without copying or modifying any frozen runner.
"use strict";

const {
  FORAGER_PY,
  FORAGER_JS,
  singleStepExpression,
} = require("../logos-creature-boundary/runner.cjs");

const FIXTURE_META = Object.freeze({
  isRealModel: false,
  provenance: "mock_offline_worker",
});

// Exact Exp 4 scenario from creature-logos-integration-audit/test_integration_audit.cjs
const EXP4_MAP = [
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggbgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
];

function exp4RepairScenario(labels = ["A", "B", "C"], seed = 42) {
  return {
    name: "exp4_repair",
    ...FIXTURE_META,
    seed,
    map: EXP4_MAP,
    visibility: 4,
    halfLife: 4,
    berryNutrition: { e: 25, s: 50 },
    bodies: [
      { id: labels[0], x: 4, z: 2, S: 55, E: 80 },
      { id: labels[1], x: 6, z: 2, S: 55, E: 80 },
      { id: labels[2], x: 8, z: 5, S: 55, E: 80 },
    ],
    bushes: [
      { id: "bush-1", x: 5, z: 2, berries: 1, max: 2, regenEvery: 3, phase: 0 },
      { id: "bush-2", x: 7, z: 2, berries: 1, max: 2, regenEvery: 3, phase: 0 },
    ],
    items: [{ id: "stick-C", type: "stick", kind: "stick", edible: false, holder: labels[2] }],
  };
}

// 9x9 open map: 3 Creatures spawn 2 tiles N/W/E of the central 1-berry bush,
// with 3 fallback 1-berry bushes at radius 4 along those axes. No regrowth.
function centralContentionScenario(labels = ["N", "W", "E"], initialConflictOffset = 0) {
  const map = Array.from({ length: 9 }, () => "ggggggggg");
  return {
    name: "central_contention",
    ...FIXTURE_META,
    map,
    visibility: 4,
    contact: 1,
    halfLife: 4,
    initialConflictOffset,
    bodies: [
      { id: labels[0], x: 4, z: 2, S: 80, E: 40 },
      { id: labels[1], x: 2, z: 4, S: 80, E: 40 },
      { id: labels[2], x: 6, z: 4, S: 80, E: 40 },
    ],
    bushes: [
      { id: "food-center", x: 4, z: 4, berries: 1, max: 1, regenEvery: 0 },
      { id: "food-north", x: 4, z: 0, berries: 1, max: 1, regenEvery: 0 },
      { id: "food-west", x: 0, z: 4, berries: 1, max: 1, regenEvery: 0 },
      { id: "food-east", x: 8, z: 4, berries: 1, max: 1, regenEvery: 0 },
    ],
  };
}

// 3-Creature permission, resource depletion, ground-item snatch, and contention fixture.
function permissionContentionScenario() {
  return {
    name: "permission_contention",
    ...FIXTURE_META,
    map: [
      "ggggggg",
      "ggggggg",
      "ggggggg",
      "ggggggg",
      "ggggggg",
    ],
    visibility: 4,
    contact: 1,
    halfLife: 8,
    berryNutrition: { e: 25, s: 50 },
    bodies: [
      { id: "A", x: 2, z: 2, S: 70, E: 60 },
      { id: "B", x: 4, z: 2, S: 70, E: 60 },
      { id: "C", x: 2, z: 4, S: 70, E: 60 },
    ],
    bushes: [{ id: "shared-bush", x: 3, z: 2, berries: 1, max: 1, regenEvery: 0 }],
    items: [{ id: "ground-berry", type: "berry", x: 2, z: 3 }],
  };
}

// 3-Creature starvation-race fixture: A starts near lethal S <= 10 (dies at tick advance 2 if waiting).
function starvationRaceScenario() {
  return {
    name: "starvation_race",
    ...FIXTURE_META,
    map: [
      "ggggggg",
      "ggggggg",
      "ggggggg",
      "ggggggg",
      "ggggggg",
    ],
    visibility: 4,
    halfLife: 4,
    bodies: [
      { id: "A", x: 1, z: 2, S: 14, E: 40 },
      { id: "B", x: 3, z: 2, S: 80, E: 60 },
      { id: "C", x: 5, z: 2, S: 80, E: 60 },
    ],
    bushes: [{ id: "bush-b", x: 4, z: 2, berries: 2, max: 2, regenEvery: 0 }],
  };
}

// Compact frozen LOGOS program suitable for central contention (no hardcoded coordinates).
const CENTRAL_CONTENDER_PY = `
def can_step(tiles, dx, dz):
    for t in tiles:
        if t.dx == dx and t.dz == dz:
            return t.walkable
    return False

def step_toward(dx, dz, tiles):
    if dx > 0 and can_step(tiles, 1, 0):
        return "east"
    if dx < 0 and can_step(tiles, -1, 0):
        return "west"
    if dz > 0 and can_step(tiles, 0, 1):
        return "south"
    if dz < 0 and can_step(tiles, 0, -1):
        return "north"
    return None

def closest_food(nearby):
    best = None
    best_d = 999
    for o in nearby:
        if o.kind != "creature" and o.edible and o.takeable and o.dist < best_d:
            best = o
            best_d = o.dist
    return best

def held_berry(items):
    for it in items:
        if it.edible:
            return it
    return None

step = 0
while step < 14:
    step += 1
    v = self.sense()
    hb = held_berry(v.self.items)
    if hb != None:
        self.eat(hb)
        continue
    t = closest_food(v.nearby)
    if t != None:
        if t.dist == 1:
            self.take(t)
            continue
        d = step_toward(t.dx, t.dz, v.tiles)
        if d != None:
            self.move(d)
            continue
    self.wait()
`;

const BROKEN_SYNTAX_PY = "def broken(:\n    pass\n";

// Witness for mid-execution object aliasing: naive JSON checkpointing loses a == b identity.
const ALIASING_TEST_PY = `
a = self.sense()
b = a
self.wait()
if a == b:
    self.move("east")
else:
    self.move("west")
`;

// Deterministic tick-scheduled mock worker (strictly 2 args: frozenRequest, deliver).
// Derives receiptId from request.jobId and propagates full execution identity.
function createScriptedMockWorker(scriptFn) {
  const submittedJobs = [];
  return {
    ...FIXTURE_META,
    submittedJobs,
    submit(request, deliver) {
      submittedJobs.push({
        incarnationId: request.incarnationId,
        runGeneration: request.runGeneration,
        jobId: request.jobId,
        idempotencyKey: request.idempotencyKey,
        actorId: request.actorId,
        kind: request.kind,
        epoch: request.epoch,
        dispatchTick: request.dispatchTick,
      });
      const directive = scriptFn ? scriptFn(request) : { delayTicks: 0 };
      if (!directive) return;
      const list = Array.isArray(directive) ? directive : [directive];
      list.forEach((item, idx) => {
        if (!item || item.drop) return;
        const delayTicks = item.delayTicks ?? 0;
        const baseReceipt =
          request.kind === "compact"
            ? {
                receiptId: `rcpt-${request.jobId}-${idx + 1}`,
                incarnationId: request.incarnationId,
                runGeneration: request.runGeneration,
                jobId: request.jobId,
                idempotencyKey: request.idempotencyKey,
                actorId: request.actorId,
                epoch: request.epoch,
                valid: true,
                memorySummary: `mem-t${request.dispatchTick}-v${(request.payload?.memoryVersion ?? 0) + 1}`,
                ...FIXTURE_META,
              }
            : request.kind === "wake_intent"
            ? {
                receiptId: `rcpt-${request.jobId}-${idx + 1}`,
                incarnationId: request.incarnationId,
                runGeneration: request.runGeneration,
                jobId: request.jobId,
                idempotencyKey: request.idempotencyKey,
                actorId: request.actorId,
                epoch: request.epoch,
                ok: true,
                intent: { op: "wait" },
                ...FIXTURE_META,
              }
            : {
                receiptId: `rcpt-${request.jobId}-${idx + 1}`,
                incarnationId: request.incarnationId,
                runGeneration: request.runGeneration,
                jobId: request.jobId,
                idempotencyKey: request.idempotencyKey,
                actorId: request.actorId,
                epoch: request.epoch,
                ok: true,
                lang: "py",
                source: FORAGER_PY,
                ...FIXTURE_META,
              };
        const finalReceipt = { ...baseReceipt, ...(item.receiptOverrides || {}) };
        deliver(finalReceipt, { readyAtTick: request.dispatchTick + delayTicks });
        if (item.duplicateAtTick !== undefined) {
          deliver(finalReceipt, { readyAtTick: item.duplicateAtTick });
        }
      });
    },
  };
}

// Real wall-clock async mock worker backed by setTimeout (strictly 2 args: frozenRequest, deliver).
// Never reads rt.world.tick; calls deliver(receipt) so the runtime assigns arrival tick privately.
function createWallClockMockWorker(delayByActorMs, responseFn) {
  const timers = new Set();
  const events = [];
  let disposed = false;
  return {
    ...FIXTURE_META,
    events,
    pendingCount: () => timers.size,
    dispose() {
      disposed = true;
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
    submit(request, deliver) {
      const delayMs = delayByActorMs[request.actorId] ?? 0;
      const submittedAtMs = Date.now();
      const base =
        request.kind === "compact"
          ? {
              receiptId: `wc-rcpt-${request.jobId}`,
              incarnationId: request.incarnationId,
              runGeneration: request.runGeneration,
              jobId: request.jobId,
              idempotencyKey: request.idempotencyKey,
              actorId: request.actorId,
              epoch: request.epoch,
              valid: true,
              memorySummary: `wc-mem-t${request.dispatchTick}`,
              ...FIXTURE_META,
            }
          : {
              receiptId: `wc-rcpt-${request.jobId}`,
              incarnationId: request.incarnationId,
              runGeneration: request.runGeneration,
              jobId: request.jobId,
              idempotencyKey: request.idempotencyKey,
              actorId: request.actorId,
              epoch: request.epoch,
              ok: true,
              lang: "py",
              source: FORAGER_PY,
              ...FIXTURE_META,
            };
      const override = responseFn ? responseFn(request) : null;
      const receipt = override ? { ...base, ...override } : base;

      if (delayMs <= 0) {
        const resolvedAtMs = Date.now();
        events.push({
          jobId: request.jobId,
          actorId: request.actorId,
          submittedAtMs,
          resolvedAtMs,
          submittedAtTick: request.dispatchTick,
        });
        deliver(receipt, { wallTimeMs: resolvedAtMs });
        return;
      }

      const timer = setTimeout(() => {
        timers.delete(timer);
        if (disposed) return;
        const resolvedAtMs = Date.now();
        events.push({
          jobId: request.jobId,
          actorId: request.actorId,
          submittedAtMs,
          resolvedAtMs,
          submittedAtTick: request.dispatchTick,
        });
        deliver(receipt, { wallTimeMs: resolvedAtMs });
      }, delayMs);
      timers.add(timer);
    },
  };
}

module.exports = {
  FIXTURE_META,
  FORAGER_PY,
  FORAGER_JS,
  singleStepExpression,
  CENTRAL_CONTENDER_PY,
  BROKEN_SYNTAX_PY,
  ALIASING_TEST_PY,
  exp4RepairScenario,
  centralContentionScenario,
  permissionContentionScenario,
  starvationRaceScenario,
  createScriptedMockWorker,
  createWallClockMockWorker,
};
