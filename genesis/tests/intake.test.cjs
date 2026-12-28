// Candidate transitions only. No live ports, model, food creation or resource transfer.
const test=require("node:test"),assert=require("node:assert/strict");
const hunger=s=>Math.min(1,Math.max(0,(50-s)/40));
const cap=s=>100*(1-hunger(s));
const body=(x=0,S=100,E=10,phase="awake")=>({
  x,S,E,C:cap(S),phase,grant:true,wake:null,dead:false
});
const item=(energy,fill,x=1)=>({energy,fill,x});
const world=(bodies,food=[],tick=0)=>({tick,bodies,food});
const copy=w=>JSON.parse(JSON.stringify(w));
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8);
// One-dimensional local fixture. Only a Boolean intent crosses the guest boundary.
// Slot selection uses the start snapshot, never a second choice after contention.
function step(previous,requests=[]){
  const next=copy(previous),{bodies,food,tick}=next;
  const plans=[];
  bodies.forEach((b,i)=>{
    if(b.dead||b.phase!=="awake"||!b.grant||b.E<1||requests[i]!==true)return;
    const local=food.filter(f=>Math.abs(f.x-b.x)===1);
    plans.push({b,slot:local.length===1?local[0]:null});
  });
  const consumed=new Map();
  for(let j=0;j<plans.length;j++){
    const {b,slot}=plans[(tick+j)%plans.length];
    b.E--; // assumed one submitted guest slice, even if slot unavailable
    const k=food.indexOf(slot);
    if(k<0)continue;
    food.splice(k,1);
    consumed.set(b,slot);
  }
  next.tick++;
  for(const b of bodies){
    if(b.dead)continue;
    const meal=consumed.get(b);
    const deep=b.phase==="deep";
    b.S=Math.min(100,b.S*2**(-1/2)+(meal?.fill??0));
    b.C=cap(b.S);
    b.E=Math.min(b.C,b.E+(meal?.energy??0)+(deep?5:0));
    b.dead=b.S<=10;
    if(b.dead){b.phase="dead";continue;}
    if((deep||b.phase==="light")&&hunger(b.S)>0.5){
      b.wake=next.tick;b.phase="awake";
    }else if(deep&&b.E>=(b.target??80)){
      b.wake=next.tick;b.phase="awake";
    }
  }
  return next;
}
const eat=(e,s,b=body(0,50,10))=>step(world([b],[item(e,s)]),[true]).bodies[0];
test("intake | independent immediate nutrition and satiety, no deferred energy",()=>{
  const full=eat(0,60),rich=eat(35,0),both=eat(35,60);
  close(full.E,9);close(rich.E,44);close(both.E,44);
  assert.ok(full.S>rich.S);close(full.S,both.S);
  const later=step(world([full])).bodies[0];
  close(later.E,9);assert.ok(later.S<full.S);
  const bulky=eat(1,60),dense=eat(35,1);
  assert.ok(bulky.S>dense.S&&bulky.E<dense.E);
});
test("intake | post-meal cap once, no recovery from capacity alone",()=>{
  const b=body(0,20,20);
  const restored=eat(55,50,b),fill=eat(0,50,b),dry=eat(55,0,b);
  close(restored.E,74);close(fill.E,19);
  close(dry.E,dry.C);assert.ok(dry.C<11);
  const later=eat(0,60,dry);close(later.E,dry.E-1);
});
test("intake | rejection cannot manufacture, select remotely or borrow a meal",()=>{
  for(const w of [world([body()]),world([body()],[item(9,3,4)]),
    world([body()],[item(8,3),item(9,3,-1)]),world([body(0,100,0)],[item(9,3)]),
    world([{...body(),grant:false}],[item(9,3)])]){
    const next=step(w,[true]);assert.deepEqual(next.food,w.food);
    assert.ok(next.bodies[0].E<=w.bodies[0].E);
  }
  const w=world([body()],[item(4,5)]);
  for(const forged of [1,"true",{energy:999,fill:999},false])
    assert.deepEqual(step(w,[forged]).food,w.food);
});
test("intake | one winner per branch, replay deterministic, no duplicate refill",()=>{
  for(const t of [0,1]){
    const w=world([body(),body(2)],[item(8,30)],t);
    const a=step(w,[true,true]),other=step(w,[false,false]);
    assert.deepEqual(a,step(w,[true,true]));
    assert.equal(w.food.length,1);assert.equal(other.food.length,1);
    assert.equal(a.food.length,0);close(a.bodies[t].E,17);close(a.bodies[1-t].E,9);
    const retry=step(a,[true,true]);
    close(retry.bodies[t].E,16);close(retry.bodies[1-t].E,8);
    assert.equal(retry.food.length,0);
  }
});
test("intake | final legal action can avert death, later meals cannot resurrect",()=>{
  const b=body(0,14,5);
  assert.equal(eat(3,20,b).dead,false);
  const doomed=eat(50,0,b);assert.ok(doomed.dead);close(doomed.E,0);
  const after=step(world([doomed],[item(50,50)]),[true]);
  assert.equal(after.food.length,1);assert.ok(after.bodies[0].dead);
});
test("intake | no satiety conversion in either sleep stage, hunger interrupts",()=>{
  let w=world(["light","deep","awake"].map(phase=>({...body(0,100,10,phase),target:80})));
  for(let t=1;t<=7;t++){
    w=step(w);const [a,b,c]=w.bodies;
    close(a.S,c.S);close(b.S,c.S);
    if(t===2){close(a.E,10);close(b.E,20);close(c.E,10);}
    if(t===4){assert.equal(a.wake,4);assert.equal(b.wake,4);assert.equal(c.wake,null);}
    for(const x of w.bodies)assert.equal(x.dead,t===7);
  }
});
test("intake | even granting free re-entry every tick cannot extend starvation",()=>{
  for(let mask=0;mask<128;mask++){
    let w=world([body()]);
    for(let t=0;t<7;t++){
      w.bodies[0].phase=mask&(1<<t)?"deep":"light";
      w.bodies[0].target=80;
      w=step(w);
      assert.equal(w.bodies[0].dead,t===6);
    }
  }
});
test("intake | saturation spends real portions and cannot raise the long cap",()=>{
  let w=world([body()],[item(100,100)]);
  for(let i=0;i<2;i++){
    w=step(w,[true]);const b=w.bodies[0];
    assert.equal(w.food.length,0);assert.ok(b.S<=100&&b.C<=100&&b.E<=b.C);
    if(!i){close(b.S,100);close(b.E,100);}else{close(b.E,99);assert.ok(b.S<100);}
  }
});
test("intake | equal deep rest recovery across different satieties, normal wake",()=>{
  const a={...body(0,100,75,"deep"),target:80};
  const b={...body(2,70,75,"deep"),target:80};
  const w=step(world([a,b],[item(99,99)]),[true,true]);
  assert.equal(w.food.length,1);
  assert.ok(w.bodies[0].S>w.bodies[1].S);
  for(const x of w.bodies){close(x.E,80);assert.equal(x.wake,1);}
});
test("intake | repeated consumption is bounded by externally supplied portions",()=>{
  const stock=[item(100,100),item(100,100),item(100,100)];
  let w=world([body()]);
  for(let t=0;t<5;t++){
    if(stock.length)w.food.push(stock.pop()); // explicit fixture transfer
    w=step(w,[true]);const b=w.bodies[0];
    close(b.E,t<3?100:102-t);
    assert.equal(w.food.length,0);assert.ok(b.S<=100&&b.C<=100);
  }
  assert.equal(stock.length,0);
});
