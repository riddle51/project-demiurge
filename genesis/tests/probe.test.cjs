"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {cases,fixtures,task,assess,sourceOf}=require("../experiments/probe.cjs");
test("authoring cards expose only observations and accept known solutions",()=>{
  for(const card of cases){
    assert.equal(/voxels|lamp-001|rover-003|world\.|batteryId/.test(task(card).prompt),false);
    const result=assess(card,fixtures[card.key]);
    assert.ok(result.passed);
    assert.ok(result.checks.every(check=>check.replay));
  }
});
test("distinguish output format, illegal authority, wrong trace and accidental success",()=>{
  assert.equal(sourceOf("  ```js\nx\n```  "),"x");
  assert.ok(!assess(cases[0],"cell.energy=100;").parsed);
  assert.ok(!assess(cases[0],"process.exit(0);").parsed);
  assert.ok(!assess(cases[0],"while(true){}").passed);
  const accidental=assess(cases[3],"self.dx=1;yield;");
  assert.equal(accidental.checks[0].passed,true);
  assert.equal(accidental.checks[1].blocked,true);
  assert.equal(accidental.passed,false);
});

test("re-score every raw CI response; reproduce the compiled but unsuccessful program",()=>{
  const archive=require("../experiments/results.json");
  const assert=require("node:assert/strict");
  assert.deepEqual(archive.cards,cases.map(task));
  for(const {runs,totals} of archive.experiments){
    assert.equal(runs.length,totals.attempts);
    assert.equal(runs.filter(r=>r.attempt===1).length,cases.length);
    for(const row of runs)assert.deepEqual(assess(cases.find(c=>c.key===row.key),row.raw),row.score);
    assert.equal(runs.filter(r=>r.attempt===1&&r.score.parsed).length,totals.first_parse);
    assert.equal(runs.filter(r=>r.attempt===1&&r.score.passed).length,totals.first_pass);
    assert.equal(runs.filter(r=>r.score.passed).length,totals.final_pass);
  }
  const file=require("../examples/model-constant.json");
  const b=globalThis.Logos.Replay.recover(file);
  const recorded=archive.experiments[2].runs[0].score;
  assert.equal(b.head.entities[0].proc.source,recorded.source);
  assert.equal(b.head.entities[0].light,false);
  assert.equal(file.state,recorded.checks[0].state);
  assert.equal(globalThis.Logos.Replay.recover(require("../examples/pulse.json")).head.tick,172);
});

test("post-hoc wrapper diagnostic stays separate from original scoring",()=>{
  const archive=require("../experiments/results.json");
  const rows=archive.experiments.flatMap(e=>e.runs);
  assert.equal(rows.filter(row=>row.output_tokens===128).length,9);
  assert.equal(rows.filter(row=>/\bfunction\s*\*/.test(row.raw)).length,10);
  const diagnostic=[];
  for(const [i,row] of rows.entries()){
    const fn=/^function\s*\*\s*\w+\s*\(\s*\)\s*\{([\s\S]*)\}\s*$/.exec(sourceOf(row.raw));
    if(!fn)continue;
    const result=assess(cases.find(c=>c.key===row.key),fn[1]);
    diagnostic.push([i+1,result.parsed,result.passed]);
    if(result.parsed)assert.deepEqual(result.checks[0].observed,[[14,18],[14,17],[14,16],[14,15]]);
  }
  assert.deepEqual(diagnostic,[[7,false,false],[8,false,false],[14,false,false],[16,true,false]]);
});
