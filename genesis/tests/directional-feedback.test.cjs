// Offline comparison only, pinned to 8dbd4e3. See reports/genesis-directional-actions.md.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const W = require("../creature-world.cjs");
const L = require("../creature-logos.cjs");
const {create} = require("../play/session.cjs");

// Failure-only sketch for these two probes. Facts describe the submitted
// snapshot, never a guess about which settlement check failed.
function feedback(obs, intent, result) {
  assert.equal(result.ok,false);
  if (["unauthorized","no_energy"].includes(result.reason)) return {reason:result.reason};
  const facts = [];
  if (obs.self.load >= obs.self.capacity) facts.push("bag_full");
  const east = o=>o.dx===1 && o.dz===0;
  if (intent.op==="pickup" && intent.dir==="east" && obs.tiles.some(east)) {
    const n = obs.items.filter(i=>east(i) && !i.contained).length;
    if (!n) facts.push("no_ground_item");
    if (n>1) facts.push("multiple_ground_items");
  }
  if (intent.method==="reap" && obs.bushes.some(b=>b.ref===intent.args[0] && b.berries===0)) {
    facts.push("empty_bush");
  }
  return {reason:"unavailable",facts};
}

test("east pickup: visible facts, hidden equivalence, own blockers",()=>{
  function attempt(visibility,n,full,actor={}) {
    const s = W.createWorld({map:[".."],visibility,contact:1,manufacturing:true,
      cellCapacityStudy:{version:"slots-v3",directionalTake:true,piles:[{x:1,z:0}]},
      bodies:[{id:"A",x:0,z:0,...actor}],
      items:Array.from({length:n+(full?4:0)},(_,i)=>({id:"i"+i,type:"fiber",
        ...(i<n?{x:1,z:0}:{holder:"A"})}))});
    const intent = {op:"pickup",dir:"east"};
    let obs;
    W.stepTick(s,{A:o=>{obs=o; return intent;}});
    const result = s.bodies.get("A").lastResult;
    return {actual:result.reason,proposal:feedback(obs,intent,result)};
  }
  for (const [n,full,fact] of [[0,false,"no_ground_item"],[2,false,"multiple_ground_items"],[1,true,"bag_full"]]) {
    assert.deepEqual(attempt(1,n,full),{actual:"unavailable",proposal:{reason:"unavailable",facts:[fact]}});
  }
  for (const n of [0,1,2]) {
    assert.deepEqual(attempt(0,n,true).proposal,{reason:"unavailable",facts:["bag_full"]});
    for (const [actor,reason] of [[{E:0},"no_energy"],[{grants:{pickup:false}},"unauthorized"]]) {
      assert.deepEqual(attempt(1,n,true,actor).proposal,{reason});
    }
  }
  assert.deepEqual(attempt(0,0,false),attempt(0,2,false));
});

test("known hook target outside sight: equal observations, unequal real receipts at tick 7",()=>{
  const g = create("placement");
  g.step("A","bind"); g.step("A"); g.step("A");
  const {config,journal} = structuredClone(g.record());
  config.cellCapacityStudy.directionalTake = true;
  config.bodies = [{...config.bodies[0],visibility:1},{id:"B",x:3,z:0}];
  for (const e of journal) {
    delete e.intents.C;
    e.intents.B = {op:"wait"};
  }
  function probe(take,visibility=1) {
    config.bodies[0].visibility = visibility;
    const s = W.replay(config,journal);
    W.stepTick(s,{A:()=>({op:"move",dir:"north"})});
    let intent,obs;
    W.stepTick(s,{A:o=>{
      intent = {op:"invoke",method:"reap",carrier:o.inventory.find(i=>i.type==="harvest_hook").ref,
        args:[o.bushes.find(b=>b.dx===0 && b.dz===-1).ref]};
      return {op:"move",dir:"south"};
    }});
    W.stepTick(s,{B:()=>take?{op:"harvest",dir:"east"}:{op:"wait"}});
    W.stepTick(s,{A:o=>{obs=o; return intent;}});
    assert.equal(s.tick,7);
    if (visibility===1) assert.deepEqual(obs.bushes,[]);
    assert.deepEqual(W.replay(config,s.journal),s);
    const result = s.bodies.get("A").lastResult;
    return {obs,intent,receipt:L.normalizeReceipt(result,s.tick),proposal:feedback(obs,intent,result)};
  }
  const wait = probe(false), take = probe(true);
  assert.deepEqual(wait.obs,take.obs);
  assert.deepEqual(wait.intent,take.intent);
  assert.deepEqual([wait.receipt.reason,take.receipt.reason],["capacity","depleted"]);
  assert.deepEqual(wait.proposal,take.proposal);
  assert.deepEqual(probe(true,2).proposal.facts,["bag_full","empty_bush"]);
  assert.deepEqual(probe(false,2).proposal.facts,["bag_full"]);
  assert.deepEqual(wait.proposal,{reason:"unavailable",facts:["bag_full"]});
});
