const test=require("node:test"),assert=require("node:assert/strict");
const {evaluate}=require("../experiments/g11/world.cjs");
const raw=name=>require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g11",name),"utf8");
const hashes={
  "pair-42.json": "8f70a19929bcdc66db330cf967ac1f9c46403711593f52b493ec7ef6ce72b1a2",
  "clock-38.json": "44534ed1d3fd0cfe0ca5c4045eb16680d7d4710df417bbc8d02963a6cf08312d",
  "journal.jsonl": "683f7d10ce400a72ef55f41c2e3d0cee744ee93d0ad57f08d41a5e5b3f71ead1"
};
const rows=raw("journal.jsonl").trim().split("\n").map(JSON.parse);
const observations=rows.filter(r=>r.visible);
test("G11 byte hashes, metering and protocol",()=>{
  for(const [name,digest] of Object.entries(hashes))
    assert.equal(require("node:crypto").createHash("sha256").update(raw(name)).digest("hex"),digest);
  const bills=rows.filter(r=>r.http===200),reserved=rows.filter(r=>r.transport==="reserved");
  assert.equal(reserved.length,14);
  assert.deepEqual(bills.map(r=>r.slot),Array.from({length:14},(_,i)=>i+1));
  let units=0;
  for(const r of bills){
    const {P,H,O,R,T,CNY}=r;
    assert.ok(H<=P&&R<=O&&P+O===T);
    for(const k of ["task","style","slot","bytes","tick","thinking_budget"])assert.equal(r[k],reserved[r.slot-1][k]);
    const cost=(P-H)*20+H*4+O*80;
    assert.equal(cost,Math.round(Number(CNY)*1e8));units+=cost;
    if(r.style.startsWith("direct"))assert.equal(R,r.thinking_budget);
  }
  assert.equal(units,438240);
  assert.equal(rows.at(-1).prior_plus_batch_CNY,"0.24485304");
  assert.deepEqual(bills.filter(r=>!r.protocol).map(r=>[r.slot,r.code,r.shape.finish,r.shape.calls]),
    [[10,"mixed_content","stop","invalid"],[13,"mixed_content","tool_calls","one"]]);
});
test("G11 independently derive event readings and actual terminal state",()=>{
  assert.equal(observations.length,2);
  for(const r of observations){
    const {task,windows,tick}=r;
    assert.equal(windows,1);assert.equal(r.after_rejection,false);
    const file=require("../experiments/g10/"+(task==="clock"?"clock-34":"pair-38")+".json");
    const world=evaluate({task,file,windows});
    assert.deepEqual(world.file,JSON.parse(raw(task+"-"+tick+".json")));
    assert.deepEqual(world.visible,r.visible);
    const {trace,initial}=world.visible,clock=task==="clock";
    const hits=trace.filter(({before,after},i)=>clock?!after.light&&after.energy>0:
      before.x%2===1&&before.x<(i?trace[i-1].after:initial).x).map(x=>x.after);
    assert.deepEqual(hits.map(x=>x.tick),clock?[35]:[39,42]);
    const end=trace.at(-1).after;
    assert.equal(end.tick,tick);
    assert.equal(end.energy,clock?0:317);
    const reports=rows.filter(x=>x.task===task&&x.correct);
    assert.equal(reports.length,clock?4:2);
    for(const v of reports){
      assert.equal(v.energy,clock?3:317);
      assert.equal(v.correct.energy,v.energy===end.energy);
      assert.equal(v.correct.count,v.count===hits.length);
      assert.equal(v.understood,false);
    }
    if(clock){
      assert.equal(hits[0].energy,3);
      assert.equal(trace[0].after.energy,3);
      assert.equal(trace.filter(x=>!x.after.light).length,3);
    }
  }
});
test("G11 query selection and evaluation are distinct",()=>{
  assert.deepEqual(rows.filter(r=>r.decision==="query").map(r=>r.slot),[3,6,9,12]);
  assert.deepEqual(rows.filter(r=>"query_ok" in r).map(r=>r.code??r.hits),
    ["unavailable",[35],"expression","expression"]);
  assert.equal(rows.filter(r=>r.correct?.count).length,2);
  assert.equal(rows.filter(r=>r.correct?.energy).length,2);
});
