"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {create,idle}=require("../experiments/port-audit/projection.cjs");
const me="rover-003",west={read:[[13,19]]};
const card=(h,x,z=19)=>h.edit({op:"add",kind:"card",x,z});
function build(n=0){
  const h=create();
  h.edit({op:"program",id:me,source:idle});
  for(let x=15;x<15+n;x++)card(h,x);
  const id=card(h,13);
  const peer=h.edit({op:"add",kind:"rover",x:12,z:19});
  h.edit({op:"program",id:peer,source:idle});
  h.authorize(me,west);h.authorize(peer,west);
  return {h,id,peer};
}
function sample(n){
  const {h,peer}=build(n);
  const file=h.archive();
  const run=()=>{
    const start=JSON.parse(h.encode(me,h.snapshot(me)));
    const w=h.observe(me),view=JSON.parse(h.encode(me,w));
    const p=h.read(peer,h.snapshot(peer));
    assert.equal(p.current.energy,316);
    assert.equal(p.cards[0].dx,1);
    assert.deepEqual(view.cards,[{dx:-1,dz:0,blank:true}]);
    assert.deepEqual(h.query(me,w,"after.energy < before.energy"),[1,2,3,4]);
    assert.throws(()=>h.query(me,w,"true"),/unavailable/);
    return {start,view,next:JSON.parse(h.encode(me,h.observe(me)))};
  };
  const first=run(),end=h.archive();
  assert.equal(end.log.filter(x=>x.command.kind==="card").length,n+1);
  h.replay(file);h.authorize(me,west);h.authorize(peer,west);
  const second=run();assert.deepEqual(second,first);assert.equal(h.archive().state,end.state);
  return first;
}
test("projection | real two-rover sessions retain forbidden cards, exact replay",()=>{
  assert.deepEqual(sample(0),sample(1));assert.deepEqual(sample(3),sample(0));
});
test("projection | immutable current samples, scoped ticket, same-tick replacement",()=>{
  const {h,id,peer}=build(1),ticket=h.snapshot(me),v=h.read(me,ticket);
  assert.throws(()=>{v.cards[0].blank=false;},TypeError);
  assert.throws(()=>{v.current.energy=999;},TypeError);
  for(const fake of [{},id,v,structuredClone(ticket)])
    assert.throws(()=>h.read(me,fake),/unavailable/);
  assert.throws(()=>h.read(peer,ticket),/unavailable/);
  h.edit({op:"remove",id});card(h,13);
  assert.throws(()=>h.read(me,ticket),/unavailable/);
  assert.deepEqual(h.read(me,h.snapshot(me)),v);
  const prev=h.snapshot(me);
  h.edit({op:"power",id:me,capacity:320,energy:21});
  assert.throws(()=>h.read(me,prev),/unavailable/);
  assert.equal(h.read(me,h.snapshot(me)).current.energy,21);
});
test("projection | revoke, Compact, policy renewal, branch round trip and archive",()=>{
  const {h}=build();
  for(const change of [()=>h.revoke(me),()=>h.compact(me),()=>h.authorize(me,{}),
    ()=>h.snapshot(me),()=>{h.fork();h.switchTo(1);},()=>h.replay(h.archive())]){
    h.authorize(me,west);const old=h.observe(me);change();assert.throws(()=>h.read(me,old),/unavailable/);h.authorize(me,west);
    assert.throws(()=>h.read(me,old),/unavailable/);
    assert.throws(()=>h.encode(me,old),/unavailable/);
    assert.throws(()=>h.query(me,old,"true"),/unavailable/);
  }
  assert.throws(()=>h.replay(structuredClone(h.archive())),/unavailable/);
});
test("projection | implicit input and VM execution bypasses fail closed",()=>{
  const {h}=build(1);
  for(const expr of ["sense.east","card.blank","self.copyFailed","after.secret"]){
    const w=h.observe(me);
    assert.throws(()=>h.query(me,w,expr),/unavailable/);
    assert.throws(()=>h.edit({op:"program",id:me,source:"if ("+expr+") { self.dx = 1; } yield;"}),/unavailable/);
  }
  const before=h.archive();assert.throws(()=>h.blindEast(me),/unavailable/);
  assert.equal(before.state,h.archive().state);
  h.authorize(me,{read:[[15,19]]});
  assert.equal(h.read(me,h.snapshot(me)).cards[0].dx,1);
  h.authorize(me,{});
  assert.equal(h.read(me,h.snapshot(me)).cards.length,0);
});
function blind(n){
  const {h}=build(n);h.authorize(me,{move:[[15,19]]});
  const initial=h.read(me,h.snapshot(me)),result=h.blindEast(me);
  const after=h.read(me,h.snapshot(me));
  assert.deepEqual(initial.cards,[]);assert.deepEqual(after.cards,[]);
  return {initial,result,after};
}
test("projection | move without scan, only contact changes authorized output",()=>{
  assert.deepEqual(blind(1),blind(3));
  assert.equal(blind(0).result.dx,1);assert.equal(blind(1).result.blocked,true);
});
function eight(n){
  const {h}=build(n),file=h.archive();
  assert.throws(()=>h.observe(me,3),/unavailable/);
  assert.equal(h.archive().state,file.state);
  const w=h.observe(me,2),out=JSON.parse(h.encode(me,w));
  assert.equal(out.trace.length,8);
  assert.deepEqual(h.query(me,w,"after.energy < before.energy"),[1,2,3,4,5,6,7,8]);
  return out;
}
test("projection | eight ticks consume one window without dropping a prefix",()=>{
  assert.deepEqual(eight(0),eight(3));
});
test("projection | offline serializer accepts real authorized projections",()=>{
  const path=require("node:path");
  const r=require("node:child_process").spawnSync("python3",["-B",path.join(__dirname,"../experiments/port-audit/projection_wire.py")],
    {input:JSON.stringify({worlds:[0,1,3].map(sample),long:[0,1,3].map(eight),blind:[0,1,3].map(blind)}),
     encoding:"utf8",env:{PATH:process.env.PATH},timeout:30000});
  assert.equal(r.status,0,r.stderr||String(r.error));assert.equal(r.stdout.trim(),"projection-ok");
});
