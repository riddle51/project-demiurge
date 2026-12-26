"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
require("../vm.js");require("../world.js");require("../session.js");
const {World:W,Session,Replay:R,VM}=globalThis.Logos;
const sample=require("../examples/transfer.json");
const writer="rover-003",reader="rover-058",card="card-057";
const get=(s,id)=>W.get(s.cursor,id);
const program=(s,id,source)=>s.edit({op:"program",id,source});
const add=(s,kind,x,z)=>s.edit({op:"add",kind,x,z});
const editEnergy=(s,id,energy)=>s.edit({op:"power",id,energy,capacity:12});
function branch(tick){
  const s=new Session();s.handle({type:"load",file:sample});
  s.handle({type:"seek",tick});s.fork();return s;
}

test("the six-tick demonstration copies source, never an instruction pointer, locals or energy",()=>{
  const s=branch(0),a=get(s,writer),b=get(s,reader),c=get(s,card);
  const original=b.proc.source;
  assert.equal(c.program,null);
  assert.equal(W.inputs(s.cursor,b)["card.blank"],true);
  s.step();
  assert.deepEqual(c.program,{source:a.proc.source,author:writer,kind:"rover",tick:1});
  assert.equal(b.proc.source,original);
  assert.equal(b.energy,8);
  assert.equal(a.energy,318);
  s.step();
  assert.equal(b.proc.source,c.program.source);
  assert.equal(a.proc.locals.i,2);
  assert.deepEqual(b.proc.locals,{});
  assert.equal(b.proc.pc,0);
  assert.equal(b.proc.steps,0);
  assert.equal(b.energy,6);
  assert.equal(b.capacity,12);
  assert.equal(b.travel,0);
  s.step();
  assert.equal(b.proc.locals.i,1);
  assert.equal(b.z,20);
  s.step(3);
  assert.equal(b.energy,0);
  assert.equal(b.z,21);
  assert.equal(a.energy,312);
  assert.equal(b.proc.status,"unpowered");
  assert.equal(s.b.log.length,5); // all five setup edits were at T0
  assert.deepEqual(s.save(),sample);
  assert.equal(sample.state,"afbf11cc");
});

test("remove the writer after T1 and the receiver still learns; remove the card and it does not",()=>{
  for(const [id,travel] of [[writer,2],[card,0]]){
    const s=branch(1);
    s.edit({op:"remove",id});s.step(3);
    const b=get(s,reader);
    assert.equal(b.travel,travel);
    assert.equal(R.fingerprint(R.recover(s.save()).head),R.fingerprint(s.cursor));
    if(id===writer){
      assert.equal(get(s,card).program.author,writer);
      program(s,reader,"return;");
      assert.notEqual(get(s,card).program.source,b.proc.source);
    }
    s.handle({type:"switch",id:1});
    assert.deepEqual(s.save(),sample);
  }
});

test("blind reads observe the start of the tick, not writes that happened earlier in settlement",()=>{
  const s=branch(0),b=get(s,reader);
  const code="while (true) { self.load=true; yield; }";
  program(s,reader,code);s.step();
  assert.ok(get(s,card).program);
  assert.equal(b.copyFailed,true);
  assert.equal(b.proc.source,code);
  assert.equal(b.energy,8);
  s.step();
  assert.equal(b.copyFailed,false);
  assert.equal(b.proc.source,get(s,card).program.source);
  assert.equal(b.energy,6);
});

test("the receiver must opt in and the card cannot give a lamp the writer's movement ports",()=>{
  const s=branch(0);
  program(s,reader,"while(true){yield;}");
  s.step(3);assert.equal(get(s,reader).travel,0);
  s.edit({op:"move",id:card,x:16,z:16});
  const source="while(true){self.load=true;yield;}";
  program(s,"lamp-001",source);
  const before=get(s,"cell-002").energy;
  s.step();
  const lamp=get(s,"lamp-001");
  assert.equal(lamp.copyFailed,true);
  assert.equal(lamp.proc.source,source);
  assert.equal(lamp.proc.status,"yield");
  assert.equal(get(s,"cell-002").energy,before-1);
  assert.equal(get(s,card).program.author,writer);
  assert.equal(W.inputs(s.cursor,lamp)["self.copyFailed"],true);
  assert.equal(s.cursor.events.some(e=>e.kind==="refused"&&e.id===lamp.id),true);
  assert.throws(()=>VM.compile("self.dx=1;yield;","lamp"));
});

