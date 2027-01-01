// Original offline candidate. Dispatcher fixture adapted from manual-control.test.cjs.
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

const scene = {
  map: Array(5).fill("....."), manufacturing: true, visibility: 2, contact: 1,
  cellCapacityStudy: { version: "slots-v3", placement: true, piles: [{ x: 2, z: 2 }] },
  bodies: [{ id: "A", x: 1, z: 2, E: 40, grants: { place: true } }],
  items: [{ id: "private", type: "fiber", qty: 3, holder: "A" }],
};
const place = (...args) => obs => ({
  op: "invoke", method: "place", carrier: obs.inventory[0].ref, args,
});
const pick = obs => ({ op: "pickup", itemRef: obs.items[0].ref });
const result = s => s.bodies.get("A").lastResult;

test("legacy full bag has no place method, old checkpoint and journal remain unchanged", () => {
  const g = create("crowd");
  assert.equal(g.view("B").obs.inventory.length, 4);
  assert.throws(() => g.step("B", "place/it-8/0,0"), /Unavailable/);
  const config = g.record().config;
  const s = W.loadCheckpoint(W.saveCheckpoint(W.createWorld(config)));
  assert.equal(W.observe(s, "B").inventory[0].methods, undefined);
  W.stepTick(s, { B: place(0, 0) });
  assert.ok(s.events.some(e => e.reason === "invalid_op"));
  assert.deepEqual(W.replay(config, s.journal).events, s.events);
});

test("full bag, pile overview, pickup by ref, unchanged material and replay", () => {
  const g = create("placement");
  const ref = g.view("A").obs.inventory[0].ref;
  g.step("A", "pick/it-1");
  assert.equal(g.view("A").obs.self.lastResult.reason, "capacity");
  g.step("A", "place/"+ref+"/-1,0");
  const o = g.view("A").obs;
  assert.equal(o.self.load, 3);
  assert.equal(o.items.filter(i => i.dx === -1 && i.dz === 0).length, 2);
  assert.equal(o.items.find(i => i.ref === ref).qty, 3);
  g.step("A", "pick/"+ref);
  const {config, journal, events, fingerprint} = g.record();
  const s = W.replay(config, journal);
  assert.deepEqual(s.events, events);
  assert.equal(W.fingerprint(s), fingerprint);
  assert.equal(s.items.get("held-0").qty, 3);
  assert.deepEqual(s.items.get("held-0").loc, {kind:"body", id:"A"});
  assert.ok(journal.every(j => !j.interventions));
  W.verifyInvariants(s);
});

test("strict capability, ownership, contact, energy and invalid targets", () => {
  for (const [change, policy, reason, cost] of [
    [{}, place(1, 1), "inaccessible", 1],
    [{}, place(0.5, 0), "inaccessible", 1],
    [{}, place(0), "inaccessible", 1],
    [{contact:0}, place(1, 0), "inaccessible", 1],
    [{}, () => ({op:"invoke", method:"place", carrier:"private", args:[1,0]}), "unavailable", 1],
    [{bushes:[{id:"b", x:2, z:2, berries:1}]}, place(1, 0), "blocked", 1],
    [{bodies:[{...scene.bodies[0], E:0}]}, place(1,0), "no_energy", 0],
    ...[{place:1}, {place:true,pickup:false}, {}].map(grants =>
      [{bodies:[{...scene.bodies[0], grants}]}, place(1,0), "unauthorized", 0]),
  ]) {
    const s = W.createWorld({...scene,cellCapacityStudy:{...scene.cellCapacityStudy,piles:[]},...change});
    W.stepTick(s, {A:policy});
    assert.equal(result(s).reason, reason);
    assert.equal(s.ledger.totalSpentE, cost);
    assert.equal(s.items.get("private").loc.id, "A");
    W.verifyInvariants(s);
  }
});

const pair = {...scene,
  bodies:[...scene.bodies, {id:"B", x:3,z:2,E:40,grants:{place:true}}],
  items:[...scene.items,{id:"other",type:"stick",holder:"B"}],
};

