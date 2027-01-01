const {create,category}=require("./session.cjs");
const $=id=>document.getElementById(id);
let mode="cross";
const sessions=new Map([[mode,create(mode)]]);
let game=sessions.get(mode), player="A", timer=null, focus=null, feedback="", index=0, trace=null, frames=[];
const names={stone:"石块",fiber:"纤维",stick:"木枝",berry:"果",harvest_hook:"采果钩"};
const directions={north:"北",west:"西",wait:"等",east:"东",south:"南"};
const title=it=>names[it.type] || it.type;
const itemLabel=it=>category(it)+" · "+title(it)+" ×"+it.qty+" "+(it.ref||it.id);
function button(parent,text,fn,active=false) {
  const b=document.createElement("button");
  b.textContent=text;
  if (active) b.className="on";
  b.disabled=!fn;
  b.onclick=fn;
  $(parent).append(b);
  return b;
}
function stop(){
  clearInterval(timer);
  timer=null;
}
function take(id){
  stop();
  if (id && !game.view(id).obs) {
    feedback=id+" 已死亡，无法接管";
    render();
    return;
  }
  player=id;
  focus=null;
  feedback="";
  render();
}
function delta(x){
  const n=Number(x.toFixed(1));
  return (n>0?"+":"")+n;
}
function receipt(old,now){
  const before=old.self,after=now?.self;
  if (!after) return "已死亡";
  const r=after.lastResult;
  if (!r || after.busy) return "";
  const verbs={place:"放置",move:"移动",harvest:"采果",pickup:"拾取",eat:"进食",reap:"钩取",propose:"制造"};
  const reasons={blocked:"受阻",depleted:"无果",conflict:"争用",no_energy:"精力不足",
    inaccessible:"无法触及",full:"已满",capacity:"负重已满",unavailable:"不可用"};
  if (!r.ok) return (verbs[r.op]||r.op)+"失败 · "+(reasons[r.reason]||r.reason);
  if (r.op==="place") return "已放置 "+itemLabel(old.inventory.find(it=>it.ref===r.itemRef))+" · 同拍死亡可能挤移，请查看拍末位置";
  if (r.op==="eat") return "精力 "+delta(after.E-before.E)+
    (after.C!==before.C?"　上限 "+delta(after.C-before.C):"");
  if (r.op==="pickup") {
    const item=now.inventory.find(i=>i.ref===r.itemRef);
    if (item) return title(item)+" +"+item.qty;
  }
  if (r.op==="harvest" || r.op==="reap") return "果 +1";
  if (r.type) return title(r)+" +1";
  return "";
}
function advance(key="wait"){
  focus=null;
  if (trace) index=Math.min(index+1,frames.length-1);
  else {
    const old=game.view(player).obs;
    game.step(player,key);
    const now=game.view(player);
    feedback=player?receipt(old,now.obs):"";
    if (player && !now.obs) {
      feedback=player+" 已死亡";
      player=null;
      stop();
    } else if (old?.self.busy && !now.obs.self.busy) stop();
  }
  render();
}
$("run").onclick=()=>{
  if (trace) {index=Math.max(0,index-1);focus=null;}
  else if (timer) stop();
  else timer=setInterval(()=>advance(),1200);
  render();
};
$("next").onclick=()=>{stop();advance()};
$("reset").onclick=()=>{
  stop();
  render();
  if (game.view(null).tick && !confirm("开始新局？当前试玩记录将清空。")) return;
  game=create(mode);
  sessions.set(mode,game);
  take("A");
};
$("mode").onchange=()=>{
  const selected=$("mode").selectedIndex;
  trace=traces[selected-1] || null;
  if (!trace) {
    mode=({0:"cross",3:"crowd",4:"legacy",5:"placement"})[selected];
    if (!sessions.has(mode)) sessions.set(mode,create(mode));
    game=sessions.get(mode);
    take(game.view("A").obs?"A":null);
    return;
  }
  if (trace) {
    const w=trace.status.world;
    frames=[w.start,...w.rounds.map(r=>r.world),w.end];
  }
  index=0;
  take(null);
};
$("save").onclick=()=>{
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(trace||game.record())],{type:"application/json"}));
  a.download=trace?"trace.json":"genesis-play.json";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
