"use strict";
const assert=require("node:assert/strict");
const {audit}=require("./world.cjs");
const old=require("../multicreature-continuous/replay.json").status.world;
const wait={name:"wait",args:{}};
const move=direction=>({name:"move",args:{direction}});
const idle=[wait,wait,wait];

for(const arm of ["V","H"]) {
  const path=[move("north"),move("north"),move("south")];
  function play(script) {
    const rounds=[];
    let state=audit(arm,rounds);
    for(const triple of script) {
      rounds.push(triple.map((op,i)=>{
        const view=state.views.at(-1)[i],w=state.frames.at(-1);
        if(typeof op==="number") {
          const b=w.bushes.get("plant"+op), me=w.bodies.get("ABC"[i]);
          const local=view.nearby.find(o=>o.kind==="bush" && o.dx===b.x-me.x && o.dz===b.z-me.z);
          assert(local && local.dist===1);
          return {name:"take",args:{ref:local.ref}};
        }
        if(op==="eat") return {name:"eat",args:{ref:view.self.last.ref}};
        return op;
      }));
      state=audit(arm,rounds);
    }
    return state.report;
  }
  const eat=Array(3).fill("eat");
  const reserve=[3,4,5], n=arm==="V"?1:2;
  const walk=Array(n).fill(path), tail=Array(2-n).fill(idle);
  const all=play([[1,2,0],eat,...walk,reserve,eat,...tail]);
  assert(all.actors.every(a=>a.meals.length===2 && a.alive));
  const lost=play([[0,0,0],[1,2,1],...walk,reserve,eat,...tail]);
  for(let t=0;t<2;t++)
    assert.deepEqual(JSON.parse(JSON.stringify(lost.rounds[t].settlements)),old.rounds[t].settlements);
  assert.deepEqual(lost.actors.map(a=>a.collisions),[[],[0],[0,1]]);
  assert(lost.actors.every(a=>a.alive && a.meals.length===1));
  assert.deepEqual(lost.rounds[1].access[2].wins,[]);
  for(const [i,a] of lost.rounds[2].access.entries()) {
    const b="plant"+(i+3);
    assert.equal(a.steps[b],n+2);
    assert.equal(a.visible.includes(b),arm==="V");
    assert(a.within.includes(b));
    assert(lost.rounds[3].access[i].visible.includes(b));
  }
  assert.equal(all.rounds[n+3].access[0].category,"exhausted");
  const late=play([...Array(5).fill(idle),[0,0,0]]);
  assert.deepEqual(late.summary.censored,["B","C"]);
  assert.equal(late.summary.survivors,0);
  console.log(arm, "six meals feasible, double-loss prefix recovered",lost.rounds[2].access);
}