test("last slot follows existing spatial rotation across save, never pushes or merges", () => {
  for (const count of [0,3]) {
    const config = {...pair,
      cellCapacityStudy:{...scene.cellCapacityStudy,piles:count ? scene.cellCapacityStudy.piles : []},
      items:[...pair.items,...Array.from({length:count},(_,i)=>({id:"floor"+i,type:"stone",x:2,z:2}))]};
    const both = {B:place(-1,0), A:place(1,0)};
    let s = W.createWorld(config);
    W.stepTick(s,both);
    assert.equal(result(s).ok,true);
    assert.equal(s.bodies.get("B").lastResult.reason,"full");
    s=W.loadCheckpoint(W.saveCheckpoint(s));
    W.stepTick(s,{A:o=>({op:"pickup",itemRef:o.items.find(i=>i.type==="fiber").ref})});
    W.stepTick(s,both);
    assert.equal(result(s).reason,"full");
    assert.equal(s.bodies.get("B").lastResult.ok,true);
    assert.equal(s.items.size,count+2);
    assert.ok(!s.events.some(e=>e.kind==="displaced"));
    assert.deepEqual(W.replay(config,s.journal).events,s.events);
    W.verifyInvariants(s);
  }
});

test("same-tick pickup cannot free a full target, stale carrier cannot move peer property", () => {
  const s = W.createWorld({...pair,cellCapacityStudy:{...scene.cellCapacityStudy,piles:[]}});
  W.stepTick(s,{A:place(1,0)});
  const stale = s.journal[0].intents.A;
  W.stepTick(s,{B:place(-1,0), A:pick});
  assert.equal(s.bodies.get("B").lastResult.reason,"full");
  W.stepTick(s,{A:place(1,0)});
  W.stepTick(s,{B:pick});
  W.stepTick(s,{A:()=>stale});
  assert.equal(result(s).reason,"unavailable");
  assert.equal(s.items.get("private").loc.id,"B");
});

for (const lang of ["py","js"]) {
  const source = "return self.sense().self.items[0].place(1, 0)" + (lang==="js"?";":"");
  test(lang+" actual VM receipts and replay", () => {
    for (const valid of [true,false]) {
      const r = L.runCreatureLogos(scene,()=>({lang,source:valid?source:source.replace("1, 0","2, 0")}),{totalTicks:2});
      assert.equal(r.replayMatch,true);
      assert.deepEqual(r.returns.get("A"),valid
        ? {ok:true, op:"place", tick:1, ref:"it-1",kind:"fiber"}
        : {ok:false,op:"place",tick:1,reason:"inaccessible"});
    }
  });
  test(lang+" manual run and offline Soul have identical intent, state and control replay", t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),"genesis-place-"));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    function play(human) {
      const file=path.join(dir,String(human)+".db");
      D.initStore(file,scene,{manualControl:true});
      const db=D.openStore(file);
      try {
        if (human) {
          const ticket=D.requestControl(db,"A");
          assert.equal(ticket.view.self.placement,"item.place(dx, dz)");
          assert.deepEqual(ticket.view.self.items[0].methods,["place"]);
          D.submitHumanRun(db,ticket,{lang,source});
        } else {
          const rec=D.dispatchNativeWake(db,"A",()=>({
            finish_reason:"tool_calls",message:{role:"assistant",tool_calls:[{
              id:"store",type:"function",function:{name:"run",arguments:JSON.stringify({code:source})}
            }]}
          }),{lang});
          assert.equal(D.deliverNativeWakeReply(db,rec).accepted,true);
        }
        D.tick(db);
        D.tick(db);
        const {state}=D.inspectStore(db).runtime;
        assert.deepEqual(state.items.get("private").loc,{kind:"ground",x:2,z:2});
        assert.deepEqual(D.replayControl(db).state,state);
        return state;
      } finally { db.close(); }
    }
    assert.deepEqual(play(true),play(false));
  });
}

test("busy manufacture cannot release reserved matter, tool roundtrip retains provenance", () => {
  const g = create("placement");
  const fiber = g.view("A").obs.inventory[0].ref;
  g.step("A", "bind");
  assert.throws(() => g.step("A", "place/"+fiber+"/0,0"), /Unavailable/);
  g.step("A");
  g.step("A");
  const tool = g.view("A").obs.inventory.find(it => it.methods.includes("reap"));
  const hook = () => g.view(null).bodies.find(b => b.id==="A").inventory.find(it => it.tool);
  const original = structuredClone(hook());
  g.step("A", "place/"+tool.ref+"/0,0");
  assert.equal(hook(), undefined);
  g.step("A", "pick/"+tool.ref);
  assert.deepEqual(hook(), original);
  const { config, journal } = g.record();
  W.verifyInvariants(W.replay(config, journal));
});

