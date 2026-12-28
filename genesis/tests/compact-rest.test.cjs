// Isolated candidate. ASCII units, synthetic local stimuli and mock validated receipts.
// No physical rules, model requests or production scheduler are installed.
const test=require("node:test"),assert=require("node:assert/strict");
const body=(E=4,fuel=40)=>({E,fuel,H:0,t:0,ctx:"",epoch:0,phase:"awake",
  job:"none",calls:0,wake:null,restored:0,used:0,spill:0,initial:E});
const C=b=>Math.max(0,10-b.H);
const feedback=b=>({hungry:b.H>0,pressure:b.ctx.length>=8});
const asleep=b=>["light","deep"].includes(b.phase);
function think(b,text){
  // Reserve two units for maintenance; never truncate an accepted entry.
  if(b.phase!=="awake"||!["none","ok"].includes(b.job)||
    feedback(b).pressure||b.ctx.length+text.length>10)return false;
  b.ctx+=text;return true;
}
function sleep(b){
  if(b.phase!=="awake"||!["none","ok"].includes(b.job))return false;
  b.target=Math.ceil(4*C(b)/5);b.phase="light";b.job="pending";
  b.wake=null;b.calls++;return ++b.epoch;
}
function tick(b,t,{reply,pulse=false,work=0,meal}={}){
  if(b.phase==="dead")return;
  assert.equal(t,b.t+1);b.t=t;
  const deep=b.phase==="deep";
  assert.ok(work>=0&&work<=b.E);b.E-=work;b.used+=work;
  // Already-authorized transfer from a finite external stock, never a model action.
  if(meal&&meal.units>0){meal.units--;b.fuel+=4;}
  if(b.fuel){b.fuel--;b.H=Math.max(0,b.H-1);}else b.H++;
  if(deep&&b.fuel&&b.E<C(b)&&b.E<b.target){b.fuel--;b.E++;b.restored++;}
  b.spill+=Math.max(0,b.E-C(b));b.E=Math.min(C(b),b.E);
  assert.equal(b.E+b.spill+b.used,b.initial+b.restored);
  if(!C(b)){b.phase="dead";return;}
  // This boundary cannot affect an interval that has already elapsed.
  if(asleep(b)&&pulse){b.phase="awake";b.wake={t,why:"signal"};}
  if(reply&&reply.id===b.epoch&&b.job==="pending"){
    if(reply.valid===true&&typeof reply.memory==="string"&&
       reply.memory.trim()&&reply.memory.length<=4){
      b.ctx=reply.memory;b.job="ok";
      if(b.phase==="light")b.phase="deep";
    }else{
      b.job="blocked";
      // Retain light physical rest until interruption or explicit fault handling.
    }
  }
  if(b.phase==="deep"&&b.job==="ok"&&b.E>=b.target){
    b.phase="awake";b.wake={t,why:"normal"};
  }
}
const ok=(id=1)=>({id,valid:true,memory:"m"});
function shared(arrival){
  const a=body(),b=body(10),events=[];
  sleep(a);
  for(let t=1;t<=9;t++){
    tick(a,t,{reply:t===arrival?ok():null});
    tick(b,t,{work:1});
    if(t%3===0)assert.ok(think(b,"xx"));
    events.push([a.phase,a.E]);
  }
  return {a,b,events};
}
test("rest | shared ticks, only target timing differs in uncoupled bodies",()=>{
  const early=shared(1),late=shared(4),missing=shared(null);
  assert.deepEqual(early.b,late.b);assert.deepEqual(late.b,missing.b);
  assert.equal(early.b.E,1);assert.equal(early.b.ctx.length,6);
  assert.equal(early.a.wake.t,5);assert.equal(late.a.wake.t,8);
  assert.deepEqual(late.events.slice(0,4),[["light",4],["light",4],["light",4],["deep",4]]);
  assert.equal(missing.a.calls,1);assert.equal(missing.a.restored,0);
});
test("rest | full body still needs accepted memory, no extra deep tick",()=>{
  const b=body(9);sleep(b);
  tick(b,1,{reply:ok(0)});assert.equal(b.phase,"light");
  tick(b,2,{reply:ok()});assert.deepEqual(b.wake,{t:2,why:"normal"});
  assert.equal(b.restored,0);
});
test("rest | interrupt before receipt, no duplicate or retroactive sleep",()=>{
  const b=body();sleep(b);
  tick(b,1,{pulse:true,work:1});assert.equal(b.E,3);
  assert.equal(think(b,"x"),false);assert.equal(sleep(b),false);
  tick(b,2,{reply:ok()});assert.equal(b.phase,"awake");assert.ok(think(b,"x"));
  tick(b,3,{reply:ok()});assert.equal(b.ctx,"mx");assert.equal(b.calls,1);
  assert.deepEqual(b.wake,{t:1,why:"signal"});assert.equal(b.restored,0);
  assert.equal(sleep(b),2);tick(b,4,{reply:ok(1)});assert.equal(b.job,"pending");
});
test("rest | interrupt deep sleep or same-boundary completion exactly once",()=>{
  for(const at of [1,2]){
    const b=body(7);sleep(b);tick(b,1,{reply:ok(),pulse:at===1});
    tick(b,2,{pulse:at===2});
    assert.deepEqual(b.wake,{t:at,why:"signal"});assert.equal(b.restored,at-1);
  }
});
test("rest | real context pressure, quiet ticks alone never impose fatigue",()=>{
  const b=body(5,300);
  for(let i=1;i<=100;i++)tick(b,i);
  assert.equal(C(b),10);assert.equal(feedback(b).pressure,false);
  assert.ok(think(b,"1234567"));assert.equal(think(b,"abcd"),false);
  assert.ok(think(b,"8"));assert.equal(think(b,"9"),false);
  assert.ok(feedback(b).pressure);assert.equal(C(b),10);
  sleep(b);tick(b,101,{reply:ok()});assert.equal(feedback(b).pressure,false);
  assert.equal(think(b,"z"),false);
});
test("rest | shrinking C fakes 80 percent, no food means no recovery",()=>{
  const b=body(6,0);sleep(b);
  tick(b,1,{reply:ok()});tick(b,2);tick(b,3);
  assert.ok(b.E/C(b)>=0.8);assert.ok(b.E<b.target);
  assert.equal(b.wake,null);assert.ok(feedback(b).hungry);
  for(let i=4;i<=10;i++)tick(b,i);
  assert.equal(b.phase,"dead");assert.equal(b.restored,0);
  assert.equal(sleep(b),false);
});
test("rest | finite supply restores only paid units and cannot be reused",()=>{
  const a=body(6,0),b=body(6,0),meal={units:1};
  sleep(a);sleep(b);
  for(const x of [a,b])tick(x,1,{reply:ok()});
  for(const x of [a,b])tick(x,2,{meal});
  tick(a,3);tick(b,3);
  assert.equal(a.E,8);assert.equal(a.fuel,0);assert.equal(a.wake.t,3);
  assert.equal(b.E,6);assert.equal(b.wake,null);assert.equal(meal.units,0);
});
test("rest | failed or unknown Compact never enables recovery or another call",()=>{
  for(const reply of [null,{id:1,valid:false}, {...ok(),memory:""},{...ok(),memory:"12345"}]){
    const b=body(5,12);sleep(b);tick(b,1,{reply});
    for(let t=2;t<=5;t++){tick(b,t);assert.equal(sleep(b),false);}
    assert.equal(b.calls,1);assert.equal(b.restored,0);assert.equal(b.wake,null);
    assert.equal(b.job,reply?"blocked":"pending");
    tick(b,6,{pulse:true});assert.equal(b.phase,"awake");assert.equal(think(b,"x"),false);
  }
});
test("rest | exhaustive small grid checks admission, death and recovery bounds",()=>{
  for(let E=0;E<=10;E++)for(let fuel=0;fuel<=20;fuel++)for(let arrival=0;arrival<=6;arrival++){
    const b=body(E,fuel);sleep(b);
    for(let t=1;t<=12;t++){
      tick(b,t,{reply:arrival===t?ok():null});
      assert.ok(b.E<=C(b)&&b.fuel>=0&&b.restored<=fuel);
      if(!arrival||t<=arrival)assert.equal(b.restored,0);
      if(b.wake){
        assert.ok(arrival&&b.wake.t>=arrival&&b.E>=8&&b.job==="ok");break;
      }
    }
  }
});
test("rest | persistent work can consume all paid recovery, no false timeout success",()=>{
  const b=body(4,100);sleep(b);
  tick(b,1,{reply:ok()});
  for(let t=2;t<=30;t++)tick(b,t,{work:1});
  assert.equal(b.E,4);assert.equal(b.phase,"deep");assert.equal(b.wake,null);
  assert.equal(b.restored,29);assert.equal(b.calls,1);
  tick(b,31,{pulse:true});assert.equal(b.wake.why,"signal");
});
test("rest | baseline nutrition alone leaves no surplus",()=>{
  const b=body(4,1);sleep(b);tick(b,1,{reply:ok()});
  let external=8;
  for(let t=2;t<=9;t++){
    external--;b.fuel++;tick(b,t);
  }
  assert.equal(external,0);assert.equal(C(b),10);assert.equal(b.E,4);
  assert.equal(b.phase,"deep");assert.equal(b.wake,null);
});
