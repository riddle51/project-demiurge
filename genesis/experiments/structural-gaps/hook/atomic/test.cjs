// Offline fixtures only. See README.md. No consent token or second charge.
"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const {fixture,sim} = require("../run.cjs");
const {trial,program} = require("../semantic/bridge.cjs");
const {assess,plan,advance} = require("../preview/witness.cjs");

const proposal = {process:"Secure the fiber as a loop on the end of the stick.",
                  goal:"Make a hook to try picking fruit."};
const artifact = {build:["bind","shaft","tie"],use:["reap","bush"]};
const accept = JSON.stringify({status:"accept",artifact});
const never = () => assert.fail("unexpected compiler call");
const prefix = cfg => trial(proposal,never,{cfg,ticks:2}).world;
const actor = w => w.bodies.get("A");

// A VM wait may succeed after the semantic gate declined. It is not a build.
function receipt(row) {
  if (row.verdict !== "accept") return {ok:false,reason:row.verdict};
  if (!row.settlement.ok) return {ok:false,reason:row.settlement.reason};
  return {ok:true,definition:row.definition};
}

test("semantic and admission failures preserve original instances across one ordinary tick",()=>{
  for (const [reason,raw,description] of [
    ["clarify",'{"status":"clarify"}',{...proposal,process:"Put these together somehow."}],
    ["reject",'{"status":"reject"}',{...proposal,goal:"Gather unlimited fruit remotely."}],
    ["invalid_reply",accept.replace("reap","teleport"),proposal],
    ["unavailable",null,proposal],
    ["unauthorized",accept,proposal]
  ]) {
    const cfg=fixture();
    if(reason==="unavailable") cfg.bodies[0].grants.make=false;
    if(reason==="unauthorized") cfg.revoke={tick:2,actor:"A",grant:"make"};
    const before=prefix(cfg);
    const {world:w,log}=trial(description,raw===null?never:()=>raw,{cfg,ticks:3});
    assert.deepEqual(receipt(log[0]),{ok:false,reason});
    assert.equal(w.tick,before.tick+1);
    assert.deepEqual(w.items,before.items);
    assert.equal(w.events.some(e=>e.kind==="bound"),false);
  }
});

test("unknown conditional outcome permits one build, later contention never refunds it",()=>{
  for(const offset of [0,1]) {
    const cfg=fixture();
    cfg.initialConflictOffset=offset;
    cfg.bushes[0].berries=1;
    const before=prefix(cfg);
    const report=assess(before,plan(before));
    assert.equal(report.status,"unknown");
    assert.deepEqual(before,report.snapshot);
    // No claim of guaranteed fruit. Submit the same finite method even without proof.
    const {world:w,log}=trial(proposal,()=>accept,{cfg,ticks:3});
    assert.equal(receipt(log[0]).ok,true);
    assert.ok(receipt(log[0]).definition);
    assert.equal(w.tick,before.tick+1);
    assert.equal(w.items.get("twig").hook.uses,0);
    const local=w.refs.get("A").toLocal;
    advance(w,{op:"invoke",carrier:local.get("item:twig"),method:"reap",
               args:[local.get("bush:bramble")]},true);
    assert.equal(w.tick,4);
    assert.equal(w.items.get("wberry-0001").loc.id,offset?"B":"A");
    if(offset) assert.equal(actor(w).lastResult.reason,"depleted");
    assert.deepEqual(w.items.get("cord").loc,{kind:"bound",id:"twig"});
    assert.equal(w.items.get("twig").hook.uses,1-offset);
    assert.deepEqual(sim.replay(cfg,w.journal),w);
  }
});

test("fresh second action with stale inputs takes a slice but cannot bind twice",()=>{
  const first=program(proposal).split("if not made.ok:")[0];
  let calls=0;
  const {world:w,log}=trial(proposal,()=>{calls++;return accept;},
    {text:first+"again = "+first.split("made = ")[1]+"return again",ticks:4});
  assert.equal(calls,1);
  assert.deepEqual(receipt(log[1]),{ok:false,reason:"declaration"});
  assert.equal(w.events.filter(e=>e.kind==="bound").length,1);
  assert.equal(w.tick,4);
});

test("zero evidence still allows submission, never bypasses a late revocation",()=>{
  for (const revoke of [false,true]) {
    const cfg=fixture();
    if(revoke) cfg.revoke={tick:2,actor:"A",grant:"make"};
    const before=prefix(cfg);
    const report=assess(before,plan(before),{limit:0});
    assert.equal(report.status,"unknown");
    assert.deepEqual(report.evidence,[]);
    const {world:w,log}=trial(proposal,()=>accept,{cfg,ticks:3});
    assert.equal(log[0].verdict,"accept");
    assert.equal(w.tick,before.tick+1);
    assert.equal(receipt(log[0]).ok,!revoke);
    if(revoke) assert.deepEqual(w.items,before.items);
    else assert.equal(w.items.get("twig").hook.fiber,"cord");
  }
});
