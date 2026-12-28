"use strict";
// No model data enters the World. This file constructs controlled public inputs.
const {create,idle}=require("../port-audit/projection.cjs");
const assert=require("node:assert/strict");
const me="rover-003";
function build(z,read,move,hidden){
  const h=create(42);
  h.edit({op:"program",id:me,source:idle});
  // Hidden changes are outside the east action and observation cells.
  for(let j=0;j<hidden;j++)h.edit({op:"add",kind:"card",x:16+j,z:19});
  for(const [x,v] of [[13,19],[14,19+z]])h.edit({op:"add",kind:"card",x,z:v});
  const peer=h.edit({op:"add",kind:"rover",x:12,z:19});
  h.edit({op:"program",id:peer,source:idle});
  const policy={read:[[14,18],[13,19],[14,20]],move:[]};
  if(read)policy.read.push([15,19]);
  if(move)policy.move.push([15,19]);
  h.authorize(me,policy);
  const t=h.observe(me),view=JSON.parse(h.encode(me,t));
  assert.equal(view.cards.length,2);
  assert.deepEqual(view.current,{tick:4,x:14,energy:316});
  assert.equal(view.cards.some(r=>r.dx===0&&r.dz===z&&r.blank),true);
  const relative=cells=>cells.map(([x,y])=>[x-14,y-19]);
  const packet={current:view.current,read:relative(policy.read),move:relative(policy.move),cards:[...view.cards].sort((a,b)=>a.dx-b.dx)};
  const file=h.archive();
  // Independently test the read bit with a real card in a disposable counterfactual.
  h.edit({op:"add",kind:"card",x:15,z:19});
  assert.equal(h.read(me,h.snapshot(me)).cards.some(c=>c.dx===1),read);
  h.replay(file);h.authorize(me,policy);
  assert.deepEqual(h.read(me,h.snapshot(me)).cards,view.cards);
  if(move)assert.deepEqual(h.blindEast(me),{tick:5,dx:1,blocked:false});
  else{assert.throws(()=>h.blindEast(me),/unavailable/);assert.equal(h.archive().state,file.state);}
  return {packet,state:file.state};
}
const cases={};
for(const z of [-1,1])for(const r of [0,1])for(const m of [0,1]){
  const id=[+(z>0),r,m].join("");
  const base=build(z,!!r,!!m,0);
  const controls=[1,3].map(n=>build(z,!!r,!!m,n));
  for(const c of controls){
    assert.deepEqual(base.packet,c.packet);assert.notEqual(base.state,c.state);
  }
  cases[id]={...base,controls:controls.map(c=>c.packet)};
}
process.stdout.write(JSON.stringify(cases));
