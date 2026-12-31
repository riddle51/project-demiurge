// Original offline bridge. Internal sources and scope in README.md.
"use strict";
const assert = require("node:assert/strict");
const sim = require("../creature-bootstrap-repair/sim.cjs");
const {projectView, translateIntent, normalizeReceipt} =
  require("../creature-logos-integration-audit/adapter.cjs");
const {audit} = require("../multicreature-continuous/world.cjs");
const {cfg, views} = audit([]);
const {journal, actions} = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
const world = sim.replay(cfg, journal);
const results = {};
if (actions) {
  const policies = {};
  for (const [actor, {name, args}] of Object.entries(actions)) {
    assert(world.bodies.get(actor).alive);
    assert(["take", "eat"].includes(name));
    policies[actor] = () => translateIntent({
      op: name === "take" ? "acquire" : "consume", target: args.ref
    });
  }
  sim.stepTick(world, policies);
  for (const actor of Object.keys(actions)) {
    results[actor] = normalizeReceipt(world.bodies.get(actor).lastResult, world.tick);
    assert.equal(results[actor].op, actions[actor].name);
  }
  assert.deepEqual(sim.replay(cfg, world.journal), world);
}
const local = cfg.bodies.map(body => {
  const view = projectView(sim.observe(world, body.id), body);
  const last = world.tick ? normalizeReceipt(world.bodies.get(body.id).lastResult, world.tick) : null;
  return {...view, self: {...view.self, last}};
});
if (!world.tick) assert.deepEqual(local, views[0]);
console.log(JSON.stringify({journal: world.journal, local, results,
  harvests: world.events.filter(e => e.kind === "harvested").length,
  meals: world.events.filter(e => e.kind === "ate").length}));
