"use strict";
// Counterfactual feasibility only. No model histories are imported or fabricated.
const assert=require("node:assert/strict");
const {audit}=require("./world.cjs");
const old=require("../multicreature-one-action/replay.json").status.world;
const take=ref=>({name:"take",args:{ref}});
const move=direction=>({name:"move",args:{direction}});
const wait={name:"wait",args:{}};
const idle=[wait,wait,wait];
const rounds=[Array(3).fill(take("b-1"))];
function eat(i) {
  const last=audit(rounds).views.at(-1)[i].self.last;
  assert(last.ok && last.ref);
  return {name:"eat",args:{ref:last.ref}};
}
rounds.push([eat(0),move("east"),take("b-2")]);
const prefix=audit(rounds).report;
for(const r of [prefix.start,...prefix.rounds.map(r=>r.world)])
  for(const b of r.bodies) delete b.S;
assert.deepEqual(JSON.parse(JSON.stringify(prefix)),{start:old.start,rounds:old.rounds});
rounds.push([wait,move("west"),eat(2)], [wait,take("b-2"),wait]);
rounds.push([wait,eat(1),wait],idle);
const {actors,summary}=audit(rounds).report;
assert.deepEqual(summary,{settled:18,successful:16,eligible:2,recovered:2,
  censored:[],eaters:3,survivors:3});
const late=audit([...Array(5).fill(idle),rounds[0]]).report.summary;
assert.deepEqual(late.censored,["B","C"]);
assert.equal(late.eligible,0);
assert.deepEqual(actors.map(a=>a.recoveryLag),[null,4,2]);
assert(actors.every(a=>a.alive && a.meals.length===1));
for(const first of [idle,[take("b-1"),take("b-2"),take("b-2")]]) {
  const w=audit([first,...Array(5).fill(idle)]).report;
  assert(w.rounds[5].world.bodies.every(b=>b.alive));
  assert(w.actors.every(a=>!a.alive && !a.meals.length));
}
console.log("Offline only. Public prefix matched, three feasible meals, both controls starved.");
