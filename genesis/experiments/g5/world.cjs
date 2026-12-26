"use strict";
// A fixed semantic contract; only the experiment adapter chooses how it is rendered.
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,VM,World:W,Replay}=globalThis.Logos;
function evaluate(q){
  if(!["band","home"].includes(q.task))throw Error("task");
  const lamp=q.task==="band",kind=lamp?"lamp":"rover",id=lamp?"lamp-001":"rover-003";
  const device=s=>W.get(s.cursor,id);
  function edit(s,n){
    if(lamp)s.edit({op:"power",id:"cell-002",capacity:100,energy:n});
    else s.edit({op:"move",id,x:n,z:19});
  }
  function init(){const s=new Session(42);if(lamp)edit(s,6);return s;}
  function view(s){
    const a=device(s);
    return {id,tick:s.cursor.tick,...W.inputs(s.cursor,a,false)};
  }
  if(q.op==="view")return view(init());
  if(q.op!=="install"||q.id!==id)return {reference:false};
  const score={reference:true,wrapper:false,compiled:false};
  const src=q.source;
  if(typeof src!=="string"||src.length>2200)return score;
  const m=q.format==="generator"?/^\s*function\s*\*\s*main\s*\(\s*\)\s*\{([\s\S]*)\}\s*$/.exec(src):
    q.format==="body"&&!/\bfunction\b/.test(src.replace(/\/\/[^\n]*/g,""))?[src,src]:null;
  if(!m)return score;
  score.wrapper=true;
  const source=m[1];
  try{VM.current(source,kind,false);}
  catch(e){return {...score,error:e.message};}
  function run(control){
    const s=init(),trace=[];
    s.edit({op:"program",id,source});
    let intent=true,resources=true,count=0;
    for(let t=1;t<=6;t++){
      if(t===4)edit(s,lamp?(control?3:8):(control?14:18));
      const before=view(s);
      s.step();W.verify(s.cursor);
      const after=view(s),a=device(s),p=a.proc;
      const e=before["cell.energy"],x=before["self.x"];
      const right=lamp?after["self.light"]===(e>=4&&e<=6):
        after["self.x"]===x+Math.sign(16-x)&&after["self.z"]===before["self.z"];
      intent=intent&&right;
      count+=Number(lamp?after["self.light"]:after["self.x"]===16);
      const energy=lamp?after["cell.energy"]:after["self.energy"];
      const cost=lamp?1:1+Number(x!==16);
      resources=resources&&!a.blocked&&p.yields===t&&p.status===(energy?"yield":"unpowered")&&
        (lamp?e:before["self.energy"])-energy===cost;
      trace.push({before,after});
    }
    const file=s.save(),replay=Replay.fingerprint(Replay.recover(file).head)===file.state;
    return {trace,file,intent,resources,replay,settled:intent&&resources&&replay,
      expected:{id,count,energy:W.power(s.cursor,device(s)).energy,matched:Number(intent)}};
  }
  const actual=run(false),control=run(true);
  return {...score,compiled:true,actual,control,intent:actual.intent&&control.intent,settled:actual.settled&&control.settled};
}
module.exports={evaluate};
if(require.main===module)console.log(JSON.stringify(evaluate(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
