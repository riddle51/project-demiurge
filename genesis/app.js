(function(){
  "use strict";
  const {World:W,Renderer,Session,VM}=globalThis.Logos;
  const example=null /* @example */;
  const modelCase=null /* @modelCase */;
  const transfer=null /* @transfer */;
  const g2Actual=null /* @g2Actual */,g2Control=null /* @g2Control */;
  const el=id=>document.getElementById(id);
  const all=selector=>Array.from(document.querySelectorAll(selector));
  const esc=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const idNum=id=>id.split("-")[1], pad=t=>String(t).padStart(6,"0");
  const paths={
    plus:"M12 5v14M5 12h14",minus:"M5 12h14",close:"M6 6l12 12M18 6 6 18",
    play:"M6 4v16l13-8Z",pause:"M7 5h3v14H7zM14 5h3v14h-3z",
    back:"M5 5v14M19 5v14L8 12Z",step:"M19 5v14M5 5v14l11-7Z",
    first:"M5 5v14m14-14-8 7 8 7",last:"M19 5v14M5 5l8 7-8 7",
    check:"M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9M7 12l3 3 7-7",
    down:"m6 9 6 6 6-6",home:"M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
    expand:"M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
    grid:"M4 4h16v16H4zM4 9h16M4 15h16M9 4v16m6-16v16",
    branch:"M6 5v13M17 7v1a6 6 0 0 1-6 6H6M4 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M4 19a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
    save:"M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",folder:"M3 18V5h7l2 3h9v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
    search:"M17 10a7 7 0 1 0-14 0 7 7 0 1 0 14 0m-2 5 6 6",
    help:"M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.01",
    cube:"M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5m-9 5v10",
    layers:"M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5",
    panel:"M3 4h18v16H3ZM14 4v16",cursor:"M4 3l16 10-7 1-4 7Z",
    move:"M3 12h18M12 3v18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3",
    trash:"M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
    lamp:"M9 17h6m-5 4h4M9 14c0-2-3-3-3-6a6 6 0 0 1 12 0c0 3-3 4-3 6Z",
    cell:"M8 5V3h8v2M6 5h12v16H6zM13 8l-3 5h4l-3 5",
    card:"M4 4h12l4 4v12H4ZM8 4v5h8V4M8 20v-7h8v7",
    rover:"M5 7h14v11H5zM12 3v4m-3 4v2m6-2v2M2 10v6m20-6v6M8 18v3m8-3v3",
    pine:"M12 2 5 11h3l-5 7h18l-5-7h3ZM12 18v4",
    maple:"M12 22V11m-4 1 4 4 4-4M7 17a5 5 0 0 1-1-10 6 6 0 0 1 12 0 5 5 0 0 1-1 10Z",
    rock:"M2 16l5-9 8-3 7 9-2 6H5zM7 7l6 5-2 7m2-7 7-2",
    crystal:"M12 2 5 9l7 13 7-13zM5 9h14m-7-7v20",
    code:"m7 6-5 6 5 6m10-12 5 6-5 6M14 4l-4 16"
  };
  function icon(k){
    return '<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="'+
      (["play","pause"].includes(k)?"currentColor":"none")+'" aria-hidden="true"><path d="'+(paths[k]||paths.cube)+'"/></svg>';
  }
  all("[data-icon]").forEach(b=>b.insertAdjacentHTML("afterbegin",icon(b.dataset.icon)));
  const colors={card:"#5ce0cf",lamp:"#ffca75",cell:"#98df9f",rover:"#8ad6ff",crystal:"#b4a4f8",pine:"#69b69e",maple:"#f59964",rock:"#9aa9b5"};
  const symbol=k=>'<span style="color:'+(colors[k]||"#9db2c3")+'">'+icon(k)+'</span>';
  const stages={ready:"就绪",unpowered:"断电",yield:"已让出",budget:"时间片用尽",fault:"异常",done:"已结束"};
  const mats=["空气","草地","泥土","岩层","砂砾","水","积雪","红土"];
  const status=a=>a.proc?stages[a.proc.status]:a.kind==="cell"?(a.energy?"可供电":"空"):a.kind==="card"?(a.program?"已写入":"空白"):"静态";
  const canvas=el("canvas"),r=new Renderer(canvas);
  let view,s,selected="lamp-001",hover=null,mode="select",kind="pine",material=1;
  let pane="events",tab="state",running=false,busy=false,follow=false,pendingSeek=null;
  let lastPaint="",toastTimer,transport,applyForm,clock,redraw=false,editTarget=null;
  const modal=el("modal");
  const current=()=>typeof selected==="string"?W.get(s,selected):null;
  const on=(id,fn)=>el(id).onclick=fn;
  function toast(msg,bad=false){
    const t=el("toast");t.hidden=false;t.textContent=msg;t.classList.toggle("bad",bad);
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>{t.hidden=true;},bad?5400:2600);
  }
  function draw(){
    if(redraw||!s)return;
    redraw=true;requestAnimationFrame(()=>{
      redraw=false;
      const rect=canvas.getBoundingClientRect();
      const scale=Math.min(1.65,window.devicePixelRatio||1,1540/Math.max(rect.width,rect.height,1));
      r.resize(Math.max(1,Math.floor(rect.width*scale)),Math.max(1,Math.floor(rect.height*scale)));
      if(follow&&current())r.focus(current());
      r.draw(s,selected,hover);
      el("compass").style.transform="rotate("+Math.atan2(r.sy,r.cy*r.sp)+"rad)";
    });
  }
  function inline(){
    const local=new Session(42);local.step(4);el("engine").textContent="LOGOS/0 · LOCAL";
    return async m=>local.handle(m);
  }
  function connect(){
    if(document.documentElement.dataset.transport==="server"){
      el("engine").textContent="LOGOS/0 · LOCAL SERVICE";
      let revision;
      return async m=>{
        const reply=await fetch("/session",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({revision,m})});
        const result=await reply.json();
        if(!result.ok)throw Error(result.error);
        revision=result.revision;
        if(result.data.state)result.data.state.voxels=Uint8Array.from(result.data.state.voxels);
        return result.data;
      };
    }
    if(!window.Worker)return inline();
    try {
      const url=URL.createObjectURL(new Blob([el("logic").textContent,"\n",el("dispatch").textContent],{type:"text/javascript"}));
      const worker=new Worker(url);
      URL.revokeObjectURL(url);
      let waiting=false;
      el("engine").textContent="LOGOS/0 · WORKER";
      return m=>new Promise((resolve,reject)=>{
        if(waiting)return reject(Error("引擎忙"));
        waiting=true;
        worker.onmessage=({data})=>{waiting=false;data.ok?resolve(data.data):reject(Error(data.error));};
        worker.onerror=()=>{waiting=false;reject(Error("工作线程不可用"));};
        worker.postMessage(m);
      });
    }catch(e){return inline();}
  }
  async function ask(m){
    if(busy){
      if(m.type==="seek")pendingSeek=m.tick;
      else toast("请等待本次操作完成");
      return false;
    }
    busy=true;
    try {
      const next=await transport(m);
      if(next.file){
        const url=URL.createObjectURL(new Blob([JSON.stringify(next.file)],{type:"application/json"}));
        const link=document.createElement("a");
        link.href=url;link.download="genesis-"+s.seed+"-B"+view.id+"-T"+view.tip+".json";
        document.body.append(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),5000);return true;
      }
      const past=view&&!view.live;
      if(!view||view.id!==next.id||["new","load","switch"].includes(m.type)){
        r.key=null;lastPaint="";follow=false;clearHover();
        if(m.type==="new"||m.type==="load"){selected="lamp-001";r.reset();tab="state";pane="events";el("query").value="";el("expression").value="world.time";panel("");}
      }
      view=next;s=next.state;
      if(next.selected&&m.command?.op==="add"){selected=next.selected;tab="state";follow=false;}
      if(typeof selected==="string"&&!current()){selected=null;follow=false;tab="state";}
      if(next.notice)toast(next.notice);
      if(running&&((past&&view.live)||s.tick===view.limit))pause();
      if(!view.live&&mode!=="select")setMode("select");
      render();return true;
    }catch(err){
      pause();toast(err.message,true);
      if(modal.open)el("error").textContent=err.message;
      if(s)render();return false;
    }finally{
      busy=false;
      if(pendingSeek!==null){const t=pendingSeek;pendingSeek=null;void ask({type:"seek",tick:t});}
    }
  }
  function updatePlay(){
    el("play").innerHTML=icon(running?"pause":"play");
    el("play").setAttribute("aria-label",running?"暂停":"运行");
    el("status").innerHTML="<i></i>"+(!view?.live?(running?"回放中":"历史"):running?"运行中":"已暂停");
    el("status").classList.toggle("on",running);
  }
  function pause(){
    running=false;clearInterval(clock);updatePlay();
  }
  function play(){
    if(running){pause();return;}
    if(!s||busy||modal.open)return;
    setMode("select");
    running=true;updatePlay();
    const speed=Number(el("speed").value);
    clock=setInterval(()=>{if(!busy)void ask({type:"step",count:speed===20?2:1});},speed===20?50:500/speed);
  }
  function seek(t){
    pause();if(view)void ask({type:"seek",tick:Math.min(view.tip,Math.max(0,t))});
  }
  function select(v,open=true){
    selected=v;tab="state";follow=false;el("details").scrollTop=0;
    if(open&&v&&innerWidth<=820&&!document.body.classList.contains("focus"))panel("inspector");
    paintTree();inspect();watch();draw();
  }
  function clearHover(){hover=null;el("hint").hidden=true;el("coords").textContent="X —　Y —　Z —";}
  function panel(id){
    for(const p of ["tree","inspector"])el(p).classList.toggle("open",p===id&&!el(p).classList.contains("open"));
  }
  function isolate(){
    panel("");const yes=document.body.classList.toggle("focus");
    el("expand").setAttribute("aria-pressed",yes);
    draw();
  }
  function paintTree(){
    const q=el("query").value.trim().toLowerCase();
    const signature=[s.seed,s.revision,view.id,q,selected?.x??selected,view.tip===0].join("|");
    if(signature!==lastPaint) {
      lastPaint=signature;
      const old=new Set(all("#objects details[open]").map(n=>n.dataset.key));
      const first=!el("objects").childElementCount;
      let body="";
      for(const [k,label,kinds] of [["live","运行装置",["lamp","cell","rover","card"]],["flora","植被",["pine","maple"]],["rock","岩矿",["rock","crystal"]]]){
        const group=s.entities.filter(a=>kinds.includes(a.kind)&&(!q||(W.NAMES[a.kind]+a.id).includes(q)));
        if(!group.length)continue;
        body+='<details data-key="'+k+'" '+(q||old.has(k)||first&&k!=="rock"||group.some(a=>a.id===selected)?"open":"")+'><summary>'+label+'<span>'+group.length+'</span></summary>';
        for(const a of group)body+='<button class="item'+(selected===a.id?' current':'')+'" data-jump="'+a.id+'">'+symbol(a.kind)+W.NAMES[a.kind]+'<span class="index">'+idNum(a.id)+'</span>'+(k==="live"?'<i id="led-'+a.id+'" class="led"></i>':'')+'</button>';
        body+='</details>';
      }
      el("objects").innerHTML=body||'<p class="note">没有匹配项</p>';
    }
    for(const a of s.entities){
      const dot=el("led-"+a.id);
      if(dot){
        dot.className="led "+(a.proc?.error?"fault":a.light||a.energy||a.program?"on":"");
        dot.title=status(a);
      }
    }
  }
  const section=t=>'<div class="section">'+t+'</div>';
  const row=(label,value,cls="")=>'<div class="row"><span>'+label+'</span><strong class="'+cls+'">'+value+'</strong></div>';
  const button=(id,label,k="")=>'<button class="plain" id="'+id+'">'+(k?icon(k):"")+label+'</button>';
  const jump=id=>'<button class="link" data-jump="'+id+'">'+id+'</button>';
  function codeView(proc){
    return '<div class="code">'+proc.source.split("\n").map((line,i)=>'<div class="'+(proc.line===i+1?"line":"")+'"><b>'+(i+1)+'</b>'+esc(line)+'</div>').join("")+'</div>';
  }
  function meter(a){
    return row("能量 E / C",a.energy+" / "+a.capacity,a.energy?"good":"error")+
      '<div class="meter"><i style="width:'+100*a.energy/a.capacity+'%"></i></div>';
  }
  function describe(a){
    let body=section("空间坐标")+'<div class="xyz"><span><b>X</b>'+a.x+'</span><span><b>Y</b>'+a.y+'</span><span><b>Z</b>'+a.z+'</span></div>';
    if(!a.id)return body+section("体素")+row("表层",mats[W.surface(s,a.x,a.z)])+row("列高",a.y+1)+
      row("占用",W.at(s,a.x,a.z)?jump(W.at(s,a.x,a.z).id):"空闲")+'<p class="note">使用地形工具可增加或移除本列最上方的体素。</p>';
    body+=section("实体状态");
    if(a.kind==="lamp"){
      const b=W.power(s,a);
      body+=row("光源",a.light?"点亮":"熄灭",a.light?"good":"")+row("相邻电池",b?jump(b.id):"未连接");
      if(b)body+=meter(b)+button("power","调整供电");
      else body+='<p class="note">在信标灯相邻、同高度的一格放置电池。</p>';
    } else if(a.kind==="card") {
      const p=a.program;
      body+=row("存储",p?"已写入":"空白",p?"good":"");
      if(p)body+=row("写入时刻","T"+p.tick)+row("写入者",W.get(s,p.author)?jump(p.author):p.author+"（已移除）")+
        section("卡内源码")+codeView(p);
      else body+='<p class="note">相邻程序可用 self.save = true; 写入自身源码。写入后不能覆盖。</p>';
      body+=section("相邻进程");
      const nearby=s.entities.filter(e=>e.proc&&W.adjacentCard(s,e)===a);
      for(const e of nearby)body+=row(W.NAMES[e.kind],jump(e.id));
      if(!nearby.length)body+='<p class="note">没有唯一连接到本卡的进程。</p>';
      body+='<p class="note">接收者须自行执行 self.load = true; 才会安装。只传源码，读写成功各额外消耗 1 E。</p>';
    } else if(a.capacity) {
      body+=meter(a)+button("power","调整能量");
      if(a.kind==="cell"){
        const lamps=s.entities.filter(e=>e.cell===a.id);
        body+=row("连接负载",lamps.length);
        for(const l of lamps)body+=row("供电对象",jump(l.id));
      } else body+=row("累计步数",a.travel)+row("上次移动",a.blocked?"受阻":a.travel?"成功":"待命");
    } else body+=row("类型",a.kind)+row("高度",W.HEIGHT[a.kind]+" 格")+row("占用","1 列");
    if(a.proc){
      const card=W.adjacentCard(s,a);
      if(card)body+=row(card.program?"已写程序卡":"空白程序卡",jump(card.id));
      if(a.copyFailed)body+=row("最近读写","失败，详见事件","error");
    }
    if(a.proc)body+=section("LOGOS / 0")+row("进程",status(a),a.proc.error?"error":"good")+codeView(a.proc)+button("editor","编辑程序","code");
    return body;
  }
  function processInfo(a){
    if(!a?.proc)return '<p class="note">该对象没有活跃程序。</p>';
    const p=a.proc;
    let body=section("执行状态")+row("调度",status(a))+row("指令位置",p.pc+" · L"+p.line)+row("时间片用量",p.lastCost+" / "+VM.FUEL)+
      row("累计指令",p.steps)+row("yield 次数",p.yields)+(p.error?'<p class="error">'+esc(p.error)+'</p>':"")+codeView(p)+
      button("editor","编辑程序","code")+button("restart","重置进程");
    for(const [label,obj] of [["局部变量",p.locals],["未提交输出",p.pending],["下一拍的可见输入",W.inputs(s,a)]]) {
      body+=section(label);
      for(const [k,v] of Object.entries(obj))body+=row(esc(k),esc(v));
      if(!Object.keys(obj).length)body+='<p class="note">空</p>';
    }
    return body;
  }

  const ticks=(t)=>'<span data-tick="'+t+'">T'+t+'</span>';
  const name=id=>id?'<span data-jump="'+id+'">'+id+'</span>':'<span>world</span>';
  function line(t,id,kind,message,warn=false){
    return '<div class="lineitem">'+ticks(t)+name(id)+'<em class="'+(warn?"warn":"")+'">'+esc(kind)+'</em><span class="body">'+esc(message)+'</span></div>';
  }
  function events(id=null){
    return s.events.slice().reverse().filter(e=>!id||id===e.id||id===e.card).map(e=>
      line(e.tick,e.id,e.kind,e.message,["edit","empty","fault","blocked","refused"].includes(e.kind))).join("")||'<p class="note">最近 90 条事件中没有匹配记录。</p>';
  }
  function inspect(){
    const a=current(),geo=typeof selected==="object"&&selected?{...selected,y:W.top(s,selected.x,selected.z)}:null;
    const k=a?.kind||"cube";
    const title=a?W.NAMES[k]+" "+idNum(a.id):geo?"地形 · "+mats[W.surface(s,geo.x,geo.z)]:"未选中";
    const subtitle=a?a.id:geo?"voxel":"单击视口或世界树选择";
    const identity='<div class="identity"><div class="avatar">'+symbol(k)+'</div><div><h2>'+title+'</h2><span class="mono">'+subtitle+'</span></div>'+
      (a||geo?'<button id="locate" title="聚焦 [F]" aria-label="聚焦">'+icon("home")+'</button>':"")+'</div>';
    if(el("identity").innerHTML!==identity)el("identity").innerHTML=identity;
    if(a||geo)on("locate",focus);
    if(!a?.proc&&tab==="process")tab="state";
    for(const b of all("[data-tab]")){
      b.classList.toggle("active",b.dataset.tab===tab);b.disabled=b.dataset.tab==="process"&&!a?.proc;
    }
    const detail=el("details"),old=detail.scrollTop;
    const content=tab==="log"?events(a?.id):tab==="process"?processInfo(a):a||geo?describe(a||geo):'<p class="note">选择信标灯或漫游体可查看 LOGOS 程序与当前指令。</p>';
    const savedScroll=detail.querySelector(".code")?.scrollLeft||0;
    if(detail._render!==content){detail.innerHTML=content;detail._render=content;}
    detail.scrollTop=old;
    if(savedScroll&&detail.querySelector(".code"))detail.querySelector(".code").scrollLeft=savedScroll;
    const actions=el("actions");
    const html=a?'<button id="follow" aria-pressed="'+follow+'">'+(follow?"停止跟随":"跟随")+'</button><button id="move">'+icon("move")+'移动</button><button id="delete" aria-label="移除">'+icon("trash")+'</button>':"";
    if(actions._render!==html){actions.innerHTML=html;actions._render=html;}
    for(const id of ["power","editor","restart","move","delete"])if(el(id))el(id).disabled=!view.live;
    if(a){
      on("follow",()=>{follow=!follow;if(follow)r.zoom=Math.max(1.65,r.zoom);inspect();draw();panel("");});
      on("move",()=>setMode("move"));on("delete",()=>remove(a));
      if(el("editor"))on("editor",()=>editProgram(a));
      if(el("power"))on("power",()=>editPower(W.power(s,a)));
      if(el("restart"))on("restart",()=>applyEdit({op:"restart",id:a.id}));
    }
  }
  function variables(){
    const a=current();
    return {"world.time":s.tick,"world.seed":s.seed,"world.spent":s.spent,
      ...(a?{"self.x":a.x,"self.y":a.y,"self.z":a.z}:{}),
      ...(a?.capacity?{"self.energy":a.energy,"self.capacity":a.capacity}:{}),
      ...(a?.proc?{...W.inputs(s,a),...a.proc.locals}:{})};
  }
  function evaluate(){
    const output=el("answer");
    try{output.textContent="= "+VM.inspect(el("expression").value,variables());}
    catch(err){output.textContent=err.message;}
  }
  function watch(){
    if(pane!=="inspect")return;
    const keys=Object.keys(variables());
    const label=(current()?.id||"world")+" · 只读";
    const html=label+keys.map(k=>'<button data-watch="'+esc(k)+'">'+esc(k)+'</button>').join("");
    if(el("variables")._html!==html){el("variables").innerHTML=html;el("variables")._html=html;}
    evaluate();
  }
  function paintLog(){
    el("evaluation").hidden=pane!=="inspect";el("console").hidden=pane==="inspect";watch();
    for(const b of all("[data-pane]"))b.classList.toggle("active",b.dataset.pane===pane);
    el("console").innerHTML=pane==="events"?events():pane==="processes"?
      s.entities.filter(e=>e.proc).map(a=>line(s.tick,a.id,a.proc.status,
        "PC "+a.proc.pc+"  ·  L"+a.proc.line+"  ·  "+a.proc.steps+" instructions  ·  "+a.proc.yields+" yields")).join("")||'<p class="note">没有进程</p>':
      view.edits.slice().reverse().map(e=>line(e.tick,e.id,e.op,e.tick>s.tick?"后续干预":"研究者操作",true)).join("")||'<p class="note">本分支尚无干预。修改地形、程序、实体或能源都会留下记录。</p>';
  }
  function render(){
    el("loading").hidden=true;
    el("total").textContent=s.entities.length;el("spent").textContent=s.spent+" E";el("revisions").textContent=s.revision;
    el("clock").textContent="T "+pad(s.tick);el("seed").textContent="SEED "+s.seed;
    const day=s.tick%W.DAY;
    el("sun").textContent="第 "+(Math.floor(s.tick/W.DAY)+1)+" 日 · "+(day<45||day>=200?"日间":day<80?"黄昏":day<160?"夜间":"清晨");
    el("history").hidden=view.live;
    el("back").disabled=el("origin").disabled=s.tick===0;
    el("tip").disabled=view.live;el("step").disabled=el("play").disabled=view.live&&s.tick>=view.limit;
    el("time").max=Math.max(view.tip,1);el("time").value=s.tick;el("time").disabled=!view.tip;
    el("time").style.setProperty("--progress",(view.tip?100*s.tick/view.tip:0)+"%");
    el("marks").innerHTML=view.edits.map(e=>'<i style="left:'+(100*e.tick/Math.max(view.tip,1))+'%"></i>').join("");
    el("to").textContent="T"+view.tip;
    const opts=view.branches.map(b=>'<option value="'+b.id+'">'+b.name+(b.parent?" · B"+b.parent.id+" @"+b.parent.tick:"")+'</option>').join("");
    if(el("branches")._html!==opts){el("branches").innerHTML=opts;el("branches")._html=opts;}
    el("branches").value=view.id;
    for(const b of all("[data-mode]"))b.disabled=!view.live&&b.dataset.mode!=="select";
    updatePlay();paintTree();inspect();paintLog();draw();
  }
  function focus(){
    const a=current()||(selected&&typeof selected==="object"?{...selected,y:W.top(s,selected.x,selected.z)}:null);
    if(a){r.focus(a);r.zoom=Math.max(r.zoom,1.9);panel("");draw();}
  }
  function show(title,body,ok,fn,cls=""){
    pause();applyForm=fn;
    el("error").textContent="";modal.className=cls;el("modalTitle").textContent=title;
    el("modalBody").innerHTML=body;
    el("cancel").hidden=!fn;el("confirm").textContent=ok;el("confirm").classList.toggle("danger",cls==="dangerous");
    modal.showModal();
  }
  function remove(a){
    show("移除 "+a.id,"该实体及其进程将从当前分支移除。若要保留原状态，请先分叉。","移除",async()=>{
      const ok=await applyEdit({op:"remove",id:a.id});if(ok)setMode("select");return ok;
    },"dangerous");
  }
  function editPower(a){
    show("研究者干预 · "+a.id,'<label>当前能量 E<input type="number" required id="energy" min="0" max="9999" value="'+a.energy+'"></label>'+
      '<label>可变上限 C<input type="number" required id="capacity" min="1" max="9999" value="'+a.capacity+'"></label><p class="note">每拍执行耗费 1 E，漫游体成功移动再消耗 1 E。修改计入干预记录。</p>',
      "应用",()=>applyEdit({op:"power",id:a.id,energy:Number(el("energy").value),capacity:Number(el("capacity").value)}));
  }
  function editProgram(a){
    const fields=VM.fields(a.kind);
    show("LOGOS / 0 · "+a.id,
      '<p class="note">JS 生成器函数体子集 · 每拍最多 48 条指令。yield; 提交并让出，进程断电后等待恢复。安装将重置局部变量。</p>'+
      '<button type="button" id="example">默认程序</button><button type="button" id="alt">'+(a.kind==="lamp"?"双拍闪烁":"沿 Z 轴巡航")+'</button>'+
      '<button type="button" id="saveCard">写入自身程序</button><button type="button" id="loadCard">等待并读卡</button>'+
      '<textarea id="source" spellcheck="false" maxlength="2048" rows="11" aria-label="LOGOS 程序"></textarea>'+
      '<p class="note">可读　<code>'+esc(fields.read.join(", "))+'</code><br>可写　<code>'+esc(fields.write.join(", "))+'</code></p>'+
      '<p class="note">同高四邻格只有一张程序卡时可读写。写卡保存当前源码，读卡在下一拍从头执行。成功额外耗 1 E，不能同拍调灯或移动。</p>'+
      '<p class="note">可用顶层 let、整数、布尔、if / else、while、赋值、yield 和 return。支持 else if，局部整数支持独立的 ++、--、+=、-=、*=、%=。语句带分号。'+
      (a.kind==="rover"?"X 向东、Z 向南，单拍仅沿一轴移动 ±1。sense 表示相邻格是否可达。":"电池同高度相邻才供电，亮灯需持续运行。")+'</p>',
      "安装并重启",()=>{
        const source=el("source").value;VM.compile(source,a.kind);
        return applyEdit({op:"program",id:a.id,source});
      },"editor");
    el("source").value=a.proc.source;
    on("example",()=>{el("source").value=W.DEFAULT[a.kind];});
    on("alt",()=>{el("source").value=W.ALT[a.kind];});
    on("saveCard",()=>{
      el("source").value="if (card.blank) {\n  self.save = true;\n  yield;\n}\n"+a.proc.source;
    });
    on("loadCard",()=>{
      el("source").value="while (true) {\n  if (card.ready) {\n    self.load = true;\n  }\n  yield;\n}";
    });
  }
  function help(){
    show("Genesis · 世界操作",'<h3>从一盏灯开始</h3><p>首屏在 T4 暂停。选中信标灯，展开进程后单步观察局部变量和电池。默认 T100 断电。把时间轴拖回 T40，分叉并修改电量或程序，比较两条轨迹。</p>'+
      '<h3>观察与编辑</h3><p>拖动旋转，右键或 Shift 拖动平移，滚轮缩放，双指缩放平移。点击对象选中，双击聚焦。放置、移动与地形工具均在暂停状态下工作。单列只允许一件实体，树冠是外观。</p>'+
      '<h3>程序传递</h3><p>点左上角 + 选择“实验 · 程序传递”。T1 写卡，T2 读卡，T3 接收者从第一行执行。可在 T1 分叉后移走或删除卡片，再向前单步比较结果。</p>'+
      '<h3>时间与存档</h3><p>空格运行 / 暂停，← → 单步，F 聚焦，G 网格，H 复位，V 专注，Esc 选择。历史模式播放到最新时刻即停止，可在历史点分叉。导出保存当前分支的整条轨迹。离线页面刷新后重置，请先导出。</p>'+
      '<h3>LOGOS 控制台</h3><p>选择一个对象并打开下方 LOGOS 标签。点选字段或输入只读表达式，例如 cell.energy &gt; 10。按 Enter 开始跟踪。研究者字段不暴露给客体程序。</p><h3>实验范围</h3><p>这是 LOGOS/0 真实离散运行实例。漫游体是程序驱动的测试体，未连接模型。日夜只影响光照。每分支最多 12,000 tick、256 次干预，每会话 8 个分支。</p>',"知道了",null);
  }
  async function applyEdit(command){
    pause();return ask({type:"edit",command});
  }
  function setMode(next){
    if(next!=="select"&&!view?.live){toast("请先分叉或回到最新时刻");return;}
    if(next==="move"&&!current()){toast("请先选择一个实体");return;}
    if(next!=="select"){pause();panel("");follow=false;inspect();}
    mode=next;editTarget=current()?.id;
    canvas.classList.toggle("edit",mode!=="select");
    for(const b of all("[data-mode]"))b.setAttribute("aria-pressed",b.dataset.mode===mode);
    const box=el("palette");box.hidden=mode==="select";
    const options=(values,value,label)=>values.map(v=>'<option value="'+v+'" '+(value===v?"selected":"")+'>'+label(v)+'</option>').join("");
    if(mode==="add"||mode==="terrain"){
      box.innerHTML=(mode==="add"?"放置":"地形")+'<select id="brush" aria-label="工具类型">'+
        (mode==="add"?options(W.KINDS,kind,v=>W.NAMES[v]):options([1,3,4,5,7,0],material,v=>v?"垒高 · "+mats[v]:"移除顶层"))+
        '</select>点击空地 · Esc 退出';
      el("brush").onchange=e=>{if(mode==="add")kind=e.target.value;else material=Number(e.target.value);};
    }else box.textContent=mode==="remove"?"点击要移除的实体":mode==="move"?"移动 "+editTarget+" · 点击目标格":"";
  }

  async function clickScene(hit){
    if(mode==="select"){select(hit);return;}
    if(!hit){toast("请点击地图中的目标");return;}
    if(mode==="remove"){
      if(typeof hit==="string")remove(W.get(s,hit));
      else toast("请点击实体。地形编辑可移除顶层。");
      return;
    }
    if(typeof hit==="string"){toast("目标格已占用");return;}
    if(mode==="move"){
      if(await applyEdit({op:"move",id:editTarget,...hit})){select(editTarget,false);setMode("select");}
    } else if(mode==="add")await applyEdit({op:"add",kind,...hit});
    else if(mode==="terrain"&&await applyEdit({op:"terrain",material,...hit}))select(hit,false);
  }
  const fingers=new Map();
  let dragged=false;
  function pick(e) {
    const rect=canvas.getBoundingClientRect();
    return r.pick((e.clientX-rect.left)*r.w/rect.width,(e.clientY-rect.top)*r.h/rect.height);
  }
  function hoverAt(e){
    const hit=pick(e),hint=el("hint");
    hover=hit;
    const a=typeof hit==="string"?W.get(s,hit):hit;
    if(!a)clearHover();
    else{
      el("coords").textContent="X "+a.x+"  Y "+(a.y??W.top(s,a.x,a.z))+"  Z "+a.z;
      hint.hidden=!a.id;
      if(a.id){
        hint.textContent=W.NAMES[a.kind]+" "+idNum(a.id);
        hint.style.left=Math.max(3,Math.min(canvas.clientWidth-112,e.offsetX+14))+"px";
        hint.style.top=Math.max(2,e.offsetY-38)+"px";
      }
    }
    draw();
  }
  const zoom=f=>{r.zoom=Math.min(6,Math.max(0.42,r.zoom*f));draw();};
  canvas.oncontextmenu=e=>e.preventDefault();
  canvas.onpointerdown=e=>{
    if(!s||!r.ids)return;
    canvas.setPointerCapture(e.pointerId);fingers.set(e.pointerId,e);
    dragged=fingers.size>1;clearHover();
  };
  canvas.onpointermove=e=>{
    if(!s||!r.ids)return;
    const prev=fingers.get(e.pointerId);
    if(!prev){if(e.pointerType==="mouse")hoverAt(e);return;}
    const dx=e.clientX-prev.clientX,dy=e.clientY-prev.clientY;
    if(!dragged&&Math.hypot(dx,dy)<3)return;
    dragged=true;
    const ratio=r.w/canvas.clientWidth;
    if(fingers.size===2){
      const other=Array.from(fingers.values()).find(v=>v!==prev);
      const length=v=>Math.max(2,Math.hypot(v.clientX-other.clientX,v.clientY-other.clientY));
      follow=false;zoom(length(e)/length(prev));r.pan(dx*ratio/2,dy*ratio/2);
    }else if(prev.buttons!==1||e.shiftKey){follow=false;r.pan(dx*ratio,dy*ratio);}
    else r.rotate(dx,dy);
    fingers.set(e.pointerId,e);draw();
  };
  canvas.onpointerup=e=>{
    const old=fingers.get(e.pointerId);fingers.delete(e.pointerId);
    if(!old||dragged||old.button!==0)return;
    const hit=pick(e);clearHover();draw();
    void clickScene(hit);
  };
  canvas.onpointercancel=canvas.onlostpointercapture=e=>{fingers.delete(e.pointerId);};
  canvas.onpointerleave=()=>{clearHover();draw();};
  canvas.ondblclick=()=>{if(mode==="select")focus();};
  canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-Math.sign(e.deltaY)*0.13));};
  on("zoomIn",()=>zoom(1.25));on("zoomOut",()=>zoom(0.8));
  on("grid",()=>{r.grid=!r.grid;el("grid").setAttribute("aria-pressed",r.grid);draw();});
  on("home",()=>{follow=false;r.reset();inspect();draw();});
  on("expand",isolate);
  on("play",play);on("back",()=>seek(s.tick-1));on("step",()=>{pause();void ask({type:"step"});});
  on("origin",()=>seek(0));on("tip",()=>seek(view.tip));
  on("fork",()=>{pause();setMode("select");void ask({type:"fork"});});
  on("verify",()=>{pause();void ask({type:"verify"});});
  el("speed").onchange=()=>{if(running){pause();play();}};
  el("time").oninput=e=>seek(+e.target.value);
  el("branches").onchange=e=>{pause();setMode("select");void ask({type:"switch",id:+e.target.value});};
  el("query").oninput=paintTree;
  on("showTree",()=>panel("tree"));on("showInspector",()=>panel("inspector"));
  all(".close-panel").forEach(b=>b.onclick=()=>panel(""));
  all("[data-tab]").forEach(b=>b.onclick=()=>{tab=b.dataset.tab;el("details").scrollTop=0;inspect();});
  all("[data-pane]").forEach(b=>b.onclick=()=>{pane=b.dataset.pane;document.body.classList.remove("collapsed");paintLog();});
  all("[data-mode]").forEach(b=>b.onclick=()=>setMode(mode===b.dataset.mode?"select":b.dataset.mode));
  on("collapse",()=>{document.body.classList.toggle("collapsed");draw();});
  on("fresh",()=>{show("生成新世界",'<label>启动方式<select id="preset"><option value="new">新种子 · 空白历史</option><option value="g2">Qwen3.7 · 三步东行（真实回执）</option><option value="g2Control">Qwen3.7 · 第二格受阻（离线对照）</option><option value="transfer">实验 · 程序传递（T0 到 T6）</option><option value="pulse">实验 · 断电与恢复（T39 到 T172）</option><option value="model">模型错例 · 常亮失败（T4）</option></select></label><label>种子<input type="number" required id="newSeed" min="0" max="999999" value="'+((s.seed+1)%1000000)+'"></label>'+
    '<p>新种子从 T0 开始。当前会话的全部分支会被替换，重要分支请先逐个导出。</p>',"生成世界",
    async ()=>{
      setMode("select");
      if(["g2","g2Control"].includes(el("preset").value)){
        const control=el("preset").value==="g2Control";
        if(!await ask({type:"load",file:control?g2Control:g2Actual}))return false;
        if(!await ask({type:"seek",tick:0}))return false;
        select("rover-003",false);r.focus(current());r.zoom=2.7;draw();
        document.body.classList.remove("collapsed");
        toast(control?"同一份程序，第二格有岩石。按 → 逐拍观察":"Qwen3.7-Flash 实际程序 · 按 → 逐拍观察三步东行");
        return true;
      }
      if(el("preset").value==="transfer"){
        if(!await ask({type:"load",file:transfer}))return false;
        if(!await ask({type:"seek",tick:0}))return false;
        const card=s.entities.find(a=>a.kind==="card");
        const reader=s.entities.find(a=>a.kind==="rover"&&a.id!=="rover-003");
        select(reader.id,false);r.focus(card);r.yaw=0.19;r.pitch=0.83;r.zoom=3.7;draw();
        document.body.classList.remove("collapsed");
        toast("逐拍观察 T1 写卡、T2 读卡、T3 接收者起步");
        return true;
      }
      if(el("preset").value==="model"){
        const loaded=await ask({type:"load",file:modelCase});
        if(loaded){
          tab="process";pane="inspect";document.body.classList.remove("collapsed");
          el("expression").value="cell.energy > 120";inspect();paintLog();
          if(innerWidth<=820&&!el("inspector").classList.contains("open"))panel("inspector");
          toast("Qwen 0.5B 离线记录 · 任务要求常亮，但四拍都灭");
        }
        return loaded;
      }
      if(el("preset").value!=="pulse")return ask({type:"new",seed:+el("newSeed").value});
      if(!await ask({type:"load",file:example}))return false;
      const ok=await ask({type:"seek",tick:39});
      if(ok){tab="process";inspect();toast("按播放观察 T40 改码、T80 断电、T92 重接");}
      return ok;
    });
    el("preset").onchange=()=>{el("newSeed").disabled=el("preset").value!=="new";};
  });
  on("evaluate",evaluate);
  el("expression").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();evaluate();}};
  el("variables").onclick=e=>{
    const key=e.target.closest("[data-watch]")?.dataset.watch;
    if(key){el("expression").value=key;evaluate();}
  };
  on("save",()=>{pause();void ask({type:"save"});});
  on("load",()=>{pause();el("file").click();});
  el("file").onchange=async e=>{
    const file=e.target.files[0];e.target.value="";if(!file)return;
    try {
      if(file.size>2000000)throw Error("文件大于 2 MB");
      const data=JSON.parse(await file.text());
      show("导入存档","导入会替换当前会话的所有分支。引擎将先从种子重算，校验通过才替换。","校验并导入",
        ()=>{setMode("select");return ask({type:"load",file:data});});
    }catch(e){toast("无法读取存档 · "+e.message,true);}
  };
  on("help",help);on("close",()=>modal.close());on("cancel",()=>modal.close());
  el("form").onsubmit=async e=>{
    e.preventDefault();el("confirm").disabled=true;
    try {if(!applyForm||await applyForm())modal.close();}
    catch(err){el("error").textContent=err.message;}
    finally{el("confirm").disabled=false;}
  };
  document.addEventListener("click",e=>{
    if(!s)return;
    const t=e.target.closest("[data-tick]");if(t)seek(+t.dataset.tick);
    const item=e.target.closest("[data-jump]");
    if(item){
      const id=item.dataset.jump;
      if(W.get(s,id)){setMode("select");select(id);if(innerWidth<=1060)el("tree").classList.remove("open");}
      else toast("对象已移除，请回到更早的时间点");
    }
  });
  document.addEventListener("keydown",e=>{
    if(!s||modal.open||e.ctrlKey||e.metaKey||e.altKey||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;
    const key=e.key.toLowerCase();
    if(key==="escape"){setMode("select");panel("");if(document.body.classList.contains("focus"))isolate();return;}
    const keys={" ":"play",arrowleft:"back",arrowright:"step",g:"grid",h:"home",v:"expand","?":"help"};
    if(key==="f"){focus();return;}
    if(Object.hasOwn(keys,key)){e.preventDefault();el(keys[key]).click();}
  });
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
  new ResizeObserver(draw).observe(canvas);
  async function boot(){
    transport=connect();
    if(!await ask({type:"view"})){
      if(document.documentElement.dataset.transport!=="server"){
        transport=inline();if(await ask({type:"view"}))return;
      }
      el("loading").textContent="引擎连接失败，请检查服务后刷新";
    }
  }
  void boot();
})();
