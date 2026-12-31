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
function finish(w,cfg) {
  assert.equal(w.tick,2);
  const after = snapshot(w,cfg);
  while(w.tick<13) sim.stepTick(w,{});
  assert.deepEqual(sim.replay(cfg,w.journal),w);
  const scores=cfg.bodies.map(({id})=>{
    const events=w.events.filter(e=>e.actor===id);
    const harvest=events.find(e=>e.kind==="harvested");
    const ate=events.find(e=>e.kind==="ate");
    const alive=w.bodies.get(id).alive;
    return {alive,goal:!!(alive && harvest && ate && harvest.item===ate.item),
      depleted:events.some(e=>e.reason==="depleted")};
  });
  return {after,scores};
}
function run(rounds,ids,offset) {
  assert(rounds.length<=2);
  const cfg=config(ids,offset), w=sim.createWorld(cfg);
  for(const round of rounds) advance(w,cfg,round);
  return rounds.length===2 ? finish(w,cfg) : snapshot(w,cfg);
}
if(require.main===module) {
  const rows=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
  process.stdout.write(JSON.stringify(run(rows)));
}
module.exports={run};

// Private deterministic reconstruction. Only the numeric projection and
// engine-generated identifiers in publicRound may leave the ledger.
function audit(rounds) {
  assert(rounds.length <= 2);
  const cfg=config(), w=sim.createWorld(cfg);
  const frames=[], publicRound=[], views=[snapshot(w,cfg)];
  function capture() {
    frames.push(structuredClone(w));
    return {tick:w.tick,
      bodies:[...w.bodies.values()].map(({id,x,z,alive,E})=>({id,x,z,alive,E})),
      bushes:[...w.bushes.values()].map(({id,x,z,berries})=>({id,x,z,berries}))};
  }
  const start=capture();
  for(const commands of rounds) {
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
  if(rounds.length===2) {
    const {scores}=finish(w,cfg);
    const harvesters=publicRound[0].settlements.filter(s=>s.event==="harvested");
    const matched=harvesters.filter(h=>publicRound[1].settlements.some(
      s=>s.actor===h.actor && s.event==="ate" && s.item===h.item)).length;
    Object.assign(report,{scores,joint:scores.every(s=>s.goal),end:capture(),
      harvesters:harvesters.length,matched,conversion:harvesters.length?matched/harvesters.length:null});
  }
  return {cfg,frames,views,report};
}
module.exports.audit=audit;
