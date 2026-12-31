"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {create,category}=require("./session.cjs");
const W=require("../creature-world.cjs");
const sample=require("./evidence/play.json");

test("browser actions and native replay agree, including busy ticks and depleted bush",()=>{
  const game=create();
  for(const {id,key,tick} of sample.controls){
    assert.equal(game.view(id).tick,tick);
    game.step(id,key);
  }
  assert.deepEqual(game.record(),sample);
  const replay=W.replay(sample.config,sample.journal);
  W.verifyInvariants(replay);
  assert.equal(W.fingerprint(replay),sample.fingerprint);
  assert.deepEqual(replay.events,sample.events);
  assert.equal(replay.stats.craftsCompleted,1);
  assert.equal(replay.bodies.get("A").lastResult.reason,"depleted");
  assert.deepEqual(sample.journal[7].intents.A,{op:"__busy__"});
});

test("local projection, rejecting stale choices and busy requests without advancing",()=>{
  const g=create();
  const local=g.view("A");
  assert.equal(local.obs.others.length,0);
  assert.equal(local.obs.tiles.length,13);
  assert.equal(local.hungry,false);
  assert.equal(local.bodies,undefined);
  assert.equal(local.obs.self.S,undefined);
  assert.equal(g.view(null).bodies[0].S,80);
  assert.throws(()=>g.step("A","pick/stick-B"));
  assert.equal(g.view("A").tick,0);
  g.step("A","pick/it-1");
  assert.throws(()=>g.step("A","pick/it-1"));
  g.step("A","pick/it-2");
  g.step("A","bind");
  assert.throws(()=>g.step("A","north"));
  assert.equal(g.view("A").tick,3);
  g.step("B","wait");
  g.step("A");
  assert.equal(g.view("A").obs.inventory[0].type,"harvest_hook");
});

test("inspection does not affect reference allocation, contention or journal",()=>{
  const g=create(), control=create();
  for(let i=0;i<24;i++){
    for(const id of ["A","B","C",null]) g.view(id);
    g.step();
    control.step();
  }
  assert.deepEqual(g.record(),control.record());
  assert.equal(g.view(null).bodies.filter(b=>b.alive).length,3);
  assert.ok(g.record().events.some(e=>e.reason==="depleted"));
});

test("classify held and ground types consistently, including unknowns",()=>{
  assert.deepEqual([{type:"berry"},{type:"stick"},{type:"fiber"},{tool:{}},{methods:["reap"]},{type:"unmapped"}]
    .map(category),["食物","材料","材料","工具","工具","未知"]);
});
