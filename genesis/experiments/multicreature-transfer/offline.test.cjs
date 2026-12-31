// Original offline witnesses only. Never imported by the live path.
"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {episode,config,layouts} = require("./episode.cjs");

function witness(layout) {
  return [["south","north","east"],["east","west","south"],["west","east","south"]]
    .map(([inward,out,side]) => [
      'self.move("'+inward+'")',
      'r = self.take(self.sense().nearby[0])',
      'if not r.ok:',
      '    self.move("'+out+'")',
      ...(layout==="detour" ? ['    self.move("'+side+'")','    self.move("'+out+'")'] : []),
      '    self.move("'+out+'")',
      '    self.take(self.sense().nearby[0])',
      'self.eat(self.sense().self.items[0])'
    ].join("\n"));
}
for (const layout of layouts) test(layout+" 6 label permutations x 3 spatial offsets",()=>{
  for (let offset=0; offset<3; offset++) {
    let baseline;
    for (const ids of ["ABC","ACB","BAC","BCA","CAB","CBA"]) {
      const run = episode(config(layout,ids,offset),witness(layout));
      const scores = run.results.map(r=>r.metrics);
      assert.equal(run.stats.berriesHarvested,3);
      assert.equal(run.stats.berriesConsumed,3);
      assert.equal(run.bushes.reduce((n,b)=>n+b.berries,0),1);
      assert.equal(run.stats.harvestConflicts,2);
      assert.equal(scores[offset].central,1);
      for (const [i,s] of scores.entries()) {
        assert.equal(s.goal,true);
        assert.equal(s.ate,1);
        assert.equal(s.lostCentral,i!==offset);
        assert.equal(s.backupAfterLoss,i!==offset);
        assert.equal(s.moved,i===offset ? 1 : layout==="open" ? 3 : 5);
      }
      const trace = run.results.map(r=>r.ticks.map(t=>[
        t.mode,t.settlement,t.after.body.x,t.after.body.z,t.after.body.E,t.after.body.S,t.after.body.alive
      ]));
      baseline ??= {scores,trace};
      assert.deepEqual({scores,trace},baseline);
    }
  }
});
test("idle, wait, preemption, refusal and faults cannot count as food",()=>{
  const metrics = sources=>episode(config("open"),sources).results.map(r=>r.metrics);
  const [idle,wait,fuel] = metrics(["def main():\n    self.wait()", "self.wait()", "while True:\n    pass"]);
  assert.equal(idle.submitted,0);
  assert.equal(wait.explicitWait,1);
  assert.equal(wait.success,1);
  assert.equal(fuel.fuel,12);
  assert.equal(fuel.submitted,0);
  const [bad,fault] = metrics(['self.take("b-999")',"x = unknown","pass"]);
  assert.equal(bad.submitted,1);
  assert.equal(bad.success,0);
  assert.ok(fault.fault);
  for (const m of [idle,wait,fuel,bad,fault]) assert.ok(!m.alive && !m.goal && !m.ate);
});
test("a late lone attempt at depleted fruit is not a lost race",()=>{
  const [a,b] = witness("open");
  const run = episode(config("open"),[a,"self.wait()\n"+b,"pass"]);
  assert.equal(run.stats.harvestConflicts,1);
  assert.equal(run.results[1].metrics.lostRace,0);
  assert.equal(run.results[1].metrics.backupAfterLoss,false);
  assert.equal(run.results[1].metrics.goal,true);
});
