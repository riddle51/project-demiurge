// Original project probes. Compared against the frozen components cited in README.md.
// All programs and handles are hand-written fixtures. No model or alternate physics.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const sim = require("../creature-bootstrap-repair/sim.cjs");
const adapter = require("../creature-logos-integration-audit/adapter.cjs");
const { fullStateSnapshot } = require("../logos-language-stage1-prep/eval_world.cjs");
const vm = require("../logos-creature-boundary/vm.cjs");
const { parsePy } = require("../logos-creature-boundary/parse_py.cjs");

function world(E, harvest = true) {
  return { map: [".."], bodies: [{ id: "A", x: 0, z: 0, E, S: 80, grants: { harvest } }],
    bushes: [{ id: "B", x: 1, z: 0, berries: 1 }] };
}
function view(config) {
  return adapter.projectView(sim.observe(sim.createWorld(config), "A"), config.bodies[0]);
}
function run(config, source, totalTicks) {
  const { state } = adapter.runAdapted(config, () => ({ source, lang: "py" }), { totalTicks });
  assert.deepEqual(fullStateSnapshot(state), fullStateSnapshot(sim.replay(config, state.journal)));
  return state;
}

const take = "self.take(self.sense().nearby[0])";
const meal = take + "\nself.eat(self.sense().self.items[0])";

test("same projected opportunity, opposite authority at settlement", () => {
  const yes = world(5), no = world(5, false);
  assert.deepEqual(view(yes), view(no));
  assert.equal(view(no).nearby[0].takeable, true);
  assert.equal(run(yes, take, 1).bodies.get("A").lastResult.ok, true);
  const denied = run(no, take, 1);
  assert.equal(denied.bodies.get("A").lastResult.reason, "unauthorized");
  assert.equal(denied.bodies.get("A").E, 5);
  assert.equal(denied.bushes.get("B").berries, 1);
});

test("one paid harvest can strand a living body holding food", () => {
  const low = run(world(1), meal, 2);
  const a = low.bodies.get("A");
  assert.equal(a.alive, true);
  assert.equal(a.E, 0);
  assert.equal(a.lastResult.reason, "no_energy");
  assert.equal(sim.inventoryOf(low, "A")[0].type, "berry");
  const high = run(world(2), meal, 2);
  assert.equal(high.stats.berriesConsumed, 1);
  assert.equal(high.bodies.get("A").E, 20);
  const follow = meal + "\nwhile True:\n    self.wait()";
  assert.equal(run(world(1), follow, 13).bodies.get("A").alive, false);
  assert.equal(run(world(2), follow, 13).bodies.get("A").alive, true);
});

function resume(source, sense, allowInvent) {
  const proc = vm.start(vm.compileProgram(parsePy(source)));
  const step = vm.resume(proc, { sense, allowInvent });
  return { step, value: proc.returnValue };
}

test("opt-in inert receipt alone cannot carry process or binding to a compiler", () => {
  const propose = (verb, ref) => resume(
    'return invent(goal="hold", process="' + verb + ' sheet", materials=["' + ref + '"])',
    () => ({}), true);
  const a = propose("fold", "it-1");
  assert.equal(a.step.status, "return");
  assert.equal(a.value.status, "inert_recorded");
  assert.deepEqual(a.value, propose("tear", "it-1").value);
  assert.deepEqual(a.value, propose("fold", "it-2").value);
});

test("distinct synthetic tool calls collapse before repair settlement", () => {
  const invoke = method => resume("self.sense().tool." + method + "()",
    () => ({ tool: { ref: "it-1", methods: ["open", "shut"] } }), false).step.intent;
  const x = invoke("open"), y = invoke("shut");
  assert.equal(x.method, "open");
  assert.equal(y.method, "shut");
  const op = adapter.translateIntent(x);
  assert.deepEqual(op, { op: "invoke" });
  assert.deepEqual(op, adapter.translateIntent(y));
  const state = sim.createWorld(world(5));
  sim.stepTick(state, { A: () => op });
  assert.equal(state.bodies.get("A").lastResult.reason, "invalid_op");
});
