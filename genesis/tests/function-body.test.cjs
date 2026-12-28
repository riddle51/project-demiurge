// Research fixture only. VM is unchanged. Host grants are never supplied by guest code.
const test=require("node:test"),assert=require("node:assert/strict");
require("../vm.js");
const {VM}=globalThis.Logos;
const functions={
  position:{read:["self.x","self.y","self.z"]},
  energy:{read:["self.energy","self.capacity"]},
  passage:{read:["sense.north","sense.east","sense.south","sense.west"]},
  move:{read:["self.blocked"],write:["self.dx","self.dz"]},
  slot:{read:["card.ready","card.blank","self.copyFailed"]},
  save:{write:["self.save"]},load:{write:["self.load"]},
  power:{read:["cell.energy","cell.capacity"]},
  light:{read:["self.light"],write:["self.light"]}
};
const rover=["position","energy","passage","move","slot","save","load"];
const lamp=["power","light","slot","save","load"];
function bindings(grants,dir){
  return [...new Set(grants.flatMap(n=>functions[n][dir]||[]))].sort();
}
// Subtractive test of current compiler output, not a new parser or a grant issuer.
function permitted(source,kind,grants){
  const read=bindings(grants,"read"),write=bindings(grants,"write");
  const legal=e=>!Array.isArray(e)||(e[0]==="get"
    ?!e[1].includes(".")||read.includes(e[1]):e.slice(1).every(legal));
  return VM.current(source,kind).every(i=>legal(i.exp)&&
    (i.op!=="set"||!i.key.includes(".")||write.includes(i.key)));
}
test("function | existing surfaces decompose without adding any VM name",()=>{
  for(const [kind,grants] of [["rover",rover],["lamp",lamp]])
    for(const dir of ["read","write"])
      assert.deepEqual(bindings(grants,dir),VM.fields(kind)[dir].sort());
});
test("function | a copy is source only, same kind can have different rights",()=>{
  const src="if (card.ready) { self.load = true; } yield;";
  assert.ok(permitted(src,"rover",rover));
  assert.ok(permitted(src,"lamp",lamp));
  assert.equal(permitted(src,"rover",["slot","save"]),false);
  assert.equal(permitted(src,"rover",["load"]),false);
  assert.equal(permitted("if (false) { self.dx = 1; } yield;","rover",["slot"]),false);
  assert.equal(permitted("let move = 1; self.dx = move; yield;","rover",["slot"]),false);
});
test("function | context projection cannot be widened by an executable port",()=>{
  const visible={"after.x":18,"after.energy":20};
  assert.equal(VM.inspect("after.x === 18 && after.energy > 0",visible),true);
  let refused=0;
  for(const expr of ["card.ready","after.energy = 5","other.x"])
    try{VM.inspect(expr,visible);}catch{refused++;}
  assert.equal(refused,3);
  assert.equal(visible["after.energy"],20);
});
// A hypothetical combined surface exposes a hazard hidden by the current kind split.
function acceptMove(out,live,balance,open){
  const allowed=bindings(live,"write");
  const actions=[!!(out["self.dx"]||out["self.dz"]),Object.hasOwn(out,"self.light"),
    !!out["self.save"],!!out["self.load"]];
  return Object.keys(out).every(k=>allowed.includes(k))&&actions.filter(Boolean).length===1
    &&actions[0]&&[out['self.dx']??0,out['self.dz']??0].every(Number.isInteger)
    &&Math.abs(out['self.dx']??0)+Math.abs(out['self.dz']??0)===1&&balance>=2&&open; // conservative stub for a test movement, not a lamp tariff
}
test("function | recheck before settlement, composition grants no extra effect",()=>{
  const move={"self.dx":1},both=["move","light"];
  assert.equal(acceptMove(move,both,2,true),true);
  assert.equal(acceptMove(move,["light"],2,true),false);
  assert.equal(acceptMove(move,both,1,true),false);
  assert.equal(acceptMove({"self.dx":2},both,4,true),false);
  assert.equal(acceptMove(move,both,2,false),false);
  assert.equal(acceptMove({...move,"self.light":false},both,2,true),false);
});
// Synthetic committed intervals. No actual audio, model, queue or configurable physiology.
const subject=(phase,fuel,channels)=>({phase,fuel,channels,H:0,C:10,E:4,t:0,
  compact:phase==="light"?"pending":"complete",wake:null,history:[]});
function interval(b,t,sound=0){
  assert.equal(t,b.t+1);b.t=t;
  // Physical deficit evolves independently of whether its signal is perceived.
  if(b.fuel){b.fuel--;b.H=Math.max(0,b.H-1);}else b.H++;
  b.C=Math.max(0,10-b.H);b.E=Math.min(b.C,b.E);
  if(!b.C){b.phase="dead";return;}
  if(!["light","deep"].includes(b.phase))return;
  // Illustrative independent gates. Only the wake boundary survives.
  const hit=(b.channels.includes("hunger")&&b.H>(b.phase==="light"?2:4))||
    (b.channels.includes("hearing")&&sound>(b.phase==="light"?6:8));
  if(hit){b.phase="awake";b.wake=t;b.history.push({t,interrupted:true});}
}
test("function | low hunger still costs capacity, no history, only target wakes",()=>{
  const a=subject("deep",0,["hunger"]),b=subject("deep",10,["hunger"]);
  for(let t=1;t<=4;t++){interval(a,t);interval(b,t);}
  assert.deepEqual([a.H,a.C,a.history.length,a.wake],[4,6,0,null]);
  for(let t=5;t<=7;t++){interval(a,t);interval(b,t);}
  assert.equal(a.wake,5);assert.deepEqual(a.history,[{t:5,interrupted:true}]);
  assert.deepEqual([b.t,b.phase,b.fuel],[7,"deep",3]);
});
test("function | hunger and sound interrupt once, pending Compact remains pending",()=>{
  for(const [channels,sound] of [[["hunger"],0],[["hearing"],7],[["hearing","hunger"],7]]){
    const a=subject("light",0,channels);
    interval(a,1);interval(a,2,6);interval(a,3,sound);
    assert.equal(a.wake,3);assert.equal(a.compact,"pending");
    assert.equal(a.history.length,1);
  }
});
test("function | no recovery alone is not a wake signal, ordinary waits unchanged",()=>{
  for(const a of [subject("deep",20,["hunger"]),subject("deep",0,["hearing"]),
                  subject("observe",0,["hunger","hearing"])]){
    for(let t=1;t<=7;t++)interval(a,t,a.phase==="observe"?12:0);
    assert.equal(a.E<=4,true);assert.equal(a.wake,null);assert.deepEqual(a.history,[]);
  }
});
