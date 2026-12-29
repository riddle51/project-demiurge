// Compared against frozen G22; ordinary control schedules only.
const Bench=require("../g22/base.cjs");
function flow(limit=16,broken=false){
  const sites=24+limit+8, stock=Array.from({length:sites*2},()=>({span:2,load:3,resistance:1}));
  const w=new Bench(2,stock,1000), line=[];
  for(let i=0;i<sites;i++)w.bind(i);
  let n=sites;
  for(const [start,count] of [[0,24],[24,limit],[24+limit,8]])
    for(let i=1;i<count;i++){w.bind(n,broken&&start===24&&i===2?start+i:start+i-1,broken&&start===24&&i===2?start+i-1:start+i);line.push(n);n++}
  const a=n++,b=n++;
  w.bind(a,23,24);w.bind(b,23,24+limit);
  for(let i=0;i<24;i++)w.seed(i+"",23-i,1,1);
  // Post-build deletion unavailable. Counterfactual wiring is a fresh fixture.
  const rows=[];
  for(const dest of [a,b,a]){
    for(let i=0;i<16;i++)w.tick(i%2===0?[...line,dest]:line);
    const s=w.snapshot();
    rows.push([s.t,s.E,...[0,1,2].map(r=>s.loc.filter(([,x])=>(x<24?0:x<24+limit?1:2)===r).length)]);
  }
  return rows;
}
module.exports=()=>[flow(),flow(3),flow(16,true)];
