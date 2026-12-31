// Original controls through the same LOGOS driver. See README.md.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {run,fixture,sim,source} = require("./run.cjs");
const before = source.split("made =")[0];
const built = source.split("first =")[0];
const find = source.split("self.take(")[0];
const bush = 'self.take(find(self.sense().nearby, "bush"))';
const actor = (text,extra={}) => run({programs:[text,"pass","pass"],...extra});
const last = (w,id="A") => w.bodies.get(id).lastResult;

test("same bush and same tick, only a bound stick extends reach",()=>{
  const w = run({check(w,t){
    const rod = w.items.get("twig"), fiber = w.items.get("cord");
    if(t<2) assert.equal(rod.hook,undefined);
    else {
      assert.deepEqual(fiber.loc,{kind:"bound",id:"twig"});
      assert.equal(rod.hook.fiber,"cord");
      assert.equal(rod.hook.uses,Number(t>=3)+Number(t>=5));
    }
  }});
  assert.equal(w.stats.berriesConsumed,2);
  assert.equal(w.bodies.get("A").energyLedger.spent,7);
  assert.equal(w.bodies.get("A").energyLedger.intake,40);
  assert.equal(w.journal[3].intents.A.carrier,w.journal[2].intents.A.carrier);
  assert.equal(w.journal[5].intents.A.carrier,w.journal[2].intents.A.carrier);
  const direct = actor(built+"self.take(bush)",{ticks:4});
  assert.equal(last(direct).reason,"inaccessible");
  assert.equal(direct.stats.berriesHarvested,0);
  assert.equal(direct.bodies.get("A").energyLedger.spent,4);
  const raw = actor(before+'self.wait()\n'+bush,{ticks:4});
  assert.equal(last(raw).reason,"inaccessible");
  assert.equal(raw.items.get("twig").hook,undefined);
});

test("wrong role, duplicate declaration and stale refs cannot manufacture twice",()=>{
  for(const arg of ["stick", '"it-999"', '"cord"']) {
    const w=actor(before+"stick.bind("+arg+")",{ticks:3});
    assert.equal(last(w).reason,"unavailable");
    assert.equal(w.items.get("twig").hook,undefined);
    assert.equal(sim.inventoryOf(w,"A").length,2);
  }
  const w=actor(built+"stick.bind(cord)",{ticks:4});
  assert.equal(last(w).reason,"unavailable");
  assert.equal(w.events.filter(e=>e.kind==="bound").length,1);
  assert.equal(sim.inventoryOf(w,"A").length,1);
  const broken=structuredClone(w);
  broken.items.get("cord").loc={kind:"body",id:"A"};
  assert.throws(()=>sim.verifyInvariants(broken),/Invalid hook/);
});

test("revocation after submission blocks make, tool use or underlying harvest without charging",()=>{
  for(const [grant,tick] of [["make",2],["use",5],["harvest",5]]) {
    const cfg=fixture();
    cfg.revoke={tick,actor:"A",grant};
    const w=run({cfg,ticks:tick+1});
    assert.equal(w.journal[tick].intents.A.method,tick===2?"bind":"reap");
    assert.equal(last(w).reason,"unauthorized");
    assert.equal(w.bodies.get("A").energyLedger.spent,tick);
    assert.equal(w.items.get("twig").hook?.uses,tick===2?undefined:1);
    assert.equal(w.bushes.get("bramble").berries,tick===2?2:1);
  }
});

test("the existing pickup rotation awards the only stick once",()=>{
  const c=find+'self.take(find(self.sense().nearby, "stick"))';
  for(const offset of [0,1]) {
    const cfg=fixture();
    cfg.initialConflictOffset=offset;
    const w=run({cfg,programs:[source,"pass",c],ticks:1});
    assert.equal(w.items.get("twig").loc.id,offset?"C":"A");
    assert.equal(last(w,offset?"A":"C").reason,"unavailable");
    assert.equal(w.stats.pickupConflicts,1);
    assert.equal(w.items.size,2);
  }
});

