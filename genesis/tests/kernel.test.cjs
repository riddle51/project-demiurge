"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
require("../vm.js");
require("../world.js");
require("../session.js");
const {World:W,Session,VM,Replay:R}=globalThis.Logos;
const edit=(id,source)=>({op:"program",id,source});
const [lamp,cell,rover]=["lamp-001","cell-002","rover-003"];
const hash=ss=>R.fingerprint(ss.cursor);

test("500 seeds produce bounded, supported non-overlapping 3D bodies",()=>{
  for(let i=0;i<500;i++){
    const s=W.init(i);
    assert.equal(s.voxels.length,32*32*16);
    W.verify(s);
    assert.equal(W.get(s,lamp).cell,cell);
  }
});
test("repeatable seed, spatial variation, snapshot is detached",()=>{
  const s=new Session();
  assert.equal(hash(s),hash(new Session()));
  assert.notEqual(hash(s),hash(new Session(45)));
  const v=s.view();v.state.voxels.fill(0);v.state.entities[0].light=true;
  assert.equal(hash(s),hash(new Session()));
});
test("T1..99 has light, T100 has no energy or light, replenishment wakes it",()=>{
  const s=new Session();
  for(let t=1;t<=100;t++){
    s.step();
    assert.equal(W.get(s.cursor,lamp).light,t<100);
    assert.equal(W.get(s.cursor,cell).energy,100-t);
    W.verify(s.cursor);
  }
  assert.equal(W.get(s.cursor,lamp).proc.status,"unpowered");
  s.edit({op:"power",id:cell,capacity:100,energy:12});s.step();
  assert.equal(W.get(s.cursor,lamp).light,true);
  assert.equal(W.get(s.cursor,cell).energy,11);
});
test("removing a link stops the lamp, reattaching restores power",()=>{
  const s=new Session();s.step();
  s.edit({op:"move",id:cell,x:20,z:16});s.step();
  assert.equal(W.get(s.cursor,lamp).cell,null);
  assert.equal(W.get(s.cursor,lamp).light,false);
  assert.equal(W.get(s.cursor,cell).energy,99);
  s.edit({op:"move",id:cell,x:17,z:15});s.step();
  assert.equal(W.get(s.cursor,lamp).light,true);
  s.edit({op:"remove",id:cell});assert.equal(W.get(s.cursor,lamp).cell,null);
  W.verify(s.cursor);
});
test("an infinite internal loop yields to the scheduler without leaking staged writes",()=>{
  const s=new Session();
  s.edit(edit(lamp,"self.light = true; while (true) {}"));
  s.step(5);
  const a=W.get(s.cursor,lamp);
  assert.equal(a.light,false);
  assert.equal(a.proc.status,"budget");
  assert.equal(a.proc.steps,5*VM.FUEL);
  assert.equal(a.proc.pending["self.light"],true);
  assert.ok(W.get(s.cursor,rover).travel>0);
});
test("branches, local variables, short circuit and program restart",()=>{
  const s=new Session();
  s.edit(edit(lamp,"let n=0; while(true) {n=n+1; if (true || 1%0) {self.light = n%2===1;} else {return;} yield;}"));
  const a=W.get(s.cursor,lamp);
  for(let i=1;i<=10;i++){s.step();assert.equal(a.light,i%2===1);}
  assert.equal(a.proc.locals.n,10);
  s.edit({op:"restart",id:lamp});s.step();
  assert.equal(a.proc.locals.n,1);
});
test("only whitelisted scalar ports can be accessed, invalid edits are atomic",()=>{
  const s=new Session(),before=hash(s);
  for(const source of ["self.energy=9;","cell.energy=2;","self.light=world.tick;","self.dx=1;",
    "fetch('x');","import('x');","let __proto__=2;","let a=constructor;","let x=1; let x=1;",
    "if(true){let x=0;}","let x="+ "(".repeat(40)+"1"+")".repeat(40)+";","// blank","while(true){","self.light=true"]){
    assert.throws(()=>s.edit(edit(lamp,source)),source);
    assert.equal(hash(s),before);
  }
  assert.equal(s.b.log.length,0);
});
test("faults are isolated, bounded and never settle partial effects",()=>{
  for(const source of ["self.dx=1; self.dz=1; yield;","self.dx=2;","self.dx=1;let a=2%0;","self.dx=1; let b=1000000*1000000;"]){
    const s=new Session();s.edit(edit(rover,source));s.step(2);
    const a=W.get(s.cursor,rover);
    assert.equal(a.proc.status,"fault");assert.equal(a.travel,0);
    assert.equal(a.energy,319);assert.equal(W.get(s.cursor,cell).energy,98);
  }
});
test("a contested cell goes to only one mover, simultaneous swaps stay blocked",()=>{
  const s=new Session();
  const r=s.edit({op:"add",kind:"rover",x:16,z:19});
  s.edit(edit(r,"while(true){self.dx=-1;yield;}"));
  s.step();W.verify(s.cursor);
  const a=W.get(s.cursor,r),b=W.get(s.cursor,rover);
  assert.equal(a.travel+b.travel,1);
  s.edit(edit(rover,"while(true){self.dx=1;yield;}"));
  s.step();W.verify(s.cursor);
  assert.equal(a.blocked,true);assert.equal(b.blocked,true);
});
test("shared cell cannot overdraw or duplicate a process step",()=>{
  const s=new Session(),id=s.edit({op:"add",kind:"lamp",x:19,z:16});
  s.edit({op:"power",id:cell,energy:1,capacity:1});s.step();
  assert.equal(W.get(s.cursor,cell).energy,0);
  assert.equal(W.get(s.cursor,id).proc.yields+W.get(s.cursor,lamp).proc.yields,1);
  W.verify(s.cursor);
});
test("voxel editing has vertical effects, enforces occupancy and headroom",()=>{
  const s=new Session(),x=15,z=16;
  const t=material=>s.edit({op:"terrain",x,z,material});
  const old=W.top(s.cursor,x,z);
  t(3);assert.equal(W.top(s.cursor,x,z),old+1);
  const id=s.edit({op:"add",kind:"rock",x,z});
  assert.equal(W.get(s.cursor,id).y,old+2);
  assert.throws(()=>t(0));s.edit({op:"remove",id});
  t(0);t(5);assert.throws(()=>s.edit({op:"add",kind:"rock",x,z}));
  t(0);for(let i=old+1;i<16;i++)t(1);
  assert.throws(()=>t(3));assert.throws(()=>s.edit({op:"add",kind:"lamp",x,z}));
  for(let i=15;i>0;i--)t(0);
  assert.throws(()=>t(0));
});
test("invalid world commands cannot mutate or enter the log",()=>{
  const s=new Session(),fp=hash(s);
  for(const c of [{op:"power",id:cell,energy:20,capacity:10},{op:"move",id:rover,x:-1,z:1},
    {op:"move",id:cell,x:17,z:16},{op:"terrain",x:1,z:1,material:8},{op:"add",kind:"brain",x:0,z:0},
    {op:"constructor"},{op:"remove",id:cell,other:true}]){
    assert.throws(()=>s.edit(c));assert.equal(hash(s),fp);
  }
});
test("journal, same-tick edits, cached seek, fork and import all match linear execution",()=>{
  const s=new Session(719), hashes=[];
  for(let t=0;t<233;t++){
    if(t===0||t===64||t===89||t===163){
      s.edit({op:"power",id:cell,energy:100,capacity:105});
      s.edit(edit(lamp,W.ALT.lamp));
    }
    hashes.push(hash(s));s.step();
  }
  const last=hash(s),saved=JSON.parse(JSON.stringify(s.save()));
  const u=new Session();u.handle({type:"load",file:saved});
  assert.equal(hash(u),last);
  for(const t of [220,89,65,2,64,0,134,163,199,30]){
    s.handle({type:"seek",tick:t});u.handle({type:"seek",tick:t});
    assert.equal(hash(s),hashes[t]);assert.equal(hash(u),hashes[t]);
  }
  assert.throws(()=>s.edit({op:"remove",id:rover}));
  s.fork();assert.equal(hash(s),hashes[30]);
  s.edit({op:"remove",id:rover});s.step(50);
  assert.equal(R.fingerprint(R.recover(s.save()).head),hash(s));
  s.handle({type:"switch",id:1});assert.equal(hash(s),last);
  assert.deepEqual(s.save(),saved);
});
test("invalid import leaves the current branch intact",()=>{
  const s=new Session();s.step(76);const fp=hash(s);
  for(const change of [{seed:-1},{format:"x"},{tick:12001},{checksum:"invalid"},{log:[{}]}]){
    assert.throws(()=>s.handle({type:"load",file:{...s.save(),...change}}));
    assert.equal(hash(s),fp);
  }
  const file=s.save();delete file.checksum;file.state="00000000";file.checksum=R.digest(file);
  assert.throws(()=>s.handle({type:"load",file}),/终态/);
  assert.equal(hash(s),fp);
});

