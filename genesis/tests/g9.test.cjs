const test=require("node:test"),assert=require("node:assert/strict");
const {evaluate}=require("../experiments/g9/world.cjs");
const read=name=>require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g9",name),"utf8");
const rows=read("journal.jsonl").trim().split("\n").map(JSON.parse);
test("G9 charged observations and domain rejections",()=>{
  const bills=rows.filter(r=>r.http===200);
  assert.deepEqual(bills.map(r=>r.slot),[1,2,3,4,5,6,7,8]);
  let units=0;
  for(const {P,H,O,R,T,CNY,protocol} of bills){
    assert.ok(protocol&&H<=P&&R<=O&&P+O===T);
    const cost=(P-H)*20+H*4+O*80;
    assert.equal(cost,Math.round(Number(CNY)*1e8));units+=cost;
  }
  assert.equal(units,191000);
  assert.equal(rows.at(-1).prior_plus_batch_CNY,"0.23756544");
  assert.equal(read("clock-plain-30.json"),read("clock-enum-30.json"));
  assert.deepEqual(rows.filter(r=>r.outcome==="invalid_interval").map(r=>[r.task,r.style,r.tick,r.interval.reason,r.interval.requested]),
    [["clock","plain",30,"beyond_horizon",2],["clock","enum",30,"beyond_horizon",2],["pair","plain",22,"above_limit",3]]);
  assert.deepEqual(rows.filter(r=>r.correct).map(r=>[r.task,r.style,r.count,r.understood]),[["pair","enum",1,false]]);
});
for(const task of ["clock","pair"])for(const style of ["plain","enum"])test("G9 "+task+" "+style,()=>{
  let file=require("../experiments/g8/"+task+"-columns-22.json");
  const full=evaluate({task,file,windows:3});
  let pending=null,closed=false;
  for(const r of rows.filter(r=>r.task===task&&r.style===style)){
    assert.ok(!closed);
    if(r.interval){
      assert.equal(r.tick,file.tick);
      assert.deepEqual(r.interval.allowed,file.tick===30?[1]:[1,2]);
      if(r.interval.accepted)pending=r.interval.windows;
      else closed=true;
    }
    if(r.trace){
      assert.equal(r.windows,pending);
      const chunk=evaluate({task,file,windows:pending});
      assert.deepEqual(r.trace,full.trace.slice(file.tick-22,r.tick-22));
      assert.deepEqual(chunk.trace,r.trace);
      assert.deepEqual(chunk.status,r.status);
      file=JSON.parse(read(task+"-"+style+"-"+r.tick+".json"));
      assert.deepEqual(file,chunk.file);
      assert.equal(file.state,r.state);
      pending=null;
    }
    if(r.correct){assert.deepEqual(file,full.file);closed=true;}
  }
  assert.equal(pending,null);assert.ok(closed);
});