test("bare hand and tool contend for one berry; neither gains priority",()=>{
  const b=find+"self.wait()\n".repeat(3)+bush;
  for(const offset of [0,1]) {
    const cfg=fixture();
    cfg.bushes[0].berries=1;
    cfg.initialConflictOffset=offset;
    const w=run({cfg,programs:[source,b,"pass"],ticks:4});
    assert.equal(w.items.get("wberry-0001").loc.id,offset?"B":"A");
    assert.equal(last(w,offset?"A":"B").reason,"depleted");
    assert.equal(w.stats.berriesHarvested,1);
    assert.equal(w.items.get("twig").hook.uses,1-offset);
    assert.equal(w.bushes.get("bramble").berries,0);
  }
});

test("no extension through water, occupied cells, diagonals or beyond two",()=>{
  for(const alter of [
    c=>c.map[2]="...w..",
    c=>Object.assign(c.bodies[2],{x:3,z:2}),
    c=>Object.assign(c.bushes[0],{x:3,z:1}),
    c=>c.bushes[0].x=5
  ]) {
    const cfg=fixture();
    alter(cfg);
    const w=run({cfg,ticks:4});
    assert.equal(last(w).reason,"inaccessible");
    assert.equal(w.items.get("twig").hook.uses,0);
  }
});

test("death drops the assembled stick, never a second free fiber",()=>{
  const w=actor(built+"hook.reap(bush)",{ticks:12});
  assert.equal(w.bodies.get("A").alive,false);
  assert.equal(w.items.get("twig").loc.kind,"ground");
  assert.equal(w.items.get("twig").hook.uses,1);
  assert.deepEqual(w.items.get("cord").loc,{kind:"bound",id:"twig"});
});

test("advertising a forged method on a raw stick cannot extend reach",()=>{
  const w=actor(before+'fake = {"ref": stick.ref, "methods": ["reap"]}\n'+
    'fake.reap(find(self.sense().nearby, "bush"))',{ticks:3});
  assert.equal(last(w).reason,"unavailable");
  assert.equal(w.stats.berriesHarvested,0);
  assert.equal(w.items.get("twig").hook,undefined);
});

test("bound fiber cannot be spent on a second physical stick",()=>{
  const cfg=fixture();
  cfg.items.push({id:"spare",type:"stick",x:1,z:2});
  const w=actor(built+'self.take(find(self.sense().nearby, "stick"))\n'+
    'for part in self.sense().self.items:\n    if part.ref != stick.ref:\n        part.bind(cord)',
    {cfg,ticks:5});
  assert.equal(w.journal[4].intents.A.method,"bind");
  assert.notEqual(w.journal[4].intents.A.carrier,w.journal[2].intents.A.carrier);
  assert.equal(last(w).reason,"unavailable");
  assert.equal(w.items.get("spare").hook,undefined);
  assert.equal(w.items.get("twig").hook.fiber,"cord");
});

test("moving closer is cheaper in this fixture; no survival advantage inferred",()=>{
  const w=actor(find+'self.move("east")\n'+
    (bush+'\nself.eat(find(self.sense().self.items, "berry"))\n').repeat(2));
  assert.equal(w.stats.berriesConsumed,2);
  assert.equal(w.bodies.get("A").energyLedger.spent,6);
  assert.equal(w.items.get("twig").loc.kind,"ground");
});

test("two opposite bushes: same two meals, three moves avoided at equal horizon",()=>{
  const cfg=fixture();
  cfg.bushes[0].berries=1;
  cfg.bushes.push({id:"west",x:0,z:2,berries:1});
  const eat='self.eat(find(self.sense().self.items, "berry"))\n';
  const hook=actor(built+
    'for plant in self.sense().nearby:\n    if plant.kind == "bush":\n        hook.reap(plant)\n        '+eat,
    {cfg});
  const hands=actor(find+'self.move("east")\n'+bush+'\n'+eat+
    'self.move("west")\nself.move("west")\n'+bush+'\n'+eat,{cfg});
  for(const w of [hook,hands]) {
    assert.equal(w.tick,7);
    assert.equal(w.stats.berriesConsumed,2);
    assert.equal(w.bodies.get("A").alive,true);
    assert.equal(w.bodies.get("A").energyLedger.intake,40);
    assert.deepEqual([...w.bushes.values()].map(b=>b.berries),[0,0]);
  }
  assert.equal(hook.bodies.get("A").energyLedger.spent,7);
  assert.equal(hands.bodies.get("A").energyLedger.spent,10);
});
