"use strict";
// Two independent tasks; decisions do not mutate the other case. No new world commands.
require("../../vm.js");require("../../world.js");require("../../session.js");
const {World:W,VM,Session,Replay:R}=globalThis.Logos;
function command(q){
  const rover=q.case==="patrol";
  if(!rover&&q.case!=="signal")throw Error("unknown case");
  const id=rover?"rover-003":"lamp-001",kind=rover?"rover":"lamp",initial=rover?6:5;
  const actor=s=>W.get(s.cursor,id);
  const power=(s,energy)=>s.edit({op:"power",id:rover?id:"cell-002",energy,capacity:rover?320:100});
  const start=control=>{const s=new Session(42);if(!control)power(s,initial);return s;};
  const view=s=>({id,tick:s.cursor.tick,...W.inputs(s.cursor,actor(s),false)});
  const stable=p=>{const {status,lastCost,...rest}=p;return JSON.stringify(rest);};
  function advance(s,control){
    const rows=[],history=[];
    for(let i=0;i<4;i++){
      const a=actor(s),before=stable(a.proc),e=W.power(s.cursor,a).energy;
      s.step();W.verify(s.cursor);
      const p=a.proc,tick=s.cursor.tick,energy=W.power(s.cursor,a).energy;
      const reading={tick,energy,...(rover?{x:a.x,z:a.z,blocked:a.blocked}:{light:a.light})};
      history.push(reading);
      rows.push({...reading,startEnergy:e,status:p.status,yields:p.yields,pc:p.pc,steps:p.steps,
                 frozen:before===stable(p)});
    }
    if(!control&&s.cursor.tick===8)power(s,12);
    const file=s.save();
    return {rows,file,replay:R.fingerprint(R.recover(file).head)===file.state,
            observation:{...view(s),history}};
  }
  if(q.op==="view")return view(start(false));
  if(q.op==="wait"){
    const s=new Session();s.handle({type:"load",file:q.file});
    if(![4,8].includes(s.cursor.tick))throw Error("invalid continuation");
    return advance(s,false);
  }
  if(q.op!=="install"||q.id!==id)return {reference:false};
  const m=typeof q.source==="string"&&q.source.length<=2200&&
    /^\s*function\s*\*\s*main\s*\(\s*\)\s*\{([\s\S]*)\}\s*$/.exec(q.source);
  if(!m)return {reference:true,wrapper:false};
  const source=m[1],score={reference:true,wrapper:true,compiled:false,legacy:false};
  let old;
  try{old=VM.compile(source,kind,false,true);score.legacy=true;}
  catch(e){score.legacyError=e.message;}
  let code;
  try{code=VM.current(source,kind,false);}
  catch(e){if(old)throw Error("compatibility regression");return {...score,error:e.message};}
  if(old&&JSON.stringify(old)!==JSON.stringify(code))throw Error("instruction mismatch");
  function make(control){
    const s=start(control);
    s.edit({op:"program",id,source});return s;
  }
  function evaluate(control){
    const s=make(control),rows=[];
    let replay=true;
    for(let i=0;i<3;i++){
      const r=advance(s,control);rows.push(...r.rows);replay=replay&&r.replay;
    }
    let n=0,energy=control?(rover?320:100):initial,lit=false,intent=true,budget=true;
    for(const r of rows){
      if(!control&&r.tick===9)energy=12;
      const active=energy>0;
      if(active){
        n++;
        lit=energy>=4&&n%2===0;
        energy-=rover?2:1;
      }
      const x=14+[0,1,2,1][n%4];
      intent=intent&&(rover?r.x===x&&r.z===19:r.light===(lit&&energy>0));
      budget=budget&&r.energy===energy&&r.yields===n&&!r.blocked&&
         (active||r.frozen)&&r.status===(energy>0?"yield":"unpowered");
    }
    const count=rows.filter(r=>rover?r.x===16:r.light).length;
    return {intent,settled:intent&&budget&&replay,replay,rows,file:s.save(),
            expected:{id,count,energy:rows.at(-1).energy}};
  }
  const actual=evaluate(false),control=evaluate(true);
  return {...score,compiled:true,actual,control,intent:actual.intent&&control.intent,
          settled:actual.settled&&control.settled,first:advance(make(false),false)};
}
module.exports={command};
if(require.main===module)console.log(JSON.stringify(command(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
