// Baseline observations plus an isolated host-only binding example, not guest APIs.
const test=require("node:test"),assert=require("node:assert/strict");
require("../vm.js");require("../world.js");
const {World:W}=globalThis.Logos;
const actor="rover-003";
const add=(s,kind,x)=>W.command(s,{op:"add",kind,x,z:19});
const install=(s,id,source)=>W.command(s,{op:"program",id,source});
const step=s=>{W.advance(s);W.verify(s);};
test("boundary | true at both sensors does not reserve a shared destination",()=>{
  const s=W.init(42),peer=add(s,"rover",16);
  install(s,actor,"self.dx = 1; yield;");
  install(s,peer,"self.dx = -1; yield;");
  const a=W.get(s,actor),b=W.get(s,peer);
  assert.equal(W.inputs(s,a)["sense.east"],true);
  assert.equal(W.inputs(s,b)["sense.west"],true);
  step(s);
  assert.equal([a,b].filter(x=>x.x===15).length,1);
  assert.equal([a,b].filter(x=>x.blocked).length,1);
  assert.equal(a.energy+b.energy,637);
});
test("boundary | direct load cannot see a same-tick save, later opt-in restarts",()=>{
  const s=W.init(42),card=add(s,"card",15),peer=add(s,"rover",16);
  const src="self.save = true; yield;";
  install(s,actor,src);install(s,peer,"while (true) { self.load = true; yield; }");
  step(s);
  const b=W.get(s,peer);
  assert.equal(W.get(s,card).program.source,src);
  assert.equal(b.copyFailed,true);assert.equal(b.energy,319);
  step(s);
  assert.equal(b.proc.source,src);assert.equal(b.proc.pc,0);
  assert.equal(b.energy,317);assert.equal(b.copyFailed,false);
});
test("boundary | current pending save resolves the slot at submission, not assignment",()=>{
  const s=W.init(42),first=add(s,"card",15);
  const src="let i = 0; if (card.blank) { self.save = true; } while (i < 17) { i++; } yield;";
  install(s,actor,src);step(s);
  const a=W.get(s,actor);
  assert.equal(a.proc.status,"budget");assert.equal(a.proc.pending["self.save"],true);
  assert.equal(W.get(s,first).program,null);
  // Only the researcher can replace a card in this world.
  W.command(s,{op:"remove",id:first});
  const replacement=add(s,"card",15);assert.ok(first!==replacement);
  step(s);
  assert.equal(W.get(s,replacement).program.source,src);
  assert.equal(a.energy,317);
});
test("boundary | termination can submit movement, a fault discards pending writes",()=>{
  for(const [src,x,status] of [["self.dx = 1;",15,"done"],
    ["self.dx = 1; self.dz = 1; yield;",14,"fault"]]){
    const s=W.init(42);install(s,actor,src);step(s);const b=W.get(s,actor);
    assert.equal(b.x,x);assert.equal(b.proc.status,status);
    const E=b.energy;step(s);assert.equal(b.energy,E);
  }
});
// Research-only, one-use object selection for a non-reusable identity in a branch.
// The ledger owns the actor, target and scope. The caller only supplies a local direction.
function select(s,owner,dx,branch){
  const a=W.get(s,owner);
  if(!a||![-1,1].includes(dx))return null;
  const target=W.at(s,a.x+dx,a.z);
  if(target?.kind!=="card"||target.y!==a.y)return null;
  const expected=target.id;
  let spent=false;
  return (live,current,who,authorized)=>{
    if(spent||branch!==current||owner!==who)return false;
    spent=true;
    const b=W.get(live,owner);
    if(!authorized||!b||b.energy<2)return false;
    const c=W.at(live,b.x+dx,b.z);
    return c?.id===expected&&c.y===b.y&&c.program===null;
  };
}
test("boundary | bound object rejects replacement, cross-use, revocation and double use",()=>{
  const s=W.init(42),id=add(s,"card",15);
  add(s,"card",13);
  assert.equal(W.adjacentCard(s,W.get(s,actor)),null);
  const pick=()=>select(s,actor,1,"live");
  const check=pick(),old=pick();
  assert.equal(check(s,"fork",actor,true),false);
  assert.equal(check(s,"live","lamp-001",true),false);
  assert.equal(check(s,"live",actor,true),true);
  assert.equal(check(s,"live",actor,true),false);
  assert.equal(pick()(s,"live",actor,false),false);
  W.command(s,{op:"remove",id});add(s,"card",15);
  assert.equal(old(s,"live",actor,true),false);
  assert.equal(pick()(s,"live",actor,true),true);
});
