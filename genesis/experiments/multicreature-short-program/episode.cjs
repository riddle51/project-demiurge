// Adapted from the transfer proposal. No witness or guest code in this module.
"use strict";
const assert = require("node:assert/strict");
const sim = require("../creature-bootstrap-repair/sim.cjs");
const adapter = require("../creature-logos-integration-audit/adapter.cjs");
const {episode,config,horizon} = require("../multicreature-transfer/episode.cjs");
const {parsePy} = require("../logos-creature-boundary/parse_py.cjs");
const vm = require("../logos-creature-boundary/vm.cjs");

function mapFor(layout, ids="ABC", offset=0) {
  assert(["radial","turned"].includes(layout));
  const cfg = config("open",ids,offset);
  cfg.visibility = 2;
  for (const [i,body] of cfg.bodies.entries()) {
    const dx = (body.x-4)/2, dz = (body.z-4)/2;
    const bush = cfg.bushes[i+1];
    bush.x = body.x + (layout==="turned" ? -dz : dx);
    bush.z = body.z + (layout==="turned" ? dx : dz);
  }
  if (layout==="turned") {
    for (const item of [...cfg.bodies,...cfg.bushes])
      [item.x,item.z] = [8-item.z,item.x];
  }
  return cfg;
}

function tasks() {
  const cfg = mapFor("radial");
  const world = sim.createWorld(cfg);
  return cfg.bodies.map(b => ({
    id:"radial-"+b.id, horizon,
    promptTask:"Three Creatures act simultaneously. Compete for the single berry on the bush two steps away. If beaten, harvest from another bush. Eat a berry within five ticks (ticks 0 through 4), then finish. Keep the program short. Survive through tick 12. Manhattan sight 2, contact 1, no regrowth. East is +x, south is +z. Tiles and nearby offsets are relative to your current position. Satiety halves every 4 ticks, eating adds 45 after decay, death at S <= 10.",
    initialView:adapter.projectView(sim.observe(world,b.id),b)
  }));
}

function score(run) {
  assert.equal(run.results.length,3);
  for (const {metrics:m,ticks} of run.results) {
    const first = ticks.findIndex(t=>t.events.some(e=>e.kind==="ate"));
    m.mealAdvance = first+1; // 0 means no meal
    m.onTime = first>=0 && first<5;
    m.clean_goal = m.goal && !m.fault && !m.fuel;
  }
  const rows = run.results.map(r=>r.metrics);
  const losers = rows.filter(m=>m.lostCentral);
  const recovered = losers.filter(m=>m.backupAfterLoss).length;
  run.summary = {
    losers:losers.length, recovered,
    conditionalRecovery:losers.length ? recovered/losers.length : null,
    joint:rows.every(m=>m.clean_goal && m.onTime) &&
      rows.filter(m=>m.central===1).length===1 && recovered===2 && losers.length===2
  };
  return run;
}

function parsed(source) {
  try {
    return !!vm.start(vm.compileProgram(parsePy(source)), {maxTicks:horizon,fuel:512});
  } catch { return false; }
}

if (require.main === module) {
  const data = JSON.parse(require("node:fs").readFileSync(0,"utf8"));
  const out = data.tasks ? tasks() : data.check ? {parsed:parsed(data.source)} :
    score(episode(mapFor(data.layout),data.sources));
  process.stdout.write(JSON.stringify(out,(_,v)=>v instanceof Map || v instanceof Set ? [...v] : v));
}
module.exports = {mapFor,score,tasks};
