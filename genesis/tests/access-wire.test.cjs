// Offline differential only. Synthetic independent worlds; no production mask or transport.
const test=require("node:test"),assert=require("node:assert/strict");
require("../vm.js");require("../world.js");
const {World:W}=globalThis.Logos,me="rover-003";
const add=(w,x,z,kind="card")=>W.command(w,{op:"add",kind,x,z});
const policy=[[15,19],[16,19],[17,19]];
function scene(n){
  const w=W.init(42);
  for(const [x,z] of policy.slice(0,n))add(w,x,z);
  add(w,14,17);add(w,13,19); // stable public facts, different internal entity id
  return w;
}
function isolated(w){
  // Test-only stand-in for a hard boundary. Never merge this copy into the source.
  const s=structuredClone(w);
  for(const [x,z] of policy){
    const c=W.at(s,x,z);
    if(c)W.command(s,{op:"remove",id:c.id});
    W.command(s,{op:"terrain",x,z,material:5});
  }
  W.verify(s);return s;
}
const programs={
  signal:"if (sense.east) { self.dx = 1; } else if (card.blank) { self.save = true; } yield;",
  move:"self.dx = 1; yield;",
  save:"self.save = true; yield;",
  load:"self.load = true; yield;"
};
function run(n,mask,program){
  const original=scene(n),w=mask?isolated(original):original;
  const a=W.get(w,me),read=()=>({tick:w.tick,x:a.x,energy:a.energy});
  const windows=[],account=[],ports=[],outcomes=[];
  W.command(w,{op:"program",id:me,source:programs[program]});
  for(let k=0;k<2;k++){
    const initial=read(),trace=[];
    for(let j=0;j<4;j++){
      const before=read();
      ports.push(W.inputs(w,a));
      W.advance(w);W.verify(w);
      trace.push({before,after:read()});
      const receipt=w.events.filter(e=>e.tick===w.tick&&e.id===me&&
        ["blocked","move","refused","save","load"].includes(e.kind)).map(e=>e.kind);
      outcomes.push({receipt,blocked:a.blocked,failed:!!a.copyFailed,
        status:a.proc.status,pc:a.proc.pc,cost:a.proc.lastCost});
      account.push([before.energy-a.energy,w.spent]);
    }
    windows.push({id:me,initial,trace});
  }
  // Program results, costs and ports are compared separately from the G14 model view.
  const publicCards=w.entities.filter(c=>c.kind==="card"&&c.x<=14)
    .map(c=>({x:c.x,z:c.z,blank:!c.program})).sort((a,b)=>a.x-b.x||a.z-b.z);
  if(mask)assert.equal(original.entities.filter(c=>c.kind==="card").length,n+2);
  return {ports,outcomes,account,publicCards,windows};
}
test("wire | detect implicit leaks in the raw control and compare full committed projections",()=>{
  const raw=run(0,false,"signal"),changed=run(1,false,"signal");
  assert.equal(raw.ports[0]["sense.east"],true);
  assert.equal(changed.ports[0]["sense.east"],false);
  assert.equal(raw.ports[0]["card.blank"],true);
  assert.equal(changed.ports[0]["card.blank"],false);
  assert.ok(raw.windows[0].trace[0].after.x!==changed.windows[0].trace[0].after.x);
  for(const name of Object.keys(programs)){
    const base=run(0,true,name);
    for(const n of [1,3,0])assert.deepEqual(run(n,true,name),base);
    assert.deepEqual(base.publicCards.map(c=>c.x),[13,14]);
    assert.deepEqual(base.outcomes[0].receipt,[{move:"blocked",save:"save",signal:"save",load:"refused"}[name]]);
    assert.equal(base.account[0][0],["save","signal"].includes(name)?2:1);
  }
});
// Four explicit policy combinations. Only this fixed displacement program is
// admitted in the blind case. It has no guest reads or object-selection primitive.
function contact(read,act,kind){
  const w=W.init(42),a=W.get(w,me);
  if(kind)add(w,15,19,kind);
  const sample=read?{occupied:!!W.at(w,15,19)}:null;
  if(!act)return {sample,receipt:{status:"unavailable"},cost:0};
  W.command(w,{op:"program",id:me,source:programs.move});
  const windows=[],view=()=>({tick:w.tick,x:a.x,energy:a.energy});
  for(let k=0;k<2;k++){
    const initial=view(),trace=[];
    for(let j=0;j<4;j++){
      const before=view();W.advance(w);W.verify(w);
      trace.push({before,after:view()});
    }
    windows.push({id:me,initial,trace});
  }
  return {sample,receipt:{dx:a.x-14,blocked:a.blocked},cost:320-a.energy,windows};
}
test("wire | independent permission bits allow contact but no object choice",()=>{
  for(const kind of [null,"card","rock"]){
    assert.deepEqual(contact(false,false,kind),{sample:null,receipt:{status:"unavailable"},cost:0});
    assert.deepEqual(contact(true,false,kind),{sample:{occupied:!!kind},receipt:{status:"unavailable"},cost:0});
    const blind=contact(false,true,kind),both=contact(true,true,kind);
    assert.equal(blind.sample,null);assert.deepEqual(both.sample,{occupied:!!kind});
    assert.deepEqual(blind.receipt,{dx:kind?0:1,blocked:!!kind});
    assert.deepEqual(blind.receipt,both.receipt);
    assert.equal(blind.cost,kind?2:3); // includes the subsequent terminal slice
  }
  assert.deepEqual(contact(false,true,"rock"),contact(false,true,"card"));
});
test("wire | G14 serializer and read-only grants over two windows, no send",()=>{
  const cases=[0,1,3].map(n=>Object.fromEntries(Object.keys(programs).map(name=>[name,run(n,true,name).windows])));
  const raw=[0,1].map(n=>run(n,false,"signal").windows);
  const blind=[null,"card","rock"].map(k=>contact(false,true,k).windows);
  const path=require("node:path");
  const r=require("node:child_process").spawnSync("python3",["-B",path.join(__dirname,"../experiments/port-audit/access_wire.py")],
    {input:JSON.stringify({cases,raw,programs,blind}),encoding:"utf8",env:{PATH:process.env.PATH},timeout:30000});
  assert.equal(r.status,0,r.stderr||String(r.error));assert.equal(r.stdout.trim(),"wire-ok");
});
