"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {command}=require("../experiments/g3/lamp.cjs");
const {VM,World:W,Session,Replay}=globalThis.Logos;
const rows=require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g3/journal.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
const source=rows.find(r=>r.source).source;
const body=s=>s.slice(s.indexOf("{")+1,s.lastIndexOf("}"));
const compile=s=>VM.current(s,"lamp",false);
const prior=s=>VM.compile(s,"lamp",false,true);
function pair(short,long){
  assert.deepEqual(compile(short),prior(long));
  function trace(text){
    const p=VM.start(text,"lamp"),out=[];
    for(let i=0;i<16;i++){
      const effects=VM.resume(p,"lamp",{"cell.energy":18-i,"cell.capacity":18,"self.light":false});
      const {source,...rest}=p;
      out.push(structuredClone([effects,rest]));
      if(["fault","done"].includes(p.status))break;
    }
    return out;
  }
  assert.deepEqual(trace(short),trace(long));
}
test("G3 frozen failure, receipt and separate unedited counterfactual",()=>{
  const [r]=rows.filter(x=>x.http===200);
  assert.deepEqual([r.P,r.H,r.O,r.R,r.T,r.protocol,r.decision],[503,0,399,256,902,true,"install"]);
  assert.equal((r.P*20+r.O*80)/1e8,Number(r.CNY));
  assert.deepEqual(rows.at(-1).counts,{write:1,read:0,dream:0});
  const q={op:"install",id:"lamp-001",source};
  assert.deepEqual(command(q),rows.find(r=>r.authoring).authoring);
  const expanded=source.replace("else if","else { if").replace("    yield;","    } yield;");
  pair(body(source),body(expanded));
  const a=command(q,{current:true}),b=command({...q,source:expanded});
  assert.ok(a.settled&&b.settled);
  for(const arm of ["actual","control"])assert.deepEqual(a[arm].rows,b[arm].rows);
  assert.deepEqual(a.actual.file,require("../examples/g3-syntax.json"));
  assert.equal(a.control.file.state,"04c6ce1f");
});
test("chains preserve nesting limits, true and false branches, no dangling else",()=>{
  for(let n=1;n<=13;n++){
    const last="else{self.light=false;}";
    const head="if(cell.energy===8){self.light=true;}";
    const chain=head+("else "+head).repeat(n)+last;
    const expanded=head+("else{"+head).repeat(n)+last+"}".repeat(n);
    if(n<=11)pair(chain,expanded);
    else {assert.throws(()=>compile(chain),/嵌套/);assert.throws(()=>prior(expanded),/嵌套/);}
  }
  for(const x of [0,1,2,3]){
    const h="let i="+x+";while(true){if(i===0){i=1;}else ";
    pair(h+"if(i===1){i=2;}else if(i===2){i=3;}else{i=0;}yield;}",
         h+"{if(i===1){i=2;}else {if(i===2){i=3;}else{i=0;}}}yield;}");
  }
});
test("local update forms preserve instruction cost, grouping, fault and pending effects",()=>{
  for(const op of ["+","-","*","%"]){
    for(const init of ["0","1","-7","1000000","true"]){
      for(const rhs of ["1","0","2+3","i-1","i%2","false"]){
        const h="let i="+init+";while(true){self.light=true;";
        pair(h+"i"+op+"="+rhs+";}",h+"i=i"+op+"("+rhs+");}");
      }
    }
  }
  pair("let i=0;while(true){i--;}","let i=0;while(true){i=i-1;}");
});
test("preserve old accepted expressions and deny new authority, coercion and control flow",()=>{
  for(const text of ["i=i--1;","i=i- -1;","i++;","if(i){yield;}else{return;}"]){
    const s="let i=0;"+text;assert.deepEqual(compile(s),prior(s));
  }
  for(const text of ["self.light+=1;","cell.energy--;","self.light--;","world.time+=1;","i + =1;","i - -;","i\n--;","++i;","i=i--;","i/=2;","if(true)yield;","if(true){}else if(true)yield;","if(true){}else while(true){}","for(;;){}","const c=1;","let j=i?1:0;","break;","continue;","i=1","return i;","yield 1;","i=1/2;","i=1==1;","let a=[];","f();","if(true){let a=0;}"]){
    assert.throws(()=>compile("let i=0;"+text),text);
  }
});
test("preempted chain survives a checkpoint, journal reload and fork",()=>{
  const s=new Session();
  s.edit({op:"program",id:"lamp-001",source:"let i=0;while(true){if(i<5000){i+=1;}else if(i===5000){yield;}else{return;}}"});
  s.step(70);
  const p=W.get(s.cursor,"lamp-001").proc;
  assert.equal(p.status,"budget");assert.equal(p.steps,70*VM.FUEL);
  assert.equal(Replay.fingerprint(Replay.recover(s.save()).head),s.save().state);
  const fp=s.save().state;
  s.handle({type:"seek",tick:64});s.fork();s.step(6);assert.equal(s.save().state,fp);
});
