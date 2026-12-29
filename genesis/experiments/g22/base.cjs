// Original isolated research fixture. Provenance and assumptions in adjacent README.
"use strict";
function check(ok){if(!ok)throw Error("unavailable")}
const pos=x=>Number.isSafeInteger(x)&&x>0&&x<=1000;
class Bench {
  #stock; #edges=[]; #used=new Set(); #prepared=new Map(); #spent=0;
  #items=new Map(); #loc=new Map(); #occupied=new Map(); #t=0; #E;
  constructor(level,stock,E){
    check([0,1,2].includes(level)&&pos(E)&&Array.isArray(stock));
    this.#stock=stock.map(({span,load,resistance})=>{
      check(pos(span)&&pos(load)&&pos(resistance));
      return {span,load,resistance};
    });
    this.#E=E;
    Object.defineProperty(this,"level",{value:level});
  }
  #free(i){
    check(Number.isInteger(i)&&i>=0&&i<this.#stock.length&&!this.#used.has(i));
    return this.#stock[i];
  }
  // A formed piece becomes a site when anchored, or a directed link when
  // spanning two existing sites. Units cannot be cut into extra stock.
  form(i,width){
    const m=this.#free(i);
    check(this.level>=1&&!this.#prepared.has(i)&&pos(width)&&width<m.span);
    const cost=(m.span-width)*m.resistance;
    check(this.#E>=cost);
    this.#E-=cost; this.#spent+=cost; this.#prepared.set(i,width);
  }
  #site(i){return this.#used.has(i)&&!this.#edges.some(e=>e.id===i)}
  bind(i,...ends){
    this.#free(i);
    check(this.#E>=1&&[0,2].includes(ends.length));
    if(ends.length){
      const [a,b]=ends;
      check(a!==b&&this.#site(a)&&this.#site(b));
      for(const n of ends)check(this.#edges.filter(e=>e.a===n||e.b===n).length<4);
      this.#edges.push({id:i,a,b});
    }
    this.#used.add(i); this.#spent++; this.#E--;
  }
  #fits(i,item){
    const m=this.#stock[i];
    return (!this.level||item.size<=(this.#prepared.get(i)??m.span))&&
      (this.level<2||item.mass<=m.load);
  }
  // Fixture boundary supplies a finite set of distinct probes before tick 1.
  seed(id,site,size,mass){
    check(!this.#t&&typeof id==="string"&&!this.#items.has(id)&&this.#site(site)&&
      pos(size)&&pos(mass)&&this.#fits(site,{size,mass})&&!this.#occupied.has(site));
    this.#items.set(id,{size,mass}); this.#loc.set(id,site);this.#occupied.set(site,id);
  }
  tick(driven){
    const active=new Set(driven);
    check([...active].every(id=>this.#edges.some(e=>e.id===id)));
    const claims=new Set(),moves=[],L=this.#edges.length;
    for(let j=0;j<L&&this.#E;j++){
      const {id,a,b}=this.#edges[(j+this.#t)%L];
      if(!active.has(id)||!this.#occupied.has(a)||this.#occupied.has(b)||
         claims.has(a)||claims.has(b))continue;
      const k=this.#occupied.get(a),x=this.#items.get(k);
      if(!this.#fits(id,x)||!this.#fits(b,x))continue;
      claims.add(a);claims.add(b);moves.push([k,a,b,id]);
      this.#spent++;this.#E--;
    }
    for(const [k,a,b] of moves){
      this.#loc.set(k,b);this.#occupied.delete(a);this.#occupied.set(b,k);
    }
    this.#t++;return moves;
  }
  snapshot(){
    return {t:this.#t,E:this.#E,spent:this.#spent,bound:[...this.#used],
      formed:[...this.#prepared],links:this.#edges.map(e=>({...e})),
      loc:[...this.#loc],occupied:[...this.#occupied]};
  }
}
module.exports=Bench;
