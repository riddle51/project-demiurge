// Original public consistency checks. No private files, model or simulation.
"use strict";
const assert=require("node:assert/strict");
const r=require("./replay.json");
const s=r.status, w=s.world;
assert.equal(r.version,1);
assert.equal(r.source,"coordinator-redacted-status");
assert.equal(s.origin,"model");
assert(s.complete && s.locked);
assert.deepEqual(r.actorOrder,["A","B","C"]);
assert.deepEqual([s.slots.length,s.legal,s.reserved,s.recorded_attempts,s.legal_per_reserved],[18,18,18,18,1]);
assert.deepEqual([w.start.tick,w.rounds.length,w.end.tick,r.timeline.length],[0,6,13,7]);
assert.deepEqual(r.timeline[6],{from:6,to:13,phase:"passive",slots:[],roundIndex:null});
const units=x=>Math.round(Number(x)*1e8);
let cost=0,successful=0,prev=w.start;
const taken=new Map(), meals=[[],[],[]], losses=[[],[],[]];
for(const [t,{settlements,world}] of w.rounds.entries()){
  assert.deepEqual(r.timeline[t],{from:t,to:t+1,phase:"model",slots:[1,2,3].map(n=>3*t+n),roundIndex:t});
  assert.equal(world.tick,t+1);
  assert.equal(settlements.length,3);
  const bushes=structuredClone(prev.bushes);
  for(const [i,a] of settlements.entries()){
    const n=3*t+i, slot=s.slots[n], id=r.actorOrder[i];
    assert.deepEqual([slot.slot,slot.actor,slot.tick,slot.previous,slot.action,a.actor],
                     [n+1,id,t,t?n-2:null,a.action,id]);
    for(const k of ["reserved","attempt","response","gates","envelope","legal"]) assert.equal(slot[k],true);
    assert.deepEqual([slot.http,slot.finish,slot.model],[200,"tool_calls","qwen3.7-flash"]);
    const {P,H,O,R,T}=slot;
    assert(P+O===T && H<=P && P<=32000 && R<=256 && R<=O && O<=2048);
    assert.equal(units(slot.CNY),(P-H)*20+H*4+O*80);
    cost+=units(slot.CNY);
    successful+=Number(a.ok);
    const before=prev.bodies[i], after=world.bodies[i];
    const delta=a.action==="move"?{east:[1,0],north:[0,-1],south:[0,1],west:[-1,0]}[a.target]:[0,0];
    assert.deepEqual([after.id,after.x,after.z,after.alive],[id,before.x+delta[0],before.z+delta[1],true]);
    if(!a.ok){
      assert.equal(a.reason,"depleted");
      assert(settlements.some(b=>b.event==="harvested" && b.sourceBush===a.target));
      losses[i].push(t);
    }else if(a.action==="take"){
      assert.equal(a.event,"harvested");
      assert.equal(a.target,a.sourceBush);
      assert(!taken.has(a.item));
      taken.set(a.item,{id,t});
      assert.equal(bushes.find(b=>b.id===a.target).berries--,1);
    }else if(a.action==="eat"){
      const h=taken.get(a.item);
      assert(a.event==="ate" && a.target===a.item && h.id===id && h.t<t);
      meals[i].push({item:a.item,acquired:h.t,ate:t});
      taken.delete(a.item);
    }else assert(["move","wait"].includes(a.action));
  }
  assert.deepEqual(world.bushes,bushes);
  prev=world;
}
assert.equal(taken.size,0);
assert.deepEqual(w.end.bushes,prev.bushes);
for(const [i,id] of r.actorOrder.entries()){
  const first=losses[i][0], recovery=meals[i].find(m=>m.acquired>first);
  assert.deepEqual(w.actors[i],{id,collisions:losses[i],meals:meals[i],alive:w.end.bodies[i].alive,
    next:w.rounds[first+1]?.settlements[i]??null,recoveryLag:recovery?recovery.ate-first:null});
}
assert.deepEqual(w.summary,{settled:18,successful,eligible:losses.filter(x=>x[0]<=3).length,
  recovered:w.actors.filter(a=>a.recoveryLag!==null).length,censored:[],
  eaters:meals.filter(m=>m.length).length,survivors:w.end.bodies.filter(b=>b.alive).length});
const totals=["P","H","O","R","T"].map(k=>s.slots.reduce((n,v)=>n+v[k],0));
assert.deepEqual(totals,[38139,22144,2866,2392,41005]);
assert.equal(cost,units(s.observed_CNY));
assert.equal(cost+units(s.prior_CNY.known),units(s.known_CNY));
assert.equal(s.unresolved_slot_caps_CNY,"0");
console.log({totals,costCNY:cost/1e8,summary:w.summary});
