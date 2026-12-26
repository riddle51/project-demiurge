"use strict";
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,World:W,Replay}=globalThis.Logos;
function evaluate({task,file,windows}){
  if(!["clock","pair"].includes(task)||![0,1,2,3].includes(windows))throw Error("range");
  const rover=task==="pair",id=rover?"rover-003":"lamp-001";
  const s=new Session(42);
  s.handle({type:"load",file});
  if(s.cursor.tick<22||s.cursor.tick%4!==2||s.cursor.tick+4*windows>34)throw Error("tick");
  function view(){
    const input=W.inputs(s.cursor,W.get(s.cursor,id),false);
    return rover?{tick:s.cursor.tick,x:input["self.x"],energy:input["self.energy"]}:
      {tick:s.cursor.tick,light:input["self.light"],energy:input["cell.energy"]};
  }
  const trace=[],status=[];
  for(let i=0;i<windows*4;i++){
    const t=s.cursor.tick+1;
    if(rover&&(t===25||t===28))s.edit({op:"move",id,x:t===25?17:14,z:19});
    if(!rover&&t===29)s.edit({op:"power",id:"cell-002",capacity:100,energy:9});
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
