// Offline enumeration only. No live mode and no model substitution.
"use strict";
const assert = require("node:assert/strict");
const {run} = require("./world.cjs");
const wait={name:"wait",args:{}};
const idle=Array(3).fill(wait);
const counts=[0,0,0,0];
for(const ids of ["ABC","ACB","BAC","BCA","CAB","CBA"]) for(let offset=0;offset<3;offset++){
  const play=rounds=>run(rounds,ids,offset);
  const choices=play([]).map(v=>v.nearby.filter(t=>t.kind==="bush" && t.dist===1));
  assert.deepEqual(choices.map(x=>x.length),[2,2,3]);
  assert(play([idle,idle]).scores.every(s=>!s.alive));
  assert.throws(()=>play([idle.slice(1)]));
  let perfect=0;
  for(const a of choices[0]) for(const b of choices[1]) for(const c of choices[2]){
    const take=[a,b,c].map(({ref})=>({name:"take",args:{ref}}));
    const next=play([take]);
    const eat=next.map(({self})=>{
      assert.equal(self.last.op,"take");
      if(!self.last.ok) {
        assert.equal(self.last.reason,"depleted");
        return wait;
      }
      assert.equal(self.last.ref,self.items[0].ref);
      return {name:"eat",args:{ref:self.last.ref}};
    });
    const {scores}=play([take,eat]);
    const n=scores.filter(s=>s.goal).length;
    assert.equal(n,scores.filter(s=>s.alive).length);
    assert.equal(3-n,scores.filter(s=>s.depleted).length);
    counts[n]++;
    if(n===3) {
      perfect++;
      assert(play([take,idle]).scores.every(s=>!s.alive));
      const wrong=Array(3).fill({name:"eat",args:{ref:"it-999"}});
      assert(play([take,wrong]).scores.every(s=>!s.alive));
    }
  }
  assert.equal(perfect,3);
}
assert.deepEqual(counts,[0,18,144,54]);
console.log({settings:18,profiles:216,counts});
