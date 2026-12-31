// Original offline fixture. Reuse repair simulation and projection unchanged.
"use strict";
const assert = require("node:assert/strict");
const sim = require("../creature-bootstrap-repair/sim.cjs");
const {projectView,normalizeReceipt,translateIntent} = require("../creature-logos-integration-audit/adapter.cjs");

const layouts={V:[[2,0],[4,0],[2,4]],H:[[1,0],[5,0],[3,6]]};
function config(arm) {
  assert(Object.hasOwn(layouts,arm));
  const ids="ABC", initialConflictOffset=0;
  return {
    map:Array(7).fill("......."), visibility:2, initialConflictOffset,
    bodies:[[2,2],[4,2],[3,3]].map(([x,z],i)=>({id:ids[i],x,z,S:80,E:40})),
    bushes:[[3,2],[2,3],[4,3],...layouts[arm]].map(([x,z],i)=>({id:"plant"+i,x,z,berries:1}))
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
function audit(arm,rounds) {
  assert(rounds.length <= 6);
  const cfg=config(arm), w=sim.createWorld(cfg);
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
    const access=opportunities(w,cfg,commands,views.at(-1));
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
    publicRound.push({access,settlements,world:capture()});
  }
  const report={arm,start,rounds:publicRound};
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
    for(const actor of report.actors) {
      actor.lossAccess=actor.collisions.map(t=>({
        loss:t, next:publicRound[t+1]?.access.find(a=>a.actor===actor.id)??null,
        recovered:actor.meals.find(m=>m.acquired>t)??null
      }));
    }
    const eligible=report.actors.filter(a=>a.lossAccess[0]?.next?.within.length);
    report.summary={
      settled:18,
      successful:publicRound.flatMap(r=>r.settlements).filter(s=>s.ok).length,
      eligible:eligible.length,
      recovered:eligible.filter(a=>a.recoveryLag!==null).length,
      censored:report.actors.filter(a=>a.collisions.length && !eligible.includes(a)).map(a=>a.id),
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

// Static occupancy BFS. No death, drops or terrain changes during decisions.
function opportunities(w,cfg,commands,views) {
  const plants=[...w.bushes.values()];
  const blocked=[...plants,...w.bodies.values()];
  return cfg.bodies.map(({id:actor},i)=>{
    const me=w.bodies.get(actor), view=views[i];
    const queue=[[me.x,me.z,0]], visited=new Set();
    const dist=(x,z,b)=>Math.abs(x-b.x)+Math.abs(z-b.z);
    const moves=new Map();
    for(const [x,z,d] of queue) {
      for(const b of plants)
        if(dist(x,z,b)<=1 && !moves.has(b.id)) moves.set(b.id,d);
      for(const [dx,dz] of Object.values(sim.DIRS)) {
        const u=x+dx,v=z+dz,k=u+","+v;
        if(u<0||v<0||u>=7||v>=7||visited.has(k)||blocked.some(b=>!dist(u,v,b))) continue;
        visited.add(k);
        queue.push([u,v,d+1]);
      }
    }
    const available=plants.filter(b=>b.berries>0);
    const visible=[],within=[],wins=[],steps={};
    for(const b of available) {
      const local=view.nearby.find(o=>o.kind==="bush" && o.dx===b.x-me.x && o.dz===b.z-me.z);
      if(local) visible.push(b.id);
      if(moves.has(b.id)) {
        steps[b.id]=moves.get(b.id)+2;
        if(steps[b.id]<=6-w.tick && view.self.bagUsed<view.self.bagLimit) within.push(b.id);
      }
      if(local && local.dist<=1) {
        const copy=structuredClone(w);
        advance(copy,cfg,commands.map((c,j)=>j===i?{name:"take",args:{ref:local.ref}}:c));
        if(copy.bodies.get(actor).lastResult.ok) wins.push(b.id);
      }
    }
    const category=!available.length?"exhausted":view.self.bagUsed>=view.self.bagLimit?"full":
      !moves.size || !Object.keys(steps).length?"blocked":!within.length?"late":
      within.some(id=>visible.includes(id))?"visible":"hidden";
    return {actor,held:view.self.bagUsed,remaining:available.length,visible,steps,within,wins,category};
  });
}
