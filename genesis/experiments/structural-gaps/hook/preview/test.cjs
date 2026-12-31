// Offline synthetic fixture controls. No real Creature inference or automatic retry.
"use strict";
const assert=require("node:assert/strict");
const test=require("node:test");
const {start,plan,assess,decide,consent,observed,advance}=require("./witness.cjs");
const spent=w=>w.bodies.get("A").energyLedger.spent;
const trial=r=>({choice:"trial",consent:consent(r)});

test("illegal or unspecified never starts a probe or spends even with consent",()=>{
  for(const mode of ["denied","duplicate","ambiguous"]){
    const w=start({denied:mode==="denied"}),p=plan(w);
    if(mode==="duplicate") p.fiber=p.shaft;
    const r=assess(w,p,{process:mode==="ambiguous"?"incomplete":"specified"});
    assert.equal(r.status,mode==="ambiguous"?"clarify":"illegal");
    assert.deepEqual(r.evidence,[]);
    assert.equal(decide(w,r,trial(r)),"hold");
    assert.equal(spent(w),spent(r.snapshot));
    assert.equal(w.items.get("cord").loc.kind,"body");
  }
});

test("conditional success, inaccessible terrain and wrong use are different",()=>{
  for(const mode of ["idle","water","wrong"]){
    const w=start({water:mode==="water"}),p=plan(w);
    if(mode==="wrong") p.method="bare";
    const r=assess(w,p,{scope:"idle-only"});
    assert.deepEqual(w,r.snapshot);
    assert.equal(r.status,mode==="idle"?"covered":"counterexample");
    assert.equal(r.evidence.length,1);
    decide(w,r,trial(r));
    assert.equal(observed(r.snapshot,w).met,mode==="idle");
    assert.equal(!!w.items.get("twig").hook,mode==="idle");
  }
});

test("same pre-state, diverging rival choices, guarded vs trial branches",()=>{
  for(const choice of ["hold","trial"]) for(const rival of [false,true]){
    const w=start(),r=assess(w,plan(w));
    assert.deepEqual(w,r.snapshot);
    assert.equal(r.status,"unknown");
    assert.deepEqual(r.evidence,[{weak:true,met:true},{weak:true,met:false}]);
    const go=choice==="trial";
    assert.equal(decide(w,r,{choice,rival,consent:go?consent(r):null}),go?"attempt":"hold");
    assert.equal(observed(r.snapshot,w).met,go&&!rival);
    assert.equal(spent(w)-spent(r.snapshot),go?(rival?1:2):0);
    assert.equal(w.tick,4);
    assert.equal(w.items.get("cord").loc.kind,go?"bound":"body");
    if(rival) assert.deepEqual(w.items.get("wberry-0001").loc,{kind:"body",id:"B"});
    assert.equal(decide(w,r,trial(r)),"stale");
  }
});

test("incomplete coverage never implies success and invalid consent cannot bind",()=>{
  for(const change of [{actor:"B"},{maxSpend:1},{maxParts:1},{maxTicks:1},{once:false},{report:{}}]){
    const w=start(),r=assess(w,plan(w),{limit:2});
    assert.equal(r.status,"unknown");
    assert.deepEqual(r.evidence,[{weak:true,met:true}]);
    assert.equal(decide(w,r,{choice:"trial",consent:{...consent(r),...change}}),"hold");
    assert.equal(spent(w),spent(r.snapshot));
  }
});

test("an intervening tick invalidates the preview; later revocation remains authoritative",()=>{
  const w=start(), r=assess(w,plan(w));
  advance(w,{op:"wait"},true);
  const before=structuredClone(w);
  assert.equal(decide(w,r,trial(r)),"stale");
  assert.deepEqual(w,before);
  const x=start({cut:"make"}), s=assess(x,plan(x),{scope:"idle-only"});
  assert.equal(s.status,"covered");
  decide(x,s,{choice:"hold"});
  assert(x.events.some(e=>e.reason==="unauthorized"&&e.actor==="A"));
  assert.equal(x.items.get("twig").hook,undefined);
  assert.equal(spent(x),spent(s.snapshot));
});