test("a write-once card has one winner, and success charges only that actor an extra unit",()=>{
  const s=branch(0);
  const code="while (true) { self.save=true; yield; }";
  for(const id of [reader,writer])program(s,id,code);
  s.step();
  const a=get(s,writer),b=get(s,reader),c=get(s,card);
  assert.equal([a,b].filter(x=>x.copyFailed).length,1);
  assert.equal([a,b].find(x=>!x.copyFailed).id,c.program.author);
  assert.equal(a.energy+b.energy,326);
  const initial=structuredClone(c.program);
  s.step();
  assert.equal(a.copyFailed&&b.copyFailed,true);
  assert.equal(a.energy+b.energy,324);
  assert.deepEqual(c.program,initial);
  assert.equal(s.cursor.events.filter(e=>e.kind==="save").length,1);
});

test("no remote or ambiguous transfers, no free writes with one E, no combined effects",()=>{
  for(const reason of ["missing","multiple","height","energy","mixed","two","type"]){
    const s=branch(0);
    if(reason==="missing")s.edit({op:"move",id:card,x:20,z:18});
    if(reason==="multiple")add(s,"card",14,18);
    if(reason==="height"){
      s.edit({op:"move",id:card,x:20,z:18});
      s.edit({op:"terrain",x:15,z:19,material:3});
      s.edit({op:"move",id:card,x:15,z:19});
    }
    if(reason==="energy")editEnergy(s,writer,1);
    const other=reason==="mixed"?"self.dz=1;":reason==="two"?"self.load=true;":"";
    program(s,writer,(reason==="type"?"self.save=1;":"self.save=true;")+other+"yield;");
    const a=get(s,writer),before=a.energy;
    s.step();W.verify(s.cursor);
    assert.equal(get(s,card).program,null,reason);
    assert.equal(a.energy,before-1,reason);
    assert.equal(a.travel,0,reason);
    if(["mixed","two","type"].includes(reason))assert.equal(a.proc.status,"fault",reason);
    else assert.equal(a.copyFailed,true,reason);
  }
});

test("empty energy after installation preserves a fresh process until recharged",()=>{
  const s=branch(1);
  editEnergy(s,reader,2);s.step();
  const b=get(s,reader);
  assert.equal(b.proc.source,get(s,card).program.source);
  assert.equal(b.energy,0);assert.equal(b.proc.status,"unpowered");
  s.step(70);
  assert.equal(b.proc.pc,0);assert.deepEqual(b.proc.locals,{});
  editEnergy(s,reader,5);s.step();
  assert.equal(b.z,20);assert.equal(b.energy,3);
  assert.equal(R.fingerprint(R.recover(s.save()).head),R.fingerprint(s.cursor));
});

test("the compiled source cache never accepts a non-string edit or changes replay validity",()=>{
  const s=new Session(),before=s.save();
  for(const source of [[W.DEFAULT.rover],["yield;"],{},null,1]){
    assert.throws(()=>program(s,writer,source),/文本/);
    assert.deepEqual(s.save(),before);
  }
  assert.throws(()=>VM.compile("self.load=true;yield;","rover",false));
  assert.throws(()=>VM.compile("card.blank=false;","rover"));
  assert.throws(()=>VM.compile("let x=card.source;","rover"));
});

test("portability depends on actually used ports; two readers may independently install compatible source",()=>{
  const s=branch(0);
  const source="let n=0;while(true){n=n+1;if(card.blank){self.save=true;}yield;}";
  program(s,writer,source);
  s.edit({op:"move",id:"lamp-001",x:15,z:18});
  s.edit({op:"move",id:"cell-002",x:15,z:17});
  program(s,"lamp-001","while(true){if(card.ready){self.load=true;}yield;}");
  s.step(2);
  const lamp=get(s,"lamp-001"),b=get(s,reader);
  assert.equal(lamp.proc.source,source);
  assert.equal(b.proc.source,source);
  assert.notEqual(lamp.proc,b.proc);
  assert.equal(get(s,"cell-002").energy,97);
  assert.equal(b.energy,6);
  assert.equal(lamp.light,false);
  s.step();
  assert.equal(lamp.proc.locals.n,1);
  assert.equal(b.proc.locals.n,1);
  assert.equal(get(s,writer).proc.locals.n,3);
  s.edit({op:"remove",id:card});s.step();
  assert.equal(lamp.proc.locals.n,2);
  assert.equal(b.proc.locals.n,2);
  assert.equal(R.fingerprint(R.recover(s.save()).head),R.fingerprint(s.cursor));
});

test("staged card requests wait through preemption and resolve against the commit-time neighborhood",()=>{
  const s=branch(0);
  program(s,writer,"self.save=true;let i=0;while(i<18){i=i+1;}yield;");
  s.step();
  const a=get(s,writer);
  assert.equal(a.proc.status,"budget");
  assert.equal(a.proc.pending["self.save"],true);
  assert.equal(get(s,card).program,null);
  s.edit({op:"move",id:card,x:20,z:18});
  s.step();
  assert.equal(a.proc.status,"yield");
  assert.equal(a.copyFailed,true);
  assert.equal(a.energy,318);
  assert.equal(get(s,card).program,null);
});
