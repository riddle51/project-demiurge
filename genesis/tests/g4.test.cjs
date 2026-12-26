"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {command}=require("../experiments/g4/worlds.cjs");
const rows=require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g4/journal.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
const [patrol,signal]=rows.filter(x=>x.source);
const run=source=>command({case:"signal",op:"install",id:"lamp-001",source});
test("G4 original: four charged calls, two failures, one accurate report",()=>{
  const receipts=rows.filter(x=>x.http===200);
  assert.deepEqual(receipts.map(x=>x.decision),["install","install","observe","report"]);
  let cost=0;
  for(const r of receipts){
    assert.equal(r.protocol,true);assert.equal(r.P+r.O,r.T);assert.ok(r.R<=r.O);
    const units=20*(r.P-r.H)+4*r.H+80*r.O;
    assert.equal(units/1e8,Number(r.CNY));cost+=units;
  }
  assert.equal(cost,150580);
  assert.deepEqual(command({op:"install",case:"patrol",id:"rover-003",source:patrol.source}),patrol.authoring);
  assert.equal(patrol.authoring.wrapper,false);
  const {actual,control,first,...score}=run(signal.source);
  assert.deepEqual(score,signal.authoring);assert.equal(score.settled,false);
  assert.deepEqual(actual.file,require("../examples/g4-signal.json"));
  assert.deepEqual(control.file,require("../examples/g4-control.json"));
  for(const [name,arm] of Object.entries({actual,control})){
    const raw=rows.find(r=>r.offline_arm===name);
    for(const k of Object.keys(arm))assert.deepEqual(arm[k],raw[k]);
  }
  const a=command({case:"signal",op:"wait",file:first.file});
  const b=command({case:"signal",op:"wait",file:a.file});
  assert.deepEqual(b.file,actual.file);
  assert.deepEqual(rows.filter(r=>r.observed).map(r=>r.observed),[first.observation,
    {...b.observation,history:[...a.observation.history,...b.observation.history]}]);
  assert.deepEqual(rows.find(r=>r.report).report,actual.expected);
});
test("post hoc factorial diagnostic leaves the original program and oracle intact",()=>{
  const results=[];
  for(const end of [false,true])for(const live of [false,true]){
    let source=signal.source;
    if(end)source=source.replace("yield; ","").replace(" } } }"," } yield; } }");
    if(live)source=source.replace("energy >=","cell.energy >=");
    const a=run(source);
    results.push([a.settled,...["actual","control"].map(k=>a[k].rows.filter(r=>r.light).map(r=>r.tick))]);
  }
  assert.deepEqual(results,[[false,[3,10],[3,5]],[false,[10,12],[3,5,7,9,11]],
                            [false,[2,4],[2,4]],[true,[2,9,11],[2,4,6,8,10,12]]]);
});
