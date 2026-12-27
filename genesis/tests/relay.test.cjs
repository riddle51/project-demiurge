// Offline intervention from the archived G12 endpoint. No model or new ports.
const test=require("node:test"),assert=require("node:assert/strict");
require("../vm.js");require("../world.js");require("../session.js");
const {Session,World:W,Replay}=globalThis.Logos;
const {query}=require("../experiments/g12/query.cjs");
const seed=require("../experiments/g12/pair-46.json");
const id="rover-003";
const loader="while (true) { if (card.ready) { self.load = true; } yield; }";
const code="while (true) { if (card.blank) { self.save = true; } else if (sense.east) { self.dx = 1; } yield; }";
function run(mode){
  const s=new Session(42);
  s.handle({type:"load",file:seed});
  const card=s.edit({op:"add",kind:"card",x:19,z:19});
  const donor=s.edit({op:"add",kind:"rover",x:18,z:19});
  s.edit({op:"power",id:donor,energy:mode==="relay"?20:1,capacity:20});
  s.edit({op:"program",id:donor,source:code});
  s.edit({op:"program",id,source:mode==="local"?
    "yield; self.save = true; yield; while (true) { if (sense.east) { self.dx = 1; } yield; }":loader});
  const get=k=>W.get(s.cursor,k);
  function view(){
    const input=W.inputs(s.cursor,get(id),false);
    return {tick:s.cursor.tick,x:input["self.x"],energy:input["self.energy"]};
  }
  const initial=view(),trace=[],audit=[];
  for(let i=0;i<8;i++){
    const before=view();
    s.step();W.verify(s.cursor);
    trace.push({before,after:view()});
    audit.push({card:get(card).program?.tick??null,installed:get(id).proc.source===code,
      capacity:get(id).capacity,donor:get(donor).energy});
    if(i===1){
      const saved=s.save();
      s.handle({type:"load",file:saved});
    }
  }
  const file=s.save();
  assert.equal(Replay.fingerprint(Replay.recover(file).head),file.state);
  assert.deepEqual(file,require("../experiments/relay/"+mode+".json"));
  const visible={id,initial,trace};
  const answer=query({visible,expression:"after.x > before.x"}).result;
  return {file,visible,audit,answer};
}
test("relay | save, later load, resume under receiver energy and ports",()=>{
  const a=run("relay"),b=run("low");
  assert.deepEqual(a.audit.map(x=>x.card),Array(8).fill(47));
  assert.deepEqual(a.audit.map(x=>x.installed),[false,...Array(7).fill(true)]);
  assert.ok(a.audit.every(x=>x.capacity===320));
  assert.equal(a.audit[0].donor,18);
  assert.deepEqual(a.visible.trace.map(r=>r.after.energy),[316,314,312,310,308,306,304,303]);
  assert.deepEqual(a.answer.hits,[49,50,51,52,53]);
  assert.ok(b.audit.every(x=>!x.installed&&x.card===null&&x.donor===0));
  assert.deepEqual(b.answer.hits,[]);
  assert.equal(b.visible.trace.at(-1).after.energy,309);
});
test("relay | identical local observations cannot establish program provenance",()=>{
  const a=run("relay"),b=run("local");
  assert.deepEqual(b.visible,a.visible);
  assert.deepEqual(b.answer,a.answer);
  assert.ok(b.audit.every(x=>!x.installed));
  assert.equal(b.audit[1].card,48);
  assert.notEqual(b.file.state,a.file.state);
});
