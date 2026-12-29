"use strict";
// Original F1 external observers; assertions never select commands.
const Table=require("./base.cjs"), Bench=require("../g22/base.cjs");
function test(x){if(!x)throw Error("counterexample")}
const repeat=(n,f)=>Array.from({length:n},(_,i)=>f(i));
function view(w){
  const {rows,events}=w.audit();
  return Object.fromEntries(rows.map(({id,x,y,parent,mass,len})=>[id,[x,y,parent,mass,len]]));
}
function receipt(w,checks){
  const {events}=w.audit();test(events.at(-1)[0]<=256);
  return {checks,events,end:view(w)};
}
function carry(m=1,remove=false,reuse=false){
  const load=repeat(5,i=>["p"+i,i===4?2:1,i===4?1:m,1]);
  const w=new Table([["base",1,1,7],["rail",2,1,6],...load]);
  if(reuse){
    repeat(3,()=>{
      test(w.join("rail","base")&&w.force("rail",1,0)&&w.force("rail",0,1));
      test(w.step("base",1,0)&&view(w).rail[0]===1&&w.free("rail"));
      test(w.step("base",-1,0)&&w.step("rail",-1,0));
    });
  }
  test(w.join("rail","base"));
  if(remove)w.free("rail");
  const checks=[];
  for(const d of [1,-1,1]){
    const loaded=load.map(([id])=>w.join(id,"rail"));
    const steps=repeat(6,i=>w.step("base",i<3?d:0,i<3?0:d));
    const before=view(w);w.wait(10);
    test(JSON.stringify(before)===JSON.stringify(view(w))&&steps.every(Boolean));
    const removed=load.map(([id])=>w.free(id));
    const state=view(w);
    test(removed.every((x,i)=>x===loaded[i]));
    const count=load.filter(([id,,mass])=>state[id][0]===state.base[0]&&state[id][1]===state.base[1]&&
      state[id][2]===null&&state[id][3]===mass).length;
    checks.push({loaded,removed,count,at:state.base.slice(0,2)});
    if(m===1&&!remove)test(count===5&&loaded.every(Boolean)&&removed.every(Boolean));
    else{test(count<5);break}
  }
  return receipt(w,checks);
}
function assembly(size=2,W=1,shift=0){
  const w=new Table([["a",1,1,4],["b",size,1,1,1,0]]);
  if(shift)w.step("b",1,0);
  const rows=[];
  for(let k=0;k<3;k++){
    const connected=w.join("b","a");
    const force=[w.force("b",W,0),w.force("b",0,W)];
    w.step("a",0,1);
    const s=view(w),rel=[s.b[0]-s.a[0],s.b[1]-s.a[1]];
    const detached=w.free("b");
    const independent=[w.step("a",1,0),w.step("b",1,0)];
    rows.push({connected,force,rel,detached,independent});
    if(W>1||shift){test(!detached);break}
    test(connected&&force.every(Boolean)&&rel.join()==="1,0"&&detached&&independent.every(Boolean));
  }
  test(w.join("b","a")===(W===1&&!shift));
  return receipt(w,rows);
}
function mill(r=1,length=3,remove=false){
  const w=new Table([["bed",8,1,8],["edge",1,1,2,3],...repeat(3,i=>["b"+i,8,8,2,0,0,r])]);
  w.join("edge","bed");
  if(length===2){w.free("edge");w.step("edge",-1,0);w.join("edge","bed")}
  if(remove)w.free("edge");
  const checks=repeat(3,i=>{
    const id="b"+i,c="c"+i;
    const built=w.split(id,"edge",c);
    if(built){w.step(c,0,1);w.step(id,0,-1)}
    const s=view(w);
    test(remove?!built&&s[id][3]===8:built&&s[c][4]===length&&s[c][3]+s[id][3]===8&&s[c][1]===1&&s[id][1]===-1);
    return [s[id],s[c]??null];
  });
  return receipt(w,checks);
}
function graph(n,links,weak=-1){
  const w=new Bench(2,repeat(n+links.length+1,i=>({span:2,load:i===weak?2:3,resistance:1})),1000);
  repeat(n,i=>w.bind(i));links.forEach((([a,b],i)=>w.bind(n+i,a,b)));
  return w;
}
function sample(w){
  const s=w.snapshot();test(s.E+s.spent===1000&&s.t<=256&&s.loc.length===s.occupied.length);
  for(const [k,x] of s.loc)test(new Map(s.occupied).get(x)===k);
  return [s.t,s.E,s.loc];
}
function route(cap=16,extra=false){
  const n=32+cap, links=[];
  for(const [a,b] of [[0,24],[24,cap],[24+cap,8]])for(let i=1;i<b;i++)links.push([a+i-1,a+i]);
  const line=links.map((_,i)=>n+i),a=n+links.length,b=a+1;
  const w=graph(n,[...links,[23,24],[23,24+cap]]);
  if(extra){w.bind(b+1,22,24+cap);line.push(b+1)}
  repeat(24,i=>w.seed(String(i),23-i,1,1));
  return [a,b,a].map((dest,j)=>{
    repeat(16,i=>w.tick(i%2?line:[...line,dest]));
    const [t,E,loc]=sample(w);
    const totals=[0,0,0];for(const [,x] of loc)totals[x<24?0:x<24+cap?1:2]++;
    test(loc.length===24);
    if(!extra)test(totals.join()===(cap===3?["21,3,0","13,3,8","13,3,8"]:["16,8,0","8,8,8","0,16,8"])[j]);
    return {t,E,totals,loc};
  });
}
// Retained probes. Only the existing G22 API is used below.
function groups(order,jam=false){
  const w=graph(12,repeat(6,i=>[[i,i+6],[i+6,i]]).flat());
  // Explicit public record of the loading permutation. No reading the observer.
  const log=order.map((tag,i)=>({tag,i,id:tag+order.slice(0,i).filter(x=>x===tag).length}));
  log.forEach(({i,id})=>w.seed(id,i,1,1));
  if(jam)w.seed("plug",6,1,1);
  let seed=73;
  const orders=[];
  while(orders.length<3){
    const tags=["A","B","C"];
    for(let i=2;i>0;i--){seed=seed*16807%2147483647;const j=seed%(i+1);[tags[i],tags[j]]=[tags[j],tags[i]]}
    if(!orders.includes(tags.join("")))orders.push(tags.join(""));
  }
  return orders.join("").split("").map(tag=>{
    const target=log.filter(r=>r.tag===tag);
    w.tick(target.map(r=>12+2*r.i));
    const out=sample(w);
    const selected=out[2].filter(([id,x])=>id!=="plug"&&x>=6).map(([id])=>id);
    test(selected.every(id=>target.some(r=>r.id===id)));
    test(selected.length===(jam&&order[0]===tag?1:2));
    w.tick(target.map(r=>13+2*r.i));
    const back=sample(w);
    test(back[2].every(([id,x])=>id==="plug"||x===log.find(r=>r.id===id).i));
    return {tag,out,back};
  });
}
function dose(m=1,volume=4,blocked=false){
  // Four parallel feed lines, four intermediate sites, three output positions each.
  const links=[];
  for(let a=0;a<4;a++)for(let i=0;i<8;i++)links.push([9*a+i,9*a+i+1]);
  const w=graph(36,links,41);
  repeat(4,a=>repeat(5,i=>w.seed("g"+(5*a+i),9*a+i,1,m)));
  if(blocked)w.seed("plug",5,1,3);
  const channels=repeat(volume,i=>i);
  return repeat(3,j=>{
    repeat(5,()=>w.tick(channels.flatMap(a=>repeat(5,i=>36+8*a+i))));
    const mid=sample(w);
    const delivered=w.tick(channels.map(a=>41+8*a)).filter(([id])=>id!=="plug");
    repeat(2,()=>w.tick(channels.flatMap(a=>[42+8*a,43+8*a])));
    const [t,E,loc]=sample(w);
    const input=loc.filter(([id,x])=>id!=="plug"&&x%9<5).length;
    test(input===20-(j+1)*(volume-Number(blocked)));
    test(delivered.length===volume-Number(blocked));
    test(loc.filter(([id,x])=>id!=="plug"&&x%9>=6).length===20-input);
    return {t,E,input,mid:mid[2].filter(([,x])=>x%9===5),outputMass:m*delivered.length,delivered:delivered.map(x=>x[0])};
  });
}
function barrier(size,reverse=false,displaced=false){
  // Same bidirectional 0-1-2 corridor. Park the obstruction at the far siding.
  const w=graph(5,[[0,1],[1,2],[2,1],[1,0],[3,0],[0,3],[4,2],[2,4]]);

  w.seed("p",reverse?2:0,size,1);w.seed("stop",reverse?3:4,1,1);
  const logs=[],drive=reverse?[7,8]:[5,6],back=reverse?[5,6]:[7,8];
  repeat(3,()=>{
    for(const closed of [false,true,false]){
      if(closed){w.tick([reverse?9:11]);w.tick([back[0]])}
      repeat(10,()=>w.tick([]));
      if(closed&&displaced){w.tick([drive[1]]);w.tick([reverse?10:12])}
      const before=sample(w);
      const moved=w.tick([drive[0]]);
      if(moved.length)w.tick([drive[1]]);
      const after=sample(w);
      const passed=new Map(after[2]).get("p")===(reverse?0:2);
      test(passed===(!closed||displaced));
      if(!passed)test(new Map(after[2]).get("p")===(reverse?2:0)&&new Map(after[2]).get("stop")===1);
      if(!closed||displaced){w.tick([back[0]]);w.tick([back[1]])}
      if(closed&&!displaced){w.tick([drive[1]]);w.tick([reverse?10:12])}
      logs.push({before,after});
    }
  });
  return logs;
}
module.exports=()=>({F01:[carry(),carry(3),carry(1,true),carry(1,false,true)],F04:[assembly(),assembly(3),assembly(2,2),assembly(2,1,1)],
  F06:[mill(),mill(3),mill(3,2),mill(1,3,true)],F09:[route(),route(3),route(16,true)],
  F03:[groups("AABBCC".split("")),groups("CABCAB".split("")),groups("AABBCC".split(""),true)],
  F05:[dose(),dose(2),dose(2,2),dose(1,4,true)],
  F08:[barrier(1),barrier(2),barrier(1,true),barrier(2,true),barrier(1,false,true)]});
if(require.main===module)console.log(JSON.stringify(module.exports()));
