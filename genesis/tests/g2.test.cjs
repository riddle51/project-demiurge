"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {paired}=require("../experiments/settle.cjs");
const rows=require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g2-coordinator.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
test("G2: one program, two worlds, two billed calls and an accurate readback",()=>{
  const receipts=rows.filter(x=>x.transport==="response");
  assert.deepEqual(receipts.map(x=>x.phase),["write","read"]);
  let amount=0;
  for(const r of receipts){
    assert.equal(r.http,200);assert.equal(r.model,"qwen3.7-flash");assert.equal(r.protocol,true);
    assert.equal(r.P+r.O,r.T);assert.ok(r.R<=r.O);
    const cost=(r.P-r.H)*20+r.H*4+r.O*80;
    assert.equal(cost/1e8,Number(r.CNY));amount+=cost;
  }
  assert.equal(amount,68540);
  const proposal=rows.find(x=>x.source),trace=rows.find(x=>x.actual);
  const {actual,control,...score}=paired({id:"rover-003",format:"generator",source:proposal.source});
  assert.deepEqual(score,proposal.authoring);assert.ok(score.settled&&!score.baseline.compiled);
  assert.deepEqual(actual.file,require("../examples/g2-world.json"));
  assert.deepEqual(control.file,require("../examples/g2-control.json"));
  assert.deepEqual([actual.trace,control.trace],[trace.actual,trace.control]);
  assert.deepEqual([actual.file.state,control.file.state],["1afcc5fb","d49a3be4"]);
  assert.deepEqual(rows.find(x=>x.report).report,{id:actual.view.id,steps:actual.moves,energy:actual.view["self.energy"]});
});
