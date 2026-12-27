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

// Illustrative scalar model only. No world binding, queue, attention tool or clock driver.
// x is raw local intensity. focus is a hypothetical action already settled this tick.
function exampleGate({adapt=0,attention=0},x,focus=false){
  assert.ok(Number.isFinite(x)&&x>=0&&x<=12);
  const threshold=6+adapt-attention;
  return {threshold,passes:x>=threshold,
    next:{adapt:(adapt+(x>=7?4:0))/2,attention:focus?3:attention/2}};
}
test("gate example | attention affects only subsequent samples and decays in world steps",()=>{
  const first=exampleGate({},4,true);
  assert.equal(first.passes,false);
  assert.equal(exampleGate(first.next,4).passes,true);
  let state=first.next;
  for(let i=0;i<12;i++){
    const before=exampleGate(state,4);
    assert.deepEqual(exampleGate(state,4),before);
    state=before.next;
    assert.ok(exampleGate(state,4).threshold>before.threshold);
  }
  assert.ok(6-exampleGate(state,4).threshold<0.001);
  assert.equal(exampleGate(state,4).passes,false);
});
test("gate example | sustained raw input adapts even while screened, then quiet recovers",()=>{
  let state={};
  const readings=[];
  for(let i=0;i<4;i++){
    const r=exampleGate(state,8);
    readings.push([r.threshold,r.passes]);state=r.next;
  }
  assert.deepEqual(readings,[[6,true],[8,true],[9,false],[9.5,false]]);
  assert.ok(state.adapt>3.5);
  assert.equal(exampleGate(state,11).passes,true);
  const next=exampleGate(state,8,true).next;
  assert.equal(exampleGate(next,8).passes,true);
  for(let i=0;i<12;i++)state=exampleGate(state,0).next;
  assert.ok(exampleGate(state,0).threshold-6<0.001);
});
test("gate example | bounded extremes, no effect of splitting an interval at Wake",()=>{
  function advance(state,samples){
    for(const [x,focus] of samples){
      const r=exampleGate(state,x,focus);
      assert.ok(r.threshold>=3&&r.threshold<=10);
      assert.equal(exampleGate(state,0).passes,false);
      assert.equal(exampleGate(state,12).passes,true);
      state=r.next;
    }
    return state;
  }
  const path=Array.from({length:96},(_,i)=>[i%3?12:0,i%5===0]);
  assert.deepEqual(advance({},path),advance(advance({},path.slice(0,4)),path.slice(4)));
  assert.throws(()=>exampleGate({},NaN));
});

// Structural counterexample only. No visual physics or universal receptor type.
test("heterogeneous | a directional gate can receive passively without a threshold",()=>{
  const s=Replay.recover(file).head;
  const local=()=>W.inputs(s,W.get(s,self));
  function fixture(receive){
    let facing="east",open=true;
    return {
      turn(direction){
        if(!["east","west"].includes(direction))throw Error("outside fixture");
        facing=direction;
      },
      shutter(value){assert.equal(typeof value,"boolean");open=value;},
      sample(){if(open)receive(local()["sense."+facing]);}
    };
  }
  const values=[],part=fixture(v=>values.push(v));
  part.sample();
  part.turn("west");
  assert.deepEqual(values,[false]); // A control does not itself request a result.
  part.sample();
  part.shutter(false);
  part.sample();
  assert.deepEqual(values,[false,true]);
  part.shutter(true);
  part.sample();
  assert.deepEqual(values,[false,true,true]);
  assert.throws(()=>part.turn("card.ready"),/outside fixture/);
  assert.equal(Replay.fingerprint(s),file.state);
});
