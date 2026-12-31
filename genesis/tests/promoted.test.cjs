"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");
const contract = require("../creature-contract.js");
const { create } = require("../promoted.cjs");

test("frames agree with promoted state, journal and actor projections at each boundary", () => {
  const session = create();
  const { state, spawns } = session.runtime;
  for (let t = 0; t <= 3; t++) {
    const witness = t ? session.step() : session.toWitness();
    contract.validateWitness(witness);
    assert.equal(witness.provenance.sourceKind, "scripted_offline");
    assert.equal(witness.provenance.autonomousCreature, false);
    const frame = witness.frames.at(-1);
    assert.equal(frame.tick, t);
    assert.equal(frame.fingerprint, world.fingerprint(state));
    assert.deepEqual(world.replay(state.config, structuredClone(state.journal)), state);
    for (const body of frame.bodies) {
      assert.deepEqual(body.localObs, logos.projectView(world.observe(structuredClone(state), body.id), spawns.get(body.id)));
      assert.equal(body.logos.actions, session.runtime.actions.get(body.id));
    }
    assert.equal(frame.ledger.energyDelta, 0);
    assert.equal(frame.ledger.berryDelta, 0);
  }
  const [, first, second, final] = session.step().frames;
  assert.equal(first.bodies[2].localObs.self.last.reason, "depleted");
  assert.equal(second.bodies[2].inventory[0].type, "berry");
  assert.equal(second.bodies[0].localObs.self.busy, true);
  assert.equal(final.ledger.berriesConsumed, 2);
  assert.equal(final.stats.craftsCompleted, 1);
  assert.equal(state.recipes.size, 1);
  assert.equal(final.bodies[0].localObs.self.items[0].kind, "harvest_hook");
  assert.doesNotMatch(JSON.stringify(final.bodies.slice(1).map(b => b.localObs)), /recipeRef|harvest_hook/);
  assert.equal(session.finished, true);
  assert.equal(state.tick, 3);
});

test("compiler exception yields a timed refusal with both materials intact", () => {
  const session = create(() => { throw Error("fixture"); });
  const { state } = session.runtime;
  const before = session.toWitness().frames[0].bodies[0].inventory;
  const first = session.step().frames[1].bodies[0];
  assert.equal(first.localObs.self.busy, true);
  assert.equal(first.localObs.self.last.reason, "compiler_error");
  const done = session.step().frames[2].bodies[0];
  assert.equal(done.localObs.self.busy, false);
  assert.equal(done.localObs.self.last.tick, state.manufacturing.proposeDuration);
  assert.deepEqual(done.inventory, before);
  assert.equal(state.bodies.get("A").energyLedger.spent, state.sliceCost);
  assert.equal(state.recipes.size, 0);
  assert.ok(session.verify().match);
});