test("opt-in scene and restore reject invalid or inconsistent ranges", () => {
  for (const bad of ["bad", "1", true, null, -1, 0.5, NaN, Infinity, 2**53]) {
    for (const change of [{contact:bad}, {visibility:bad},
      {bodies:[{...scene.bodies[0],visibility:bad}]}]) {
      assert.throws(() => W.createWorld({...scene, ...change}), /Invalid placement range/);
    }
  }
  const saved = W.saveCheckpoint(W.createWorld(scene));
  for (const mutate of [
    p => p.contact = "bad", p => p.visibility = -1, p => p.bodies[0][1].visibility = null,
    p => p.config.contact = "bad", p => p.config.visibility = 0.5,
    p => p.config.bodies[0].visibility = "bad", p => p.contact = 2,
    p => p.config.visibility = p.visibility = -1,
    p => p.config.bodies[0].visibility = p.bodies[0][1].visibility = "1",
  ]) {
    const {payload} = JSON.parse(saved);
    mutate(payload);
    const digest = W.sha256Hex(W.canonicalJson(payload));
    assert.throws(() => W.loadCheckpoint({payload,digest}), /Invalid placement range/);
  }
  const legacy = W.createWorld({...scene,contact:"bad",cellCapacityStudy:{version:"slots-v3",piles:[]}});
  assert.equal(W.loadCheckpoint(W.saveCheckpoint(legacy)).contact,"bad");
});

test("place uses here or one cardinal step within contact and individual sight", () => {
  for (const [contact, visibility, args, ok] of [
    [0,0,[0,0],true], [0,1,[1,0],false], [1,0,[1,0],false], [1,1,[1,0],true],
    [2,1,[2,0],false], [2,2,[2,0],false], [5,5,[3,2],false],
    [Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER,[1,0],true],
  ]) {
    const s = W.loadCheckpoint(W.saveCheckpoint(W.createWorld({...scene,contact,
      bodies:[{...scene.bodies[0],visibility}]})));
    W.stepTick(s,{A:place(...args)});
    assert.equal(result(s).ok,ok);
    if (!ok) assert.equal(result(s).reason,"inaccessible");
  }
});

test("JS can take known ordinary ground ref outside sight but within contact", () => {
  const config = {...scene,contact:2,visibility:1,items:[{id:"loose",type:"fiber",x:2,z:2}]};
  const source = 'let obj=self.sense().nearby[0]; self.move("west"); return self.take(obj);';
  const runtime = L.createCreatureRuntime(config);
  const program = () => ({lang:"js",source});
  L.stepRuntime(runtime,program);
  assert.deepEqual(L.projectLocalView(runtime,"A").nearby,[]);
  L.stepRuntime(runtime,program);
  assert.equal(runtime.state.items.get("loose").loc.id,"A");
  L.stepRuntime(runtime,program);
  assert.deepEqual(runtime.returns.get("A"),{ok:true,op:"take",tick:2,ref:"it-1",kind:"fiber"});
});

test("place receipt precedes starvation displacement within one step", () => {
  const config = {...scene,halfLife:4,cellCapacityStudy:{...scene.cellCapacityStudy,piles:[]},
    bodies:[...scene.bodies,{id:"B",x:2,z:2,S:11,E:10}]};
  const s = W.createWorld(config);
  W.stepTick(s,{A:place(1,0)});
  assert.equal(result(s).ok,true);
  const events = s.events.filter(e=>e.kind!=="wait");
  assert.deepEqual(events.map(e=>[e.kind,e.tick]),[["placed",0],["starved",1],["displaced",1]]);
  assert.equal(events[2].item,events[0].item);
  assert.deepEqual(events[2].from,[2,2]);
  assert.deepEqual(events[2].to,[2,1]);
  assert.deepEqual(s.items.get("private").loc,{kind:"ground",x:2,z:1});
  assert.deepEqual(W.replay(config,s.journal).events,s.events);
});
