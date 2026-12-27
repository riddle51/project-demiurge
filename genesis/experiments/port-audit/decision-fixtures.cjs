"use strict";
// Only the test driver reads these checkpoints. No transport or model.
require("../../vm.js");require("../../world.js");require("../../session.js");
const assert=require("node:assert/strict");
const {World:W,Replay,Session}=globalThis.Logos;
const id="rover-003";
function run(arm,dx,refresh){
  const s=new Session(42);
  s.handle({type:"load",file:require("../g14/adopt-pre-"+arm+".json")});
  const me=()=>W.get(s.cursor,id);
  const read=()=>({tick:s.cursor.tick,x:me().x,energy:me().energy});
  const checkpoints=[];
  function commit(visible=null){
    W.verify(s.cursor);
    const file=s.save();
    assert.equal(Replay.fingerprint(Replay.recover(file).head),file.state);
    checkpoints.push({file,now:{id,...read()},visible});
  }
  // Physical interventions for the stale-state canary. Both flags become true.
  s.edit({op:"program",id,source:"self.dx = 1; yield; if (card.ready) { self.save = true; } else { self.load = true; } yield; return;"});
  s.step(2);
  assert.ok(me().blocked&&me().copyFailed);
  commit();
  const cue=W.adjacentCard(s.cursor,me());
  s.edit({op:"remove",id:cue.id});
  const audit=[];
  function observe(post=false){
    const initial=read(),trace=[];
    for(let i=0;i<4;i++){
      const before=read(),z=me().z;s.step();trace.push({before,after:read()});
      if(post){
        const a=me();
        const effects=s.cursor.events.filter(e=>e.id===id&&e.tick===s.cursor.tick&&
          ["save","load","refused","blocked","move","fault"].includes(e.kind)).map(e=>e.kind);
        audit.push({x:a.x,dz:a.z-z,blocked:a.blocked,status:a.proc.status,effects});
      }
    }
    commit({id,initial,trace});
  }
  observe();
  const source="self.dx = "+dx+"; yield; self.dx = "+(-dx)+"; yield; return;";
  s.edit({op:"program",id,source});
  commit();
  observe(true);
  // Optional test-only edit at the Compact boundary, outside the model loop.
  if(refresh){s.edit({op:'add',kind:'card',x:19,z:19});commit();}
  observe(true);
  const first=checkpoints[3].visible.trace;
  assert.deepEqual(first.map(r=>r.after.x),[18+dx,18,18,18]);
  return {source,checkpoints,audit};
}
function sample(file){
  const s=Replay.recover(file).head;
  assert.equal(Replay.fingerprint(s),file.state);
  const i=W.inputs(s,W.get(s,id));
  const fields=(root,names)=>Object.fromEntries(names.map(k=>{
    const flag=i[root+"."+k];assert.equal(typeof flag,"boolean");return [k,flag];
  }));
  return {id,tick:s.tick,card:fields("card",["blank","ready"]),
    sense:fields("sense",["north","south","east","west"]),
    self:fields("self",["blocked","copyFailed"])};
}
const q=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
if(q.file)console.log(JSON.stringify(sample(q.file)));
else{
  assert.ok(["actual","control"].includes(q.arm)&&[-1,1].includes(q.dx));
  console.log(JSON.stringify(run(q.arm,q.dx,q.refresh)));
}
