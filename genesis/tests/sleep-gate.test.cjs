// Offline counterexamples only. No model, live scheduler, sensory port or sleep command.
const test=require("node:test"),assert=require("node:assert/strict");
require("../vm.js");require("../world.js");require("../session.js");
const {Session,World:W,Replay}=globalThis.Logos;
const file=require("../experiments/g14/adopt-pre-actual.json");

function rc(x,target,dt,half=1){
  assert.ok([x,target,dt,half].every(Number.isFinite)&&dt>=0&&half>0);
  return target+(x-target)*2**(-dt/half);
}
function linear(x,target,dt,rate=1){
  return x+Math.sign(target-x)*Math.min(rate*dt,Math.abs(target-x));
}
const cap=x=>Math.min(11,Math.max(3,x));
const limit=({a,f,s})=>cap(6+a-f+s);
const rest={a:0,f:0,s:0};
// Before a sleeping sample: only elapsed time affects the filter. Do not feed
// below-threshold inputs into the state. All constants are dimensionless examples.
function drift({a,f,s},sleeping){
  return {a:rc(a,0,1),f:rc(f,0,1),s:rc(s,sleeping?4:0,1)};
}

function trial({samples,mode="sleep",state=rest}){
  const session=new Session(42);
  session.handle({type:"load",file});
  const id="rover-003";
  // Hand-written idle process to expose time and ordinary energy settlement.
  session.edit({op:"program",id,source:"while (true) { yield; }"});
  const start=session.cursor.tick;
  const sleeping=mode==="sleep";
  assert.ok(["sleep","observe"].includes(mode)&&[4,8].includes(samples.length));
  for(let i=0;i<samples.length;i++){
    session.step();
    W.verify(session.cursor);
    const tick=session.cursor.tick;
    assert.equal(tick,start+i+1);
    state=drift(state,sleeping);
    const x=samples[i];
    assert.ok(Number.isFinite(x)&&x>=0&&x<=12);
    const strong=sleeping&&x>limit(state);
    if(strong||i===samples.length-1){
      const archive=session.save();
      assert.equal(Replay.fingerprint(Replay.recover(archive).head),archive.state);
      // Only a minimal interruption flag, never an interval trace or missed samples.
      return {wake:{tick,interrupted:strong},state,world:archive.state,
        energy:W.get(session.cursor,id).energy};
    }
  }
}
test("sleep | RC halves residuals, converges without overshoot and respects elapsed ticks",()=>{
  assert.equal(rc(0,4,1),2);
  assert.equal(rc(3,0,1),1.5);
  assert.equal(rc(3,7,0),3);
  for(const half of [0.25,1,4,20])for(const [x,target] of [[4,0],[0,4]]){
    const one=rc(x,target,8,half),two=rc(rc(x,target,3,half),target,5,half);
    assert.ok(Math.abs(one-two)<1e-12);
    assert.ok(one>=0&&one<=4);
  }
  assert.throws(()=>rc(1,0,1,0));
  assert.throws(()=>rc(1,0,-1));
  assert.equal(linear(4,0,4),0);
  assert.equal(rc(4,0,4),0.25);
  assert.equal(linear(4,0,4),linear(linear(4,0,1),0,3));
  // A naive forward Euler step would reverse sign and amplify the error.
  assert.equal(1+(0-1)*3,-2);
});
test("sleep | split targets matter, clipping an output must not replace internal state",()=>{
  const p={a:3,f:3,s:0},q={a:0,f:0,s:0};
  assert.equal(limit(p),limit(q));
  assert.notEqual(rc(p.a,0,1,4)-rc(p.f,0,1,1),0);
  const high={a:4,f:0,s:4},lower={a:1,f:0,s:4};
  assert.equal(limit(high),limit(lower));
  assert.notEqual(limit(drift(high,false)),limit(drift(lower,false)));
  assert.equal(limit(high),11);
  assert.equal(limit({a:0,f:3,s:0}),3);
  assert.equal(trial({samples:[12,0,0,0],state:high}).wake.tick,52);
});
test("sleep | strict crossing, earliest committed tick and one boundary at the deadline",()=>{
  assert.equal(limit(drift(rest,true)),8);
  assert.deepEqual(trial({samples:[8,9,9.5,9.75]}).wake,{tick:55,interrupted:false});
  const early=trial({samples:[8,10,12,12]});
  assert.deepEqual(early.wake,{tick:53,interrupted:true});
  assert.equal(early.energy,18);
  assert.deepEqual(early,trial({samples:[8,10,0,0]}));
  assert.deepEqual(trial({samples:[0,0,0,12]}).wake,{tick:55,interrupted:true});
  assert.deepEqual(trial({samples:[12,0,0,0]}).wake,{tick:52,interrupted:true});
});
test("sleep | weak inputs leave no residual evidence in this candidate",()=>{
  const quiet=trial({samples:[0,0,0,0]}),noise=trial({samples:[7,8,9,9]});
  assert.deepEqual(noise,quiet);
  assert.equal(quiet.energy,16);
  // Feeding subthreshold 7 into the awake adaptation path would mask 9.5 next tick.
  const clean=drift(drift(rest,true),true);
  const leaked=drift({...drift(rest,true),a:rc(0,4,1)},true);
  assert.ok(9.5>limit(clean)&&9.5<=limit(leaked));
  assert.deepEqual(trial({samples:[7,9.5,0,0]}),trial({samples:[0,9.5,0,0]}));
});
test("sleep | endpoints and averages miss an interior pulse, ordinary waits do not interrupt",()=>{
  const pulse=[0,12,0,0,0,0,0,0],quiet=Array(8).fill(0);
  assert.equal(pulse.at(-1),quiet.at(-1));
  assert.ok(pulse.reduce((a,b)=>a+b)/8<8);
  assert.equal(trial({samples:pulse}).wake.tick,53);
  assert.equal(trial({samples:quiet}).wake.tick,59);
  assert.deepEqual(trial({samples:pulse,mode:"observe"}).wake,{tick:59,interrupted:false});
});
// Two independent cognition records, two actual VM bodies. Synthetic signals
// and dispatch markers only. There is no model, timer, or transport here.
function shared({both=false,completion=Infinity,outcome="pending",pulse=53}={}){
  const session=new Session(42);
  session.handle({type:"load",file});
  const A="rover-003",B="rover-058";
  session.edit({op:"program",id:A,source:"while (true) { yield; }"});
  session.edit({op:"power",id:B,energy:20,capacity:20});
  session.edit({op:"program",id:B,source:"let d = 1; while (true) { self.dx = d; d = -d; yield; }"});
  const mind=(sleeping,deadline)=>({sleeping,deadline,gate:rest,reason:null,
    readyAt:null,dispatchAt:null,dream:sleeping?"pending":"none"});
  const a=mind(true,59),b=mind(both,55);
  const positions=[];
  for(let t=52;t<=59;t++){
    session.step();
    assert.equal(session.cursor.tick,t);
    const other=W.get(session.cursor,B);
    positions.push(other.x);
    // Demonstrate a second subject's subsequent, independently scripted decision.
    if(b.dispatchAt===t-1)session.edit({op:"program",id:B,source:"while (true) { yield; }"});
    for(const who of [a,b]){
      const x=who===a&&t===pulse?12:0;
      if(who.readyAt===null){
        who.gate=drift(who.gate,who.sleeping);
        const strong=who.sleeping&&x>limit(who.gate);
        if(strong||t===who.deadline){
          who.readyAt=t;
          who.reason=strong?"signal":"deadline";
          who.sleeping=false;
        }
      }else who.gate=drift(who.gate,false);
      // Receiving a completion cannot replay time or submit another Dream.
      if(who===a&&t===completion&&who.dream==="pending")who.dream=outcome;
      if(who.readyAt!==null&&who.dispatchAt===null&&["none","committed"].includes(who.dream))
        who.dispatchAt=t;
    }
  }
  const archive=session.save();
  assert.equal(Replay.fingerprint(Replay.recover(archive).head),archive.state);
  return {a,b,positions,world:archive.state,tick:session.cursor.tick,energy:W.get(session.cursor,A).energy};
}
test("shared | pending or failed Dream cannot freeze the clock or the other subject",()=>{
  for(const outcome of ["pending","unknown","rejected"]){
    const r=shared({completion:54,outcome});
    assert.equal(r.tick,59);
    assert.equal(r.energy,12);
    assert.equal(r.a.readyAt,53);
    assert.equal(r.a.dispatchAt,null);
    assert.equal(r.b.dispatchAt,55);
    assert.deepEqual(r.positions,[21,20,21,20,21,21,21,21]);
  }
});
test("shared | only the target wakes, independent deadline and late completion",()=>{
  const late=shared({completion:57,outcome:"committed"});
  const early=shared({completion:52,outcome:"committed"});
  assert.equal(late.a.readyAt,53);
  assert.equal(late.a.dispatchAt,57);
  assert.equal(early.a.dispatchAt,53);
  assert.equal(late.world,early.world);
  assert.deepEqual(late.b,early.b);
  const pair=shared({both:true});
  assert.equal(pair.a.reason,"signal");
  assert.equal(pair.b.reason,"deadline");
  assert.equal(pair.b.readyAt,55);
  assert.equal(pair.b.dispatchAt,null);
  assert.equal(shared({pulse:59}).a.reason,"signal");
  assert.equal(shared({pulse:null}).a.reason,"deadline");
});
