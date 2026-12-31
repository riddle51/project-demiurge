// Original player adapter. See README.md for frozen inputs and boundaries.
"use strict";
const W = require("../creature-world.cjs");
const config = require("./cross.json");

function category(item) {
  if (item.tool || item.methods?.length || item.type === "harvest_hook") return "工具";
  if (["stick", "fiber"].includes(item.type)) return "材料";
  return item.type === "berry" ? "食物" : "未知";
}

const wait = { op: "wait" };
const distance = o => Math.abs(o.dx) + Math.abs(o.dz);
const workshop = "self:workshop";
function choices(obs) {
  const actions = { wait };
  if (!obs || obs.self.busy || !obs.self.alive) return {};
  for (const [dir,[dx,dz]] of Object.entries(W.DIRS)) {
    if (obs.tiles.some(t => t.dx === dx && t.dz === dz))
      actions[dir] = { op: "move", dir };
  }
  for (const it of obs.items) {
    if (distance(it) <= config.contact)
      actions["pick/"+it.ref] = { op:"pickup", itemRef:it.ref };
  }
  for (const bush of obs.bushes) {
    if (distance(bush) <= config.contact)
      actions["take/"+bush.ref] = { op:"harvest", bushRef:bush.ref };
    for (const it of obs.inventory) {
      if (it.methods?.includes("reap") && (distance(bush) <= config.contact ||
        (distance(bush) === it.reach && (!bush.dx || !bush.dz))))
        actions["reap/"+bush.ref+"/"+it.ref] = { op:"invoke", carrier:it.ref, method:"reap", args:[bush.ref] };
    }
  }
  for (const it of obs.inventory) {
    if (it.type === "berry") actions["eat/"+it.ref] = { op:"eat", itemRef:it.ref };
  }
  const parts = ["stick","fiber"].map(type => obs.inventory.find(it => it.type === type));
  if (parts.every(Boolean)) actions.bind = { op:"invoke", carrier:workshop, method:"propose",
    args:[parts.map(it => ({item:it.ref, qty:1})), "bind", "harvest hook"] };
  return actions;
}

function submitCompiler({inputs}) {
  return JSON.stringify({ status:"accept", artifact:{ id:"harvest_hook", inputs, steps:["bind"], duration:3,
    output:{type:"harvest_hook", method:"reap", target:"bush", reach:2, maxUses:null} } });
}

// Fixed seats seek the hub first, then patrol their original axis.
function patrol(id) {
  const axis = {A:["south","north"], B:["east","west"], C:["west","east"]}[id];
  let toward = 0;
  return obs => {
    const opts = choices(obs);
    const meal = obs.inventory.find(i => i.type === "berry");
    if (meal) return opts["eat/"+meal.ref];
    const near = obs.bushes.find(b => distance(b) === 1);
    if (near) {
      if (near.berries) return opts["take/"+near.ref];
      const [dx,dz] = W.DIRS[axis[toward]];
      if (near.dx === dx && near.dz === dz) toward = 1-toward;
    }
    return opts[axis[toward]] || wait;
  };
}

function create() {
  const s = W.createWorld(config);
  const bots = Object.fromEntries([...s.bodies.keys()].map(id => [id,patrol(id)]));
  const controls = [];
  function view(id) {
    const body = s.bodies.get(id);
    // Observation assigns refs. Allocate them only in a disposable table while viewing.
    const obs = body?.alive ? W.observe({...s,refs:structuredClone(s.refs)},id) : null;
    if (id) {
      if (!obs) return {tick:s.tick,obs:null,actions:{}};
      // Presentation only. Capacity begins declining below S=50 in this world.
      const {S,...self}=obs.self;
      return {tick:s.tick, map:s.map, obs:{...obs,self}, hungry:S<50, actions:choices(obs)};
    }
    return { tick:s.tick, map:s.map, obs, actions:{},
      bodies:[...s.bodies.values()].map(b => ({id:b.id,x:b.x,z:b.z,alive:b.alive,E:b.E,S:b.S,C:b.C,
        busyUntil:b.busyUntil,inventory:W.inventoryOf(s,b.id)})), bushes:[...s.bushes.values()],
      items:[...s.items.values()].filter(i=>i.loc.kind==="ground").map(i=>({...i,...i.loc})),
      events:s.events.slice(-30) };
  }
  function step(id=null,key="wait") {
    if (id && !s.bodies.get(id)?.alive) throw Error("Inactive creature");
    if (id && key !== "wait" && !Object.hasOwn(view(id).actions,key)) throw Error("Unavailable action");
    const policies = {};
    for (const b of s.bodies.values()) {
      if (!b.alive || !W.isReady(s,b.id)) continue;
      policies[b.id] = id === b.id ? obs => choices(obs)[key] : bots[b.id];
    }
    W.stepTick(s, policies, {submitCompiler});
    controls.push({tick:s.tick-1,id,key:id ? key : null});
  }
  function record() {
    return {config,controls,journal:s.journal,events:s.events,fingerprint:W.fingerprint(s)};
  }
  return {view,step,record};
}
module.exports = {create,category};
