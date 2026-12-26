"use strict";
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,VM,World:W,Replay}=globalThis.Logos;
function evaluate(q){
  const id="lamp-001",device=s=>W.get(s.cursor,id);
  function edit(s,energy){s.edit({op:"power",id:"cell-002",capacity:100,energy});}
  function init(){const s=new Session(42);edit(s,9);return s;}
  function view(s){return {id,tick:s.cursor.tick,...W.inputs(s.cursor,device(s),false)};}
  if(q.op==="view")return view(init());
  if(q.op!=="install"||q.id!==id)return {reference:false,code:"target"};
  const score={reference:true,wrapper:false,compiled:false};
  if(typeof q.source!=="string"||q.source.length>2200)return {...score,code:"source_size"};
  const m=/^\s*function\s*\*\s*main\s*\(\s*\)\s*\{([\s\S]*)\}\s*$/.exec(q.source);
  if(!m)return {...score,code:"wrapper"};
  score.wrapper=true;
  const source=m[1];
  try{VM.current(source,"lamp",false);}
  catch(e){
    return {...score,code:/^L\d+ 不可写入 /.test(e.message)?"write_access":
      /^L\d+ 不可读取 /.test(e.message)?"read_access":"compile"};
  }
  function run(control){
    const s=init(),trace=[],status=[];
    s.edit({op:"program",id,source});
    let prev=null,intent=true,resources=true,count=0;
    for(let t=1;t<=6;t++){
      if(t===3)edit(s,control?5:12);
      if(t===5)edit(s,control?4:7);
      const before=view(s),e=before["cell.energy"];
      s.step();W.verify(s.cursor);
      const after=view(s),a=device(s),p=a.proc;
      const lit=after["self.light"];
      intent=intent&&lit===(prev!==null&&e>prev);
      prev=e;
      count+=Number(lit);
      resources=resources&&!a.blocked&&p.yields===t&&p.status==="yield"&&e-after["cell.energy"]===1;
      trace.push({before,after});status.push(p.status);
    }
    const file=s.save(),replay=Replay.fingerprint(Replay.recover(file).head)===file.state;
    return {trace,status,file,intent,resources,replay,settled:intent&&resources&&replay,
      expected:{id,count,energy:W.power(s.cursor,device(s)).energy,matched:Number(intent)}};
  }
  const actual=run(false),control=run(true);
  return {...score,compiled:true,actual,control,intent:actual.intent&&control.intent,settled:actual.settled&&control.settled};
}
module.exports={evaluate};
if(require.main===module)console.log(JSON.stringify(evaluate(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
