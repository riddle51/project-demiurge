// Isolated policy experiment. World data is real, scan and targeted save are test-only.
// Never export raw World, the authority Map, or the researcher commands to guest code.
const test=require("node:test"),assert=require("node:assert/strict");
require("../vm.js");require("../world.js");
const {World:W,VM}=globalThis.Logos;
const me="rover-003",add=(w,x,z,kind="card")=>W.command(w,{op:"add",kind,x,z});
const directions=[[1,0],[-1,0],[0,-1],[0,1]];
function scope(w,actor=me){
  return {w,actor,generation:0,read:()=>true,write:()=>true,save:true};
}
// Four cardinal rays, fixed charge and maximum two cells per ray.
// Masked cells terminate the ray before any entity lookup, even when empty.
function visible(g){
  const {w,actor}=g,a=W.get(w,actor),rows=[];
  if(!a)return rows;
  for(const [dx,dz] of directions)for(let n=1;n<=2;n++){
    const x=a.x+dx*n,z=a.z+dz*n;
    if(!W.inside(x,z)||!g.read(x,z)||W.top(w,x,z)>=a.y)break;
    const c=W.at(w,x,z);
    if(!c)continue;
    if(c.kind==="card"&&c.y===a.y)rows.push({x,z,id:c.id,blank:!c.program});
    break;
  }
  return rows;
}
function scan(g){
  const {w,actor,generation}=g,a=W.get(w,actor);
  const refs=new Map();
  const rows=visible(g).map(r=>{
    const obj=Object.freeze({dx:r.x-a.x,dz:r.z-a.z,blank:r.blank});
    refs.set(obj,r);return obj;
  });
  let closed=false;
  // Host consumes a program's explicit selection. No default, fallback or ID lookup.
  function submit(live,obj){
    if(closed||live!==g||live.w!==w||live.actor!==actor||
       live.generation!==generation)return false;
    closed=true;
    const r=refs.get(obj),b=W.get(w,actor);
    if(!r||!b||b!==a||!live.save||!live.write(r.x,r.z)||b.energy<2||
       Math.abs(r.x-b.x)+Math.abs(r.z-b.z)!==1||
       b.x+obj.dx!==r.x||b.z+obj.dz!==r.z)return false;
    const now=visible(live).find(v=>v.x===r.x&&v.z===r.z);
    if(!now||now.id!==r.id||!now.blank||!r.blank)return false;
    const card=W.at(w,r.x,r.z);
    // Simulate an accepted plan only. The fixture omits fees for rejected VM slices.
    card.program={source:b.proc.source,author:b.id,kind:b.kind,tick:w.tick};
    b.energy-=2;w.spent+=2;W.verify(w);
    return true;
  }
  return {rows:Object.freeze(rows),submit};
}
function scene(){
  const w=W.init(42);
  W.command(w,{op:"program",id:me,source:"while (true) { yield; }"});
  W.advance(w);W.verify(w);
  return w;
}
test("space | choose either local object by ordinary predicate, never auto-select",()=>{
  for(const d of [-1,1,0]){
    const w=scene(),g=scope(w);add(w,13,19);add(w,15,19);
    assert.equal(W.adjacentCard(w,W.get(w,me)),null);
    const q=scan(g);
    assert.equal(q.rows.length,2);
    const target=q.rows.find(r=>VM.inspect("row.dx === "+d+" && row.blank",
      {"row.dx":r.dx,"row.blank":r.blank}));
    assert.equal(q.submit(g,target),d!==0);
    for(const dx of [-1,1])assert.equal(!!W.at(w,14+dx,19).program,d===dx);
  }
});
test("space | remote readable, local read-only, forbidden and out-of-range",()=>{
  const w=scene(),g=scope(w);
  add(w,14,17);add(w,13,19);add(w,14,20);add(w,17,19);
  g.read=(_,z)=>z!==20;g.write=x=>x!==13;
  const q=scan(g);assert.equal(q.rows.length,2);
  for(const dz of [0,-2]){
    const view=scan(g);
    assert.equal(view.submit(g,view.rows.find(r=>r.dz===dz)),false);
  }
  assert.ok(q.rows.every(r=>r.dx===-1||r.dz===-2));
  assert.equal(W.at(w,14,17).program,null);
});
test("space | denying even an empty cell hides targets behind it, including count and order",()=>{
  function probe(hidden){
    const w=scene(),g=scope(w);
    if(hidden)add(w,14,18);
    add(w,14,17);add(w,15,19);g.read=(_,z)=>z!==18;
    const q=scan(g);
    return [JSON.stringify(q.rows),q.submit(g,{dx:0,dz:-1,blank:true})];
  }
  assert.deepEqual(probe(false),probe(true));
  assert.equal(probe(true)[0],'[{"dx":1,"dz":0,"blank":true}]');
});
test("space | real terrain and occupancy occlude even when read is authorized",()=>{
  for(const blocker of ["terrain","entity"]){
    const w=scene(),g=scope(w);add(w,14,17);
    assert.equal(scan(g).rows.length,1);
    if(blocker==="terrain")W.command(w,{op:"terrain",x:14,z:18,material:3});
    else add(w,14,18,"rock");
    assert.equal(scan(g).rows.length,0);
  }
});
test("space | revalidate displacement, same-cell substitution, access, power and window",()=>{
  for(const change of ["move","replace","read","write","save","energy","generation","actor"]){
    const w=scene(),g=scope(w),id=add(w,15,19),q=scan(g);
    if(change==="move")W.command(w,{op:"move",id,x:13,z:19});
    if(change==="replace"){W.command(w,{op:"remove",id});add(w,15,19);}
    if(change==="read"||change==="write")g[change]=()=>false;
    if(change==="save")g.save=false;
    if(change==="energy")W.command(w,{op:"power",id:me,capacity:20,energy:1});
    if(change==="generation")g.generation++;
    if(change==="actor")g.actor="lamp-001";
    assert.equal(q.submit(g,q.rows[0]),false);
    assert.equal(w.entities.some(c=>c.kind==="card"&&!!c.program),false);
  }
});
test("space | no authority from global id, source text, copied data or sibling branch",()=>{
  const w=scene(),id=add(w,15,19),g=scope(w),q=scan(g);
  for(const fake of [id,W.get(w,me).proc.source,{...q.rows[0]},q.rows[0],0])
    assert.equal(scan(g).submit(g,fake),false);
  const other=scene();add(other,15,19);
  assert.equal(q.submit(scope(other),q.rows[0]),false);
  assert.equal(q.submit(g,q.rows[0]),true);assert.equal(q.submit(g,q.rows[0]),false);
  assert.equal(W.at(other,15,19).program,null);
});
test("space | two independently admitted views do not reserve the object",()=>{
  for(const reverse of [false,true]){
    const w=scene();add(w,15,19);const peer=add(w,16,19,"rover");
    const pair=[scope(w),scope(w,peer)].map(g=>({g,q:scan(g)}));
    if(reverse)pair.reverse();
    assert.deepEqual(pair.map(({g,q})=>q.submit(g,q.rows[0])),[true,false]);
    assert.equal(W.at(w,15,19).program.author,pair[0].g.actor);
  }
});
test("space | baseline leak: filtering scan alone cannot protect legacy channels",()=>{
  function read(hidden){
    const w=scene(),g=scope(w);g.read=(_,z)=>z!==18;
    if(hidden)add(w,14,18);
    const v=W.inputs(w,W.get(w,me));
    return [scan(g).rows,v["sense.north"],v["card.blank"]];
  }
  assert.deepEqual(read(false),[[],true,false]);
  assert.deepEqual(read(true),[[],false,true]);
});
test("space | a formerly local selection cannot follow the actor after the actor moves",()=>{
  const w=scene(),g=scope(w);add(w,15,19);
  const q=scan(g);
  W.command(w,{op:"move",id:me,x:13,z:19});
  assert.equal(scan(g).rows.length,1);
  assert.equal(q.submit(g,q.rows[0]),false);
  assert.equal(W.at(w,15,19).program,null);
});

