// Original adapter probe. Adapted from e45e24c episode.cjs and offline.test.cjs.
// See TRANSFER.md. The receiver is a berry, never a fabricated tool.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const sim = require("../creature-bootstrap-repair/sim.cjs");
const adapter = require("../creature-logos-integration-audit/adapter.cjs");
const vm = require("../logos-creature-boundary/vm.cjs");
const { parsePy } = require("../logos-creature-boundary/parse_py.cjs");

function frozenEpisode() {
  const rev = "e45e24c5f076d1bb97d0ee00b081194fa3e842ee";
  const src = execFileSync("git", ["show", rev + ":genesis/experiments/multicreature-transfer/episode.cjs"],
    { cwd: __dirname });
  assert.equal(createHash("sha256").update(src).digest("hex"),
    "4456d29ddd39517e90a23521d9f9e5c24fef2cde8395a290a60699a78f01dccc");
  // Load unmodified episode next to this probe, so both import the same sim and VM.
  const file = path.join(__dirname, ".episode-" + process.pid + ".cjs");
  fs.writeFileSync(file, src, { flag: "wx" });
  try { return require(file); } finally { fs.unlinkSync(file); }
}
const { episode, config, layouts, horizon } = frozenEpisode();

function programs(layout, method) {
  return [["south","north","east"],["east","west","south"],["west","east","south"]]
    .map(([inward,out,side]) => [
      'self.move("'+inward+'")',
      'r = self.take(self.sense().nearby[0])',
      'if not r.ok:',
      '    self.move("'+out+'")',
      ...(layout === "detour" ? ['    self.move("'+side+'")','    self.move("'+out+'")'] : []),
      '    self.move("'+out+'")',
      '    self.take(self.sense().nearby[0])',
      'fruit = self.sense().self.items[0]',
      method ? 'fruit.consume()' : 'self.eat(fruit)'
    ].join("\n"));
}

// The only added behavior is a spelling of eat. Authority remains in stepTick.
function project(obs, spawn) {
  const view = structuredClone(adapter.projectView(obs, spawn));
  for (const it of view.self.items) if (it.edible) it.methods = ["consume"];
  return adapter.deepFreeze(view);
}
function translate(intent, view) {
  if (intent?.op !== "invoke") return adapter.translateIntent(intent);
  if (intent.method === "consume" && intent.args.length === 0 &&
      view.self.items.some(i => i.edible && i.ref === intent.carrier))
    return { op:"eat", itemRef:intent.carrier };
  return intent; // preserve unknown calls for explicit rejection by the original world
}

function run(layout, denied, raw = false) {
  const cfg = config(layout);
  if (denied) cfg.bodies[0].grants = { eat:false };
  const w = sim.createWorld(cfg);
  const procs = programs(layout, true).map(src =>
    vm.start(vm.compileProgram(parsePy(src)), { maxTicks:horizon, fuel:512 }));
  const bindings = new Map();
  for (let t = 0; t < horizon; t++) {
    const policies = {};
    for (const [i, spawn] of cfg.bodies.entries()) {
      const { id } = spawn;
      policies[id] = obs => {
        const view = project(obs, spawn);
        const { intent } = vm.resume(procs[i], { sense:()=>view, allowInvent:false });
        assert.notEqual(procs[i].status, "fault");
        if (intent?.op === "invoke") {
          // Audit only. The adapter never gets world IDs.
          const entry = w.refs.get(id).toWorld.get(intent.carrier);
          assert.equal(entry.kind, "item");
          const item = w.items.get(entry.worldId);
          assert.equal(item.type, "berry");
          assert.deepEqual(item.loc, { kind:"body", id });
          assert.equal(w.events.find(e => e.actor === id && e.kind === "harvested").item, item.id);
          assert(!bindings.has(id));
          bindings.set(id, { local:intent.carrier, physical:item.id, tick:t });
          if (raw) return intent;
        }
        return translate(intent, view);
      };
    }
    sim.stepTick(w, policies);
    sim.verifyInvariants(w);
    assert.equal(w.items.size + [...w.bushes.values()].reduce((n,b)=>n+b.berries,0), 4);
    for (const [i,{id}] of cfg.bodies.entries()) {
      const b = w.bodies.get(id);
      const binding = bindings.get(id);
      if (binding?.tick === t) {
        const it = w.items.get(binding.physical);
        if (raw || (denied && i === 0)) {
          assert.equal(b.lastResult.reason, raw ? "invalid_op" : "unauthorized");
          assert.deepEqual(it.loc, { kind:"body", id });
        } else {
          assert.equal(b.lastResult.ok, true);
          assert.deepEqual(it.loc, { kind:"consumed", by:id, tick:t });
        }
      }
      if (["awaiting_settlement","preempted"].includes(procs[i].status))
        vm.deliver(procs[i], adapter.normalizeReceipt(b.lastResult, w.tick));
    }
  }
  assert.equal(new Set([...bindings.values()].map(b => b.local)).size, 1);
  assert.equal(new Set([...bindings.values()].map(b => b.physical)).size, 3);
  assert.deepEqual(sim.replay(cfg, w.journal), w);
  if (!raw) {
    const baseline = episode(cfg, programs(layout, false));
    assert.deepEqual(baseline.journal, w.journal);
    assert.deepEqual(sim.replay(cfg, baseline.journal), w);
  }
  assert.equal(w.stats.berriesConsumed, raw ? 0 : denied ? 2 : 3);
  assert.equal(w.items.get(bindings.get("A").physical).loc.kind, raw || denied ? "ground" : "consumed");
  return { layout, mode:raw ? "raw invoke" : denied ? "A denied" : "alias",
    consumed:w.stats.berriesConsumed, distinctIDs:bindings.size, replay:true };
}

