"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {create,category}=require("./session.cjs");
const W=require("../creature-world.cjs");
const sample=require("./evidence/play.json");

test("browser actions and native replay agree, including busy ticks and depleted bush",()=>{
  const game=create("legacy");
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

for(const [mode,file] of [["cross","play"],["crowd","crowd"]]){
  test(mode+" browser record matches native projection at every tick",()=>{
    const expected=require("./evidence-v3/"+file+".json");
    const g=create(mode),{config}=expected;
    assert.equal(config.hungerProjection,true);
    assert.equal(config.cellCapacityStudy.version,"slots-v3");
    for(let n=0;n<=expected.controls.length;n++){
      const state=W.replay(config,expected.journal.slice(0,n));
      W.verifyInvariants(state);
      const global=g.view(null);
      for(const body of global.bodies){
        const actual=state.bodies.get(body.id);
        for(const field of ["alive","E","S","C","capacity","x","z"])
          assert.equal(body[field],actual[field]);
        if(!body.alive) continue;
        const local=g.view(body.id);
        assert.deepEqual(local.obs,W.observe(state,body.id));
        assert.equal("S" in local.obs.self,false);
        assert.equal(local.hungry,local.obs.self.hungry===true);
      }
      for(const obj of global.items) assert.deepEqual(obj.loc,state.items.get(obj.id).loc);
      const control=expected.controls[n];
      if(control) g.step(control.id,control.key);
    }
    assert.deepEqual(g.record(),expected);
  });
}

test("corpse contact, full bag and independent stack identities",()=>{
  const g=create("crowd");
  g.step("A","east");
  const far=g.view("A").obs;
  assert.ok(far.others.some(o=>o.corpse));
  assert.equal(far.items.some(i=>i.contained),false);
  g.step("A","west");
  for(let left=4;left>0;left--){
    const contents=g.view("A").obs.items.filter(i=>i.contained);
    assert.equal(contents.length,left);
    g.step("A","pick/"+contents[0].ref);
  }
  const full=g.view("A").obs;
  assert.equal(full.self.load,4);
  assert.equal(full.inventory.find(i=>i.type==="fiber").qty,3);
  g.step("A","pick/"+full.items.find(i=>i.qty===2).ref);
  assert.equal(g.view("A").obs.self.lastResult.reason,"capacity");
  assert.equal(g.view("A").obs.self.load,4);
  assert.equal(g.view(null).items.filter(i=>i.contained).length,0);
  assert.equal(g.record().events.filter(e=>e.kind==="displaced").length,2);
});
