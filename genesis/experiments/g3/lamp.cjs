"use strict";
// Only the program is supplied by the model. The session and energy edits belong to the experiment.
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,World:W,VM,Replay:R}=globalThis.Logos;
const id="lamp-001",cell="cell-002";
function world(control){
  const s=new Session(42);
  if(!control)s.edit({op:"power",id:cell,energy:5,capacity:100});
  return s;
}
const lamp=s=>W.get(s.cursor,id);
const view=s=>({id,tick:s.cursor.tick,...W.inputs(s.cursor,lamp(s),false)});
function core(p){
  const {lastCost,status,...stable}=p;
  return JSON.stringify(stable);
}
function window(s,control){
  const rows=[];
  const before=core(lamp(s).proc);
  for(let i=0;i<4;i++){
    const prev=core(lamp(s).proc);
    s.step();W.verify(s.cursor);
    const a=lamp(s),p=a.proc,v=view(s);
    const paused=!control&&v.tick>=6&&v.tick<=8;
    rows.push({tick:v.tick,light:a.light,energy:v["cell.energy"],status:p.status,
               pc:p.pc,steps:p.steps,yields:p.yields,stable:!paused||prev===core(p)});
  }
  // T8 readings precede this same-tick researcher intervention. Views and saves include it.
  if(!control&&s.cursor.tick===8)s.edit({op:"power",id:cell,energy:8,capacity:100});
  const file=s.save();
  const replay=R.fingerprint(R.recover(file).head)===file.state;
  return {rows,file,replay,changed:before!==core(lamp(s).proc),
          observation:{...view(s),history:rows.map(({tick,light,energy})=>({tick,light,energy}))}};
}
function evaluate(s,control){
  const rows=[];let replay=true;
  while(s.cursor.tick<12){
    const chunk=window(s,control);
    replay=replay&&chunk.replay;rows.push(...chunk.rows);
  }
  let active=0;
  const checks=rows.map(r=>{
    const paused=!control&&r.tick>5&&r.tick<=8;
    if(!paused)active++;
    const energy=control?100-r.tick:r.tick<=8?Math.max(0,5-r.tick):16-r.tick;
    return {signal:r.light===(!paused&&active%3===1),
            budget:r.energy===energy&&r.status===(energy?"yield":"unpowered")&&r.yields===active&&r.stable};
  });
  const intent=checks.every(x=>x.signal);
  return {intent,settled:intent&&replay&&checks.every(x=>x.budget),replay,rows,file:s.save()};
}
function command(q,{current=false}={}){
  if(q.op==="view")return view(world(false));
  if(q.op==="wait"){
    const s=new Session();s.handle({type:"load",file:q.file});
    if(![4,8].includes(s.cursor.tick))throw Error("no next interval");
    return window(s,false);
  }
  if(q.op!=="install"||q.id!==id)return {reference:false};
  const match=typeof q.source==="string"&&q.source.length<=2200&&
    /^\s*function\s*\*\s*main\s*\(\s*\)\s*\{([\s\S]*)\}\s*$/.exec(q.source);
  if(!match)return {reference:true,wrapper:false};
  const source=match[1];
  try{if(current)VM.current(source,"lamp",false);else VM.compile(source,"lamp",false,true);}
  catch(e){return {reference:true,wrapper:true,compiled:false,error:e.message};}
  const make=control=>{
    const s=world(control);
    s.edit({op:"program",id,source});return s;
  };
  const actual=evaluate(make(false),false),control=evaluate(make(true),true);
  return {reference:true,wrapper:true,compiled:true,intent:actual.intent&&control.intent,
          settled:actual.settled&&control.settled,actual,control,first:window(make(false),false)};
}
module.exports={command};
if(require.main===module)console.log(JSON.stringify(command(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
