// Original offline study. Fixture provenance and decisions in reports/genesis-directional-actions.md.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const W = require("../creature-world.cjs");
const L = require("../creature-logos.cjs");
const D = require("../creature-dispatcher.cjs");
const { create } = require("../play/session.cjs");

const A = {id:"A", x:1, z:2, E:40};
const B = {id:"B", x:3, z:2, E:40};
const bush = {id:"east", x:2, z:2, berries:1};
const item = {id:"east", type:"fiber", qty:3, x:2, z:2};
const study = {version:"slots-v3", piles:[], directionalTake:true};
const base = {map:Array(5).fill("....."), visibility:0, contact:1, manufacturing:true,
  bodies:[A], cellCapacityStudy:study};
const pile = {...study, piles:[{x:2,z:2}]};
const many = [item,{...item,id:"other"}];
const full = [1,2,3,4].map(n=>({id:"bag"+n,type:"stick",holder:"A"}));
const cases = [
  ["ground","pickup",{...base,items:[item]}],
  ["bush","harvest",{...base,bushes:[bush]}],
];
const code = (kind,dir="east") => 'return self.take("'+kind+'", "'+dir+'")';
const program = (source,lang="py") => ({lang,source:source+(lang==="js"?";":"")});
function check(s) {
  W.verifyInvariants(s);
  assert.deepEqual(W.replay(s.config, JSON.parse(JSON.stringify(s.journal))),s);
}
function tick(c,intent,options) {
  const s = W.createWorld(c);
  W.stepTick(s,{A:()=>intent},options);
  check(s);
  return s.bodies.get("A").lastResult;
}

for (const [kind,op,c] of cases) {
  test(kind+" baseline across layouts and grants",()=>{
    for (const version of [null,"slots-v1","slots-v2","slots-v3"]) {
      const old = {...c};
      if (!version) delete old.cellCapacityStudy;
      else old.cellCapacityStudy = {version,piles:[]};
      for (const grant of [true,false,1]) {
        const expected = grant===true || (grant===1 && (op==="harvest" || ![ "slots-v2","slots-v3" ].includes(version)));
        assert.equal(tick({...old,bodies:[{...A,grants:{[op]:grant}}]},{op,dir:"east"}).ok,expected);
      }
      const r = L.runCreatureLogos(old,()=>program('return self.take("east")'),{totalTicks:2});
      assert.deepEqual(r.state.journal[0].intents.A,{op:"pickup",itemRef:"east"});
      assert.equal(r.returns.get("A").reason,"no_target");
      const off = L.runCreatureLogos(old,()=>program(code(kind)),{totalTicks:1});
      assert.equal(off.totalActions,0);
    }
  });
  for (const lang of ["py","js"]) test(kind+" "+lang+" offline native and human parity",t=>{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),"genesis-dir-"));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    function play(human) {
      const file = path.join(dir,String(human)+".db");
      D.initStore(file,c,{manualControl:true});
      const db = D.openStore(file);
      const spec = program(code(kind),lang);
      try {
        if (human) {
          const ticket = D.requestControl(db,"A");
          assert.deepEqual(ticket.view.nearby,[]);
          D.submitHumanRun(db,ticket,spec);
        } else {
          const rec = D.dispatchNativeWake(db,"A",()=>({
            finish_reason:"tool_calls",message:{role:"assistant",tool_calls:[{
              id:"test",type:"function",function:{name:"run",arguments:JSON.stringify({code:spec.source})}
            }]}
          }),{lang});
          assert.equal(D.deliverNativeWakeReply(db,rec).accepted,true);
        }
        D.tick(db);
        D.tick(db);
        const {state,returns} = D.inspectStore(db).runtime;
        assert.deepEqual(state.journal[0].intents.A,{op,dir:"east"});
        assert.equal(returns.get("A").ok,true);
        assert.equal(W.inventoryOf(state,"A")[0].qty,kind==="ground"?3:1);
        assert.deepEqual(D.replayControl(db).state,state);
        check(state);
        return state;
      } finally { db.close(); }
    }
    assert.deepEqual(play(true),play(false));
  });
  test(kind+" strict authority at settlement, contact, energy, no mixed targets",()=>{
    const intent = {op,dir:"east"};
    for (const grant of [1,"true",false]) {
      assert.equal(tick({...c,bodies:[{...A,grants:{[op]:grant}}]},intent).reason,"unauthorized");
    }
    assert.equal(tick(c,intent,{interventions:[{kind:"revoke_grant",actor:"A",grant:op}]}).reason,"unauthorized");
    assert.equal(tick({...c,bodies:[{...A,E:0}]},intent).reason,"no_energy");
    assert.equal(tick({...c,contact:0},intent).reason,"unavailable");
    assert.equal(tick(c,{...intent,itemRef:"it-1"}).ok,false);
    for (const contact of ["1",-1,0.1,null]) assert.throws(()=>W.createWorld({...c,contact}),/range/);
    for (const dir of ["constructor","north-east","it-1","b-1","west"]) {
      assert.equal(tick(c,{op,dir}).ok,false);
    }
  });
  test(kind+" contention with visible ref in both rotations",()=>{
    for (const initialConflictOffset of [0,1]) {
      const scene = {...c,bodies:[A,{...B,visibility:1}],initialConflictOffset};
      const r = L.runCreatureLogos(scene,id=>id==="A"?program(code(kind)):program("return self.take(self.sense().nearby[0])","js"),{totalTicks:2});
      assert.equal(r.returns.get(initialConflictOffset?"B":"A").ok,true);
      assert.equal(r.returns.get(initialConflictOffset?"A":"B").reason,"unavailable");
      assert.equal(r.state.items.size,1);
      assert.equal(r.state.stats[op+"Conflicts"],1);
      check(r.state);
    }
  });
}

