// Original offline counterexamples only. See PREFLIGHT.md. No old answers or tasks.
"use strict";
const assert = require("node:assert/strict");
const Bench = require("../../../../g22/base.cjs");
const budget=5;
const fresh=()=>new Bench(2,Array.from({length:3},()=>({span:2,load:2,resistance:1})),budget);

// Host-owned promises, set independently of the candidate. 0 is inlet, 1 outlet.
// null means unobserved. "Loose" contracts below are intentional ablations.
const delayed=[{size:1,at:[0,1]}];
const selective=[{size:1,at:[1,1]},{size:2,at:[0,0]}];
const early={narrow:false,drive:[[2],[]]};
const onTime={narrow:false,drive:[[],[2]]};
const sieve={narrow:true,drive:[[2],[]]};

// Already legal hand-written builds. Each use is only a sequence of driven links.
function execute(b,plan,size){
  b.bind(0); b.bind(1);
  if(plan.narrow) b.form(2,1);
  b.bind(2,0,1);
  b.seed("cargo",0,size,1);
  const at=[];
  let moves=0;
  for(const active of plan.drive){
    moves+=b.tick(active).length;
    const s=b.snapshot();
    assert.equal(s.loc.length,1);
    const [[id,site]]=s.loc;
    assert.equal(id,"cargo");
    assert.deepEqual(s.occupied,[[site,id]]);
    assert.deepEqual(s.bound,[0,1,2]);
    assert.equal(s.spent,3+Number(plan.narrow)+moves);
    assert.equal(s.spent+s.E,budget);
    at.push(site);
  }
  return at;
}

function preview(plan,contract,limit=4){
  if(!contract?.length) return {status:"unknown",ticks:0};
  let ticks=0;
  for(const probe of contract){
    if(ticks+plan.drive.length>limit) return {status:"unknown",ticks};
    const actual=execute(fresh(),plan,probe.size);
    ticks+=actual.length;
    const index=probe.at.findIndex((goal,i)=>goal!==null && actual[i]!==goal);
    if(index!==-1) return {status:"counterexample",ticks,size:probe.size,
      tick:index+1,expected:probe.at[index],actual:actual[index]};
  }
  return {status:"covered",ticks};
}

function admit(world,plan,contract,size,limit){
  const result=preview(plan,contract,limit);
  if(result.status!=="covered" || !contract.some(probe=>probe.size===size)){
    return {result,committed:false};
  }
  return {result,committed:true,actual:execute(world,plan,size)};
}

function compare(name,plan,contract,weak){
  const direct=fresh(), guarded=fresh(), start=guarded.snapshot();
  const loose=preview(plan,weak);
  assert.equal(loose.status,"covered");
  const {result,committed}=admit(guarded,plan,contract,contract.at(-1).size);
  assert.equal(committed,false);
  assert.equal(result.status,"counterexample");
  // Use the failing input to measure the cost if legality alone admitted this plan.
  const actual=execute(direct,plan,result.size);
  assert.equal(actual[result.tick-1],result.actual);
  assert.deepEqual(guarded.snapshot(),start);
  console.log({name,weak:loose.status,...result,withoutGate:direct.snapshot().spent,
    unitsBound:direct.snapshot().bound.length,withGate:guarded.snapshot().spent});
}
compare("premature release",early,delayed,[{size:1,at:[null,1]}]);
compare("oversize leak",early,selective,[selective[0]]);
for(const [plan,contract] of [[onTime,delayed],[sieve,selective]]){
  const world=fresh();
  const {result,committed,actual}=admit(world,plan,contract,1);
  assert.equal(result.status,"covered");
  assert(committed);
  assert.deepEqual(actual,contract[0].at);
  console.log({control:result.status,previewTicks:result.ticks,spent:world.snapshot().spent});
}
for(const [contract,size,cap] of [[selective,1,1],[null,1,4],[delayed,2,4]]){
  const world=fresh(), start=world.snapshot();
  const decision=admit(world,onTime,contract,size,cap);
  assert(!decision.committed);
  assert.deepEqual(world.snapshot(),start);
}
