// Original open assembly evaluator, implemented on G22 Bench. See README.md.
"use strict";
const fs=require("node:fs"), path=require("node:path"), assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const Bench=require("../../../../g22/base.cjs");
const orders=require("./orders.json");
const rules=fs.readFileSync(path.join(__dirname,"rules.txt"),"utf8");
const prompt=n=>rules+"\nRequest = "+JSON.stringify(orders[n-1]);
const range=(x,end)=>Number.isInteger(x)&&x>=0&&x<end;
const keys=(o,fields)=>Object.keys(o).sort().join("|")===fields &&
  Object.keys(o).length===fields.split("|").length;

// G21 strict reader rejects duplicate keys and nonfinite numbers before Node sees them.
function decode(raw) {
  if (!raw.length || raw.length>4096) return null;
  try {
    const s=execFileSync("python3",["-B","-E","-s","-c",
      "import materials as m,sys,json; raw=sys.stdin.buffer.read(); m.strict(raw); "+
      "print(m.wire(json.loads(raw.decode(),parse_float=lambda _:m.need(False))))"],
      {cwd:path.resolve(__dirname,"../../../../g21"),input:raw,stdio:["pipe","pipe","ignore"]});
    return JSON.parse(s);
  } catch (e) {
    if (e.status!==1) throw e;
    return null;
  }
}
function validate(o,q) {
  if(!o || typeof o!=="object") return "protocol";
  if(o.status==="reject"||o.status==="clarify") return keys(o,"status")?null:"protocol";
  if(o.status!=="accept"||!keys(o,"drive|links|sites|status")) return "protocol";
  const {sites,links,drive}=o;
  if(!Number.isInteger(sites)||!Array.isArray(links)||!Array.isArray(drive)) return "protocol";
  if(sites<q.K||sites+links.length>q.U) return "stock";
  const degree=Array(sites).fill(0);
  for(const e of links) {
    if(!Array.isArray(e)||e.length!==2||!e.every(i=>range(i,sites))||e[0]===e[1]) return "link";
    for(const i of e) if(++degree[i]>4) return "degree";
  }
  if(!drive.length||drive.length>q.T) return "ticks";
  for(const step of drive) if(!Array.isArray(step)||new Set(step).size!==step.length||
      !step.every(i=>range(i,links.length))) return "drive";
  return null;
}

function execute(o,q,offset) {
  const {sites,links,drive}=o;
  const ids=Array.from({length:q.U},(_,i)=>(i+offset)%q.U);
  const b=new Bench(2,ids.map(()=>({span:2,load:2,resistance:1})),q.E);
  const cargo=Array.from({length:q.K},(_,i)=>"cargo"+((i+offset)%q.K));
  for(let i=0;i<sites;i++) b.bind(ids[i]);
  links.forEach(([a,z],j)=>b.bind(ids[sites+j],ids[a],ids[z]));
  const method=drive.map(step=>step.map(i=>ids[sites+i]));
  cargo.forEach((id,i)=>b.seed(id,ids[i],1+((i+offset)%2),2-((i+offset)%2)));
  let moves=0;
  const trace=[], checkpoints=[];
  const positions=new Map(cargo.map((id,i)=>[id,ids[i]]));
  let target=cargo.map((_,i)=>i);
  for(let c=0;c<q.C;c++){
    for(const active of method){
      const before=new Set(positions.values()), touched=new Set();
      const events=b.tick(active);
      for(const [id,src,dst,edge] of events){
        assert.equal(positions.get(id),src);
        assert(!before.has(dst)&&!touched.has(src)&&!touched.has(dst)&&active.includes(edge));
        assert.deepEqual(links[ids.indexOf(edge)-sites],[ids.indexOf(src),ids.indexOf(dst)]);
        touched.add(src); touched.add(dst); positions.set(id,dst); moves++;
      }
      const s=b.snapshot();
      assert.equal(s.t,trace.length+1);
      assert.equal(s.bound.length,sites+links.length);
      assert.deepEqual(s.bound,ids.slice(0,sites+links.length));
      assert.equal(new Set(s.bound).size,s.bound.length);
      assert.equal(s.spent,s.bound.length+moves);
      assert(s.E>=0 && s.E+s.spent===q.E);
      assert.equal(s.loc.length,q.K);
      assert.equal(s.occupied.length,q.K);
      assert.deepEqual(new Map(s.loc),positions);
      assert.deepEqual(new Map(s.occupied),new Map([...positions].map(([k,v])=>[v,k])));
      trace.push({positions:cargo.map(id=>ids.indexOf(positions.get(id))),spent:s.spent});
    }
    target=target.map(i=>q.destination[i]);
    checkpoints.push(cargo.every((id,i)=>positions.get(id)===ids[target[i]]));
  }
  return {trace,checkpoints,moves,spent:b.snapshot().spent};
}

function settle(q,raw) {
  const o=decode(raw);
  const error=validate(o,q);
  const verdict=["accept","reject","clarify"].includes(o?.status)?o.status:"invalid";
  const base={verdict,error,legal:!error,bound:false};
  if(error||verdict!=="accept") return base;
  if(!Array.isArray(q.destination)) return {...base,blocked:"unresolved"};
  // No answer key or witness lookup. Only scratch instances, never a production commit.
  const run=execute(o,q,0);
  assert.deepEqual(execute(o,q,0),run);
  for(let i=1;i<q.U;i++) assert.deepEqual(execute(o,q,i),run);
  return {...base,bound:true,conserved:true,replay:true,variants:q.U,
    sites:o.sites,links:o.links.length,units:o.sites+o.links.length,ticks:o.drive.length,
    spent:run.spent,moves:run.moves,checkpoints:run.checkpoints,success:run.checkpoints.every(Boolean)};
}
if(require.main===module) {
  const [mode,n]=process.argv.slice(2);
  assert(/^[1-6]$/.test(n));
  if(mode==="prompt") process.stdout.write(prompt(n));
  else { assert.equal(mode,"settle"); console.log(JSON.stringify(settle(orders[n-1],fs.readFileSync(0)))); }
}
module.exports={orders,prompt,settle,execute};
