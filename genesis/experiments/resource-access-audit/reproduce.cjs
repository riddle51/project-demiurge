// Resource-access feasibility audit for the frozen multicreature-continuous replay.
// Provenance (per AGENTS.md): original offline audit; no model, network, credential
// or private-ledger access. Reuses unchanged same-repository physics/config:
//   - creature-bootstrap-repair/sim.cjs at commit 3b9780f91a2dea224006104b41f7d7d2ce344ed3
//   - multicreature-continuous/world.cjs config and replay.json at the same commit
// Compared against multicreature-one-action/reach.cjs for the existing loss/eligibility
// convention. No external code; same repository terms. Original analysis and witness
// constructions are this audit's work. This script does not change frozen files.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sim = require("../creature-bootstrap-repair/sim.cjs");
const { audit } = require("../multicreature-continuous/world.cjs");

const replay = JSON.parse(fs.readFileSync(path.join(__dirname, "../multicreature-continuous/replay.json"), "utf8"));
const cfg = audit([]).cfg;
const ACTORS = replay.actorOrder;
const DIRS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
const APPROX = 1e-8;

function publicWorld(state) {
  return {
    tick: state.tick,
    bodies: [...state.bodies.values()].map(({ id, x, z, alive, E, S }) => ({ id, x, z, alive, E, S })),
    bushes: [...state.bushes.values()].map(({ id, x, z, berries }) => ({ id, x, z, berries })),
  };
}

function compareWorld(actual, expected, label, allowExtraBushes = false) {
  assert.equal(actual.tick, expected.tick, `${label}: tick`);
  assert.equal(actual.bodies.length, expected.bodies.length, `${label}: bodies length`);
  for (let i = 0; i < expected.bodies.length; i++) {
    const a = actual.bodies[i];
    const e = expected.bodies[i];
    for (const k of ["id", "x", "z", "alive"]) assert.equal(a[k], e[k], `${label}: body ${e.id} ${k}`);
    for (const k of ["E", "S"]) assert.ok(Math.abs(a[k] - e[k]) <= APPROX, `${label}: body ${e.id} ${k}`);
  }
  if (!allowExtraBushes) assert.equal(actual.bushes.length, expected.bushes.length, `${label}: bushes length`);
  for (const e of expected.bushes) {
    const a = actual.bushes.find((b) => b.id === e.id);
    assert.ok(a, `${label}: missing bush ${e.id}`);
    for (const k of ["x", "z", "berries"]) assert.equal(a[k], e[k], `${label}: bush ${e.id} ${k}`);
  }
}

function observedIntent(state, actor, settlement) {
  if (settlement.action === "wait") return { op: "wait" };
  if (settlement.action === "move") return { op: "move", dir: settlement.target };
  const table = state.refs.get(actor).toLocal;
  if (settlement.action === "take") {
    if (state.bushes.has(settlement.target)) {
      const ref = table.get(`bush:${settlement.target}`);
      assert.ok(ref, `missing bush ref ${actor} ${settlement.target}`);
      return { op: "harvest", bushRef: ref };
    }
    const ref = table.get(`item:${settlement.target}`);
    assert.ok(ref, `missing item ref ${actor} ${settlement.target}`);
    return { op: "pickup", itemRef: ref };
  }
  if (settlement.action === "eat") {
    const ref = table.get(`item:${settlement.target}`);
    assert.ok(ref, `missing item ref ${actor} ${settlement.target}`);
    return { op: "eat", itemRef: ref };
  }
  throw new Error(`unknown observed action ${settlement.action}`);
}

function buildObservedStates(roundCount, config = cfg, allowExtraBushes = false) {
  const state = sim.createWorld(config);
  const states = [structuredClone(state)];
  for (let t = 0; t < roundCount; t++) {
    const round = replay.status.world.rounds[t];
    for (const actor of ACTORS) sim.observe(state, actor);
    const policies = {};
    for (let i = 0; i < ACTORS.length; i++) {
      const actor = ACTORS[i];
      const intent = observedIntent(state, actor, round.settlements[i]);
      policies[actor] = () => intent;
    }
    sim.stepTick(state, policies);
    compareWorld(publicWorld(state), round.world, `round ${t}`, allowExtraBushes);
    states.push(structuredClone(state));
  }
  return states;
}

