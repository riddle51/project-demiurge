"use strict";
// Researcher-only offline analysis. No model endpoint, unrestricted JS eval or world writes.
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Replay,World,VM}=globalThis.Logos;
const fs=require("node:fs"),path=require("node:path");
function check(ok){if(!ok)throw Error("invalid evidence");}
function project(task,value){
  const {tick,energy}=value;
  check(Number.isSafeInteger(tick)&&Number.isSafeInteger(energy));
  if(task==="pair"){
    check(Number.isSafeInteger(value.x));
    return {tick,x:value.x,energy};
  }
  check(task==="clock"&&typeof value.light==="boolean");
  return {tick,light:value.light,energy};
}
// Derive only the same initial device projection used by the frozen adapter.
// Replaying the start file does not advance any later tick.
function initial(study,task){
  const suffix=study==="g8"?"g7/"+task+"-actual.json":"g8/"+task+"-columns-22.json";
  const file=JSON.parse(fs.readFileSync(path.join(__dirname,"..",suffix),"utf8"));
  const head=Replay.recover(file).head,rover=task==="pair";
  const actor=World.get(head,rover?"rover-003":"lamp-001");
  const v=World.inputs(head,actor,false);
  return project(task,rover?{tick:head.tick,x:v["self.x"],energy:v["self.energy"]}:
    {tick:head.tick,light:v["self.light"],energy:v["cell.energy"]});
}
function prefix(study,slot,rows,start=initial){
  check(study==="g8"||study==="g9");
  const stop=rows.findIndex(r=>r.slot===slot&&r.transport==="reserved");
  check(stop>=0);
  const {task,style,tick}=rows[stop];
  check(["pair","clock"].includes(task));
  check((study==="g8"?["rows","columns"]:["plain","enum"]).includes(style));
  const first=project(task,start(study,task));
  check(first.tick===(study==="g8"?6:22));
  let last=first,open=null,accepted=null,pending=null;
  const segments=[];
  for(const r of rows.slice(0,stop)){
    if(r.task!==task||r.style!==style)continue;
    // This reader covers the no-compact G8/G9 paths only. Never bridge a context reset.
    check(r.phase!=="dream"&&r.compact_bytes===undefined&&r.outcome!=="invalid_interval");
    if(r.transport==="reserved"){
      check(open===null&&pending===null&&r.tick===last.tick);
      open=r.slot;
    }else if(r.transport==="response"){
      check(open===r.slot&&r.protocol===true&&r.http===200&&r.decision==="observe");
      pending=open;open=null;
    }else if(r.interval){
      check(study==="g9"&&pending!==null&&accepted===null&&r.interval.accepted);
      accepted=r.interval.windows;
    }else if(r.trace){
      check(pending!==null&&[1,2].includes(r.windows)&&r.trace.length===4*r.windows);
      check(study==="g8"||r.windows===accepted);
      const readings=[];
      for(const pair of r.trace){
        const before=project(task,pair.before),after=project(task,pair.after);
        check(before.tick===last.tick&&after.tick===before.tick+1);
        readings.push({before,after});
        last=after;
      }
      check(last.tick===r.tick);
      segments.push({slot:pending,readings});
      pending=accepted=null;
    }else check(false);
  }
  const end=study==="g8"?22:34;
  check(tick===last.tick&&tick<=end&&open===null&&pending===null);
  return {study,slot,task,style,first,segments,end};
}
function load(study,slot){
  check(["g8","g9"].includes(study)&&Number.isSafeInteger(slot));
  const rows=fs.readFileSync(path.join(__dirname,"..",study,"journal.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
  return prefix(study,slot,rows);
}
function bindings(task,previous,before,after){
  const result={};
  for(const [name,snapshot] of Object.entries({previous,before,after})){
    for(const [field,value] of Object.entries(project(task,snapshot)))result[name+"."+field]=value;
  }
  return result;
}
function query(context,expression){
  const {study,slot,task,first,segments,end}=context;
  const hits=[];
  let last=project(task,first),from=last.tick;
  check(typeof expression==="string"&&expression.length<=256&&segments.length<=4);
  for(const segment of segments){
    for(const {before,after} of segment.readings){
      check(last.tick===before.tick&&after.tick===before.tick+1&&after.tick<=end);
      const hit=VM.inspect(expression,bindings(task,last,before,after));
      check(typeof hit==="boolean");
      if(hit)hits.push({tick:after.tick,observationSlot:segment.slot});
      last=after;
    }
  }
  const complete=last.tick===end;
  return {study,slot,task,from,through:last.tick,observed:last.tick-from,complete,
          count:complete?hits.length:null,hits};
}
module.exports={load,prefix,query};
if(require.main===module){
  try{
    const [study,slot,expr]=process.argv.slice(2);
    const c=load(study,Number(slot));
    console.log(JSON.stringify(expr===undefined?c:query(c,expr),null,2));
  }catch{
    console.error("Invalid archive, slot or expression. See evidence/README.md.");
    process.exitCode=1;
  }
}
