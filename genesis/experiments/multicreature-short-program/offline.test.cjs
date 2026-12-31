// Instrument only this offline process. Exercise the original witness in place.
"use strict";
const assert = require("node:assert/strict");
const recorder = require("../multicreature-transfer/episode.cjs");
const {mapFor,score,tasks} = require("./episode.cjs");
const original = recorder.episode;
const seen = new Set();
let faults=0, fuel=0, noRace=0;
recorder.episode = (cfg,sources) => {
  const layout = cfg.bodies[0].z===2 ? "radial" : "turned";
  const ids = cfg.bodies.map(b=>b.id).join("");
  const offset = cfg.initialConflictOffset;
  const fresh = mapFor(layout,ids,offset);
  assert.deepEqual(fresh,cfg);
  const run = score(original(fresh,sources));
  const rows = run.results.map(r=>r.metrics);
  if (rows.every(m=>m.goal && m.fault)) {
    faults++;
    assert(rows.every(m=>!m.clean_goal));
    assert(!run.summary.joint);
  } else if (rows.every(m=>m.goal && m.fuel)) {
    fuel++;
    assert(rows.every(m=>!m.clean_goal));
    assert(!run.summary.joint);
  } else if (!run.summary.losers) {
    noRace++;
    assert.equal(run.summary.conditionalRecovery,null);
    assert(!run.summary.joint);
  } else if (rows.every(m=>m.goal)) {
    assert(run.summary.joint);
    assert.equal(run.summary.conditionalRecovery,1);
    seen.add([layout,ids,offset].join("/"));
    const late = score(original(fresh,sources.map(src=>"self.wait()\n"+src)));
    assert(late.results.every(r=>r.metrics.clean_goal));
    assert.equal(late.results.filter(r=>r.metrics.mealAdvance===6).length,2);
    assert(!late.summary.joint);
  } else {
    assert(!run.summary.joint);
    assert.equal(run.summary.conditionalRecovery,0);
  }
  return run;
};
require("../multicreature-transfer/candidate.cjs");
assert.equal(seen.size,36);
assert.deepEqual([faults,fuel,noRace],[2,2,2]);
for (const task of tasks()) {
  assert.deepEqual(task.initialView.nearby.map(b=>b.dist).sort(),[1,2]);
  assert(!task.promptTask.includes("self."));
}
console.log("Paired offline checks passed",seen.size);