function unheldFood(state) {
  const out = [];
  for (const b of state.bushes.values()) {
    if (b.berries > 0) out.push({ kind: "bush", id: b.id, x: b.x, z: b.z, berries: b.berries });
  }
  for (const it of state.items.values()) {
    if (it.type === "berry" && it.loc.kind === "ground") {
      out.push({ kind: "ground", id: it.id, x: it.loc.x, z: it.loc.z, berries: 1 });
    }
  }
  return out;
}

function visibleFood(state, actor) {
  const me = state.bodies.get(actor);
  return unheldFood(state).filter((f) => sim.manhattan([me.x, me.z], [f.x, f.z]) <= me.visibility);
}

function passable(state, x, z) {
  if (x < 0 || z < 0 || x >= state.width || z >= state.height) return false;
  if (state.map[z][x] === "w") return false;
  for (const b of state.bushes.values()) if (b.x === x && b.z === z) return false;
  return true;
}

function reachableCells(state, actor, blockBodies = true) {
  const me = state.bodies.get(actor);
  const key = (x, z) => `${x},${z}`;
  const blocked = new Set();
  if (blockBodies) {
    for (const b of state.bodies.values()) {
      if (b.alive && b.id !== actor) blocked.add(key(b.x, b.z));
    }
  }
  const dist = new Map([[key(me.x, me.z), 0]]);
  const queue = [[me.x, me.z]];
  for (let qi = 0; qi < queue.length; qi++) {
    const [x, z] = queue[qi];
    const d = dist.get(key(x, z));
    for (const [dx, dz] of Object.values(DIRS)) {
      const nx = x + dx;
      const nz = z + dz;
      const k = key(nx, nz);
      if (!passable(state, nx, nz) || blocked.has(k) || dist.has(k)) continue;
      dist.set(k, d + 1);
      queue.push([nx, nz]);
    }
  }
  return dist;
}

function minActionsToMeal(state, actor, target, blockBodies = true) {
  const dist = reachableCells(state, actor, blockBodies);
  let best = Infinity;
  for (const [k, d] of dist.entries()) {
    const [x, z] = k.split(",").map(Number);
    if (sim.manhattan([x, z], [target.x, target.z]) <= state.contact) best = Math.min(best, d);
  }
  return Number.isFinite(best) ? best + 2 : null;
}

function contentionOrder(state, actors) {
  return [...actors]
    .map((id) => {
      const b = state.bodies.get(id);
      return { id, x: b.x, z: b.z };
    })
    .sort((a, b) => a.z - b.z || a.x - b.x);
}

function simulateNextTick(baseState, nextRoundIndex, loser, altTarget) {
  const state = structuredClone(baseState);
  for (const actor of ACTORS) sim.observe(state, actor);
  const round = replay.status.world.rounds[nextRoundIndex];
  const policies = {};
  let contestedByObservedRivals = false;
  for (let i = 0; i < ACTORS.length; i++) {
    const actor = ACTORS[i];
    if (actor === loser) {
      const ref = state.refs.get(actor).toLocal.get(`bush:${altTarget}`);
      if (!ref) return { target: altTarget, error: "no_local_ref" };
      policies[actor] = () => ({ op: "harvest", bushRef: ref });
    } else {
      const s = round.settlements[i];
      if (s.action === "take" && s.target === altTarget) contestedByObservedRivals = true;
      const intent = observedIntent(state, actor, s);
      policies[actor] = () => intent;
    }
  }
  sim.stepTick(state, policies);
  const last = state.bodies.get(loser).lastResult;
  const event = state.events.find((e) => e.tick === nextRoundIndex && e.actor === loser && e.kind === "harvested");
  return {
    target: altTarget,
    ok: Boolean(last.ok),
    reason: last.reason ?? null,
    harvested: event ? { bush: event.bush, item: event.item } : null,
    contestedByObservedRivals,
  };
}

