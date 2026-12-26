const test=require("node:test"),assert=require("node:assert/strict");
const {evaluate}=require("../experiments/g8/world.cjs");
const rows=require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g8/journal.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
test("G8 billed domain misses and unpaired reports",()=>{
  const bills=rows.filter(r=>r.http===200);
  assert.deepEqual(bills.map(r=>r.slot),[1,2,3,4,5,6,7,8,9,10]);
  let units=0;
  for(const {P,H,O,R,T,CNY,protocol} of bills){
    assert.ok(protocol&&H<=P&&R<=O&&P+O===T);
    const cost=(P-H)*20+H*4+O*80;
    assert.equal(cost,Math.round(Number(CNY)*1e8));units+=cost;
  }
  assert.equal(units,256640);
  assert.equal(rows.at(-1).prior_plus_batch_CNY,"0.23565544");
  assert.deepEqual(rows.filter(r=>r.outcome==="invalid_interval").map(r=>[r.task,r.style,r.tick]),[["clock","rows",6],["pair","rows",18]]);
  assert.deepEqual(rows.filter(r=>r.correct).map(r=>[r.task,r.style,r.count,r.understood]),[["pair","columns",1,false],["clock","columns",3,true]]);
});
for(const task of ["pair","clock"])for(const style of ["columns","rows"])test("G8 "+task+" "+style,()=>{
  let file=require("../experiments/g7/"+task+"-actual.json");
  const full=evaluate({task,file,windows:4});
  const segments=rows.filter(r=>r.task===task&&r.style===style&&r.trace);
  assert.equal(segments.length,task==="clock"&&style==="rows"?0:2);
  for(const r of segments){
    const chunk=evaluate({task,file,windows:r.windows});
    assert.deepEqual(r.trace,full.trace.slice(file.tick-6,r.tick-6));
    assert.deepEqual(chunk.trace,r.trace);
    assert.deepEqual(chunk.status,r.status);
    file=require("../experiments/g8/"+task+"-"+style+"-"+r.tick+".json");
    assert.deepEqual(file,chunk.file);
    assert.equal(file.state,r.state);
  }
  if(style==="columns")assert.deepEqual(file,full.file);
});