for (const layout of layouts) {
  for (const [deny, raw] of [[false,false],[true,false],[false,true]])
    console.log(JSON.stringify(run(layout, deny, raw)));
}

// Deliberately hostile boundary test: even granting a caller the complete wire
// envelope cannot create a bench, change a berry's form, or register an instance.
function rejectMake(layout) {
  const cfg = config(layout);
  const w = sim.createWorld(cfg);
  assert.equal(w.items.size, 0);
  const routes = programs(layout, false).map(src =>
    vm.start(vm.compileProgram(parsePy(src)), { maxTicks:horizon, fuel:512 }));
  for (let t = 0; t < 2; t++) {
    const policies = {};
    for (const [i, spawn] of cfg.bodies.entries()) {
      policies[spawn.id] = obs => {
        const v = adapter.projectView(obs, spawn);
        assert(!v.workshop);
        return adapter.translateIntent(vm.resume(routes[i], { sense:()=>v, allowInvent:false }).intent);
      };
    }
    sim.stepTick(w, policies);
    for (const [i,{id}] of cfg.bodies.entries())
      vm.deliver(routes[i], adapter.normalizeReceipt(w.bodies.get(id).lastResult, w.tick));
  }
  const [berry] = sim.inventoryOf(w, "A");
  assert.equal(berry.type, "berry");
  const before = structuredClone(w.items);
  const spent = w.bodies.get("A").energyLedger.spent;
  let submitted;
  sim.stepTick(w, { A:obs => {
    const v = adapter.projectView(obs, cfg.bodies[0]);
    const [fruit] = v.self.items;
    assert.equal(fruit.methods, undefined);
    assert.equal(w.refs.get("A").toWorld.get(fruit.ref).worldId, berry.id);
    // Only for negative injection. No method is advertised or granted to the guest.
    submitted = { op:"invoke", carrier:"bench", method:"make",
      args:["Store any offered item, irrespective of its mark.",
        "Bend the sheet. Fasten x on the left edge, then y on the right.",
        fruit.ref, fruit.ref, fruit.ref] };
    return translate(submitted, v);
  }});
  assert.deepEqual(w.journal[2].intents.A, submitted);
  assert.equal(w.bodies.get("A").lastResult.reason, "invalid_op");
  assert.equal(w.bodies.get("A").energyLedger.spent - spent, 1);
  assert.deepEqual(w.items, before);
  assert.deepEqual(sim.replay(cfg, w.journal), w);
  // Mutate an audit copy only, never the simulated world.
  const invalid = structuredClone(w);
  invalid.items.get(berry.id).loc = { kind:"container", id:"absent" };
  assert.throws(()=>sim.verifyInvariants(invalid), /Invalid loc/);
  console.log(JSON.stringify({ layout, make:"invalid_op", spent:1, nestedLocation:"invalid" }));
}
for (const layout of layouts) rejectMake(layout);
