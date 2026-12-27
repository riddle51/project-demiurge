"use strict";
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,World:W,Replay}=globalThis.Logos;
function evaluate({task,file,windows}){
  if(!["clock","pair"].includes(task)||![0,1,2].includes(windows))throw Error("range");
  const rover=task==="pair",id=rover?"rover-003":"lamp-001";
  const s=new Session(42);
  s.handle({type:"load",file});
  if(s.cursor.tick!==(rover?42:38)||file.state!==(rover?"164c771d":"2b4beca7"))throw Error("tick");
  function view(){
    const input=W.inputs(s.cursor,W.get(s.cursor,id),false);
    return rover?{tick:s.cursor.tick,x:input["self.x"],energy:input["self.energy"]}:
      {tick:s.cursor.tick,light:input["self.light"],energy:input["cell.energy"]};
  }
  const initial=view(),trace=[];
  const shifts={43:16,44:19,45:17,46:20,47:14,48:16,49:13,50:17};
  for(let i=0;i<windows*4;i++){
    const t=s.cursor.tick+1;
    if(rover&&Object.hasOwn(shifts,t))s.edit({op:"move",id,x:shifts[t],z:19});
    if(!rover&&(t===39||t===42||t===45))s.edit({op:"power",id:"cell-002",capacity:100,energy:t===39?6:t===42?9:11});
    const before=view();
    s.step();W.verify(s.cursor);
    trace.push({before,after:view()});

  }
  const saved=s.save();
  if(Replay.fingerprint(Replay.recover(saved).head)!==saved.state)throw Error("replay");
  return {file:saved,visible:{id,initial,trace}};
}
module.exports={evaluate};
if(require.main===module)console.log(JSON.stringify(evaluate(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
