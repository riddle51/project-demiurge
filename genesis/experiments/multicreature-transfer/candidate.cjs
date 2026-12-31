// Original offline study, importing the frozen recorder unchanged. See CANDIDATE.md.
"use strict";
const assert = require("node:assert/strict");
const {config,episode} = require("./episode.cjs");

// Each seat has one private fallback within contact at spawn. No global refs in guests.
function make(layout, ids, offset) {
  const cfg = config("open",ids,offset);
  cfg.visibility = 2;
  for (const [i,b] of cfg.bodies.entries()) {
    let x = (b.x-4)/2, z = (b.z-4)/2;
    if (layout==="turned") [x,z] = [-z,x];
    const bush = cfg.bushes[i+1];
    bush.x = b.x+x;
    bush.z = b.z+z;
  }
  if (layout==="turned") {
    for (const o of [...cfg.bodies,...cfg.bushes]) [o.x,o.z] = [8-o.z,o.x];
  }
  return cfg;
}

const approach = `for b in self.sense().nearby:
    if b.kind == "bush" and b.dist == 2:
        self.move([b.dx // 2, b.dz // 2])
        r = self.take(b)
        break`;
const recovery = `if not r.ok:
    p = self.sense().self
    self.move([-p.x, -p.z])
    for b in self.sense().nearby:
        if b.kind == "bush" and b.dist == 1:
            r = self.take(b)
            break`;
const eat = "self.eat(r.ref)";
const full = [approach,recovery,eat].join("\n");
const raceOnly = [approach,"if r.ok:","    "+eat].join("\n");
const fixed = full.replace("self.move([b.dx // 2, b.dz // 2])",'self.move("south")');

function summarize(cfg,source) {
  const run = episode(cfg,Array(3).fill(source));
  const rows = run.results.map(({metrics:m,ticks})=>{
    const clean_goal = m.goal && !m.fault && !m.fuel;
    const steps = ticks.map(t=>t.steps ?? 0);
    return {clean_goal,goal:m.goal,alive:m.alive,lost:m.lostCentral,
      recovered:m.backupAfterLoss,won:m.central,fuel:m.fuel,fault:m.fault,
      calls:m.submitted,meal:ticks.findIndex(t=>t.events.some(e=>e.kind==="ate"))+1,
      peakOps:Math.max(...steps.map((v,i)=>v-(steps[i-1]??0))),
      totalOps:Math.max(...steps)};
  });
  assert.equal(run.bushes.reduce((n,b)=>n+b.berries,0)+run.stats.berriesHarvested,4);
  return rows;
}
for (const layout of ["radial","turned"]) {
  for (let offset=0;offset<3;offset++) {
    let first;
    for (const ids of ["ABC","ACB","BAC","BCA","CAB","CBA"]) {
      const cfg = make(layout,ids,offset);
      const rows = summarize(cfg,full);
      first ??= rows;
      assert.deepEqual(rows,first);
      assert.equal(rows.filter(r=>r.won).length,1);
      assert.equal(rows.filter(r=>r.lost && r.recovered).length,2);
      assert(rows.every(r=>r.clean_goal && r.meal===(r.won?3:5)));
      const short = summarize(cfg,raceOnly);
      assert.equal(short.filter(r=>r.clean_goal).length,1);
      assert.equal(short.filter(r=>r.alive).length,1);
    }
    if (!offset) console.log(layout,first);
  }
  const cfg = make(layout,"ABC",0);
  for (const [name,src] of [["fault",full+"\nx = unknown"],["fuel",full+"\nwhile True:\n    pass"]]) {
    assert(summarize(cfg,src).every(r=>r.goal && r[name]>0 && !r.clean_goal));
  }
  const control = summarize(cfg,fixed);
  assert.equal(control.filter(r=>r.lost).length,0);
  assert.equal(control.filter(r=>r.clean_goal).length,layout==="radial"?3:2);
  console.log("fixed clean goals",control.filter(r=>r.clean_goal).length);
}
for (const [name,src] of Object.entries({raceOnly,full}))
  console.log(name,{bytes:Buffer.byteLength(src),lines:src.split("\n").length});
