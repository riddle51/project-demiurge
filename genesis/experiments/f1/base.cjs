// Original isolated F1 workspace. See BASELINE.md for antecedents.
// Coordinates denote contact points. The harness owns the observer; programs get receipts.
"use strict";
const ok=x=>{if(!x)throw Error("unavailable")};
const pos=n=>Number.isSafeInteger(n)&&n>0&&n<=1000;
class Table {
  #m=new Map(); #time=0; #energy=256; #log=[]; #mass=0;
  constructor(stock){
    for(const [id,len,mass,max,x=0,y=0,r=1] of stock){
      ok(!this.#m.has(id)&&typeof id==="string"&&id&&[len,mass,max,r].every(pos)&&[x,y].every(Number.isSafeInteger));
      this.#m.set(id,{id,len,mass,max,x,y,r,parent:null,origin:id});
      this.#mass+=mass;
    }
  }
  #get(id){ok(this.#m.has(id));return this.#m.get(id)}
  #below(a){
    const out=[a];
    for(const b of out)for(const c of this.#m.values())if(c.parent===b.id)out.push(c);
    return out;
  }
  #op(args,cost,fn){
    ok(++this.#time<=256);
    let result=false;
    try{
      ok(pos(cost)&&this.#energy>=cost);fn();this.#energy-=cost;result=true;
    }catch(e){if(e.message!=="unavailable")throw e}
    ok([...this.#m.values()].reduce((s,a)=>s+a.mass,0)===this.#mass);
    this.#log.push([this.#time,this.#energy,...args,result]);return result;
  }
  join(id,base){
    return this.#op(["+",id,base],1,()=>{
      const a=this.#get(id),b=this.#get(base);
      ok(a.parent===null&&!this.#below(a).includes(b));
      ok(Math.abs(a.x-b.x)+Math.abs(a.y-b.y)<=b.len);
      const extra=this.#below(a).reduce((s,c)=>s+c.mass,0);
      for(let p=b;p;p=p.parent===null?null:this.#get(p.parent)){
        ok(this.#below(p).slice(1).reduce((s,c)=>s+c.mass,0)+extra<=p.max);
      }
      a.parent=base;
    });
  }
  free(id){
    return this.#op(["-",id],1,()=>{const a=this.#get(id);ok(a.parent!==null);a.parent=null});
  }
  step(id,dx,dy){
    return this.#op(["step",id,dx,dy],1,()=>{
      const a=this.#get(id);ok(a.parent===null&&Number.isInteger(dx)&&Number.isInteger(dy)&&Math.abs(dx)+Math.abs(dy)===1);
      for(const b of this.#below(a)){b.x+=dx;b.y+=dy}
    });
  }
  force(id,dx,dy){
    return this.#op(["force",id,dx,dy],1,()=>{
      const a=this.#get(id);
      ok(a.parent!==null&&Number.isInteger(dx)&&Number.isInteger(dy)&&pos(Math.abs(dx)+Math.abs(dy)));
      if(Math.abs(dx)+Math.abs(dy)>Math.min(a.max,this.#get(a.parent).max))a.parent=null;
    });
  }
  split(id,edge,newId){
    const cost=this.#m.get(id)?.r;
    return this.#op(["split",id,edge,newId],cost,()=>{
      const a=this.#get(id),b=this.#get(edge);
      ok(a.parent===null&&b.parent!==null&&this.#below(a).length===1&&a.y===b.y);
      ok(typeof newId==="string"&&newId&&!this.#m.has(newId));
      const d=b.x-a.x,m=a.mass*d/a.len;
      ok(pos(d)&&d<a.len&&pos(m));
      this.#m.set(newId,{...a,id:newId,len:d,mass:m});
      a.x+=d;a.len-=d;a.mass-=m;
    });
  }
  wait(n){ok(pos(n)&&this.#time+n<=256);this.#time+=n;this.#log.push([this.#time,this.#energy,"wait",n])}
  audit(){return {rows:[...this.#m.values()].map(x=>({...x})),events:this.#log.map(x=>x.slice())}}
}
module.exports=Table;