function inspect(it){
  $("inspect").replaceChildren();
  const pre=document.createElement("pre");
  pre.textContent=JSON.stringify(it,null,2);
  $("inspect").append(pre);
}
function drawBoard(v){
  const o=v.obs;
  const visible=new Map(o?.tiles.map(t=>[[t.dx+o.self.x,t.dz+o.self.z].join(),t.terrain]));
  const abs=it=>({...it,x:o.self.x+it.dx,z:o.self.z+it.dz});
  const bodies=o?[{...o.self,id:player},...o.others.map(abs)]:v.bodies.filter(b=>b.alive||b.corpse);
  const bushes=o?o.bushes.map(abs):v.bushes;
  const items=o?o.items.map(abs):v.items;
  const entities=[
    ...bodies.map(b=>b.corpse?[b,"尸","pawn corpse","尸体 "+(b.id||b.ref)]:[b,b.id||"人","pawn"+(b.id===player?"":" peer"),"个体 "+(b.id||b.ref)]),
    ...bushes.map(b=>[b,b.berries,"plant"+(b.berries?"":" empty"),"果丛 "+(b.id||b.ref)+" ×"+b.berries]),
    ...items.map(i=>[i,({stone:"石",fiber:"丝",stick:"枝",berry:"果",harvest_hook:"钩"})[i.type]||"?","",(i.contained?"尸内 ":"地面 ")+itemLabel(i)])
  ];
  const board=$("board");
  board.style.gridTemplateColumns="repeat("+v.map[0].length+",1fr)";
  v.map.forEach((row,z)=>[...row].forEach((_,x)=>{
    const pos=x+","+z,seen=!o||visible.has(pos);
    const list=entities.filter(([e])=>e.x===x && e.z===z);
    const b=button("board","",seen?()=>{stop();focus=pos;render()}:null);
    b.className="cell"+((x+z)%2?" alt":"")+(focus===pos?" chosen":"");
    b.ariaLabel=pos+" "+(seen?list.map(a=>a[3]).join(" "):"不可见");
    if (!seen) return;
    const pile=(o?visible.get(pos):row[x])==="P";
    if (pile) {
      b.classList.add("pile");
      b.ariaLabel+=" 储存格";
    }
    if (list.length) {
      const icon=document.createElement("span");
      icon.className=list[0][2];
      icon.textContent=list[0][1];
      b.append(icon);
      if (list.length>1) {
        const count=document.createElement("sup");
        count.textContent="+"+(list.length-1);
        b.append(count);
      }
    }
    if (focus===pos) {
      $("things").textContent="("+pos+")";
      if (!trace && mode!=="legacy" && !list.some(([e])=>bushes.includes(e))) {
        const floor=list.filter(([e])=>items.includes(e)&&!e.contained);
        const corpse=list.find(([e])=>e.corpse);
        // Labels for slots-v3. Only the world decides placement and access.
        $("things").textContent+=pile?" 储存格 "+floor.length+"/4":" 地面 "+floor.length+"/1";
        if (corpse) {
          const adjacent=!o || Math.abs(corpse[0].dx)+Math.abs(corpse[0].dz)<=1;
          $("things").textContent+=adjacent?" · 尸内 "+list.filter(([e])=>e.contained).length+"/4":" · 靠近调查";
        }
      }
      for (const [e,,,label] of list) {
        button("things",label,()=>inspect(e));
        if (!trace && !player && bodies.includes(e) && e.alive) {
          button("things","接管 "+e.id,()=>take(e.id),true);
          for (const i of e.inventory) button("things",e.id+" 持有 "+itemLabel(i),()=>inspect(i));
        }
      }
    }
  }));
}
function render(){
  for (const id of ["roles","board","things","inspect","stats","actions","pad","bag","hint"]) $(id).replaceChildren();
  const v=trace?{...frames[index],items:[],map:Array(7).fill(".......")}:game.view(player);
  const ended=!player && !v.bodies.some(b=>b.alive);
  if (ended) stop();
  $("clock").textContent="T "+String(v.tick).padStart(2,"0")+(trace?" · 只读":timer?" · 运行":ended?" · 结束":" · 暂停");
  $("run").textContent=trace?"上一帧":timer?"暂停":"继续";
  $("run").disabled=trace?!index:ended;
  $("next").textContent=trace?"下一帧":"一步";
  $("next").disabled=trace?index===frames.length-1:ended;
  $("reset").hidden=!!trace;
  $("feedback").textContent=trace?"":feedback;
  if (!trace) {
    button("roles",player?"交还 · 全局":"全局",()=>take(null),!player);
    for (const id of ["A","B","C"]) {
      const alive=player || v.bodies.find(b=>b.id===id).alive;
      button("roles",player===id?id+" · 我":"接管 "+id,alive?()=>take(id):null,player===id);
    }
  } else {
    const gap=v.tick-frames[index-1]?.tick;
    $("roles").textContent="原始帧 "+(index+1)+" / "+frames.length+(gap>1?"　跳拍 T"+frames[index-1].tick+" → T"+v.tick+" · 无中间帧":"");
  }
  drawBoard(v);
  $("legend").textContent=trace?"仅记录个体和果丛，背包未知":"● 果数　枝 木枝　丝 纤维　钩 采果钩　+ 同格更多";
  const demo=mode==="crowd";
  if (!trace && mode!=="legacy") $("legend").textContent+="　储 储存格　尸 尸体";
  $("crowding").textContent="";
  if (!trace && !player) {
    const latest=v.events.filter(e=>["displaced","crowding_blocked"].includes(e.kind));
    if (latest.length) {
      const tick=latest.at(-1).tick;
      $("crowding").textContent="T"+tick+" · "+latest.filter(e=>e.tick===tick).map(e=>
        e.kind==="displaced"?e.item+" 挤至 ("+e.to+")":e.item+" 原地保留").join("　");
    }
  }
  $("save").hidden=!!player;
  $("pad").hidden=!player;
  if (player) {
    const o=v.obs,s=o.self;
    const hunger = v.hungry ? "　饥饿" : "";
    $("status").textContent=player+" · 局部感知 ("+s.x+","+s.z+")"+hunger+(s.busy?"　忙碌 · 接管等待至 T"+s.busyUntil:"");
    $("stats").innerHTML="<span>精力 / 上限<b>"+s.E.toFixed(1)+" / "+Number(s.C.toFixed(1))+"</b></span><span>背包<b>"+s.load+" / "+s.capacity+"</b></span>";
    for (const [key,d] of Object.entries(directions)) {
      const b=button("pad",d,v.actions[key]?()=>{stop();advance(key)}:null);
      if (key==="north"||key==="south") b.style.gridColumn="2 / 3";
      if (key==="west") b.style.gridColumn="1 / 2";
    }
    const selected=it=>[it.dx+s.x,it.dz+s.z].join()===focus;
    const selectedPickup=o.items.some(it=>selected(it) && v.actions["pick/"+it.ref]);
    for (const key of Object.keys(v.actions)) {
      if (directions[key]) continue;
      const [verb,ref,tool]=key.split("/");
      const target=[...o.bushes,...o.items,...o.inventory].find(t=>t.ref===ref);
      if (verb==="place") {
        const [dx,dz]=v.actions[key].args;
        if (selected({dx,dz})) {
          const pile=o.tiles.find(t=>t.dx===dx&&t.dz===dz).slots===4;
          button("actions",(pile?"存入 ":"放下 ")+itemLabel(target)+" → ("+focus+")",()=>{stop();advance(key)},true);
        }
        continue;
      }
      if (verb==="pick" && selectedPickup && !selected(target)) continue;
      const label=({pick:(target?.contained?"取尸内":"拾")+(target?title(target)+(target.qty>1?" ×"+target.qty:""):""),eat:"吃果",take:"采果",reap:"钩取",bind:"制造采果钩"})[verb];
      const where=target?.dx==null?"":" ("+(target.dx+s.x)+","+(target.dz+s.z)+")";
      button("actions",label+where+(tool?" "+tool:"")+(verb==="pick" && o.items.filter(i=>i.type===target.type && i.dx===target.dx && i.dz===target.dz).length>1?" "+ref:""),()=>{stop();advance(key)},true);
    }
    $("bag").textContent=o.inventory.length?"持有":"背包空";
    for (const it of o.inventory) button("bag",itemLabel(it),()=>inspect(it));
    $("hint").textContent=(v.tick===0?"先向"+({A:"北",B:"西",C:"东"})[player]+"走一步采果。":"")+"方向键移动，空格暂停或继续。继续时你等待，其他个体固定巡采。木枝 + 纤维可提案制钩（离线模拟审批）。";
    if (mode==="placement") $("hint").textContent="点脚下或相邻格调查，再点存入或放下。点拾取可取回。指定满格也会耗一拍。";
    if (demo) $("hint").textContent="离线例景 · 其他个体固定等待。按一步，点 (3,2) 调查。交还全局可查看挤移。";
    $("raw").textContent=JSON.stringify(o,null,2);
  } else {
    $("status").textContent=trace?"历史观测 · 只读":demo?"离线例景 · 全员固定等待":"观察者全局 · 全员固定巡采";
    for (const b of v.bodies) {
      const line=document.createElement("p");
      line.textContent=b.id+"　"+(b.alive?"精力 "+b.E.toFixed(1)+(b.C==null?"":" / "+Number(b.C.toFixed(1)))+(b.S==null?"":"　饱腹 "+b.S.toFixed(1)):"死亡");
      $("bag").append(line);
      for (const i of b.inventory||[]) button("bag",b.id+" 持有 "+itemLabel(i),()=>inspect(i));
    }
    $("hint").textContent=trace?"仅显示已记录的时点。切回实时试玩可继续原局。":"点棋子或上方按钮接管。接管后只显示该个体的感知。";
    $("raw").textContent=JSON.stringify(trace?{frame:frames[index],interval:trace.timeline[index-1],settlements:trace.status.world.rounds[index-1]?.settlements}:{bodies:v.bodies,items:v.items,events:v.events},null,2);
  }
}
document.addEventListener("keydown",e=>{
  if (trace||e.repeat||e.altKey||e.ctrlKey||e.metaKey||e.target.matches("select,summary")) return;
  const dir={ArrowUp:"north",ArrowDown:"south",ArrowLeft:"west",ArrowRight:"east"}[e.key];
  if (dir && player) {
    e.preventDefault();
    if (game.view(player).actions[dir]) {stop();advance(dir)}
  } else if (e.code==="Space" && (!e.target.matches("button")||e.target.id==="run")) {
    e.preventDefault();
    $("run").click();
  }
});
document.addEventListener("visibilitychange",()=>{if(document.hidden){stop();render()}});
render();
