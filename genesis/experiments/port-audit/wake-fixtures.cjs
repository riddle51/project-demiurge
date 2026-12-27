"use strict";
// Offline fixtures. Neither the raw snapshot nor the archive goes to a provider.
require("../../vm.js");require("../../world.js");require("../../session.js");
const {World:W,Replay}=globalThis.Logos;
const assert=require("node:assert/strict");
const id="rover-003";
function sample(s){
  const i=W.inputs(s,W.get(s,id));
  const select=(root,names)=>Object.fromEntries(names.map(k=>{
    const b=i[root+"."+k];assert.equal(typeof b,"boolean");return [k,b];
  }));
  return {id,tick:s.tick,card:select("card",["blank","ready"]),
    sense:select("sense",["north","south","east","west"]),
    self:select("self",["blocked","copyFailed"])};
}
function arm(name){
  const file=require("../g14/adopt-pre-"+name+".json");
  const s=Replay.recover(file).head;
  assert.equal(Replay.fingerprint(s),file.state);
  const current=sample(s);
  const card=W.adjacentCard(s,W.get(s,id));
  W.command(s,{op:"remove",id:card.id});
  W.verify(s);
  const updated=sample(s);
  assert.equal(current.tick,updated.tick);
  assert.equal(current.card.ready,name==="actual");
  assert.equal(current.card.blank,name==="control");
  assert.deepEqual(updated.card,{blank:false,ready:false});
  const read=()=>({tick:s.tick,x:W.get(s,id).x,energy:W.get(s,id).energy});
  const next={id,initial:read(),trace:[]};
  for(let k=0;k<4;k++){const before=read();W.advance(s);next.trace.push({before,after:read()});}
  return {current,updated,next,last:sample(s)};
}
console.log(JSON.stringify(["actual","control"].map(arm)));
