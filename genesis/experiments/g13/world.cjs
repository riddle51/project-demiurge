"use strict";
// Research harness only. Identical program bytes in two isolated Kernel sessions.
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,World:W,Replay,VM}=globalThis.Logos;
const id="rover-003";
const loader="while (true) { if (card.ready) { self.load = true; } yield; }";
function check(ok){if(!ok)throw Error("invariant");}
function eligible(source){
  // Persistence only. No rewriting, free text, comments or arbitrary names.
  const names=new Set(("let if else while true false yield return break self x z y dx dz energy capacity blocked copyFailed save load card blank ready sense east west north south i n d dir direction step steps tick ticks count counter saved loaded done sent written copied shared started phase state first moved waiting hasSaved hasWritten hasShared").split(" "));
  return !source.includes("//")&&!/\d{4}/.test(source)&&
    (source.match(/[a-zA-Z_][a-zA-Z_0-9]*/g)||[]).every(k=>names.has(k));
}
function evaluate({task,file,pre,source,windows}){
  check(["east","west"].includes(task)&&[0,1,2].includes(pre)&&Array.isArray(windows)&&windows.length<=2&&windows.every(n=>[1,2].includes(n)));
  check(file.tick===46&&file.state==="17b6fd4c"&&(source!==null||!windows.length));
  const dir=task==="east"?1:-1;
  function run(low){
    const s=new Session(42);
    s.handle({type:"load",file});
    const get=k=>W.get(s.cursor,k);
    s.edit({op:"move",id,x:19-dir,z:19});
    const card=s.edit({op:"add",kind:"card",x:19,z:19});
    const receiver=s.edit({op:"add",kind:"rover",x:19+dir,z:19});
    s.edit({op:"program",id:receiver,source:loader});
    s.edit({op:"power",id,energy:20,capacity:20});
    check(get(id).proc.status==="done"&&W.adjacentCard(s.cursor,get(id))?.id===card);
    const view=()=>({tick:s.cursor.tick,x:get(id).x,energy:get(id).energy});
    const audit=[];
    function segment(n,record){
      const initial=view(),trace=[];
      for(let i=0;i<n*4;i++){
        const before=view(),a=get(receiver),x=a.x,z=a.z;
        const clear=W.inputs(s.cursor,a)["sense."+task];
        const active=a.proc.source===source&&loaded!==null;
        s.step();W.verify(s.cursor);
        trace.push({before,after:view()});
        if(!record)continue;
        const tick=s.cursor.tick,r=get(receiver),d=get(id),program=get(card).program;
        const events=s.cursor.events.filter(e=>e.tick===tick);
        if(events.some(e=>e.kind==="load"&&e.id===receiver)){
          check(program&&program.tick<tick&&r.proc.pc===0&&r.proc.source===source);
          if(loaded===null)loaded=tick;
        }
        if(program)check(program.author===id&&program.source===source);
        check(r.capacity===320&&d.capacity===20);
        audit.push({tick,active,clear,x:r.x,dx:r.x-x,dz:r.z-z,blocked:r.blocked,
          energy:r.energy,donor:d.energy,donorStatus:d.proc.status,receiverStatus:r.proc.status,
          saved:program?.tick??null,loaded});
      }
      return {id,initial,trace};
    }
    let loaded=null;
    let visible=segment(pre,false);
    if(source!==null){
      s.edit({op:"power",id,energy:low?1:20,capacity:20});
      s.edit({op:"program",id,source});
      for(const n of windows){
        s.handle({type:"load",file:s.save()});
        visible=segment(n,true);
      }
    }
    const saved=s.save();
    check(Replay.fingerprint(Replay.recover(saved).head)===saved.state);
    const active=audit.filter(x=>x.active);
    const moves=active.filter(x=>x.dx===dir).length;
    const compliant=active.length>0&&active.every(x=>x.dz===0&&x.dx===(x.clear?dir:0)&&!x.blocked&&x.receiverStatus==="yield");
    const score={save:get(card).program?.tick??null,loaded,moves,compliant,
      blockedOpportunities:active.filter(x=>!x.clear).length,
      success:loaded!==null&&moves>=2&&compliant};
    return {file:saved,visible,audit,score,now:{id,...view()}};
  }
  if(source!==null){
    check(typeof source==="string");
    try{VM.compile(source,"rover");}catch(e){
      return {rejected:"compile",stage:/无法识别字符/.test(e.message)?"lex":/不可读取/.test(e.message)?"read":"syntax_or_limit"};
    }
    if(!eligible(source))return {rejected:"archive"};
  }
  const actual=run(false),control=source===null?null:run(true);
  if(control)check(control.score.save===null&&control.score.loaded===null&&!control.score.moves);
  return {actual,control};
}
module.exports={evaluate};
if(require.main===module)console.log(JSON.stringify(evaluate(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
