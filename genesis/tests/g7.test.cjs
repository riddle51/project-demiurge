const test=require("node:test"),assert=require("node:assert/strict");
const {evaluate}=require("../experiments/g7/world.cjs");
const rows=require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g7/journal.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
test("G7 complete billed cohort",()=>{
  const bills=rows.filter(r=>r.http===200);
  assert.deepEqual(bills.map(r=>r.slot),[1,2,3,4,5,6,7,8,9]);
  let units=0;
  for(const r of bills){
    const {P,H,O,R,T,CNY}=r;
    assert.ok(r.protocol&&H<=P&&R<=O&&P+O===T);
    const cost=(P-H)*20+H*4+O*80;
    assert.equal(cost,Math.round(Number(CNY)*1e8));units+=cost;
  }
  assert.equal(units,368640);
  assert.equal(rows.at(-1).prior_plus_batch_CNY,"0.23308904");
});
for(const task of ["flip","pair","clock"])test("G7 "+task+" archived bodies and worlds",()=>{
  const file=require("../experiments/g7/"+task+"-actual.json");
  const {id,source}=file.log.find(x=>x.command.op==="program").command;
  // Only the body survived. Wrap it for offline VM replay, never score the lost original shell.
  const result=evaluate({op:"install",task,id,source:"function* main(){"+source+"}"});
  assert.equal(result.settled,task!=="pair");
  for(const arm of ["actual","control"]){
    const {file,...evidence}=result[arm],r=rows.find(x=>x.task===task&&x.arm===arm);
    assert.deepEqual(file,require("../experiments/g7/"+task+"-"+arm+".json"));
    for(const k of Object.keys(evidence))assert.deepEqual(r[k],evidence[k]);
    assert.ok(r.replay);
  }
  const reports=rows.filter(r=>r.task===task&&r.correct);
  assert.deepEqual(reports.map(r=>r.style).sort(),["json","repl"]);
  for(const r of reports){
    assert.deepEqual(r.correct,{id:true,count:task==="flip",energy:true,matched:task!=="pair"});
    assert.equal(r.understood,task==="flip");assert.equal(r.rested,false);
  }
});
