// Offline consistency check of the public export only. No operator files.
"use strict";
const assert = require("node:assert/strict");
const replay = require("./replay.json");
const {status:s, timeline, actorOrder} = replay;
const {world:w, slots} = s;
assert.equal(replay.version,1);
assert.deepEqual(actorOrder,["A","B","C"]);
assert.equal(s.origin,"model");
assert(s.locked && s.complete && !w.joint);
assert.deepEqual([s.legal,s.recorded_attempts,s.reserved,s.legal_per_reserved],[6,6,6,1]);
assert.equal(slots.length,6);
assert.deepEqual(timeline,[
  {from:0,to:1,phase:"model",slots:[1,2,3],roundIndex:0},
  {from:1,to:2,phase:"model",slots:[4,5,6],roundIndex:1},
  {from:2,to:13,phase:"passive",slots:[],roundIndex:null}
]);
const frames=[w.start,...w.rounds.map(r=>r.world),w.end];
assert.deepEqual(frames.map(f=>f.tick),[0,1,2,13]);
for(const f of frames) assert.deepEqual(f.bodies.map(b=>b.id),actorOrder);
const units=x=>Math.round(Number(x)*1e8);
let cost=0;
slots.forEach((q,i)=>{
  const j=i%3, t=Math.floor(i/3);
  assert.deepEqual([q.slot,q.actor,q.tick,q.previous],[i+1,actorOrder[j],t,t?j+1:null]);
  assert(q.reserved && q.attempt && q.response && q.gates && q.envelope && q.legal);
  assert.deepEqual([q.http,q.model,q.finish],[200,"qwen3.7-flash","tool_calls"]);
  const event=w.rounds[t].settlements[j];
  assert.deepEqual([event.actor,event.action],[q.actor,q.action]);
  assert(q.P+q.O===q.T && q.P<=32000 && q.H<=q.P && q.R<=q.O && q.R<=256 && q.O<=2048);
  const bill=(q.P-q.H)*20+q.H*4+q.O*80;
  assert.equal(units(q.CNY),bill);
  assert(bill<=803840);
  cost+=bill;
});
assert.equal(cost,units(s.observed_CNY));
assert.equal(cost+units(s.prior_CNY.known),units(s.known_CNY));
assert.equal(units(s.unresolved_slot_caps_CNY),0);
const [first,second]=w.rounds.map(r=>r.settlements);
assert.deepEqual(first.map(e=>[e.target,e.ok,e.reason]),[
  ["plant0",true,undefined],["plant0",false,"depleted"],["plant0",false,"depleted"]]);
assert.equal(first[0].event,"harvested");
assert(second.every(e=>e.ok));
assert.deepEqual(second.map(e=>[e.action,e.target]),[
  ["eat",first[0].item],["move","east"],["take","plant1"]]);
assert.equal(second[0].event,"ate");
assert.equal(second[0].item,first[0].item);
assert.equal(second[2].event,"harvested");
assert.notEqual(second[2].item,first[0].item);
assert.deepEqual(w.scores.map(e=>e.goal),[true,false,false]);
assert.deepEqual(w.end.bodies.map(b=>b.alive),w.scores.map(e=>e.alive));
assert.deepEqual([w.harvesters,w.matched,w.conversion],[1,1,1]);
const totals=["P","H","O","R","T"].map(k=>slots.reduce((a,q)=>a+q[k],0));
assert.deepEqual(totals,[7141,1792,1341,1163,8482]);
console.log({totals,costCNY:cost/1e8,frames:frames.map(f=>f.tick)});
