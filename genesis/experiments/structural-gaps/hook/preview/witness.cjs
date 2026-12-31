// Original offline admission witness. See README.md. Uses the existing isolated
// repair extension, including its real LOGOS pickup prefix and settlement code.
"use strict";
const assert=require("node:assert/strict");
const {isDeepStrictEqual}=require("node:util");
const {sim,fixture,run}=require("../run.cjs");

// One public scenario. No rival plans, hidden state or model-defined predicates.
function start({denied=false,cut=null,water=false}={}) {
  const cfg=fixture();
  cfg.bushes[0].berries=1;
  if(denied) cfg.bodies[0].grants.make=false;
  if(cut) cfg.revoke={tick:2,actor:"A",grant:cut};
  if(water) cfg.map[2]="...w..";
  return run({cfg,ticks:2});
}
const wait=()=>({op:"wait"});
const A=w=>w.bodies.get("A");
const ref=(w,actor,type,id)=>w.refs.get(actor).toLocal.get(type+":"+id);
const rod=w=>ref(w,"A","item","twig");
const tie=w=>ref(w,"A","item","cord");
const berry=(w,id)=>ref(w,id,"bush","bramble");
function advance(w,a,rival=false) {
  sim.stepTick(w,{A:()=>a,B:()=>rival?{op:"harvest",bushRef:berry(w,"B")}:wait(),C:wait});
  sim.verifyInvariants(w);
}

// Fixed outside the implementation, before preview. Require the subject's own
// newly harvested, still held object from this source by the deadline.
function observed(before,after) {
  const events=after.events.slice(before.events.length);
  const e=events.find(x=>x.kind==="harvested" && x.actor==="A" && x.bush==="bramble");
  const it=e && after.items.get(e.item);
  return {
    weak:events.some(x=>x.kind==="harvested"),
    met:!!it && !before.items.has(it.id) && it.type==="berry" &&
      it.loc.kind==="body" && it.loc.id==="A" && A(after).alive &&
      after.tick===before.tick+2 && A(after).x===A(before).x && A(after).z===A(before).z &&
      !events.some(x=>x.kind==="moved" && x.actor==="A") &&
      A(after).energyLedger.spent-A(before).energyLedger.spent<=2
  };
}

function legal(w,p) {
  const held=(id,type)=>sim.inventoryOf(w,"A").some(it=>it.id===id && it.type===type && !it.hook);
  return A(w).alive && ["make","use","harvest"].every(g=>A(w).grants[g]===true) &&
    held("twig","stick") && held("cord","fiber") &&
    p.shaft===rod(w) && p.fiber===tie(w) && p.shaft!==p.fiber &&
    berry(w,"A") && w.bushes.get("bramble").berries>0 &&
    A(w).E>=2*w.sliceCost && w.sliceCost===1;
}
function plan(w) {return {shaft:rod(w),fiber:tie(w),method:"reap"};}

// Two bounded intents only. The simulator, not this harness, decides all effects.
function attempt(w,p,rival) {
  advance(w,{op:"invoke",carrier:p.shaft,method:"bind",args:[p.fiber]},rival);
  const obs=sim.observe(w,"A");
  const fruit=obs.bushes.find(b=>b.ref===berry(w,"A"));
  const canTry=A(w).lastResult.ok && fruit?.berries>0 && A(w).grants.use && A(w).grants.harvest;
  const request=p.method==="reap" ?
    {op:"invoke",carrier:p.shaft,method:"reap",args:[berry(w,"A")]} :
    {op:"harvest",bushRef:berry(w,"A")};
  advance(w,canTry?request:wait());
}

const sealed = new WeakMap();
function assess(w,p,{process="specified",scope="unsettled",limit=4}={}) {
  const snapshot=structuredClone(w);
  const proposal=structuredClone(p);
  const evidence=[];
  const finish=status=>{
    const report={status,evidence,snapshot};
    sealed.set(report,{snapshot:structuredClone(snapshot),proposal,status,scope});
    return report;
  };
  if(!legal(w,p) || !["reap","bare"].includes(p.method)) return finish("illegal");
  // A human-supplied flag, not inferred from prose. No missing process is invented.
  if(process!=="specified") return finish("clarify");
  if(limit<2) return finish("unknown");
  for(const rival of [false,true]) {
    if(evidence.length*2+2>limit) return finish("unknown");
    const fork=structuredClone(w);
    // Scheduled revocation is a host test intervention, never a prediction.
    // Check actual grants at the cut. Model only the named constant-grant branches.
    delete fork.config.revoke;
    attempt(fork,p,rival);
    evidence.push(observed(w,fork));
    if(!evidence[0].met) return finish("counterexample");
    if(scope==="idle-only") return finish("covered");
  }
  return finish(evidence[1].met?"covered":"unknown");
}

// The caller cannot supply a predicate. Consent in this fixture is a host-side
// test input for this exact assessment, not a LOGOS capability or production law.
function decide(w,report,{choice,consent,rival=false}) {
  if(!sealed.has(report)) return "stale";
  const {snapshot,proposal,status,scope}=sealed.get(report);
  sealed.delete(report);
  if(!isDeepStrictEqual(snapshot,w)) return "stale";
  const trial=status==="unknown" && choice==="trial" && consent?.report===report &&
    consent.actor==="A" && consent.maxParts===2 && consent.maxSpend===2 &&
    consent.maxTicks===2 && consent.once===true;
  const go=(status==="covered" || trial) && legal(w,proposal) &&
    !(scope==="idle-only" && rival);
  if(go) attempt(w,proposal,rival);
  else {advance(w,wait(),rival);advance(w,wait());}
  assert.deepEqual(sim.replay(w.config,w.journal),w);
  return go?"attempt":"hold";
}
const consent=report=>({report,actor:"A",maxParts:2,maxSpend:2,maxTicks:2,once:true});
module.exports={start,plan,assess,decide,consent,observed,advance};
if(require.main===module) {
  for(const rival of [false,true]) for(const choice of ["hold","trial"]) {
    const w=start(), r=assess(w,plan(w));
    const action=decide(w,r,{choice,consent:choice==="trial"?consent(r):null,rival});
    const obs=observed(r.snapshot,w);
    console.log({choice,rival,action,status:r.status,weak:obs.weak,met:obs.met,
      committedParts:w.items.get("twig").hook?2:0,
      spend:A(w).energyLedger.spent-A(r.snapshot).energyLedger.spent});
  }
}
