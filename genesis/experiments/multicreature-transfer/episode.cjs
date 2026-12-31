// Original joint episode recorder. Adapted from adapter.runAdapted (see README).
"use strict";
const assert = require("node:assert/strict");
const sim = require("../creature-bootstrap-repair/sim.cjs");
const adapter = require("../creature-logos-integration-audit/adapter.cjs");
const vm = require("../logos-creature-boundary/vm.cjs");
const {parsePy} = require("../logos-creature-boundary/parse_py.cjs");

const horizon = 13;
const layouts = ["open", "detour"];
const seats = [[0,-1], [-1,0], [1,0]];
function config(layout, ids = "ABC", initialConflictOffset = 0) {
  assert(layouts.includes(layout));
  const grid = Array.from({length:9}, () => Array(9).fill("."));
  const at = ([dx,dz], r) => ({x:4+r*dx, z:4+r*dz});
  if (layout === "detour") for (const seat of seats) {
    const {x,z} = at(seat,3);
    grid[z][x] = "w";
  }
  return {
    map:grid.map(row => row.join("")), visibility:4, initialConflictOffset,
    bodies:seats.map((s,i) => ({id:ids[i], ...at(s,2), S:80, E:40})),
    bushes:[[0,0], ...seats].map((s,i) => ({id:"food"+i, ...at(s,4), berries:1}))
  };
}
function tasks() {
  return layouts.flatMap(layout => {
    const cfg = config(layout);
    const world = sim.createWorld(cfg);
    return cfg.bodies.map(b => ({
      id:layout+"-"+b.id, horizon,
      promptTask:"Three independent Creatures act simultaneously. Move and compete for the single central berry (the bush between all three spawns). If you lose, seek another bush. Harvest and eat at least one berry and survive through the end. No regrowth. Manhattan sight 4, contact 1. East is +x, south is +z. Each tick tiles and nearby offsets are relative to your current position. Satiety halves every 4 ticks, eating adds 45 after decay, death at S <= 10.",
      initialView:adapter.projectView(sim.observe(world,b.id),b)
    }));
  });
}
function compile(source) {
  try {
    return vm.start(vm.compileProgram(parsePy(source)), {maxTicks:horizon, fuel:512});
  } catch {
    return null;
  }
}
function snapshot(w,id) {
  return structuredClone({body:w.bodies.get(id), inventory:sim.inventoryOf(w,id)});
}
function episode(cfg, sources) {
  const w = sim.createWorld(cfg);
  const actors = cfg.bodies.map(({id},i) => {
    const proc = compile(sources[i]);
    assert(proc, "incomplete cohort");
    return {id, proc, initial:snapshot(w,id), ticks:[]};
  });
  for (let tick=0; tick<horizon; ++tick) {
    const start = w.events.length;
    const policies = {};
    for (const [i,{id,proc,ticks}] of actors.entries()) {
      const row = {tick, mode:"dead", submitted:false, success:false};
      ticks.push(row);
      policies[id] = obs => {
        row.view = adapter.projectView(obs,cfg.bodies[i]);
        const step = vm.resume(proc,{sense:()=>row.view,allowInvent:false});
        row.status = proc.status;
        row.steps = proc.steps;
        row.mode = proc.status === "preempted" ? "fuel" :
          proc.status === "fault" ? "fault" : !step.intent ? "none" :
          step.intent.op === "wait" ? "explicitWait" : "action";
        row.submitted = ["action","explicitWait"].includes(row.mode);
        row.intent = step.intent;
        return adapter.translateIntent(step.intent);
      };
    }
    sim.stepTick(w,policies);
    // The repair counter also counts a lone attempt at an already empty bush.
    const events = w.events.slice(start);
    const wins = events.filter(e=>e.kind==="harvested");
    const losses = events.filter(e=>e.reason==="depleted");
    for (const {id,proc,ticks} of actors) {
      const row = ticks[tick];
      row.after = snapshot(w,id);
      row.events = events.filter(e=>e.actor===id);
      row.lostRace = losses.some(e=>e.actor===id && wins.some(win=>win.bush===e.bush));
      row.lostCentral = row.lostRace && losses.some(e=>e.actor===id && e.bush==="food0");
      if (row.mode !== "dead") {
        row.settlement = adapter.normalizeReceipt(row.after.body.lastResult,w.tick);
        row.success = row.submitted && row.settlement.ok;
        if (["awaiting_settlement","preempted"].includes(proc.status))
          vm.deliver(proc,row.settlement);
      }
      row.endStatus = proc.status;
    }
  }
  assert.deepEqual(sim.replay(cfg,w.journal),w);
  const results = actors.map(({id,proc,initial,ticks}) => {
    const count = f => ticks.filter(f).length;
    const event = k => count(t=>t.events.some(e=>e.kind===k));
    const loss = ticks.findIndex(t=>t.lostCentral);
    const metrics = {
      lostRace:count(t=>t.lostRace), lostCentral:loss>=0,
      backupAfterLoss:loss>=0 && ticks.slice(loss+1).some(t=>
        t.events.some(e=>e.kind==="harvested" && e.bush!=="food0")),
      moved:event("moved"), harvested:event("harvested"), ate:event("ate"),
      central:count(t=>t.events.some(e=>e.kind==="harvested" && e.bush==="food0")),
      submitted:count(t=>t.submitted), success:count(t=>t.success),
      actionSuccess:count(t=>t.success && t.mode==="action"),
      alive:w.bodies.get(id).alive
    };
    for (const mode of ["none","explicitWait","action","fuel","fault","dead"])
      metrics[mode] = count(t=>t.mode===mode);
    metrics.goal = !!(metrics.moved && metrics.harvested && metrics.ate && metrics.alive);
    return {id,initial,ticks,status:proc.status,metrics};
  });
  return {results,stats:w.stats,ledger:w.ledger,bushes:[...w.bushes.values()],
    items:[...w.items.values()],journal:w.journal,replay:true};
}
if (require.main === module) {
  const input = JSON.parse(require("node:fs").readFileSync(0,"utf8"));
  const output = input.tasks ? tasks() : input.check ? {parsed:!!compile(input.source)} :
    episode(config(input.layout), input.sources);
  process.stdout.write(JSON.stringify(output, (_,v)=>v instanceof Map || v instanceof Set ? [...v] : v));
}
module.exports = {episode,config,layouts,horizon};
