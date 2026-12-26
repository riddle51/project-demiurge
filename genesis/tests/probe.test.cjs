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
