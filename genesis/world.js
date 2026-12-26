// The simulation has no clocks, model transport, DOM, random APIs or renderer dependencies.
(function (G) {
  "use strict";
  const {VM} = G;
  const W=32, H=16, D=32, DAY=240, MAX_ENTITIES=160;
  const MAT=["air","grass","soil","stone","sand","water","snow","clay"];
  const KINDS=["lamp","cell","rover","pine","maple","rock","crystal","card"];
  const HEIGHT={lamp:3,cell:1,rover:2,pine:5,maple:4,rock:1,crystal:2,card:1};
  const NAMES={lamp:"信标灯",cell:"电池",rover:"漫游体",pine:"云杉",maple:"槭树",rock:"岩石",crystal:"晶簇",card:"程序卡"};
  const DEFAULT={
    lamp:[
      "while (cell.energy > 0) {",
      "  self.light = true;",
      "  yield;",
      "}",
      "self.light = false;"
    ].join("\n"),
    rover:[
      "let step = 0;",
      "let dir = 1;",
      "while (self.energy > 0) {",
      "  if (self.blocked || step >= 5) {",
      "    dir = -dir;",
      "    step = 0;",
      "  }",
      "  self.dx = dir;",
      "  step = step + 1;",
      "  yield;",
      "}"
    ].join("\n")
  };
  const ALT={
    lamp: "let i = 0;\nwhile (cell.energy > 0) {\n  self.light = i % 4 < 2;\n  i = i + 1;\n  yield;\n}\nself.light = false;",
    rover: "let dir = 1;\nwhile (self.energy > 0) {\n  if (self.blocked) {\n    dir = -dir;\n  }\n  self.dz = dir;\n  yield;\n}"
  };
  const integer=(v,lo,hi)=>Number.isSafeInteger(v)&&v>=lo&&v<=hi;
  function check(ok,why){if(!ok) throw Error(why);}
  const inside=(x,z)=>integer(x,0,W-1)&&integer(z,0,D-1);
  const index=(x,y,z)=>x+W*(z+D*y);
  function noise(seed,x,z) {
    let a=Math.imul(x+11,0x51f81b9d)^Math.imul(z+29,0x1b873593)^Math.imul(seed,0x9e3779b9);
    a=Math.imul(a^(a>>>16),0x7feb352d); a=Math.imul(a^(a>>>15),0x846ca68b);
    return ((a^(a>>>16))>>>0)/4294967296;
  }
  function top(s,x,z) {
    if(!inside(x,z)) return -1;
    let y=H-1;
    while(y>=0&&!s.voxels[index(x,y,z)]) y--;
    return y;
  }
  function surface(s,x,z){return s.voxels[index(x,top(s,x,z),z)];}
  const at=(s,x,z)=>s.entities.find(a=>a.x===x&&a.z===z);
  const get=(s,id)=>s.entities.find(a=>a.id===id);
  function makeTerrain(s) {
    for(let z=0;z<D;z++) for(let x=0;x<W;x++) {
      const r=noise(s.seed,x,z), coarse=noise(s.seed,Math.floor(x/4),Math.floor(z/4));
      const path=8+Math.abs(z-14)*0.35+Math.max(0,z-20)*0.34+((s.seed%7)-3)*0.35;
      const river=Math.abs(x-path)-(z<10?1.8:z>22?3.2:2);
      const ridge=Math.max(0,8-Math.abs(x-22)*0.52-z*0.82,
        5-Math.abs(x-4)*0.7-Math.abs(z-9)*0.68,
        4-Math.abs(x-30)*0.58-Math.abs(z-13)*0.6);
      let ground=Math.floor(3.1+ridge+coarse*0.86+r*0.28);
      if(river<2.1) ground=river<0 ? (river<-1?0:1) : 2;
      if(x>=12&&x<=24&&z>=12&&z<=21) ground=3;
      for(let y=0;y<=Math.max(2,ground);y++) {
        let material = y>ground ? 5 : y===ground ?
          (ground<=2 ? 4 : ground>=9 ? 6 : ground>=7&&r>0.3 ? 3 : 1)
          : y<ground-1 ? 3 : 2;
        s.voxels[index(x,y,z)] = material;
      }
    }
  }
  function event(s,kind,id,message,extra={}) {
    const e={tick:s.tick, seq:++s.serial, kind, id, message,...extra};
    s.events.push(e);
    if(s.events.length>90) s.events.shift();
  }
  function stand(s,kind,x,z,ignore) {
    check(inside(x,z),"超出边界");
    const y=top(s,x,z)+1;
    check(y>0&&surface(s,x,z)!==5,"需要坚实的地面");
    check(y+HEIGHT[kind]<=H,"上方空间不足");
    const other=at(s,x,z);
    check(!other||other.id===ignore,"目标格已占用");
    return y;
  }
  function add(s,kind,x,z) {
    check(KINDS.includes(kind),"未知实体");
    check(s.entities.length<MAX_ENTITIES,"实体数量已达上限");
    const y=stand(s,kind,x,z);
    const id=kind+"-"+String(++s.next).padStart(3,"0");
    const a={id,kind,x,y,z};
    if(kind==="cell") Object.assign(a,{energy:100,capacity:100});
    if(kind==="card")a.program=null;
    if(kind==="lamp") Object.assign(a,{light:false,cell:null});
    if(kind==="rover") Object.assign(a,{energy:320,capacity:320,blocked:false,trail:[],travel:0});
    if(DEFAULT[kind]) a.proc=VM.start(DEFAULT[kind],kind);
    s.entities.push(a); return a;
  }
  const dist=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y)+Math.abs(a.z-b.z);
  function link(s) {
    for(const lamp of s.entities) if(lamp.kind==="lamp") {
      // Pick the oldest adjacent cell. Links are derived, never authority supplied by the guest.
      const cell=s.entities.find(a=>a.kind==="cell"&&dist(a,lamp)===1);
      const next=cell?.id||null;
      if(lamp.cell!==next) lamp.light=false;
      lamp.cell=next;
      if(!cell?.energy) lamp.light=false;
    }
  }
  function init(seed=42) {
    check(integer(seed,0,999999),"种子应为 0–999999 的整数");
    const s={seed,tick:0,revision:0,next:0,serial:0,spent:0,events:[],entities:[],voxels:new Uint8Array(W*H*D)};
    makeTerrain(s);
    add(s,"lamp",17,16); add(s,"cell",18,16); add(s,"rover",14,19);
    for(const [x,z,k] of [[14,13,"pine"],[22,14,"maple"],[19,21,"rock"],[12,17,"crystal"],[21,18,"pine"]]) add(s,k,x,z);
    for(let z=1;z<D-1;z++) for(let x=1;x<W-1;x++) {
      if(x>=12&&x<=23&&z>=12&&z<=22 || top(s,x,z)>9||surface(s,x,z)===5) continue;
      const p=noise(seed+245,x,z);
      if(p>0.135 || s.entities.some(a=>Math.abs(x-a.x)+Math.abs(z-a.z)<((a.kind==="pine"||a.kind==="maple")?3:2)))continue;
      const r=noise(seed+77,x,z);
      const k=surface(s,x,z)===4?"rock":r<0.50?"pine":r<0.69?"maple":r<0.91?"rock":"crystal";
      add(s,k,x,z);
    }
    link(s);
    event(s,"origin",null,"世界生成 · seed "+seed);
    return s;
  }
  function free(s,a,dx,dz) {
    const x=a.x+dx,z=a.z+dz;
    return inside(x,z)&&!at(s,x,z)&&surface(s,x,z)!==5&&
      Math.abs(top(s,x,z)+1-a.y)<=1&&top(s,x,z)+1+HEIGHT[a.kind]<=H;
  }
  // A slot is local and unambiguous. Neither a global card index nor another process is a guest input.
  function adjacentCard(s,a) {
    let match=null;
    for(const other of s.entities)if(other.kind==="card"&&dist(a,other)===1){
      if(match)return null;
      match=other;
    }
    return match;
  }
  function inputs(s,a,withCard=true,card=withCard?adjacentCard(s,a):null) {
    const input=bodyInputs(s,a);
    if(withCard)Object.assign(input,{"card.blank":!!card&&!card.program,
      "card.ready":!!card?.program,"self.copyFailed":!!a.copyFailed});
    return input;
  }
  function bodyInputs(s,a) {
    if(a.kind==="lamp") {
      const c=get(s,a.cell);
      return {"cell.energy":c?.energy??0,"cell.capacity":c?.capacity??0,"self.light":a.light};
    }
    return {"self.x":a.x,"self.y":a.y,"self.z":a.z,"self.energy":a.energy,"self.capacity":a.capacity,
      "self.blocked":a.blocked,"sense.north":free(s,a,0,-1),"sense.south":free(s,a,0,1),
      "sense.east":free(s,a,1,0),"sense.west":free(s,a,-1,0)};
  }
  function power(s,a){return a.kind==="lamp"?get(s,a.cell):a;}
  function spend(s,b,n){check(b.energy>=n,"能量不足"); b.energy-=n; s.spent+=n;}
  // A program card is write-once data. Author identity is presentation metadata only.
  // The receiver elects to install and starts at PC zero under its own port set.
  function transfer(s,a,b,slot,save) {
    const refuse=reason=>{
      a.copyFailed=true;
      event(s,"refused",a.id,reason);
    };
    if(!slot)return refuse("同高度四邻格需要恰好一张程序卡");
    const {card,program}=slot;
    if(b.energy<1)return refuse("读写程序卡还需 1 E");
    if(save){
      if(card.program)return refuse("程序卡已写入");
      card.program={source:a.proc.source,author:a.id,kind:a.kind,tick:s.tick};
      event(s,"save",a.id,"写入 "+card.id,{card:card.id});
    }else{
      if(!program)return refuse("本拍开始时程序卡为空");
      let fresh;
      try{fresh=VM.start(program.source,a.kind);}
      catch{return refuse("程序使用了接收者不具备的端口");}
      a.proc=fresh;
      if(a.kind==="lamp")a.light=false;
      if(a.kind==="rover")a.blocked=false;
      event(s,"load",a.id,"从 "+card.id+" 安装程序，下拍启动",{card:card.id});
    }
    a.copyFailed=false;
    spend(s,b,1);
  }
  function advance(s) {
    const actors=s.entities.filter(a=>a.proc);
    const plans=[];
    // No writes to public positions or batteries during observation and execution.
    for (const a of actors) {
      const p=a.proc;
      if(p.status==="fault"||p.status==="done")continue;
      const b=power(s,a);
      if(!b?.energy) {p.status="unpowered"; p.lastCost=0; continue;}
      const draft=structuredClone(p);
      const card=adjacentCard(s,a);
      const out=VM.resume(draft,a.kind,inputs(s,a,true,card));
      const slot=card?{card,program:card.program}:null;
      const dx=out["self.dx"]||0,dz=out["self.dz"]||0;
      plans.push({a,b,draft,out,slot,dx,dz,ok:!(dx||dz)||free(s,a,dx,dz)});
    }
    const offset=plans.length?s.tick%plans.length:0;
    s.tick++;
    for(let i=0;i<plans.length;i++) {
      const {a,b,draft,out,slot,dx,dz,ok}=plans[(i+offset)%plans.length];
      if(!b.energy)continue; // A shared supply was exhausted; no speculative writes survive.
      a.proc=draft;
      spend(s,b,1); // one unit for the slice, including faults and pure loops
      if(draft.status==="fault") event(s,"fault",a.id,draft.error);
      if(draft.status==="done") event(s,"process",a.id,"程序结束");
      if(a.kind==="lamp") {
        const old=a.light;
        a.light=b.energy>0 && !["fault","done"].includes(draft.status) &&
          (out["self.light"]??a.light);
        if(old!==a.light) event(s,"light",a.id,a.light?"信标灯点亮":"信标灯熄灭");
      } else if(dx||dz) {
        const x=a.x+dx,z=a.z+dz;
        a.blocked=!ok||!!at(s,x,z)||b.energy<1;
        if(!a.blocked) {
          spend(s,b,1); a.trail.push([a.x,a.y,a.z]); if(a.trail.length>12)a.trail.shift();
          a.x=x;a.y=top(s,x,z)+1;a.z=z;a.travel++;
          event(s,"move",a.id,"移动至 "+[a.x,a.y,a.z].join(" · "));
        } else event(s,"blocked",a.id,"移动被阻止");
      }
      if(out["self.save"]||out["self.load"])transfer(s,a,b,slot,!!out["self.save"]);
      if(!b.energy)event(s,"empty",b.id,"可用能量耗尽");
    }
    for(const a of actors) {
      if(!power(s,a)?.energy) {
        if(a.kind==="lamp"&&a.light){a.light=false;event(s,"light",a.id,"信标灯熄灭");}
        if(!["fault","done"].includes(a.proc.status))a.proc.status="unpowered";
      }
    }
  }
  const spec={
    add:["kind","x","z"], move:["id","x","z"], remove:["id"], terrain:["x","z","material"],
    power:["id","energy","capacity"], program:["id","source"], restart:["id"]
  };
  function command(s,c) {
    check(c&&typeof c==="object"&&typeof c.op==="string"&&Object.hasOwn(spec,c.op),"无效操作");
    const keys=spec[c.op];
    check(Object.keys(c).length===keys.length+1&&keys.every(k=>Object.hasOwn(c,k)),"参数不匹配");
    let a=get(s,c.id);
    if(keys.includes("id"))check(a,"找不到实体");
    const {x,z}=c;
    let message;
    switch(c.op) {
      case "add":
        a=add(s,c.kind,x,z);message="放置 "+NAMES[c.kind];break;
      case "move":
        a.y=stand(s,a.kind,x,z,a.id);a.x=x;a.z=z;
        if(a.trail)a.trail=[];
        message="重定位至 "+[x,a.y,z].join(" · ");break;
      case "remove":
        s.entities.splice(s.entities.indexOf(a),1);
        message="移除 "+NAMES[a.kind];break;
      case "terrain": {
        check(inside(x,z)&&!at(s,x,z),"不可编辑占用格或边界外");
        const y=top(s,x,z),m=c.material;
        check([0,1,3,4,5,7].includes(m),"无效材质");
        check(m?y<H-1:y>0,"超出可编辑高度");
        s.voxels[index(x,m?y+1:y,z)]=m;
        message=(m?"垒高 "+MAT[m]:"移除顶层")+" ("+x+", "+z+")";
        break;
      }
      case "power":
        check("capacity" in a&&integer(c.capacity,1,9999)&&integer(c.energy,0,c.capacity),"需要满足 0 ≤ E ≤ C ≤ 9999");
        a.capacity=c.capacity; a.energy=c.energy;
        message="设置 E / C = "+c.energy+" / "+c.capacity;break;
      case "program": case "restart":
        check(a.proc,"没有可执行进程");
        a.proc=VM.start(c.op==="program"?c.source:a.proc.source,a.kind);
        if(a.kind==="lamp")a.light=false;
        if(a.kind==="rover")a.blocked=false;
        delete a.copyFailed;
        message=c.op==="restart"?"重启进程":"安装并重启程序";break;
    }
    link(s);s.revision++;
    event(s,"edit",a?.id??null,message,{op:c.op});
    return a?.id??null;
  }
  function verify(s) {
    const cells=new Set(),ids=new Set();
    check(s.voxels.length===W*H*D,"体素尺寸异常");
    for(const a of s.entities) {
      const key=a.x+","+a.z;
      check(!cells.has(key)&&!ids.has(a.id),"碰撞或重复 ID");
      cells.add(key);ids.add(a.id);
      check(inside(a.x,a.z)&&a.y===top(s,a.x,a.z)+1&&surface(s,a.x,a.z)!==5&&a.y+HEIGHT[a.kind]<=H,"无支撑实体");
      if("capacity" in a)check(integer(a.energy,0,a.capacity),"能量越界");
      if(a.kind==="card"&&a.program){
        const {author,kind,tick,source}=a.program;
        check(["rover","lamp"].includes(kind)&&typeof author==="string"&&integer(tick,1,s.tick),"程序卡来源异常");
        VM.compile(source,kind);
      }
      if(a.kind==="lamp"&&a.light)check(power(s,a)?.energy>0&&dist(a,power(s,a))===1,"无源发光");
    }
    return true;
  }
  G.World=Object.freeze({W,H,D,DAY,MAX_ENTITIES,MAT,KINDS,NAMES,HEIGHT,DEFAULT,ALT,integer,check,noise,index,
    inside,top,surface,get,at,init,advance,command,verify,inputs,power,adjacentCard});
})(globalThis.Logos);
