// Original offline fixture. Reuse repair simulation and projection unchanged.
"use strict";
const assert = require("node:assert/strict");
const sim = require("../creature-bootstrap-repair/sim.cjs");
const {projectView,normalizeReceipt,translateIntent} = require("../creature-logos-integration-audit/adapter.cjs");

function config(ids="ABC", initialConflictOffset=0) {
  return {
    map:Array(7).fill("......."), visibility:2, initialConflictOffset,
    bodies:[[2,2],[4,2],[3,3]].map(([x,z],i)=>({id:ids[i],x,z,S:80,E:40})),
    bushes:[[3,2],[2,3],[4,3]].map(([x,z],i)=>({id:"plant"+i,x,z,berries:1}))
  };
}
function intent({name,args}) {
  switch(name) {
    case "take": return translateIntent({op:"acquire",target:args.ref});
    case "eat": return translateIntent({op:"consume",target:args.ref});
    case "move":
      assert(Object.hasOwn(sim.DIRS,args.direction));
      return {op:"move",dir:args.direction};
    case "wait": return {op:"wait"};
    default: throw Error("missing or unknown action");
  }
}
function snapshot(w,cfg) {
  return cfg.bodies.map(b=>{
    const v=projectView(sim.observe(w,b.id),b);
    const last = w.tick ? normalizeReceipt(w.bodies.get(b.id).lastResult,w.tick) : null;
    return {...v,self:{...v.self,last}};
  });
}
function advance(w,cfg,commands) {
  assert.equal(commands.length,3);
  const actions = commands.map(intent);
  sim.stepTick(w,Object.fromEntries(cfg.bodies.map(({id},i)=>[id,()=>actions[i]])));
  assert(cfg.bodies.every(b=>w.bodies.get(b.id).lastResult));
}
// Private deterministic reconstruction. Only the numeric projection and
// engine-generated identifiers in publicRound may leave the ledger.
function audit(rounds) {
  assert(rounds.length <= 6);
  const cfg=config(), w=sim.createWorld(cfg);
  const frames=[], publicRound=[], views=[snapshot(w,cfg)];
  function capture() {
    frames.push(structuredClone(w));
    return {tick:w.tick,
      bodies:[...w.bodies.values()].map(({id,x,z,alive,E,S})=>({id,x,z,alive,E,S})),
      bushes:[...w.bushes.values()].map(({id,x,z,berries})=>({id,x,z,berries}))};
  }
  const start=capture();
  for(const commands of rounds) {
    assert([...w.bodies.values()].every(b=>b.alive));
    const targets=commands.map(({name,args},i)=>{
      if(name==="move") return args.direction;
      if(name==="wait") return null;
      const entry=w.refs.get(cfg.bodies[i].id).toWorld.get(args.ref);
      return entry?.worldId ?? "unresolved";
    });
    advance(w,cfg,commands);
    const local=snapshot(w,cfg);
    views.push(local);
    const settlements=local.map(({self:{last}},i)=>{
      assert.equal(last.tick,w.tick);
      assert.equal(last.op,commands[i].name);
      assert.notEqual(last.reason,"missing_receipt");
      const actor=cfg.bodies[i].id;
      const event=w.events.find(e=>e.tick===w.tick-1 && e.actor===actor &&
        ["harvested","ate"].includes(e.kind));
      return {actor,action:last.op,target:targets[i],ok:last.ok,reason:last.reason,
        event:event?.kind,item:event?.item,sourceBush:event?.bush};
    });
    publicRound.push({settlements,world:capture()});
  }
  const report={start,rounds:publicRound};
  if(rounds.length===6) {
    while(w.tick<13) sim.stepTick(w,{});
    report.end=capture();
    report.actors=cfg.bodies.map(({id})=>{
      const trace=publicRound.map(r=>r.settlements.find(s=>s.actor===id));
      const meals=[];
      const collisions=[];
      trace.forEach((s,t)=>{
        if(s.event==="ate") {
          const acquired=trace.findIndex(h=>h.event==="harvested" && h.item===s.item);
          assert(acquired>=0 && acquired<t);
          meals.push({item:s.item,acquired,ate:t});
        }
        if(s.reason==="depleted" && publicRound[t].settlements.some(
          h=>h.event==="harvested" && h.sourceBush===s.target)) collisions.push(t);
      });
      const first=collisions[0];
      const recovery=meals.find(m=>m.acquired>first);
      return {id,collisions,meals,alive:w.bodies.get(id).alive,
        next:first===undefined?null:trace[first+1]??null,
        recoveryLag:recovery?recovery.ate-first:null};
    });
    const eligible=report.actors.filter(a=>a.collisions[0]<=3);
    report.summary={
      settled:18,
      successful:publicRound.flatMap(r=>r.settlements).filter(s=>s.ok).length,
      eligible:eligible.length,
      recovered:eligible.filter(a=>a.recoveryLag!==null).length,
      censored:report.actors.filter(a=>a.collisions[0]>3).map(a=>a.id),
      eaters:report.actors.filter(a=>a.meals.length).length,
      survivors:report.actors.filter(a=>a.alive).length
    };
  }
  const replay=sim.replay(cfg,w.journal);
  if(rounds.length<6) snapshot(replay,cfg);
  assert.deepEqual(replay,w);
  return {cfg,frames,views,report};
}
module.exports={audit};
