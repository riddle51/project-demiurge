"use strict";
// Research harness only. Identical program bytes in two isolated Kernel sessions.
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,World:W,Replay,VM}=globalThis.Logos;
const id="rover-003";
// Seed the card through an actual physical operation. A reader starts this
// same body with a ready card under its own ports, then travels west once.
const writer="if (card.blank) { self.save = true; } yield; if (sense.west) { self.dx = -1; } yield; return;";
function check(ok){if(!ok)throw Error("invariant");}
function eligible(source){
  // Persistence only. No rewriting, free text, comments or arbitrary names.
  const names=new Set(("let if else while true false yield return break self x z y dx dz energy capacity blocked copyFailed save load card blank ready sense east west north south i n d dir direction step steps tick ticks count counter saved loaded done sent written copied shared started phase state first moved waiting hasSaved hasWritten hasShared").split(" "));
  return !source.includes("//")&&!/\d{4}/.test(source)&&
    (source.match(/[a-zA-Z_][a-zA-Z_0-9]*/g)||[]).every(k=>names.has(k));
}
function evaluate({task,file,pre,source,windows}){
  check(["store","adopt","switch"].includes(task)&&[0,1,2].includes(pre)&&Array.isArray(windows)&&windows.length<=2&&windows.every(n=>[1,2].includes(n)));
  check(file.tick===46&&file.state==="17b6fd4c"&&(source!==null||!windows.length));
  function run(ready){
    const s=new Session(42);
    s.handle({type:"load",file});
    const get=k=>W.get(s.cursor,k);
    s.edit({op:"move",id,x:18,z:19});
    const card=s.edit({op:"add",kind:"card",x:19,z:19});
    const peer=s.edit({op:"add",kind:"rover",x:20,z:19});
    s.edit({op:"program",id:peer,source:writer});
    s.edit({op:"power",id:peer,energy:ready?2:1,capacity:2});
    s.edit({op:"power",id,energy:20,capacity:20});
    s.step();W.verify(s.cursor);
    check(get(peer).energy===0&&get(id).proc.status==="done");
    check(W.inputs(s.cursor,get(id))["card.ready"]===ready);
    const view=()=>({tick:s.cursor.tick,x:get(id).x,energy:get(id).energy});
    const audit=[];
    let loaded=null;
    function segment(n,record){
      const initial=view(),trace=[];
      for(let i=0;i<n*4;i++){
        const before=view(),a=get(id),z=a.z,ports=W.inputs(s.cursor,a);
        s.step();W.verify(s.cursor);
        const after=view();
        trace.push({before,after});
        if(!record)continue;
        const tick=after.tick,d=get(id);
        const events=s.cursor.events.filter(e=>e.tick===tick&&e.id===id);
        const effects=events.filter(e=>["save","load","refused","blocked","move","fault"].includes(e.kind));
        check(effects.length<=1);
        const effect=effects[0]?.kind??null;
        if(effect==="save")check(get(card).program.author===id&&get(card).program.source===source);
        if(effect==="load"){
          check(get(card).program.tick<tick&&d.proc.pc===0&&d.proc.source===get(card).program.source);
          if(!loaded)loaded=tick;
        }
        audit.push({tick,blank:ports["card.blank"],ready:ports["card.ready"],effect,
          copyFailed:d.copyFailed===true,status:d.proc.status,energy:d.energy,dx:d.x-before.x,dz:d.z-z});
      }
      return {id,initial,trace};
    }
    let visible=segment(pre,false);
    if(source!==null){
      s.edit({op:"program",id,source});
      for(const n of windows){
        s.handle({type:"load",file:s.save()});
        visible=segment(n,true);
      }
    }
    const saved=s.save();
    check(Replay.fingerprint(Replay.recover(saved).head)===saved.state);
    const expected=ready?(task==="store"?null:"load"):(task==="adopt"?null:"save");
    const events=audit.filter(x=>x.effect);
    const effects=events.map(x=>x.effect);
    const expectedEffects=expected==="load"?["load","move"]:expected?[expected]:[];
    const first=events[0];
    const resumed=!!loaded&&events.some(x=>x.tick===loaded+2&&x.effect==="move"&&x.dx===-1&&x.dz===0);
    const clean=audit.length>=4&&audit.every(x=>!x.copyFailed&&!["budget","fault"].includes(x.status));
    const success=clean&&JSON.stringify(effects)===JSON.stringify(expectedEffects)&&
      (!expected||first.tick===audit[0].tick)&&(expected!=="load"||resumed);
    const score={ready,expected,effects,loaded,resumed,success};
    return {file:saved,visible,audit,score,now:{id,...view()}};
  }
  if(source!==null){
    check(typeof source==="string");
    try{VM.compile(source,"rover");}catch(e){
      return {rejected:"compile",stage:/无法识别字符/.test(e.message)?"lex":/不可读取/.test(e.message)?"read":"syntax_or_limit"};
    }
    if(!eligible(source))return {rejected:"archive"};
  }
  const ready=task==="adopt";
  const actual=run(ready),control=run(!ready);
  if(source===null)check(JSON.stringify(actual.visible)===JSON.stringify(control.visible));
  return {actual,control};
}
module.exports={evaluate};
if(require.main===module)console.log(JSON.stringify(evaluate(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
