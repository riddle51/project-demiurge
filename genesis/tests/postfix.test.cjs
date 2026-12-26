"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {assess,paired}=require("../experiments/settle.cjs");
const {VM,Session,World:W}=globalThis.Logos;
const rows=require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g1-coordinator.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
const source=rows.find(x=>x.source).source;
const id="rover-003",q={source,id,format:"generator"};
test("G1 remains a compile failure with a single accounted provider receipt",()=>{
  const bills=rows.filter(x=>x.http===200);
  assert.equal(bills.length,1);
  const {P,H,O,R,T,protocol,model,CNY}=bills[0];
  assert.deepEqual([P,H,O,R,T,protocol,model],[507,0,391,256,898,true,"qwen3.7-flash"]);
  assert.equal(((P-H)*20+H*4+O*80)/1e8,Number(CNY));
  assert.deepEqual(assess(q),{reference:true,wrapper:true,compiled:false,diagnostic:"L14 需要 =，收到 +"});
  assert.equal(rows.find(x=>x.authoring).authoring.compiled,false);
  assert.equal(rows.some(x=>x.phase==="read"||x.phase==="dream"),false);
});
test("offline counterfactual uses unchanged source and the same bytecode as the handwritten control",()=>{
  const plain=source.replace("tick++;","tick = tick + 1;");
  const body=s=>s.slice(s.indexOf("{")+1,s.lastIndexOf("}"));
  assert.deepEqual(VM.compile(body(source),"rover",false,true),VM.compile(body(plain),"rover",false,false));
  const before=assess({...q,source:plain}),after=assess(q,{postfix:true});
  assert.ok(before.settled&&after.settled);
  for(const kind of ["actual","control"]){
    assert.deepEqual(after[kind].trace,before[kind].trace);
    assert.equal(after[kind].file.log.at(-1).command.source,body(source));
  }
  assert.deepEqual(after.actual.file,require("../examples/g1-syntax.json"));
  assert.deepEqual([after.actual.file.state,after.control.file.state],["23f59a0a","a5275003"]);
});
test("standalone increment grants no fields, expressions, newline or implicit type conversion",()=>{
  for(const part of ["self.x++;","self.dx++;","cell.energy++;","missing++;","++i;","i + +;","i\n++;","i+++;","i+=1;","i=i++;","let x=i++;","if(i++){yield;}"]){
    // Pin the original G2 contract while continuing to check forbidden targets on the current VM.
    assert.throws(()=>VM.compile("let i=0;"+part,"rover",false,true),part);
    if(part==="i+=1;")assert.deepEqual(VM.compile("let i=0;"+part,"rover"),VM.compile("let i=0;i=i+1;","rover"));
    else assert.throws(()=>VM.compile("let i=0;"+part,"rover"),part);
  }
  for(const start of ["true","1000000"]){
    const s=new Session();
    s.edit({op:"program",id,source:"let i="+start+";self.dx=1;i++;yield;"});
    s.step();
    const a=W.get(s.cursor,id);
    assert.equal(a.proc.status,"fault");
    assert.equal(a.travel,0);
    assert.equal(a.energy,319);
  }
});
test("same instruction cost, preemption and local state over 12 slices",()=>{
  const run=step=>{
    const p=VM.start("let i=0;while(true){"+step+"}","rover");
    for(let i=0;i<12;i++)VM.resume(p,"rover",{});
    const {source,...rest}=p;return rest;
  };
  const p=run("i++;");
  assert.deepEqual(p,run("i=i+1;"));
  assert.equal(p.steps,12*VM.FUEL);
});
test("G2 same-source pair compares syntax without editing a completion or reusing G1's task",()=>{
  const explicit=source.replace("tick++;","tick=tick+1;").replace("tick < 2","tick < 3");
  const a=paired({...q,source:explicit});
  const b=paired({...q,source:source.replace("tick < 2","tick < 3")});
  assert.ok(a.baseline.settled&&a.settled&&b.settled&&!b.baseline.compiled);
  assert.deepEqual(a.actual.trace,b.actual.trace);
  assert.deepEqual(a.control.trace,b.control.trace);
  assert.equal(paired(q).intent,false);
  const collide=paired({...q,source:explicit.replace("sense.east","true")});
  assert.ok(collide.intent&&!collide.settled);
});
