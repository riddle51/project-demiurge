const test=require("node:test"),assert=require("node:assert/strict");
const {evaluate}=require("../experiments/g12/world.cjs");
const raw=name=>require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g12",name),"utf8");
const hashes={
  "pair-46.json": "1eddbf51b00504b7f63822c39f713dd9c43d297e71e162684e0b643d43208a43",
  "clock-42.json": "384ee2e2cb2505fc96361d334cda00bbfad2d40b0f8fedcd25a6847c831c7ced",
  "journal.jsonl": "b7650385b5a10297ae1ef100b34773e21bba0050f54e79260709e923e2f91ae9"
};
const rows=raw("journal.jsonl").trim().split("\n").map(JSON.parse);
const observations=rows.filter(r=>r.visible);
test("G12 byte hashes, metering and protocol",()=>{
  for(const [name,digest] of Object.entries(hashes))
    assert.equal(require("node:crypto").createHash("sha256").update(raw(name)).digest("hex"),digest);
  const bills=rows.filter(r=>r.http===200),reserved=rows.filter(r=>r.transport==="reserved");
  assert.equal(reserved.length,17);
  assert.deepEqual(bills.map(r=>r.slot),Array.from({length:17},(_,i)=>i+1));
  let units=0;
  for(const r of bills){
    const {P,H,O,R,T,CNY}=r;
    assert.ok(H<=P&&R<=O&&P+O===T);
    for(const k of ["task","style","slot","bytes","tick","thinking_budget"])assert.equal(r[k],reserved[r.slot-1][k]);
    const cost=(P-H)*20+H*4+O*80;
    assert.equal(cost,Math.round(Number(CNY)*1e8));units+=cost;
    assert.ok(R<=128);assert.equal(r.thinking_budget,128);
  }
  assert.equal(units,481160);
  assert.equal(rows.at(-1).prior_plus_batch_CNY,"0.24966464");
  assert.deepEqual(bills.filter(r=>!r.protocol).map(r=>[r.slot,r.code,r.shape.finish,r.shape.calls]),
    [[15,"unoffered_tool","tool_calls","one"]]);
});
test("G12 independently derive event readings and actual terminal state",()=>{
  assert.equal(observations.length,2);
  for(const r of observations){
    const {task,windows,tick}=r;
    assert.equal(windows,1);assert.equal(r.after_rejection,false);
    const file=require("../experiments/g11/"+(task==="clock"?"clock-38":"pair-42")+".json");
    const world=evaluate({task,file,windows});
    assert.deepEqual(world.file,JSON.parse(raw(task+"-"+tick+".json")));
    assert.deepEqual(world.visible,r.visible);
    const {trace,initial}=world.visible,clock=task==="clock";
    const hits=trace.filter(({before,after},i)=>clock?!after.light&&before.energy%2===0:
      before.x%2===1&&before.x>=(i?trace[i-1].after:initial).x+2).map(x=>x.after);
    assert.deepEqual(hits.map(x=>x.tick),clock?[39]:[44]);
    const end=trace.at(-1).after;
    assert.equal(end.tick,tick);
    assert.equal(end.energy,clock?8:317);
    const reports=rows.filter(x=>x.task===task&&x.correct);
    assert.equal(reports.length,clock?4:3);
    for(const v of reports){
      assert.equal(v.correct.id,true);
      assert.equal(v.correct.energy,v.energy===end.energy);
      assert.equal(v.correct.count,v.count===hits.length);
      assert.equal(v.understood,v.correct.energy&&v.correct.count);
    }
    for(const q of rows.filter(x=>x.task===task&&x.query_ok)){
      assert.deepEqual(q.hits,hits.map(x=>x.tick));assert.equal(q.exact_hits,true);
    }
  }
});
test("G12 preserve missing report, rejected query and direct choice",()=>{
  const score=(task,style)=>rows.filter(r=>r.task===task&&r.style===style);
  const table=[];
  for(const task of ["clock","pair"])for(const style of ["base","fields","both","current"]){
    const arm=score(task,style),q=arm.find(r=>"query_ok" in r),a=arm.find(r=>r.correct);
    table.push([q?.diagnostic.stage??"unused",a?.count??null,a?.energy??null,a?.understood??null]);
  }
  assert.deepEqual(table,[
    ["ok",1,6,false],["ok",1,8,true],["ok",1,8,true],["ok",1,8,true],
    ["lex",1,317,true],["ok",null,null,null],["ok",1,317,true],["unused",2,317,false]
  ]);
  assert.equal(rows.filter(r=>r.decision==="query").length,7);
  assert.equal(rows.filter(r=>r.query_ok).length,6);
  assert.equal(rows.filter(r=>r.correct?.energy).length,6);
  assert.equal(rows.filter(r=>r.understood).length,5);
});
