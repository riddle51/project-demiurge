// Original player adapter. See README.md for frozen inputs and boundaries.
"use strict";
const W = require("../creature-world.cjs");
const cross = require("./cross.json");

// P is an ordinary passable terrain label visible via observe(). The same
// coordinates configure the world's pile list, with no client placement logic.
function scenario(mode) {
  const config=structuredClone(cross);
  if (mode==="legacy") return config;
  if (!["cross","crowd","placement"].includes(mode)) throw Error("Unknown scenario");
  config.hungerProjection=true;
  const piles=mode!=="crowd" ? [{x:3,z:2},{x:2,z:3},{x:6,z:3}] : [{x:5,z:2}];
  config.cellCapacityStudy={version:"slots-v3",piles};
  if (mode==="placement") {
    config.cellCapacityStudy.placement=true;
    for (const body of config.bodies) body.grants={...body.grants,place:true};
    config.items.push(...["fiber","stick","stone","berry"].map((type,i)=>
      ({id:"held-"+i,type,qty:i===0?3:1,holder:"A"})));
  }
  for (const {x,z} of piles) {
    const row=config.map[z];
    config.map[z]=row.slice(0,x)+"P"+row.slice(x+1);
  }
  if (mode==="crowd") {
    // One tick to starvation for B. Surround the occupied floor with items.
    Object.assign(config.bodies[1],{x:3,z:2,S:11});
    config.items=[
      ...[[3,2],[3,1],[3,3],[2,2],[4,2]].map(([x,z],i)=>({id:"wood-"+i,type:"stick",x,z})),
      {id:"store",type:"fiber",qty:2,x:5,z:2},
      {id:"food",type:"berry",x:5,z:2},
      {id:"reed",type:"fiber",qty:3,holder:"B"},
      {id:"branch",type:"stick",holder:"B"},
      {id:"fruit",type:"berry",holder:"B"},
      {id:"stone",type:"stone",holder:"B"}
    ];
  }
  return config;
}

function category(item) {
  if (item.tool || item.methods?.includes("reap") || item.type === "harvest_hook") return "工具";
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
    if (distance(it) <= cross.contact)
      actions["pick/"+it.ref] = { op:"pickup", itemRef:it.ref };
  }
  for (const bush of obs.bushes) {
    if (distance(bush) <= cross.contact)
      actions["take/"+bush.ref] = { op:"harvest", bushRef:bush.ref };
    for (const it of obs.inventory) {
      if (it.methods?.includes("reap") && (distance(bush) <= cross.contact ||
        (distance(bush) === it.reach && (!bush.dx || !bush.dz))))
        actions["reap/"+bush.ref+"/"+it.ref] = { op:"invoke", carrier:it.ref, method:"reap", args:[bush.ref] };
    }
  }
  for (const it of obs.inventory) {
    if (it.methods?.includes("place")) {
      for (const tile of obs.tiles) {
        if (tile.slots && distance(tile)<=cross.contact)
          actions["place/"+it.ref+"/"+tile.dx+","+tile.dz] =
            {op:"invoke",carrier:it.ref,method:"place",args:[tile.dx,tile.dz]};
      }
    }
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

function create(mode="cross") {
  const config=scenario(mode);
  const s = W.createWorld(config);
  const bots = Object.fromEntries([...s.bodies.keys()].map(id => [id,mode==="crowd"?()=>wait:patrol(id)]));
  const controls = [];
  function view(id) {
    const body = s.bodies.get(id);
    // Observation assigns refs. Allocate them only in a disposable table while viewing.
    let obs = body?.alive ? W.observe({...s,refs:structuredClone(s.refs)},id) : null;
    if (id) {
      if (!obs) return {tick:s.tick,obs:null,actions:{}};
      // Legacy mode still receives S from the original observer. Only that
      // compatibility view uses the world's helper to filter it for the player.
      if (!config.hungerProjection) {
        const {S,...self}=obs.self;
        obs={...obs,self};
        if (W.isHungrySatiety(S)) self.hungry=true;
      }
      return {tick:s.tick, map:s.map.map(row=>".".repeat(row.length)), obs,
        hungry:obs.self.hungry===true, actions:choices(obs)};
    }
    const stock=[...s.items.values()];
    return { tick:s.tick, map:s.map, obs, actions:{},
      bodies:[...s.bodies.values()].map(b => ({id:b.id,x:b.x,z:b.z,alive:b.alive,E:b.E,S:b.S,C:b.C,
        capacity:b.capacity,busyUntil:b.busyUntil,inventory:W.inventoryOf(s,b.id),
        ...(config.cellCapacityStudy && !b.alive ? {corpse:true}: {})})),
      bushes:[...s.bushes.values()],
      items:stock.filter(i=>i.loc.kind==="ground" || i.loc.kind==="corpse").map(i=>{
        if(i.loc.kind==="ground") return {...i,...i.loc};
        const {x,z}=s.bodies.get(i.loc.id);
        return {...i,x,z,contained:true};
      }),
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
module.exports = {create,category,scenario,submitCompiler};
