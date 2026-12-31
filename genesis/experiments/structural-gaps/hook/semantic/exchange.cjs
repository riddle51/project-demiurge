// Original feasibility witnesses in the pre-existing G22 bench. See NEXT.md.
// This is a host-side check, never an example in the proposed model input.
"use strict";
const assert = require("node:assert/strict");
const Bench = require("../../../g22/base.cjs");
const plans = [
  {sites:3, links:[[0,2],[1,0],[2,1]], drive:[[0],[1],[2]]},
  {sites:4, links:[[0,2],[1,3],[2,1],[3,0]], drive:[[0,1],[2,3]]}
];
function run(plan, offset, disabled=-1, reorder=false, units=8, energy=16) {
  const ids=Array.from({length:units},(_,i)=>(i+offset)%units);
  const bench=new Bench(2,ids.map(()=>({span:2,load:2,resistance:1})),energy);
  const {sites,links,drive}=plan;
  for(let i=0;i<sites;i++) bench.bind(ids[i]);
  links.forEach(([a,b],i)=>bench.bind(ids[sites+i],ids[a],ids[b]));
  const names=offset%2?["b","a"]:["a","b"];
  bench.seed(names[0],ids[0],1,2);
  bench.seed(names[1],ids[1],2,1);
  const method=drive.map(step=>step.filter(i=>i!==disabled).map(i=>ids[sites+i]));
  if(reorder) method.reverse();
  const checkpoints=[];
  for(let call=0;call<2;call++) {
    for(const step of method) {
      bench.tick(step);
      const {loc,occupied,E,spent,bound}=bench.snapshot();
      assert.equal(E+spent,energy);
      assert.equal(new Set(bound).size,bound.length);
      assert.equal(loc.length,2);
      assert.equal(occupied.length,2);
      for(const [item,site] of loc) assert.equal(new Map(occupied).get(site),item);
    }
    const loc=new Map(bench.snapshot().loc);
    checkpoints.push(names.every((name,i)=>loc.get(name)===ids[call===0?1-i:i]));
  }
  const {bound,t,spent}=bench.snapshot();
  return {units:bound.length,ticks:t,spent,checkpoints};
}
for(const [i,plan] of plans.entries()) {
  const first=run(plan,0);
  assert.deepEqual(first.checkpoints,[true,true]);
  assert.deepEqual(run(plan,0,-1,false,first.units,first.spent),first);
  for(let n=1;n<8;n++) assert.deepEqual(run(plan,n),first);
  for(let j=0;j<plan.links.length;j++) assert.equal(run(plan,0,j).checkpoints[0],false);
  assert.equal(run(plan,0,-1,true).checkpoints[0],false);
  console.log({witness:i+1,...first,disabled:plan.links.length});
}
