const test=require("node:test"),assert=require("node:assert/strict");
require("../vm.js");require("../world.js");require("../session.js");
const {Session,World:W,Replay}=globalThis.Logos;
const {mountEast}=require("../experiments/port-audit/mounted.cjs");
const file=require("../experiments/g14/adopt-pre-control.json");
const self="rover-003",peer="rover-058";
const pulse="self.dx = -1; yield; self.dx = 1; yield;";
const idle="yield; yield;";
function run(program,{n=4,mounted=true,controller=null}={}){
  assert.ok([4,8].includes(n));
  const s=new Session(42);
  s.handle({type:"load",file});
  const actor=()=>W.get(s.cursor,self);
  const peerBody=()=>W.get(s.cursor,peer);
  s.edit({op:"remove",id:W.adjacentCard(s.cursor,actor()).id});
  s.edit({op:"power",id:peer,energy:20,capacity:20});
  s.edit({op:"program",id:peer,source:program});
  if(controller)s.edit({op:"program",id:self,source:controller});
  // Host-only test witnesses. The observer has no reference to this array.
  const witness=[],trace=[];
  function boundary(){
    return {tick:s.cursor.tick,clear:W.inputs(s.cursor,actor())["sense.east"]};
  }
  const first=boundary();
  const after=mounted?mountEast(boundary,event=>{
    assert.ok(Object.isFrozen(event));
    assert.equal(event.tick,s.cursor.tick);
    witness.push(event);
  }):()=>{};
  const view=()=>({tick:s.cursor.tick,x:actor().x,energy:actor().energy});
  const initial=view();
  for(let i=0;i<n;i++){
    const before=view();
    s.step();
    W.verify(s.cursor);
    after();
    trace.push({before,after:view()});
  }
  const saved=s.save();
  assert.equal(Replay.fingerprint(Replay.recover(saved).head),saved.state);
  return {first,last:boundary(),witness,visible:{id:self,initial,trace},saved,
    count:actor().proc.locals.count,peerX:peerBody().x};
}
test("passive | a completed body receives a transient without an action or an early Wake",()=>{
  const a=run(pulse),b=run(idle),c=run(pulse,{mounted:false});
  assert.deepEqual(a.visible,b.visible);
  assert.deepEqual(a.first,b.first);
  assert.deepEqual(a.last,b.last);
  assert.equal(a.last.tick,55);
  assert.equal(a.visible.initial.energy,a.visible.trace.at(-1).after.energy);
  assert.deepEqual(a.witness,[{tick:52,east:false},{tick:53,east:true}]);
  assert.deepEqual(b.witness,[]);
  assert.deepEqual(c.witness,[]);
  assert.deepEqual(a.saved,c.saved);
});
test("passive | no origin disclosure or repeated onset for a held level",()=>{
  const held=run("self.dx = -1; yield; while (true) { yield; }");
  assert.deepEqual(held.witness,[{tick:52,east:false}]);
  const hidden=run("self.dx = 1; yield; yield;");
  assert.equal(hidden.peerX,21);
  assert.deepEqual(hidden.witness,[]);
  assert.deepEqual(run(pulse+" return;").witness,run(pulse+" yield;").witness);
});
test("passive | same final value and change count can conceal different order in time",()=>{
  const a=run(pulse+idle),b=run(idle+pulse);
  assert.deepEqual(a.last,b.last);
  assert.deepEqual(a.visible,b.visible);
  assert.deepEqual(a.witness.map(x=>x.east),b.witness.map(x=>x.east));
  assert.notDeepEqual(a.witness,b.witness);
  const fast=run(pulse.repeat(4),{n:8});
  assert.deepEqual(fast.witness.map(x=>x.tick),[52,53,54,55,56,57,58,59]);
  assert.equal(fast.last.tick,59);
  assert.equal(Buffer.byteLength(JSON.stringify(fast.witness)),197);
});
test("passive | VM reads the start of a tick, independently of mounting",()=>{
  const controller="let count = 0; while (true) { if (!sense.east) { count++; } yield; }";
  const a=run(pulse,{controller}),b=run(pulse,{controller,mounted:false});
  assert.equal(a.count,1);
  assert.deepEqual(a.saved,b.saved);
  assert.deepEqual(a.witness,[{tick:52,east:false},{tick:53,east:true}]);
  assert.equal(run(idle,{controller}).count,0);
  const edge=run("yield; yield; yield; self.dx = -1; yield;",{controller});
  assert.deepEqual(edge.witness,[{tick:55,east:false}]);
  assert.equal(edge.count,0); // The change was committed after the fourth VM slice.
  assert.equal(run("yield; yield; yield; self.dx = -1; yield;",{controller,n:8}).count,4);
});
test("passive | a repeated boundary or gap must not invent a stimulus",()=>{
  for(const tick of [51,53]){
    let sample={tick:51,clear:true};
    const after=mountEast(()=>sample,()=>assert.fail("unexpected delivery"));
    sample={tick,clear:false};
    assert.throws(after,/invalid boundary/);
  }
});