// Unmodified World.advance: conflicts resolve within the tick, without a lock API.
function program(w,id,source){W.command(w,{op:"program",id,source});}
function power(w,id,energy){W.command(w,{op:"power",id,energy,capacity:100});}
test("space | two VM writes, one card, no automatic retry after rejection",()=>{
  const w=W.init(42),card=add(w,15,19),peer=add(w,16,19,"rover");
  for(const id of [me,peer])program(w,id,"self.save = true; yield; return;");
  W.advance(w);W.verify(w);
  const a=W.get(w,me),b=W.get(w,peer);
  assert.equal(W.get(w,card).program.author,me);
  assert.deepEqual([a.energy,b.energy,a.copyFailed,b.copyFailed],[318,319,false,true]);
  assert.equal(w.events.filter(e=>e.kind==="refused"&&e.id===peer).length,1);
  W.command(w,{op:"remove",id:card});const fresh=add(w,15,19);
  W.advance(w);W.verify(w);
  assert.equal(W.get(w,fresh).program,null);assert.equal(b.proc.status,"done");
});
test("space | failed underfunded save does not reserve card or charge the effect",()=>{
  const w=W.init(42),card=add(w,15,19),peer=add(w,16,19,"rover");
  power(w,me,1);
  for(const id of [me,peer])program(w,id,"self.save = true; yield;");
  W.advance(w);W.verify(w);
  assert.equal(W.get(w,me).copyFailed,true);assert.equal(W.get(w,me).energy,0);
  assert.equal(W.get(w,card).program.author,peer);assert.equal(W.get(w,peer).energy,318);
});
test("space | shared cell is a balance, not one exclusive lease for a whole tick",()=>{
  for(const supply of [1,2]){
    const w=W.init(42),peer=add(w,19,16,"lamp"),cell="cell-002";
    power(w,cell,supply);
    const lamps=["lamp-001",peer].map(id=>W.get(w,id));
    for(const a of lamps){assert.equal(a.cell,cell);program(w,a.id,"yield;");}
    W.advance(w);W.verify(w);
    assert.equal(W.get(w,cell).energy,0);
    assert.deepEqual(lamps.map(a=>a.proc.yields),[1,supply-1]);
    assert.equal(lamps[1].proc.status,"unpowered");
    assert.equal(w.events.some(e=>e.kind==="refused"&&e.id===peer),false);
  }
});
test("space | head-on swap fails immediately even when both plan to leave",()=>{
  const w=W.init(42),peer=add(w,15,19,"rover");
  program(w,me,"self.dx = 1; yield; return;");
  program(w,peer,"self.dx = -1; yield; return;");
  W.advance(w);W.verify(w);
  for(const [id,x] of [[me,14],[peer,15]]){
    const a=W.get(w,id);
    assert.deepEqual([a.x,a.energy,a.blocked],[x,319,true]);
  }
  W.advance(w);assert.equal(w.tick,2);
  for(const id of [me,peer])assert.equal(W.get(w,id).proc.status,"done");
});