function evaluatePostLoss(state, postTick, actor) {
  const foods = unheldFood(state);
  const visible = visibleFood(state, actor).map((f) => f.id);
  const targetRows = foods.map((f) => {
    const me = state.bodies.get(actor);
    return {
      target: f.id,
      kind: f.kind,
      visible: visible.includes(f.id),
      adjacent: sim.manhattan([me.x, me.z], [f.x, f.z]) <= state.contact,
      minActionsWithBodies: minActionsToMeal(state, actor, f, true),
      minActionsIgnoringBodies: minActionsToMeal(state, actor, f, false),
    };
  });
  const immediate = targetRows.filter((r) => r.visible && r.adjacent);
  const competition = immediate.map((r) => simulateNextTick(state, postTick, actor, r.target));
  const winningChoices = competition.filter((c) => c.harvested).length;
  const uncontestedWinningChoices = competition.filter((c) => c.harvested && !c.contestedByObservedRivals).length;
  const minActions = targetRows.length ? Math.min(...targetRows.map((r) => r.minActionsWithBodies ?? Infinity)) : Infinity;
  const me = state.bodies.get(actor);
  return {
    actor,
    postStateTick: postTick,
    position: [me.x, me.z],
    unheldFood: foods.map((f) => f.id),
    visibleUnheldFood: visible,
    targetRows,
    minActionsToMeal: Number.isFinite(minActions) ? minActions : null,
    mealReachable: Number.isFinite(minActions),
    immediateTargets: immediate.map((r) => r.target),
    competition,
    competitionConditionedFreeChoices: winningChoices,
    uncontestedByObservedRivals: uncontestedWinningChoices,
    contentionOrderAtState: contentionOrder(state, ACTORS),
    uncontestedUpperBound: {
      reachableUnheldFood: foods.length,
      visibleUnheldFood: visible.length,
      minActionsToMeal: Number.isFinite(minActions) ? minActions : null,
    },
  };
}

function berryLocations(state) {
  let bush = 0, ground = 0, held = 0, consumed = 0;
  for (const b of state.bushes.values()) bush += b.berries;
  for (const it of state.items.values()) {
    if (it.type !== "berry") continue;
    if (it.loc.kind === "ground") ground++;
    else if (it.loc.kind === "body") held++;
    else if (it.loc.kind === "consumed") consumed++;
  }
  return { bush, ground, held, consumed, unheld: bush + ground };
}

function runMealWitness(eatState, config = cfg) {
  const state = sim.createWorld(config);
  const harvestTargets = { A: "plant0", B: "plant2", C: "plant1" };
  const death = { A: null, B: null, C: null };
  for (let t = 0; t < 40; t++) {
    const alive = [...state.bodies.values()].filter((b) => b.alive);
    if (alive.length === 0) break;
    for (const actor of ACTORS) sim.observe(state, actor);
    const policies = {};
    for (const body of alive) {
      let intent;
      if (t === 0) {
        const ref = state.refs.get(body.id).toLocal.get(`bush:${harvestTargets[body.id]}`);
        assert.ok(ref, `witness harvest ref ${body.id}`);
        intent = { op: "harvest", bushRef: ref };
      } else if (t === eatState) {
        const inv = sim.inventoryOf(state, body.id);
        assert.equal(inv.length, 1, `witness inventory ${body.id} at ${t}`);
        const ref = state.refs.get(body.id).toLocal.get(`item:${inv[0].id}`);
        assert.ok(ref, `witness eat ref ${body.id}`);
        intent = { op: "eat", itemRef: ref };
      } else {
        intent = { op: "wait" };
      }
      policies[body.id] = () => intent;
    }
    sim.stepTick(state, policies);
    for (const body of state.bodies.values()) {
      if (!body.alive && death[body.id] === null) death[body.id] = state.tick;
    }
  }
  return { eatState, death, allAliveThrough: Math.min(...Object.values(death)) - 1 };
}