test("empty, multiple, wrong kind, unreachable and full reveal no hidden target on failure",()=>{
  function attempt(config,source) {
    const r = L.createCreatureRuntime(config);
    L.stepRuntime(r,()=>program(source));
    const view = L.projectLocalView(r,"A");
    assert.equal(view.self.last.reason,"unavailable");
    assert.equal(r.state.bodies.get("A").energyLedger.spent,1);
    L.stepRuntime(r,()=>program(source));
    check(r.state);
    const receipt = r.returns.get("A");
    assert.deepEqual(receipt,{ok:false,op:"take",tick:1,reason:"unavailable"});
    return {view,receipt};
  }
  const empty = attempt(base,code("ground"));
  for (const scene of [{...base,cellCapacityStudy:pile,items:many},cases[1][2],
    {...base,items:[item],contact:0},{...base,items:[{...item,x:3}],contact:3}]) {
    assert.deepEqual(attempt(scene,code("ground")),empty);
  }
  const miss = attempt(base,code("bush"));
  assert.deepEqual(attempt({...base,bushes:[{...bush,berries:0}]},code("bush")),miss);
  assert.deepEqual(attempt(cases[0][2],code("bush")),miss);
  for (const [kind,,c] of cases) {
    assert.deepEqual(attempt({...c,items:[...full,...(c.items||[])]},code(kind)),
      attempt({...base,items:full},code(kind)));
  }
  for (const ref of ["east","it-1","it-999","b-1"]) {
    const src = 'return self.take("'+ref+'")';
    assert.deepEqual(attempt(cases[0][2],src),attempt(base,src));
  }
});

test("no first-match or fallback, even after a competing pickup or stale ref",()=>{
  assert.throws(()=>W.createWorld({...base,bushes:[bush,{...bush,id:"other"}]}),/Multiple bushes/);
  const c = {...base,bodies:[A,{...B,visibility:1}],cellCapacityStudy:pile,items:many};
  const s = W.createWorld(c);
  W.stepTick(s,{A:()=>({op:"pickup",dir:"east"}),B:o=>({op:"pickup",itemRef:o.items[0].ref})});
  assert.equal(W.inventoryOf(s,"A").length,0);
  assert.equal(W.inventoryOf(s,"B").length,1);
  assert.equal(s.bodies.get("A").lastResult.reason,"unavailable");
  W.stepTick(s,{B:()=>s.journal[0].intents.B});
  assert.equal(s.bodies.get("B").lastResult.reason,"unavailable");
  assert.equal(W.inventoryOf(s,"B").length,1);
  check(s);
  const known = W.createWorld({...c,bodies:[{...A,visibility:1},B]});
  W.stepTick(known,{A:o=>({op:"pickup",itemRef:o.items.find(i=>i.qty===3).ref})},
    {interventions:[{kind:"transfer_item",itemId:"east",toBody:"B"}]});
  assert.equal(known.bodies.get("A").lastResult.reason,"unavailable");
  assert.equal(known.items.get("other").loc.kind,"ground");
  check(known);
});

