"use strict";
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,World:W,Replay}=globalThis.Logos;
function evaluate({task,file,windows}){
  if(!["clock","pair"].includes(task)||![0,1,2].includes(windows))throw Error("range");
  const rover=task==="pair",id=rover?"rover-003":"lamp-001";
  const s=new Session(42);
  s.handle({type:"load",file});
  if(s.cursor.tick!==(rover?38:34)||file.state!==(rover?"2b0aeba3":"ebb160db"))throw Error("tick");
  function view(){
    const input=W.inputs(s.cursor,W.get(s.cursor,id),false);
    return rover?{tick:s.cursor.tick,x:input["self.x"],energy:input["self.energy"]}:
      {tick:s.cursor.tick,light:input["self.light"],energy:input["cell.energy"]};
  }
  const initial=view(),trace=[];
  const shifts={39:13,40:12,41:17,42:15,43:13,44:12,46:16};
  for(let i=0;i<windows*4;i++){
    const t=s.cursor.tick+1;
    if(rover&&Object.hasOwn(shifts,t))s.edit({op:"move",id,x:shifts[t],z:19});
    if(!rover&&(t===35||t===36||t===39))s.edit({op:"power",id:"cell-002",capacity:100,energy:t===35?4:t===36?2:5});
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
