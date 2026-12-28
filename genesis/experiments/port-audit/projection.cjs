"use strict";
// Trusted offline harness only. Keep host methods, Session and tickets outside the guest.
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,World:W,VM,Replay}=globalThis.Logos;
const idle="while (true) { yield; }",east="self.dx = 1; yield;";
function check(ok){if(!ok)throw Error("unavailable");}
function freeze(value){
  if(value&&typeof value==="object"){
    for(const v of Object.values(value))freeze(v);
    Object.freeze(value);
  }
  return value;
}
const key=(x,z)=>x+","+z;
function policy({read=[],move=[]}){
  const cells=list=>new Set(list.map(([x,z])=>{
    check(Number.isInteger(x)&&Number.isInteger(z)&&W.inside(x,z));
    return key(x,z);
  }));
  return {read:cells(read),move:cells(move)};
}
function local(w,a,p){
  const rows=[];
  for(const [dx,dz] of [[0,-1],[-1,0],[1,0],[0,1]]){
    const x=a.x+dx,z=a.z+dz;
    if(!p.read.has(key(x,z))||W.top(w,x,z)+1!==a.y)continue;
    const c=W.at(w,x,z);
    // A positive, typed sample only. No raw input bundle or global entity ID.
    if(c?.kind==="card")rows.push({dx,dz,blank:c.program===null});
  }
  return rows;
}
function create(seed=42){
  const session=new Session(seed),grants=new Map(),archives=new WeakSet();
  const get=id=>{const a=W.get(session.cursor,id);check(a?.kind==="rover");return a;};
  const invalidate=()=>grants.clear();
  function authorize(id,permissions){
    get(id);
    grants.delete(id);
    grants.set(id,{policy:policy(permissions),window:null});
  }
  function view(id){
    const a=get(id);return {tick:session.cursor.tick,x:a.x,energy:a.energy};
  }
  function live(id,ticket){
    const g=grants.get(id),v=g?.window;
    check(session.live&&v&&ticket===v.ticket&&session.b===v.branch&&
      session.cursor.tick===v.tick&&session.cursor.revision===v.rev);
    return v;
  }
  function capture(id,trace){
    const g=grants.get(id);check(g&&session.live);
    ready();
    const w=session.cursor,ticket=Object.freeze({});
    const projection=freeze({current:view(id),cards:local(w,get(id),g.policy),trace});
    g.window={ticket,branch:session.b,tick:w.tick,rev:w.revision,projection,used:false};
    return ticket;
  }
  function checkedSource(source){
    // Deliberately closed set. Arbitrary VM programs can read W.inputs internally.
    check(source===idle||source===east);
  }
  function ready(){
    check(session.live);
    for(const a of session.cursor.entities){
      if(a.kind!=="rover")continue;
      checkedSource(a.proc.source);
      if(a.proc.source===east&&a.proc.pc===0)
        check(grants.get(a.id)?.policy.move.has(key(a.x+1,a.z)));
    }
  }
  function step(){
    check(session.cursor.tick<Replay.LIMIT);ready();
    for(const g of grants.values())g.window=null;
    session.step();
  }
  return Object.freeze({
    authorize,
    revoke(id){grants.delete(id);},
    compact(id){grants.delete(id);},
    // All trusted edits go through this owner. A move is installed and settled
    // synchronously by blindEast; it cannot be staged as a general guest program.
    edit(c){
      if(c.op==="program")check(c.source===idle);
      check(["add","remove","power","move","terrain","program"].includes(c.op));
      for(const g of grants.values())g.window=null;
      return session.edit(c);
    },
    fork(){invalidate();session.fork();return session.b.id;},
    switchTo(id){invalidate();session.handle({type:"switch",id});},
    archive(){ready();const file=freeze(session.save());archives.add(file);return file;},
    replay(file){invalidate();check(archives.has(file));session.handle({type:"load",file});},
    snapshot(id){return capture(id,[]);},
    observe(id,windows=1){
      check(grants.has(id)&&[1,2].includes(windows)&&session.cursor.tick+4*windows<=Replay.LIMIT);
      const trace=[];
      for(let j=0;j<4*windows;j++){
        const before=view(id);step();trace.push({before,after:view(id)});
      }
      return capture(id,trace);
    },
    read(id,ticket){return live(id,ticket).projection;},
    encode(id,ticket){return JSON.stringify(live(id,ticket).projection);},
    query(id,ticket,expression){
      const v=live(id,ticket);
      check(!v.used);v.used=true;
      check(typeof expression==="string"&&Buffer.byteLength(expression,"utf8")<=256&&[4,8].includes(v.projection.trace.length));
      const hits=[];
      try{
        for(const {before,after} of v.projection.trace){
          const bindings={};
          for(const [root,row] of [["before",before],["after",after]])
            for(const [name,value] of Object.entries(row))bindings[root+"."+name]=value;
          const value=VM.inspect(expression,bindings);
          check(typeof value==="boolean");if(value)hits.push(after.tick);
        }
      }catch{throw Error("unavailable");}
      return freeze(hits);
    },
    blindEast(id){
      const a=get(id),g=grants.get(id);
      check(session.cursor.tick<Replay.LIMIT&&g?.policy.move.has(key(a.x+1,a.z))&&a.energy>=1);
      ready();const x=a.x;
      session.edit({op:"program",id,source:east});
      step();
      return freeze({tick:session.cursor.tick,dx:a.x-x,blocked:a.blocked});
    }
  });
}
module.exports={create,idle};