test("read-only console accepts an expression and rejects statements or unlisted fields",()=>{
  const fields={"cell.energy":15,"world.time":20,n:3};
  assert.equal(VM.inspect("cell.energy > n && world.time % 3 === 2",fields),true);
  assert.throws(()=>VM.inspect("cell.energy = 1",fields));
  assert.throws(()=>VM.inspect("world.time; yield;",fields));
  assert.throws(()=>VM.inspect("world.kernel",fields));
  assert.throws(()=>VM.compile("self.light=world.time>0;", "lamp"));
  assert.equal(fields["cell.energy"],15);
});
test("in-flight program counter and locals survive an unplug and replug",()=>{
  const ss = new Session();
  const lampState=()=>W.get(ss.cursor,lamp);
  ss.step(4);ss.edit(edit(lamp,W.ALT.lamp));ss.step(10);
  ss.edit({op:"move",id:cell,x:19,z:16});
  const {pc,locals}=lampState().proc;
  ss.step(30);assert.equal(lampState().proc.pc,pc);assert.deepEqual(lampState().proc.locals,locals);
  ss.edit({op:"move",id:cell,x:18,z:16});ss.step();
  assert.equal(lampState().proc.locals.i,11);
});

test("T12000: 109 interventions, recorder round-trip, 20 reverse-order historical checkpoints",()=>{
  const s=new Session(94),snap=[];
  for(let t=0;t<12000;t+=120){
    if(t%240===0)s.edit({op:"power",id:cell,energy:198,capacity:198});
    if(t%360===0)s.edit({op:"power",id:rover,energy:400,capacity:400});
    if(t%480===0)s.edit(edit(lamp,t%960===0?W.ALT.lamp:W.DEFAULT.lamp));
    if(t%600===0)snap.push([t,hash(s)]);
    s.step(120);W.verify(s.cursor);
  }
  const file=JSON.parse(JSON.stringify(s.save()));
  assert.equal(file.log.length,109);assert.equal(file.state,"fb15c66b");
  const u=new Session();u.handle({type:"load",file});
  assert.equal(hash(u),hash(s));assert.throws(()=>u.step());
  for(const [tick,fp] of snap.reverse()){
    u.handle({type:"seek",tick});assert.equal(hash(u),fp);
  }
  u.handle({type:"seek",tick:12000});
  assert.equal(hash(u),file.state);
});
