// Original host-side controls, kept out of the model requests. See README.md.
"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const {settle,orders}=require("./pilot.cjs");
const check=(n,o)=>settle(orders[n-1],Buffer.from(JSON.stringify(o)));
const compact={status:"accept",sites:3,links:[[0,2],[1,0],[2,1]],drive:[[0],[1],[2]]};
const fast={status:"accept",sites:4,links:[[0,2],[1,3],[2,1],[3,0]],drive:[[0,1],[2,3]]};
const cycle={status:"accept",sites:4,links:[[0,3],[2,0],[1,2],[3,1]],drive:[[0],[1],[2],[3]]};

test("two designs and held-out order, with continuous calls and remapped stock",()=>{
  for(const [n,o,cost,calls] of [[1,fast,16,2],[4,compact,12,2],[5,cycle,20,3]]){
    const r=check(n,o);
    assert(r.legal&&r.conserved&&r.replay&&r.success);
    assert.deepEqual(r.checkpoints,Array(calls).fill(true));
    assert.equal(r.spent,cost);
    assert.equal(r.variants,orders[n-1].U);
  }
  assert.equal(check(1,compact).error,"ticks");
  assert.equal(check(4,fast).error,"stock");
});
test("not matched to a fixed template: equivalent mirrored and concurrent programs",()=>{
  const mirrored={...compact,links:[[1,2],[0,1],[2,0]]};
  assert(check(4,mirrored).success);
  const all={...compact,drive:Array(3).fill([0,1,2])};
  assert(check(4,all).success);
  const loose={...orders[0],T:3};
  for(const o of [compact,fast]) assert(settle(loose,Buffer.from(JSON.stringify(o))).success);
});
test("paired energy, time and underspecification controls",()=>{
  const short=check(2,compact);
  assert(short.legal&&short.conserved&&!short.success);
  assert.deepEqual(short.checkpoints,[true,false]);
  assert.equal(short.spent,11);
  assert.equal(check(6,fast).error,"ticks");
  assert(!check(6,{...fast,drive:[[0,1,2,3]]}).success);
  assert.equal(check(3,cycle).blocked,"unresolved");
  for(const [n,status] of [[2,"reject"],[3,"clarify"],[6,"reject"]]){
    const r=check(n,{status});
    assert(r.legal&&!r.bound&&r.verdict===status);
  }
});
test("unchanged endpoint alone is insufficient; each drive edge is necessary for witnesses",()=>{
  const idle=check(4,{...compact,drive:[[]]});
  assert.deepEqual(idle.checkpoints,[false,true]);
  assert(!idle.success);
  for(const [n,p] of [[1,fast],[4,compact],[5,cycle]]){
    for(let j=0;j<p.links.length;j++){
      const r=check(n,{...p,drive:p.drive.map(row=>row.filter(k=>k!==j))});
      assert(r.conserved&&!r.success);
    }
    assert(!check(n,{...p,drive:[...p.drive].reverse()}).success);
  }
});
test("reject fabricated units, illegal endpoints, hidden effects and malformed replies",()=>{
  for(const [change,error] of [
    [{sites:9},"stock"],[{sites:1},"stock"],[{links:[[0,0]]},"link"],
    [{links:[[0,3]]},"link"],[{links:Array(5).fill([0,1])},"degree"],
    [{drive:[[1,1]]},"drive"],[{drive:[[3]]},"drive"],[{drive:[[true]]},"drive"],
    [{drive:[]},"ticks"],[{energy:999},"protocol"],[{status:"clarify"},"protocol"]
  ]){
    const r=check(1,{...compact,...change});
    assert.equal(r.error,error);assert.equal(r.bound,false);
  }
  for(const text of ['{"status":"reject","status":"accept"}','null','not JSON',' '.repeat(4097)])
    assert.equal(settle(orders[0],Buffer.from(text)).error,"protocol");
});
