"use strict";
// A single bounded trial. Only the generator body reaches the guest interpreter.
require("../vm.js");require("../world.js");require("../session.js");
const {VM,World:W,Session,Replay}=globalThis.Logos;
const target="rover-003";
function start(obstacle,g2=false){
  const s=new Session(42);
  if(obstacle)s.edit({op:"add",kind:"rock",x:g2?16:15,z:19});
  return s;
}
function observe(s){
  const a=W.get(s.cursor,target);
  return {id:target,tick:s.cursor.tick,...W.inputs(s.cursor,a,false)};
}
function run(source,obstacle,g2){
  const s=start(obstacle,g2),a=W.get(s.cursor,target);
  s.edit({op:"program",id:target,source});
  const trace=[];
  for(let i=0;i<4;i++){
    s.step();W.verify(s.cursor);
    trace.push([a.x,a.z,a.energy,a.blocked,a.proc.status]);
  }
  const file=s.save(), replay=Replay.fingerprint(Replay.recover(file).head)===file.state;
  const expected=g2?(obstacle?[15,15,15,15]:[15,16,17,17]):(obstacle?[14,14,14,14]:[15,16,16,16]);
  const intent=trace.every(([x,z],i)=>x===expected[i]&&z===19);
  const settled=intent&&replay&&trace.every(([x,z,e,blocked,status],i)=>
    !blocked&&status!=="fault"&&status!=="budget"&&e===320-(x-14)-Math.min(i+1,trace.findIndex(t=>t[4]==="done")<0?4:trace.findIndex(t=>t[4]==="done")+1));
  return {trace,intent,settled,replay,file,view:observe(s),moves:a.travel};
}
function assess(q,{postfix=false,g2=false}={}){
  if(q.op==="observe")return observe(start(false));
  if(q.id!==target)return {reference:false};
  const result={reference:true,wrapper:false,compiled:false};
  if(typeof q.source!=="string"||q.source.length>2200)return result;
  const match=q.format==="generator"?/^\s*function\s*\*\s*main\s*\(\s*\)\s*\{([\s\S]*)\}\s*$/.exec(q.source):
    q.format==="body"?[null,q.source]:null;
  if(!match)return result;
  result.wrapper=true;
  const body=match[1];
  try{VM.compile(body,"rover",false,postfix);}
  catch(e){return {...result,diagnostic:e.message};}
  const actual=run(body,false,g2),control=run(body,true,g2);
  return {...result,compiled:true,actual,control,intent:actual.intent&&control.intent,
    settled:actual.settled&&control.settled};
}
function paired(q){
  if(q.op==="observe")return assess(q);
  const strict=assess(q,{g2:true});
  const extended=assess(q,{g2:true,postfix:true});
  const {actual,control,...baseline}=strict;
  if(strict.compiled && JSON.stringify(strict)!==JSON.stringify(extended))
    throw Error("paired evaluator mismatch");
  return {...extended,baseline};
}
module.exports={assess,paired};
if(require.main===module)console.log(JSON.stringify((process.argv[2]==="g2"?paired:assess)(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
