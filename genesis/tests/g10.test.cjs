const test=require("node:test"),assert=require("node:assert/strict");
const {evaluate}=require("../experiments/g10/world.cjs");
const {query}=require("../experiments/g10/query.cjs");
const raw=name=>require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g10",name),"utf8");
const hashes={
  "pair-38.json": "570ec14f0c79999e023c55ec2761596ca99a93a37aa9bcb6e67594fd80840457",
  "clock-34.json": "f9b66a6f04f9110d42106da28bcd2bcd26d80b12e062d68ee4683174b1c5188b",
  "journal.jsonl": "0726440d0a35733f2e967166ba7e3544ab5e7132193eae976c98661a6fdf08d4"
};
const rows=raw("journal.jsonl").trim().split("\n").map(JSON.parse);
const observations=rows.filter(r=>r.visible);
test("G10 byte-identical archives and exact receipt accounting",()=>{
  for(const [name,digest] of Object.entries(hashes))
    assert.equal(require("node:crypto").createHash("sha256").update(raw(name)).digest("hex"),digest);
  const bills=rows.filter(r=>r.http===200),reserved=rows.filter(r=>r.transport==="reserved");
  assert.equal(reserved.length,11);
  assert.deepEqual(bills.map(r=>r.slot),Array.from({length:11},(_,i)=>i+1));
  const units={shared:0,direct:0,access:0};
  for(const r of bills){
    const {P,H,O,R,T,CNY,style}=r;
    assert.ok(r.protocol&&H<=P&&R<=O&&P+O===T);
    for(const k of ["task","style","metric","slot","bytes","tick"])assert.equal(r[k],reserved[r.slot-1][k]);
    const cost=(P-H)*20+H*4+O*80;
    assert.equal(cost,Math.round(Number(CNY)*1e8));units[style]+=cost;
  }
  assert.deepEqual(units,{shared:28960,direct:111020,access:150540});
  assert.equal(rows.at(-1).prior_plus_batch_CNY,"0.24047064");
  assert.equal(rows.at(-1).batch_CNY,"0.0029052");
});
test("G10 observations agree with the two recovered worlds",()=>{
  assert.equal(observations.length,2);
  for(const r of observations){
    const {task,windows,tick}=r;
    assert.equal(windows,1);assert.equal(r.after_rejection,false);
    const file=require("../experiments/g9/"+(task==="clock"?"clock-enum-30":"pair-enum-34")+".json");
    const world=evaluate({task,file,windows});
    assert.deepEqual(world.file,JSON.parse(raw(task+"-"+tick+".json")));
    assert.deepEqual(world.visible,r.visible);
    assert.equal(world.file.state,r.state);
  }
});
test("G10 four paired outcomes and opportunity cost",()=>{
  const bills=rows.filter(r=>r.http===200),reports=rows.filter(r=>r.correct);
  assert.equal(reports.length,8);
  for(const [metric,total,direct,access] of [["dark",3,false,true],["rise",1,false,false],["east",0,false,false],["shift",2,true,true]]){
    const pair=reports.filter(r=>r.metric===metric);
    assert.equal(pair.length,2);
    for(const [style,ok] of [["direct",direct],["access",access]]){
      const r=pair.find(x=>x.style===style);
      assert.equal(r.used,style==="access"&&metric==="dark");
      assert.equal(r.rested,false);assert.equal(r.understood,ok);
      assert.equal(r.correct.count,r.count===total);
      assert.equal(r.correct.id&&r.correct.count&&r.correct.energy,ok);
    }
    const first=style=>bills.find(x=>x.metric===metric&&x.style===style);
    assert.equal(first("access").P-first("direct").P,144);
    assert.equal(first("access").bytes-first("direct").bytes,588);
  }
  assert.equal(bills.filter(r=>r.decision==="query").length,1);
  assert.equal(bills.filter(r=>r.decision==="sleep").length,0);
});
test("G10 observed hits cannot distinguish the full predicate from a shortcut",()=>{
  const visible=observations.find(r=>r.task==="clock").visible;
  const record=rows.find(r=>r.query_ok);
  assert.equal(record.expression_bytes,53);
  assert.deepEqual(record.hits,[31,32,33]);
  // Handwritten offline controls only. No model source is reconstructed.
  const full="before.energy > after.energy && !after.light",short="!after.light";
  for(const expression of [full,short])assert.deepEqual(query({visible,expression}).result.hits,record.hits);
  const control=structuredClone(visible);
  // Synthetic sensitivity check only. Do not count as a Kernel or model result.
  control.trace[1].after.energy=control.trace[1].before.energy;
  assert.deepEqual(query({visible:control,expression:full}).result.hits,[31,33]);
  assert.deepEqual(query({visible:control,expression:short}).result.hits,[31,32,33]);
});
