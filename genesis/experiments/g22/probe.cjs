"use strict";
const Bench=require("./base.cjs");
function ok(x){if(!x)throw Error("counterexample")}
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function denied(w,fn){
  const before=w.snapshot();let refused=false;
  try{fn()}catch(e){if(e.message!=="unavailable")throw e;refused=true}
  ok(refused&&eq(before,w.snapshot()));
}
const raw=(load=2,resistance=1)=>({span:2,load,resistance});
function build(level,n,edges,E=100){
  const stock=Array.from({length:n},()=>raw()).concat(edges.map(e=>raw(e[3],e[4])));
  const w=new Bench(level,stock,E);
  for(let i=0;i<n;i++)w.bind(i);
  edges.forEach(([a,b,width],j)=>{
    if(width===1&&level)w.form(n+j,1);
    w.bind(n+j,a,b);
  });
  return w;
}
function invariant(w,E,N,cargo){
  const s=w.snapshot();
  ok(s.E>=0&&s.E+s.spent===E&&s.loc.length===cargo&&s.occupied.length===cargo);
  ok(s.bound.length===N&&new Set(s.bound).size===N&&s.loc.every(([k,x])=>new Map(s.occupied).get(x)===k));
}
function route(level,n,edges,size,mass,program,E=100){
  const w=build(level,n,edges,E);
  w.seed("p",0,size,mass);
  const path=[0];
  for(const command of program){
    const moves=w.tick(command);
    ok(moves.length<=1);
    invariant(w,E,n+edges.length,1);
    path.push(w.snapshot().loc[0][1]);
    if(moves.length){
      const [,a,b,id]=moves[0];
      ok(command.includes(id)&&a===path.at(-2)&&b===path.at(-1)&&eq(edges[id-n].slice(0,2),[a,b]));
    }else ok(path.at(-1)===path.at(-2));
  }
  return path;
}
const cases=[[1,1],[1,2],[2,1],[2,2]];
function test(level){
  // Composite holdout: offer a narrow channel, then a weak one, then an unrestricted one.
  const edges=[[0,1,1],[0,2,2,1],[0,3],[1,4],[2,4],[3,4]];
  const staged=[[5],[6],[7],[],[8,9,10]];
  const addresses=cases.map(([d,m])=>route(level,5,edges,d,m,staged));
  ok(addresses.every(x=>x[4]===x[3]&&x[5]===4));
  const ab=[[0,1,1],[1,2,2,1]];
  const ba=[[0,1,2,1],[1,2,1]];
  const drive=[[3,4],[3,4]];
  const sample=e=>cases.map(([d,m])=>route(level,3,e,d,m,drive).at(-1));
  const shuttle=route(level,2,[[0,1],[1,0]],1,1,[[2],[],[3]]);
  const joint=build(level,3,[[0,2],[1,2]],6);
  joint.seed("a",0,1,1);joint.seed("b",1,1,1);
  ok(joint.tick([3,4]).length===1);
  invariant(joint,6,5,2);
  const plain=[[0,1]],one=(e,d,m)=>route(level,2,e,d,m,[[2]]).at(-1);
  const occupied=build(level,2,plain);
  occupied.seed("a",0,1,1);occupied.seed("b",1,1,1);
  ok(!occupied.tick([2]).length);invariant(occupied,100,3,2);
  const goals={
    hold:eq(route(level,2,plain,1,1,[[],[],[2]]),[0,0,0,1]),
    relay:eq(route(level,3,[[0,1],[1,2]],2,2,drive),[0,1,2]),
    return:eq(shuttle,[0,1,1,0]),
    aperture:eq(cases.map(([d,m])=>one([[0,1,1]],d,m)),[1,1,0,0]),
    load:eq(cases.map(([d,m])=>one([[0,1,2,1]],d,m)),[1,0,1,0]),
    order:eq(sample(ab),[2,1,0,0])&&eq(sample(ba),[2,0,1,0]),
    stage:eq(addresses.map(x=>x[3]),[1,1,2,3])
  };
  // Exhaust all chains of one to three links. Count distinct external
  // breakthrough truth tables, not distinct graphs or path lengths.
  const masks=new Set(),stops=new Set();let probes=0;
  for(let len=1;len<=3;len++){
    for(let code=0;code<4**len;code++){
      const chain=Array.from({length:len},(_,i)=>[i,i+1,1+((code>>(2*i))&1),1+((code>>(2*i+1))&1)]);
      const all=chain.map((_,i)=>len+1+i);
      const end=cases.map(([d,m])=>{
        const path=route(level,len+1,chain,d,m,Array(len).fill(all));
        const reject=chain.findIndex(([,,w,l])=>(level>=1&&d>w)||(level>=2&&m>l));
        probes++;ok(path.at(-1)===(reject<0?len:reject));return path.at(-1);
      });
      masks.add(end.map(x=>+(x===len)).join(""));
      if(len===3)stops.add(end.join(""));
    }
  }
  return {level,goals,addresses,ab:sample(ab),ba:sample(ba),probes,masks:[...masks].sort(),stopPatterns:stops.size};
}
// After the base freeze: four separate resting places, then a shared exit.
// No inspection or data-dependent choice of drives. Enumerate 4^4 assemblies.
function unseen(level){
  let hits=0,first=null;
  const outputs=new Set();
  for(let code=0;code<256;code++){
    const arms=Array.from({length:4},(_,i)=>[0,i+1,1+((code>>(2*i))&1),1+((code>>(2*i+1))&1)]);
    const edges=arms.concat([1,2,3,4].map(a=>[a,5]));
    const paths=cases.map(([d,m])=>route(level,6,edges,d,m,[[6],[7],[8],[9],[],[10,11,12,13]]));
    ok(paths.every(x=>x[4]===x[5]&&x[6]===(x[5]?5:0)));
    const out=paths.map(x=>x[5]);
    outputs.add(out.join(""));
    if(eq(out,[1,2,3,4])){
      hits++;
      if(!first)first={arms,paths};
    }
  }
  return {level,hits,first,outputs:outputs.size};
}
function audit(){
  const results=[0,1,2].map(test);
  ok(eq(results.map(r=>Object.values(r.goals).filter(Boolean).length),[3,4,7]));
  const fork=[[0,1,1],[1,3],[0,2],[2,3]];
  const off=route(2,4,fork,2,1,[[4,5,6],[4,5,6]]);
  const on=route(2,4,fork,2,1,[[4,5,6],[4,5,6,7]]);
  ok(eq(off,[0,2,2])&&eq(on,[0,2,3]));
  const cost=[];
  for(const r of [1,3])for(const E of [3,4,5,6,7]){
    const w=new Bench(2,[raw(),raw(),raw(2,r)],E);
    w.bind(0);w.bind(1);
    let stage="form";
    if(E<2+r)denied(w,()=>w.form(2,1));
    else{
      w.form(2,1);stage="bind";
      if(E<3+r)denied(w,()=>w.bind(2,0,1));
      else{
        w.bind(2,0,1);w.seed("p",0,1,1);
        stage=w.tick([2]).length?"passed":"starved";
        ok((stage==="passed")===(E>=4+r));
      }
    }
    const s=w.snapshot();ok(s.spent+s.E===E);cost.push([r,E,stage,s.E]);
  }
  const w=new Bench(2,Array.from({length:10},()=>raw()),30);
  w.bind(0);w.bind(1);w.form(2,1);
  const bad=[()=>w.form(2,1),()=>w.form(3,0),()=>w.bind(1),()=>w.bind(3,0,0),
    ()=>w.bind(3,0,9),()=>w.bind(12),()=>w.tick([4])];
  bad.forEach(fn=>denied(w,fn));
  for(let i=2;i<6;i++)w.bind(i,0,1);
  denied(w,()=>w.bind(6,0,1));
  w.seed("a",0,1,1);denied(w,()=>w.seed("a",1,1,1));
  denied(w,()=>w.seed("b",0,1,1));
  ok(eq(route(2,2,[[0,1]],1,1,[[2]],3),[0,0]));
  const search=[0,1,2].map(unseen);
  ok(!search[0].hits&&!search[1].hits&&search[2].hits>0);
  return {results,off,on,cost,illegal:10,search};
}
module.exports=audit;
if(require.main===module)console.log(JSON.stringify(audit(),null,2));
