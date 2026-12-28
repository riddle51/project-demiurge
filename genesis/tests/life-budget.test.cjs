// Isolated dimensional examples. No live scheduler, food port or model.
const test=require("node:test"),assert=require("node:assert/strict");
require("../vm.js");require("../world.js");require("../session.js");
const {Session,World:W}=globalThis.Logos;
const file=require("../experiments/g14/adopt-pre-actual.json");
test("life | baseline zero E suspends, power resumes, done stays idle",()=>{
  const s=new Session(42),id="rover-003",body=()=>W.get(s.cursor,id);
  s.handle({type:"load",file});
  const power=energy=>s.edit({op:"power",id,energy,capacity:20});
  s.edit({op:"program",id,source:"yield; return;"});
  power(0);s.step();
  assert.equal(body().proc.status,"unpowered");
  power(4);s.step();assert.equal(body().energy,3);
  s.step();assert.equal(body().proc.status,"done");
  s.step();assert.equal(body().energy,2);
});

// One hypothetical food unit repays up to four lost capacity units.
// Each elapsed tick can mobilise at most one energy unit during actual rest.
const newBody=()=>({long:12,hunger:0,fatigue:0,cold:0,E:6,dead:false,
  recovered:0,spent:0,spill:0,held:0,paid:0,seq:0,until:0,t:0});
