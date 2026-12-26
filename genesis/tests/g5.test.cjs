const test=require("node:test"),assert=require("node:assert/strict");
const {evaluate}=require("../experiments/g5/world.cjs");
const rows=require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g5/journal.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
test("G5 paid stop and paired readouts",()=>{
  const bills=rows.filter(x=>x.http===200);
  assert.deepEqual(bills.map(x=>x.slot),[1,2,3,4,5,6,7,8]);
  assert.deepEqual(bills.map(x=>x.protocol),[true,true,true,true,true,true,true,false]);
  let units=0;
  for(const {P,H,O,R,T,CNY} of bills){
    assert.ok(H<=P&&R<=O&&P+O===T);
    const cost=(P-H)*20+H*4+O*80;
    assert.equal(cost,Math.round(Number(CNY)*1e8));units+=cost;
  }
  assert.equal(units,297384);
  assert.equal(rows.at(-2).last_slot,8);
  assert.deepEqual(rows.filter(r=>r.report).map(r=>[r.case,r.feedback,r.understood]),
    [[1,"json",false],[1,"repl",false],[3,"repl",false],[3,"json",true]]);
});
for(const row of rows.filter(r=>r.score))test("G5 frozen case "+row.case,()=>{
  const {task,source,format}=row;
  const {actual,control,...score}=evaluate({task,source,format,op:"install",id:task==="band"?"lamp-001":"rover-003"});
  assert.deepEqual(score,row.score);
  if(!score.compiled)return;
  for(const [arm,value] of Object.entries({actual,control})){
    const entry=rows.find(x=>x.case===row.case&&x.arm===arm);
    for(const k of Object.keys(value))assert.deepEqual(entry[k],value[k]);
    assert.deepEqual(require("../experiments/g5/"+row.case+"-band-"+arm+".json"),value.file);
    assert.ok(value.replay);
  }
  for(const r of rows.filter(x=>x.case===row.case&&x.report))
    for(const k of Object.keys(actual.expected))assert.equal(r.correct[k],r.report[k]===actual.expected[k]);
});