test("opt-in leaves place sight bound, ground refs contact bound and here local",()=>{
  const c = {...base,cellCapacityStudy:{...study,placement:true},bodies:[{...A,grants:{place:true}}],items:[full[0]]};
  assert.equal(tick(c,{op:"invoke",method:"place",carrier:"it-1",args:[1,0]}).reason,"inaccessible");
  assert.equal(tick({...base,contact:0,items:[{...item,x:1}]},{op:"pickup",dir:"here"}).ok,true);
  for (const contact of [1,2]) {
    const scene = {...base,visibility:1,contact,items:[item]};
    const source = 'let obj=self.sense().nearby[0]; self.move("west"); return self.take(obj);';
    const r = L.runCreatureLogos(scene,()=>({lang:"js",source}),{totalTicks:3});
    assert.equal(r.returns.get("A").ok,contact===2);
    check(r.state);
  }
});

test("real crafted hook, directional pickup, shared harvest rotation and complete replay",()=>{
  const g = create("placement");
  g.step("A","bind");
  g.step("A");
  g.step("A");
  const {config,journal} = structuredClone(g.record());
  config.cellCapacityStudy.directionalTake = true;
  config.bodies = [config.bodies[0],{...B,x:3,z:0,visibility:0}];
  for (const entry of journal) {
    delete entry.intents.C;
    entry.intents.B = {op:"wait"};
  }
  const s = W.replay(config,journal);
  const tool = W.inventoryOf(s,"A").find(it=>it.tool);
  assert.ok(tool.craftedFrom);
  const place = type=>o=>({op:"invoke",method:"place",carrier:o.inventory.find(i=>i.type===type).ref,args:[0,0]});
  W.stepTick(s,{A:place("harvest_hook")});
  assert.equal(s.items.get(tool.id).loc.kind,"ground");
  W.stepTick(s,{A:()=>({op:"pickup",dir:"here"})});
  assert.deepEqual(s.items.get(tool.id),tool);
  W.stepTick(s,{A:place("stone")});
  const reap = o=>({op:"invoke",method:"reap",carrier:o.inventory.find(i=>i.type==="harvest_hook").ref,
    args:[o.bushes.find(b=>b.dz===-2).ref]});
  W.stepTick(s,{A:reap,B:()=>({op:"harvest",dir:"east"})});
  assert.equal(s.stats.harvestConflicts,1);
  assert.equal(s.bodies.get("B").lastResult.ok,true);
  assert.equal(s.items.get(tool.id).tool.uses,0);
  assert.equal(s.items.get("held-0").qty,2);
  assert.equal(W.inventoryOf(s,"B").length,1);
  check(s);
});

test("directional pickup cannot open a corpse or take a same-tick placement",()=>{
  for (const visibility of [0,1]) {
    const s = W.createWorld({...base,visibility,halfLife:4,
      bodies:[A,{...B,x:2,S:11}],items:[{...full[0],holder:"B"}]});
    W.stepTick(s);
    W.stepTick(s,{A:()=>({op:"pickup",dir:"east"})});
    assert.equal(s.items.get("bag1").loc.kind,"corpse");
    assert.equal(s.bodies.get("A").lastResult.reason,"unavailable");
    check(s);
  }
  const c = {...base,cellCapacityStudy:{...study,placement:true},
    bodies:[A,{...B,visibility:1,grants:{place:true}}],items:[{...full[0],holder:"B"}]};
  const s = W.createWorld(c);
  const pickup = ()=>({op:"pickup",dir:"east"});
  W.stepTick(s,{A:pickup,B:o=>({op:"invoke",method:"place",carrier:o.inventory[0].ref,args:[-1,0]})});
  assert.equal(s.items.get("bag1").loc.kind,"ground");
  W.stepTick(s,{A:pickup});
  assert.deepEqual(s.items.get("bag1").loc,{kind:"body",id:"A"});
  check(s);
});

test("checkpoint and flag boundaries, malformed kind cannot dispatch another action",()=>{
  const c = cases[0][2];
  const s = W.loadCheckpoint(W.saveCheckpoint(W.createWorld(c)));
  assert.notEqual(W.fingerprint(s),W.fingerprint(W.createWorld({...c,cellCapacityStudy:{...study,directionalTake:false}})));
  W.stepTick(s,{A:()=>({op:"pickup",dir:"east"})});
  check(s);
  for (const flag of [false,1,"true"]) {
    const scene = {...c,cellCapacityStudy:{...study,directionalTake:flag}};
    assert.equal(L.runCreatureLogos(scene,()=>program(code("ground")),{totalTicks:1}).totalActions,0);
  }
  for (const kind of ["east","it-1","move","b-1","pickup"]) {
    const r = L.runCreatureLogos(c,()=>program(code(kind)),{totalTicks:1});
    assert.equal(r.totalActions,0);
    assert.equal(r.state.items.get("east").loc.kind,"ground");
  }
});