function runNoMealWitness() {
  const state = sim.createWorld(cfg);
  const death = { A: null, B: null, C: null };
  for (let t = 0; t < 40; t++) {
    if ([...state.bodies.values()].every((b) => !b.alive)) break;
    sim.stepTick(state, {});
    for (const body of state.bodies.values()) {
      if (!body.alive && death[body.id] === null) death[body.id] = state.tick;
    }
  }
  return { death, allAliveThrough: Math.min(...Object.values(death)) - 1 };
}

function shortestPathToContact(state, actor, target) {
  const me = state.bodies.get(actor);
  const key = (x, z) => `${x},${z}`;
  const start = [me.x, me.z];
  const parent = new Map([[key(...start), null]]);
  const queue = [start];
  let goal = null;
  for (let qi = 0; qi < queue.length && !goal; qi++) {
    const [x, z] = queue[qi];
    if (sim.manhattan([x, z], [target.x, target.z]) <= state.contact) {
      goal = [x, z];
      break;
    }
    for (const [dir, [dx, dz]] of Object.entries(DIRS)) {
      const nx = x + dx;
      const nz = z + dz;
      const k = key(nx, nz);
      if (!passable(state, nx, nz) || parent.has(k)) continue;
      if ([...state.bodies.values()].some((b) => b.alive && b.id !== actor && b.x === nx && b.z === nz)) continue;
      parent.set(k, [x, z]);
      queue.push([nx, nz]);
    }
  }
  if (!goal) return null;
  const moves = [];
  let cur = goal;
  while (key(...cur) !== key(...start)) {
    const prev = parent.get(key(...cur));
    const dx = cur[0] - prev[0];
    const dz = cur[1] - prev[1];
    const dir = Object.entries(DIRS).find(([, d]) => d[0] === dx && d[1] === dz)[0];
    moves.push(dir);
    cur = prev;
  }
  return moves.reverse();
}

function auditCandidate(extraBush) {
  const config = structuredClone(cfg);
  config.bushes.push(extraBush);
  const states = buildObservedStates(2, config, true);
  for (let t = 0; t <= 2; t++) {
    compareWorld(publicWorld(states[t]), publicWorld(baselineStates[t]), `candidate prefix ${t}`, true);
  }
  const state = structuredClone(states[2]);
  const foods = unheldFood(state);
  const visible = visibleFood(state, "C").map((f) => f.id);
  const target = foods[0];
  assert.ok(target, "candidate must leave unheld food after observed prefix");
  const moves = shortestPathToContact(state, "C", target);
  assert.ok(moves, "candidate target must be reachable");
  const plan = [...moves];
  const death = { A: null, B: null, C: null };
  let mealTick = null;
  let harvestTick = null;
  let harvested = false;
  let ate = false;
  for (let t = 2; t <= 5; t++) {
    for (const actor of ACTORS) sim.observe(state, actor);
    const round = replay.status.world.rounds[t];
    const policies = {};
    for (let i = 0; i < ACTORS.length; i++) {
      const actor = ACTORS[i];
      if (actor === "C") {
        if (plan.length > 0) {
          const dir = plan.shift();
          policies[actor] = () => ({ op: "move", dir });
        } else if (!harvested) {
          const ref = state.refs.get(actor).toLocal.get(`bush:${target.id}`);
          assert.ok(ref, `candidate harvest ref ${target.id}`);
          policies[actor] = () => ({ op: "harvest", bushRef: ref });
        } else if (!ate) {
          const inv = sim.inventoryOf(state, actor);
          assert.equal(inv.length, 1, "candidate should hold one berry");
          const ref = state.refs.get(actor).toLocal.get(`item:${inv[0].id}`);
          assert.ok(ref, "candidate eat ref");
          policies[actor] = () => ({ op: "eat", itemRef: ref });
        } else {
          policies[actor] = () => ({ op: "wait" });
        }
      } else {
        const intent = observedIntent(state, actor, round.settlements[i]);
        policies[actor] = () => intent;
      }
    }
    sim.stepTick(state, policies);
    const ev = state.events.find((e) => e.tick === t && e.actor === "C");
    if (!harvested && ev && ev.kind === "harvested") { harvested = true; harvestTick = t; }
    if (!ate && state.events.some((e) => e.tick === t && e.actor === "C" && e.kind === "ate")) { ate = true; mealTick = t; }
    for (const body of state.bodies.values()) {
      if (!body.alive && death[body.id] === null) death[body.id] = state.tick;
    }
  }
  return {
    extraBush,
    postState2: {
      unheldFood: foods.map((f) => f.id),
      visibleUnheldFood: visible,
      minActionsToMeal: minActionsToMeal(states[2], "C", target, true),
    },
    recovery: { moves, harvestTick, mealTick, mealState: mealTick === null ? null : mealTick + 1, aliveAtState6: state.bodies.get("C").alive, death },
  };
}

