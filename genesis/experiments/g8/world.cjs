"use strict";
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,World:W,Replay}=globalThis.Logos;
function evaluate({task,file,windows}){
  if(!["clock","pair"].includes(task)||![0,1,2,4].includes(windows))throw Error("range");
  const rover=task==="pair",id=rover?"rover-003":"lamp-001";
  const s=new Session(42);
  s.handle({type:"load",file});
  if(s.cursor.tick<6||s.cursor.tick%4!==2||s.cursor.tick+4*windows>22)throw Error("tick");
  function view(){
    const input=W.inputs(s.cursor,W.get(s.cursor,id),false);
    return rover?{tick:s.cursor.tick,x:input["self.x"],energy:input["self.energy"]}:
      {tick:s.cursor.tick,light:input["self.light"],energy:input["cell.energy"]};
  }
  const trace=[],status=[];
  for(let i=0;i<windows*4;i++){
    const t=s.cursor.tick+1;
    if(rover&&(t===10||t===15))s.edit({op:"move",id,x:t===10?18:14,z:19});
    if(!rover&&t===15)s.edit({op:"power",id:"cell-002",capacity:100,energy:12});
    const before=view();
    s.step();W.verify(s.cursor);
    trace.push({before,after:view()});
    status.push(W.get(s.cursor,id).proc.status);
  }
  const saved=s.save();
  if(Replay.fingerprint(Replay.recover(saved).head)!==saved.state)throw Error("replay");
  return {file:saved,trace,status,now:{id,...view()}};
}
module.exports={evaluate};
if(require.main===module)console.log(JSON.stringify(evaluate(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
