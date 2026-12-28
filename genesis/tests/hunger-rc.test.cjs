// Isolated dimensionless food contract. No Kernel edits, endpoint or guest tool.
const test=require("node:test"),assert=require("node:assert/strict");
const clamp=x=>Math.max(0,Math.min(1,x));
const hunger=s=>clamp((0.75-s)/0.625);
const decay=(s,dt)=>s*2**(-dt/2);
const body=()=>({s:1,anchor:1,elapsed:0,E:2,C:10,t:0,dead:false,wake:null,loss:0,meals:0});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9);
function advance(b,{food,mode="awake",threshold=0.5}={}){
  if(b.dead)return;
  b.t++;
  // Old suppression decays over the elapsed interval. No food can pay twice.
  const prior=b.s;
  b.s=decay(b.anchor,++b.elapsed);
  const release=8*(prior-b.s);
  const rest=mode==="deep"?release:0;
  b.loss+=release-rest;
  let instant=0;
  if(food&&food.n>0){
    food.n--;b.meals++;
    const gain=Math.min(0.5,1-b.s);
    b.s+=gain;b.anchor=b.s;b.elapsed=0;instant=2;b.loss+=4-8*gain;
  }
  const x=hunger(b.s);
  b.C=10*(1-x);
  const total=b.E+rest+instant;
  b.E=Math.min(total,b.C);b.loss+=total-b.E;
  b.dead=b.C===0;
  // A wake marker ends the observed sleep prefix. No receipt or sleeping history.
  if(!b.dead&&mode!=="awake"&&b.wake===null&&x>threshold)b.wake=b.t;
  assert.ok(b.C>=0&&b.C<=10&&b.E>=0&&b.E<=b.C&&b.s>=0&&b.s<=1);
  close(b.E+8*b.s+b.loss,10+6*b.meals);
}
test("hunger | RC composition and a finite lethal boundary",()=>{
  close(decay(decay(1,2),3),decay(1,5));
  assert.equal(hunger(0.75),0);assert.equal(hunger(0.125),1);
  assert.ok(10*decay(1,20)>0); // naive C never reaches zero in exact arithmetic
  const b=body();
  for(let i=1;i<=6;i++){advance(b);assert.equal(b.dead,i===6);}
  const food={n:1};advance(b,{food});assert.equal(food.n,1);
});
test("hunger | raising perception threshold changes waking only",()=>{
  const a=body(),b=body();
  for(let t=1;t<=6;t++){
    advance(a,{mode:a.wake?"awake":"light",threshold:0.5});
    advance(b,{mode:"light",threshold:1});
    close(a.C,b.C);close(a.s,b.s);close(a.E,b.E);
    if(t===2){assert.ok(a.C<10);assert.equal(a.wake,null);}
  }
  assert.equal(a.wake,3);assert.equal(b.wake,null);assert.ok(a.dead&&b.dead);
});
test("hunger | a consumed meal raises suppression and E, empty stock cannot",()=>{
  const a=body(),b=body(),food={n:1};
  advance(a);advance(b);advance(a,{food});advance(b,{food});
  assert.equal(food.n,0);close(a.E,4);close(b.E,2);
  assert.ok(a.s>b.s&&a.C>b.C);assert.equal(a.meals,1);assert.equal(b.meals,0);
});
test("hunger | saturated meals clip excess, sleep cannot mint reserves",()=>{
  const a=body(),food={n:20};
  for(let t=0;t<20;t++)advance(a,{food});
  close(a.C,10);close(a.E,10);close(a.s,1);assert.ok(a.loss>0);
  for(let i=0;i<6;i++)advance(a,{mode:"deep",threshold:1});
  assert.ok(a.dead);assert.equal(a.meals,20);
});
test("hunger | every six-tick allocation of rest and attention has the same deadline",()=>{
  for(let mask=0;mask<4096;mask++){
    const b=body();
    for(let t=0;t<6;t++){
      const mode=(mask>>t)&1?"deep":"light";
      // Even arbitrary fresh sleep admission cannot create new nutrition.
      advance(b,{mode,threshold:(mask>>(t+6))&1?1:0});
      if(t===0)assert.equal(b.E>2,mode==="deep");
    }
    assert.ok(b.dead&&b.t===6);
  }
});

// Scarlett's separate scale illustration. S and long-term capacity are independent.
const lossPercent=s=>clamp((50-s)/40);
const effective=(s,long=100)=>long*(1-lossPercent(s));
test("hunger | illustrative 50/10 boundaries and independent capacity scale",()=>{
  for(const [s,p] of [[100,0],[50,0],[40,0.25],[30,0.5],[20,0.75],[10,1],[5,1],[0,1]]){
    assert.equal(lossPercent(s),p);assert.equal(effective(s),100*(1-p));
  }
  assert.equal(effective(30,80),40);assert.equal(effective(50,80),80);
  assert.ok(effective(10.01)>0);assert.ok(effective(49.99)<100);
});
test("hunger | first lethal sample follows 3.322 half-lives from S=100",()=>{
  close(Math.log2(100/10),3.321928094887362);
  for(const h of [1,2,5,20]){
    const end=Math.ceil(h*Math.log2(100/10));
    const at=t=>100*2**(-t/h);
    assert.ok(at(end-1)>10);assert.ok(at(end)<=10);
    assert.equal(effective(at(end)),0);
    assert.equal(lossPercent(at(h)),0);
  }
});
