// Original single-owner host. See runtime.md for provenance and limits.
"use strict";
const d = require("../creature-dispatcher.cjs");
const {scenario, submitCompiler} = require("./session.cjs");
const fs = require("node:fs");
const {DatabaseSync} = require("node:sqlite");
const actors = ["A","B","C"];

// Indices refer to the displayed projection. Admission and installation occur
// before the next world change. Never accept source or world IDs from a client.
function programs({self, nearby, tiles}) {
  const choices = {wait:"return self.wait()"};
  for (const [dir,dx,dz] of [["north",0,-1],["south",0,1],["west",-1,0],["east",1,0]]) {
    if (tiles.some(t=>t.dx===dx && t.dz===dz)) choices[dir]='return self.move("'+dir+'")';
  }
  const hook = self.items.findIndex(i=>i.methods?.includes("reap"));
  nearby.forEach((n,i)=>{
    const target = "self.sense().nearby["+i+"]";
    if (n.dist<=1 && Object.hasOwn(n,"takeable")) choices["take"+i]="return self.take("+target+")";
    if (hook>=0 && n.kind==="bush" && n.dist<=2 && !(n.dx && n.dz))
      choices["reap"+i]="return self.sense().self.items["+hook+"].reap("+target+")";
  });
  self.items.forEach((n,i)=>{
    if (n.methods?.includes("place")) {
      for (const {dx,dz,slots} of tiles) {
        // Full cells remain attempts. Settlement belongs to the world.
        if (slots>0 && Math.abs(dx)+Math.abs(dz)<=1)
          choices["place/"+i+"/"+dx+","+dz]="return self.sense().self.items["+i+"].place("+dx+", "+dz+")";
      }
    }
    if (n.edible) choices["eat"+i]="return self.eat(self.sense().self.items["+i+"])";
  });
  const parts = ["stick","fiber"].map(k=>self.items.findIndex(i=>i.kind===k));
  if (!parts.includes(-1)) choices.bind='v = self.sense()\nreturn v.self.workshop.propose(['+
    parts.map(i=>'{"item":v.self.items['+i+'],"qty":1}').join(",")+'], "bind", "harvest hook")';
  return choices;
}

function advance(db,mode) {
  for (const id of actors) {
    const status = d.inspectControl(db,id);
    if (status.waiting==="compiler_staged") {
      d.deliverCompilerReply(db,d.dispatchCompiler(db,id,submitCompiler));
    } else if (status.requested==="soul" && !status.waiting) {
      const view = d.inspectCreatureView(db,id).view;
      const options = programs(view);
      const berry = view.nearby.findIndex(n=>n.kind==="bush" && n.count && n.dist<=1);
      const direction = {A:["south","north"], B:["east","west"], C:["west","east"]}[id][Math.floor(view.tick/6)%2];
      const code = mode==="crowd" ? options.wait :
        options["eat"+view.self.items.findIndex(n=>n.edible)] ?? options["take"+berry] ?? options[direction] ?? options.wait;
      const reply = d.dispatchNativeWake(db,id,(_,key)=>({
        finish_reason:"tool_calls",message:{role:"assistant",tool_calls:[
          {id:key.jobId,type:"function",function:{name:"run",arguments:JSON.stringify({code})}}
        ]}
      }));
      const result = d.deliverNativeWakeReply(db,reply);
      if (!result.accepted) throw Error(result.reason);
    }
  }
  d.tick(db);
}

function open(file,mode) {
  if (!["cross","crowd","inventory","archive"].includes(mode)) throw Error("Use cross, crowd, inventory or archive");
  const lock = new DatabaseSync(file+".owner");
  let db;
  function close() {
    try { db?.close(); } finally { lock.close(); }
  }
  try {
    lock.exec("BEGIN EXCLUSIVE");
    const archive = mode==="archive";
    const config = scenario(archive || mode==="inventory" ? "placement" : mode);
    const fresh = !fs.existsSync(file);
    if (fresh) d.initStore(file,config,{manualControl:true,
      ...(archive ? {historyStorage:"ledger",worldStorage:"partitioned"} : {})});
    db = d.openStore(file);
    const {head,runtime:{state}} = d.inspectStore(db);
    const versions = archive ? [3] : [1,2];
    if (!versions.some(v=>head.format==="genesis.creature.dispatcher.manual.v"+v))
      throw Error("Save format mismatch");
    if (JSON.stringify(state.config)!==JSON.stringify(config)) throw Error("Scenario mismatch");
    d.inspectControl(db,"A");
    if (!fresh) d.recover(db);
    return {db,close,command};
  } catch(e) { close(); throw e; }

  function command({id,op,tick,token}) {
    if (typeof op!=="string" || !actors.includes(id)) throw Error("Unknown actor");
    const current = d.inspectControl(db,id);
    if (op!=="view" && (tick!==current.tick || token!==current.token)) throw Error("Stale view");
    switch(op) {
      case "view": break;
      case "takeover": d.requestControl(db,id); break;
      case "release": d.releaseControl(db,id,token); break;
      case "step": advance(db,mode); break;
      default: {
        if (!current.view || !Object.hasOwn(programs(current.view),op)) throw Error("Unavailable");
        d.submitHumanRun(db,current,{source:programs(current.view)[op],lang:"py"});
        advance(db,mode);
      }
    }
    const {state:s,status,view,controls,events,settlements} = d.inspectResearchView(db,id,actors);
    return {mode,id,tick:s.tick,token:status.token,controls,view,
      actions:status.view ? Object.keys(programs(status.view)) : [],
      global:{map:s.map,bodies:[...s.bodies.values()].map(({id,x,z,S,E,C,alive})=>({id,x,z,S,E,C,alive})),
        bushes:[...s.bushes.values()],items:[...s.items.values()],events,settlements}};
  }
}
module.exports = {open};