const cap=b=>Math.max(0,b.long-b.hunger-b.fatigue-b.cold);
function settle(b){
  b.spill+=Math.max(0,b.E-cap(b));
  b.E=Math.min(b.E,cap(b));
  if(!cap(b))b.dead=true;
  assert.equal(b.E+b.spill+b.held+b.paid+b.spent,6+b.recovered);
}
function begin(b,n=4){
  if(b.dead||b.held||b.until>b.t||b.E<2||![4,8].includes(n))return false;
  b.until=b.t+n;b.held=2;b.E-=2;settle(b);
  return ++b.seq;
}
// Trusted usage after validation. Synthetic conversion only, never CNY.
// A terminal body's unused escrow dissipates, with no resurrection.
function receipt(b,seq,p,o){
  if(seq!==b.seq||!b.held)return false;
  assert.ok(Number.isInteger(p)&&Number.isInteger(o)&&p>=0&&o>=0&&p<=32000&&o<=8192);
  const cost=Math.ceil((p+o)/20096);
  b.E+=b.held-cost;b.held=0;b.paid+=cost;settle(b);
  return true;
}
function step(b,t,{stock,work=0,injury=0,cold=0,interrupt=false}={}){
  if(b.dead)return;
  assert.equal(t,b.t+1);
  const asleep=b.until>=t;
  assert.ok([work,injury,cold].every(n=>Number.isInteger(n)&&n>=0)&&work<=b.E);
  b.spent+=work;b.E-=work;
  b.t=t;b.cold=cold;b.long=Math.max(0,b.long-injury);
  b.hunger++;
  if(!asleep&&stock?.units>0){stock.units--;b.hunger=Math.max(0,b.hunger-4);}
  b.fatigue=Math.max(0,b.fatigue+(asleep?-2:1));
  if(asleep){b.E++;b.recovered++;}
  settle(b);
  if(asleep&&interrupt)b.until=t;
}
test("life | idle, unlimited meals, and repeated sleep cannot replace necessities",()=>{
  for(const mode of ["idle","food","sleep"]){
    const b=newBody(),stock={units:100};
    if(mode==="idle"){b.E=0;b.spent=6;}
    while(!b.dead&&b.t<13){
      if(mode==="sleep"&&b.t%4===0){
        const k=begin(b);assert.ok(k);receipt(b,k,1,1);
      }
      step(b,b.t+1,mode==="food"?{stock}:{});
    }
    assert.equal(b.t,mode==="idle"?6:12);
    assert.equal(cap(b),0);
    assert.equal(begin(b),false);
    const before=JSON.stringify(b);
    step(b,14,{stock});assert.equal(JSON.stringify(b),before);
  }
});
test("life | finite meals and actual rest can sustain, no stock duplication",()=>{
  const b=newBody(),stock={units:40};
  for(let t=1;t<=80;t++){
    if(t%8===5){const k=begin(b);assert.ok(k);receipt(b,k,300,200);}
    step(b,t,{stock});
    assert.ok(!b.dead&&cap(b)<=12&&b.E<=cap(b));
  }
  assert.equal(stock.units,0);
  for(let t=81;t<=92&&!b.dead;t++)step(b,t,{stock});
  assert.ok(b.dead);
  const a=newBody(),c=newBody(),one={units:1};
  step(a,1,{stock:one});step(c,1,{stock:one});
  assert.deepEqual([a.hunger,c.hunger,one.units],[0,1,0]);
});
test("life | falling capacity inflates ratio, reopening does not refund overflow",()=>{
  const b=newBody(),stock={units:5};
  assert.equal(b.E/cap(b),0.5);
  step(b,1,{stock,injury:1,cold:4});
  assert.equal(b.E/cap(b),1);assert.equal(b.recovered,0);
  step(b,2,{stock,cold:6});assert.equal(b.spill,3);
  step(b,3,{stock});assert.equal(b.E,3);assert.equal(cap(b),8);
  assert.equal(b.long,11);
});
test("life | wake while pending, late debit once, other body never waits",()=>{
  const a=newBody(),b=newBody(),stock={units:8},k=begin(a);
  assert.equal(begin(a),false);
  for(let t=1;t<=3;t++){
    step(a,t,{interrupt:t===1,work:1});step(b,t,{stock,work:1});
  }
  assert.equal(a.recovered,1);assert.equal(a.until,1);
  assert.equal(begin(a),false);assert.equal(a.t,b.t);assert.equal(b.E,3);
  const past=JSON.stringify(a);
  assert.equal(receipt(a,k+1,2,1),false);assert.equal(JSON.stringify(a),past);
  assert.ok(receipt(a,k,500,200));assert.equal(a.paid,1);
  assert.equal(a.E,3);assert.equal(a.t,3);
  assert.equal(receipt(a,k,500,200),false);
  const dead=newBody(),id=begin(dead);
  for(let t=1;t<=8&&!dead.dead;t++)step(dead,t,{injury:t===2?12:0});
  assert.ok(receipt(dead,id,500,200));assert.ok(dead.dead);assert.equal(dead.E,0);
});
test("life | all 4096 meal schedules without sleep die by tick 12",()=>{
  for(let mask=0;mask<4096;mask++){
    const b=newBody(),stock={units:12};
    for(let t=1;t<=12&&!b.dead;t++)step(b,t,mask&(1<<(t-1))?{stock}:{});
    assert.ok(b.dead&&b.t<=12);
  }
});
test("life | even free, arbitrarily timed rest cannot defeat starvation",()=>{
  for(let mask=0;mask<4096;mask++){
    const b=newBody();
    for(let t=1;t<=12&&!b.dead;t++){
      // Adversarial upper bound: relax admission, permit any one-tick nap.
      b.until=mask&(1<<(t-1))?t:0;
      step(b,t);
    }
    assert.ok(b.dead&&b.t<=12);
  }
});
test("life | timing counterexample: an escrow refund can bypass earlier clipping",()=>{
  function run(late){
    const b=newBody(),id=begin(b);
    if(!late)receipt(b,id,100,100);
    step(b,1,{cold:6}); // effective capacity 5
    step(b,2);          // capacity reopens
    if(late)receipt(b,id,100,100);
    return b;
  }
  const early=run(false),late=run(true);
  assert.equal(early.paid,late.paid);
  assert.equal(late.E,early.E+1);
  assert.equal(late.spill,early.spill-1);
});
test("life | fixed reservation price eliminates the refund channel for identical actions",()=>{
  function run(delivery){
    const b=newBody();
    // Pay for the chosen budget at admission. Later usage is audit-only.
    const id=begin(b);
    assert.ok(id);b.paid+=b.held;b.held=0;settle(b);
    const states=[],usage=[];
    for(let t=1;t<=4;t++){
      step(b,t,{cold:t===1?6:0});
      if(t===delivery)usage.push({id,p:100,o:100});
      states.push([b.E,b.spill,cap(b),b.paid]);
    }
    return states;
  }
  assert.deepEqual(run(1),run(3));assert.deepEqual(run(1),run(null));
});