// 1. Public replay checks and exact reconstruction through the frozen simulator.
assert.equal(replay.status.slots.length, 18);
assert.deepEqual([replay.status.legal, replay.status.reserved, replay.status.recorded_attempts], [18, 18, 18]);
const baselineStates = buildObservedStates(6);
const allSettlements = replay.status.world.rounds.flatMap((r) => r.settlements);
assert.equal(allSettlements.length, 18);
assert.equal(allSettlements.filter((s) => s.ok).length, 15);
assert.deepEqual(replay.status.world.summary, {
  settled: 18, successful: 15, eligible: 2, recovered: 1, censored: [], eaters: 2, survivors: 2,
});
const observedLosses = [];
for (let t = 0; t < 6; t++) {
  const settlements = replay.status.world.rounds[t].settlements;
  for (const s of settlements) {
    if (!s.ok && s.reason === "depleted") {
      const winner = settlements.find((x) => x.ok && x.event === "harvested" && x.sourceBush === s.target);
      observedLosses.push({ tick: t, actor: s.actor, target: s.target, winner: winner ? winner.actor : null, postStateTick: t + 1 });
    }
  }
}
assert.deepEqual(observedLosses, [
  { tick: 0, actor: "B", target: "plant0", winner: "A", postStateTick: 1 },
  { tick: 0, actor: "C", target: "plant0", winner: "A", postStateTick: 1 },
  { tick: 1, actor: "C", target: "plant1", winner: "A", postStateTick: 2 },
]);
const depletion = baselineStates.map((state, tick) => ({ state: tick, ...berryLocations(state) }));
assert.equal(depletion[0].unheld, 3);
assert.equal(depletion[1].unheld, 2);
assert.equal(depletion[2].unheld, 0);
assert.equal(depletion[2].held, 3);
assert.equal(depletion[5].consumed, 3);
assert.ok(depletion.every((d) => d.ground === 0));

// Passive continuation: public endpoint and deterministic starvation tick.
const tail = structuredClone(baselineStates[6]);
let observedAllAliveThrough = null;
let cDeathTick = null;
for (let t = 6; t < 13; t++) {
  sim.stepTick(tail, {});
  const alive = [...tail.bodies.values()].filter((b) => b.alive).map((b) => b.id);
  if (alive.length === 3) observedAllAliveThrough = tail.tick;
  const starved = tail.events.find((e) => e.tick === tail.tick && e.kind === "starved" && e.actor === "C");
  if (starved && cDeathTick === null) cDeathTick = starved.tick;
}
compareWorld(publicWorld(tail), replay.status.world.end, "endpoint");
assert.equal(cDeathTick, 12);
assert.equal(observedAllAliveThrough, 11);
assert.equal(tail.events.filter((e) => e.kind === "starved").length, 1);

// 2. Per-loss access, minimum actions, competition-conditioned choice, uncontested bound.
const postLoss = observedLosses.map((loss) => ({
  ...loss,
  ...evaluatePostLoss(baselineStates[loss.postStateTick], loss.postStateTick, loss.actor),
}));
assert.equal(postLoss[0].unheldFood.length, 2);
assert.deepEqual(postLoss[0].visibleUnheldFood, ["plant2"]);
assert.equal(postLoss[0].minActionsToMeal, 2);
assert.equal(postLoss[0].competitionConditionedFreeChoices, 1);
assert.equal(postLoss[1].unheldFood.length, 2);
assert.deepEqual(postLoss[1].visibleUnheldFood.sort(), ["plant1", "plant2"]);
assert.equal(postLoss[1].minActionsToMeal, 2);
assert.equal(postLoss[1].competitionConditionedFreeChoices, 0);
assert.equal(postLoss[2].unheldFood.length, 0);
assert.equal(postLoss[2].minActionsToMeal, null);
assert.equal(postLoss[2].competitionConditionedFreeChoices, 0);

// 3. Finite-supply survival feasibility and exact maximum common alive state.
const noMeal = runNoMealWitness();
assert.deepEqual(noMeal.death, { A: 12, B: 12, C: 12 });
const mealTable = [];
for (let e = 1; e <= 11; e++) mealTable.push(runMealWitness(e));
assert.deepEqual(mealTable.map((r) => r.death.A), [16, 16, 17, 17, 18, 19, 19, 20, 21, 22, 22]);
const maxMeal = mealTable.reduce((a, b) => (b.death.A > a.death.A ? b : a));
assert.equal(maxMeal.death.A, 22);
assert.equal(maxMeal.allAliveThrough, 21);
const witness6 = runMealWitness(5);
assert.deepEqual(witness6.death, { A: 18, B: 18, C: 18 });
assert.equal(witness6.allAliveThrough, 17);
const witnessUnlimited = runMealWitness(11);
assert.deepEqual(witnessUnlimited.death, { A: 22, B: 22, C: 22 });
assert.equal(witnessUnlimited.allAliveThrough, 21);

// 4. Isolated offline resource-distribution candidates (not adopted, not frozen).
const candidates = [
  auditCandidate({ id: "cand-visible", x: 2, z: 4, berries: 1 }),
  auditCandidate({ id: "cand-hidden", x: 3, z: 6, berries: 1 }),
];
assert.equal(candidates[0].postState2.unheldFood.length, 1);
assert.equal(candidates[0].postState2.visibleUnheldFood.length, 1);
assert.equal(candidates[0].postState2.minActionsToMeal, 3);
assert.equal(candidates[0].recovery.mealTick, 4);
assert.equal(candidates[0].recovery.aliveAtState6, true);
assert.equal(candidates[1].postState2.unheldFood.length, 1);
assert.equal(candidates[1].postState2.visibleUnheldFood.length, 0);
assert.equal(candidates[1].postState2.minActionsToMeal, 4);
assert.equal(candidates[1].recovery.mealTick, 5);
assert.equal(candidates[1].recovery.aliveAtState6, true);

const result = {
  source: { commit: "3b9780f91a2dea224006104b41f7d7d2ce344ed3", replay: "multicreature-continuous/replay.json" },
  observed: {
    legal: 18, settled: 18, successful: 15,
    losses: observedLosses,
    depletion,
    passive: { cDeathTick, observedAllAliveThrough, endpointMatches: true },
  },
  postLoss,
  survival: {
    noMealDeath: noMeal.death,
    mealTable: mealTable.map((r) => ({ eatState: r.eatState, death: r.death, allAliveThrough: r.allAliveThrough })),
    maxCommonAliveThrough: 21,
    firstCommonDeadState: 22,
    sixDecisionWitness: witness6,
    ongoingWitness: witnessUnlimited,
  },
  candidates,
};
process.stdout.write(JSON.stringify(result, null, 2) + "\n");
