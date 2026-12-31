(function(){
  "use strict";
  const {World:W,Renderer,Session,VM,Atlas,Art,Observation:O,Panels:U}=globalThis.Logos;
  const example=null /* @example */;
  const modelCase=null /* @modelCase */;
  const transfer=null /* @transfer */;
  const g2Actual=null /* @g2Actual */,g2Control=null /* @g2Control */;
  const el=id=>document.getElementById(id);
  const all=selector=>Array.from(document.querySelectorAll(selector));
  const {esc,icon,tag,sprite,section,row,jump}=U;
  all("[data-icon]").forEach(b=>b.insertAdjacentHTML("afterbegin",icon(b.dataset.icon)));
  const canvas=el("canvas"),r=new Renderer(canvas),modal=el("modal"),body=document.body;
  const controls=all("#labBar,#bench footer,#tree,#inspector,#scene button");
  controls.forEach(node=>{node.inert=true;});
  const compact=matchMedia("(max-width: 850px), (max-height: 535px)");
  const stacked=matchMedia("(max-width: 619px) and (min-height: 536px)");
  const on=(id,fn)=>el(id).onclick=fn;
  const set=(id,value)=>{if(el(id).textContent!==String(value))el(id).textContent=value;};
  const attr=(button,key,value)=>{if(button.getAttribute(key)!==String(value))button.setAttribute(key,value);};
  const pressed=(button,value)=>attr(button,"aria-pressed",value);
  // Keep keyboard focus and horizontal code position across ticks, including fast play.
  function html(id,content){
    const box=el(id);
    if(box._render===content)return false;
    const before=document.activeElement;
    const active=box.contains(before)&&box!==before?before:null;
    const focusId=active?.id;
    const key=active?.dataset?["jump","event","tick","watch","open"].find(k=>Object.hasOwn(active.dataset,k)):null;
    // The containing element survives replacement and retains its own scroll
    // offset. Reading it on every label update forces synchronous layout.
    const code=id==="details"?box.querySelector(".code"):null,left=code?.scrollLeft,top=code?.scrollTop;
    box.innerHTML=content;box._render=content;box._events=null;
    if(active){
      const next=focusId?el(focusId):key?Array.from(box.querySelectorAll("[data-"+key+"]")).find(b=>b.dataset[key]===active.dataset[key]):
        active===code?box.querySelector(".code"):null;
      next?.focus({preventScroll:true});
    }
    if(left||top)box.querySelector(".code")?.scrollTo(left,top);
    return true;
  }
  // Both event lists are strictly newest-first. Keep unchanged rows, including
  // their focus and scroll anchors. Compare content too: a fork can reuse seq.
  function paintEvents(id,list){
    if(!list.length){html(id,U.events([]));return;}
    const box=el(id),old=box._events;
    const next=new Map(list.map(e=>[e.seq,U.events([e])]));
    if(!old)html(id,Array.from(next.values()).join(""));
    else{
      let cursor=box.firstElementChild;
      for(const [seq,markup] of old){
        const item=cursor;cursor=cursor.nextElementSibling;
        if(next.get(seq)!==markup)item.remove();
      }
      cursor=box.firstElementChild;
      for(const [seq,markup] of next){
        if(old.get(seq)===markup)cursor=cursor.nextElementSibling;
        else if(cursor)cursor.insertAdjacentHTML("beforebegin",markup);
        else box.insertAdjacentHTML("beforeend",markup);
      }
      box._render=null;
    }
    box._events=next;
  }
  let view,s,selected="lamp-001",hover=null,mode="select",kind="pine",material=1;
  let pane="events",tab="state",running=false,busy=false,follow=false,pendingSeek=null;
  let lastPaint="",toastTimer,transport,applyForm,clock,redraw=false,editTarget=null;
  let pin=null,condition=null,watchHit=null,relatedOnly=false,keyboardCell=null,pointerCell=null,showLinks=false;
  let miniClosed=true,miniOverride=null;
  let treeOpen=false,inspectorOpen=false,river,creatures;
  const current=()=>typeof selected==="string"&&s?W.get(s,selected):null;
  const target=()=>current()||(selected&&typeof selected==="object"?{...selected,y:W.top(s,selected.x,selected.z)}:null);
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  r.start();
  function toast(msg,bad=false){
    const t=el("toast");t.hidden=false;t.textContent=msg;t.classList.toggle("bad",bad);
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>{t.hidden=true;},bad?5400:3000);
  }
  function paintTags({width,height}){
    const a=current(),box=el("tags");
    const cue=a&&O.cue(s,a.id);
    if(!a||r.plan&&!cue||mode!=="select"){box.toggleAttribute("hidden",true);return;}
    const [x,y]=r.project(a.x+.5,a.y+W.HEIGHT[a.kind],a.z+.5);
    // Reuse this frame's bounds instead of forcing layout after the SVG updates.
    const left=x*width/r.w,top=y*height/r.h-(r.plan?r.unit*height/r.h/2+9:17);
    if(box.toggleAttribute("hidden",left<55||left>width-55||top<34||top>height))return;
    const state=cue?'<b class="'+(O.groups.attention.includes(cue.kind)?"warn":"good")+'">'+
      esc(cue.kind==="edit"?"干预 · "+O.edits[cue.op]:cue.kind==="light"?cue.message.replace("信标灯",""):O.eventNames[cue.kind])+'</b>':"";
    html("tags",'<span class="tag '+a.kind+'">'+U.symbol(a.kind)+tag(a)+state+'</span>');
    box.style.left=Math.round(left)+"px";box.style.top=Math.round(top)+"px";
  }
  function overlays(){
    const legend=[];
    if(r.plan&&r.heightMap)legend.push('<span class="elevation">表层 Y　低<i></i>高</span>');
    if(showLinks){
      const links=O.connections(s),cells=links.filter(link=>link.kind==="cell").length;
      Atlas.drawLinks(r,links);
      legend.push('<span class="supplyKey">电池连接 '+cells+'</span><span class="cardKey">唯一邻卡 '+(links.length-cells)+'</span>');
    }
    if(tab==="ports"&&current()?.kind==="rover"&&inspectorOpen&&!body.classList.contains("focus")){
      Atlas.senseOverlay(r,s,current());
      legend.push("<span>✓ 可达　− 不通</span>");
    }
    el("overlayLegend").toggleAttribute("hidden",!legend.length);
    html("overlayLegend",legend.join(""));
  }
  function linkLayer(visible){
    showLinks=visible;pressed(el("links"),visible);draw();
  }
  function draw(){
    if(redraw||!s||el("bench").hidden)return;
    redraw=true;requestAnimationFrame(()=>{
      redraw=false;
      const rect=canvas.getBoundingClientRect();
      if(!rect.width||!rect.height)return;
      const scale=Math.min(2,window.devicePixelRatio||1,1760/Math.max(rect.width,rect.height),
        Math.sqrt(1650000/(rect.width*rect.height)));
      r.resize(Math.max(1,Math.floor(rect.width*scale)),Math.max(1,Math.floor(rect.height*scale)));
      if(follow&&current())r.focus(current());
      if(keyboardCell)hover=W.at(s,keyboardCell.x,keyboardCell.z)?.id||keyboardCell;
      r.draw(s,selected,hover);
      overlays();
      if(!miniClosed&&!body.classList.contains("focus"))Atlas.miniature(r,s,selected,el("mini").querySelector("svg"));
      paintTags(rect);
      if(keyboardCell){
        const {x,z}=keyboardCell;
        const [u,v]=r.project(x+.5,W.top(s,x,z)+1,z+.5);
        showHit(hover,u*rect.width/r.w,v*rect.height/r.h,true);
      }else if(pointerCell){
        const {x,y}=pointerCell;
        showHit(r.pick(x*r.w/rect.width,y*r.h/rect.height),x,y);
      }
      el("compass").style.transform="rotate("+Math.atan2(r.sy,r.cy*r.sp)+"rad)";
      set("zoomReset",Number(r.zoom.toFixed(1))+"×");
    });
  }
  function clearHover(){
    hover=null;keyboardCell=null;pointerCell=null;el("coords").hidden=el("hint").hidden=true;
  }
  function resetMap(overview=false){
    follow=false;clearHover();
    if(overview)r.reset();else r.start();
    if(r.plan)r.ty=4;
    inspect();draw();
  }
  function changeMap(plan){
    if(r.plan!==plan){r.plan=plan;clearHover();}
    pressed(el("perspective"),!plan);pressed(el("plan"),plan);
    el("heightMap").hidden=!plan;pressed(el("heightMap"),r.heightMap);
    body.classList.toggle("plan",plan);draw();
  }
  function syncMini(){
    miniClosed=miniOverride??(canvas.clientWidth<670||canvas.clientHeight<465);
    el("atlas").classList.toggle("closed",miniClosed);
    attr(el("toggleMap"),"aria-expanded",!miniClosed);
  }
  function expandSheet(expanded){
    body.classList.toggle("reading",expanded);
    const button=el("panelSize");
    button.title=expanded?"返回地图与详情":"展开检查器";
    attr(button,"aria-label",button.title);attr(button,"aria-expanded",expanded);
  }
  function syncPanels(){
    el("tree").classList.toggle("open",treeOpen);
    body.classList.toggle("inspect",inspectorOpen);
    const isolated=body.classList.contains("focus");
    if(!inspectorOpen||!stacked.matches||isolated)expandSheet(false);
    if(compact.matches&&(treeOpen||inspectorOpen)&&!body.classList.contains("collapsed")){
      body.classList.add("collapsed");paintLog();
    }
    for(const id of ["showTree","findObject","browse"])attr(el(id),"aria-expanded",treeOpen&&!isolated);
    attr(el("showInspector"),"aria-expanded",inspectorOpen&&!isolated);
    syncMini();
    draw();
  }
  function panel(id){
    const isolated=id&&body.classList.contains("focus");
    if(isolated)body.classList.remove("focus");
    if(id==="tree")treeOpen=!treeOpen;
    else treeOpen=false;
    if(id==="inspector")inspectorOpen=isolated||!inspectorOpen;
    else if(compact.matches)inspectorOpen=false;
    pressed(el("expand"),body.classList.contains("focus"));
    if(!treeOpen&&el("query").value){el("query").value="";paintTree();}
    syncPanels();
  }
  function isolate(){
    panel("");pressed(el("expand"),body.classList.toggle("focus"));syncPanels();
  }
  function openSearch(){
    if(!treeOpen)panel("tree");
    el("query").focus();el("query").select();
  }
  function focus(){
    const a=target();
    if(a){r.focus(a);r.zoom=Math.max(r.zoom,3.1);panel("");clearHover();draw();}
  }
  function select(v,open=true){
    selected=v;tab="state";follow=false;el("details").scrollTop=0;
    if(open&&v&&!body.classList.contains("focus")){
      inspectorOpen=true;
      if(compact.matches)treeOpen=false;
      syncPanels();
    }
    if(!current())relatedOnly=false;
    paintTree();inspect();paintLog();draw();
  }
  function clearCondition(){
    condition=null;pressed(el("until"),false);
    attr(el("until"),"title","按表达式或事件暂停");
  }
  function resetUI(){
    selected="lamp-001";r.start();r.heightMap=false;changeMap(false);linkLayer(false);
    tab="state";pane="events";pin=null;relatedOnly=false;
    el("query").value="";el("expression").value="world.time";
    el("eventSearch").value="";el("eventType").value="all";
    el("details").scrollTop=el("console").scrollTop=0;
    body.classList.remove("focus");body.classList.add("collapsed");
    inspectorOpen=!compact.matches;panel("");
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
    try{
      const next=await transport(m);
      if(next.file){
        const url=URL.createObjectURL(new Blob([JSON.stringify(next.file)],{type:"application/json"}));
        const link=document.createElement("a");
        link.href=url;link.download="genesis-"+s.seed+"-B"+view.id+"-T"+view.tip+".json";
        document.body.append(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),5000);return true;
      }
      const past=view&&!view.live,previousSerial=s?.serial;
      watchHit=null;
      if(!view||view.id!==next.id||["new","load","switch"].includes(m.type)){
        r.key=r.atlasKey=r.miniKey=null;lastPaint="";follow=false;clearHover();clearCondition();
        if(m.type==="new"||m.type==="load")resetUI();
      }
      view=next;s=next.state;
      if(next.selected&&m.command?.op==="add"){selected=next.selected;tab="state";follow=false;}
      if(typeof selected==="string"&&!current()){selected=null;follow=false;tab="state";relatedOnly=false;}
      if(next.notice)toast(next.notice);
      if(condition&&running&&m.type==="step"){
        try{
          if(condition.kind){
            watchHit=O.matchEvent(s,condition,previousSerial);
            if(watchHit){
              pause();
              toast("T"+s.tick+" · "+(watchHit.id||"world")+" · "+watchHit.message);
            }
          }else if(O.testCondition(s,condition.id,condition.expression)){
            toast("T"+s.tick+" 条件满足 · "+condition.expression);pause();
          }
        }catch(err){pause();toast(err.message,true);}
      }
      if(running&&((past&&view.live)||s.tick===view.limit)){
        pause();toast(past?"已到分支末端 · T"+s.tick:"本分支已到上限");
      }
      if(!view.live&&mode!=="select")setMode("select");
      render();return true;
    }catch(err){
      pause();toast(err.message,true);
      if(modal.open)set("error",err.message);
      if(s)render();return false;
    }finally{
      busy=false;
      if(pendingSeek!==null){const t=pendingSeek;pendingSeek=null;void ask({type:"seek",tick:Math.min(t,view.tip)});}
    }
  }
  function updatePlay(){
    html("play",icon(running?"pause":"play"));
    attr(el("play"),"aria-label",running?"暂停":"运行");
    html("status","<i></i>"+(!view?.live?(running?"回放中":"历史只读"):running?"运行中":"已暂停"));
    el("status").classList.toggle("on",running);
    body.classList.toggle("past",!!view&&!view.live);
  }
  function pause(){
    running=false;clearInterval(clock);clearCondition();updatePlay();
  }
  function schedule(){
    clearInterval(clock);
    const speed=Number(el("speed").value);
    // A watch inspects each returned tick. Never skip a matching intermediate state at 20×.
    const count=speed===20&&!condition?2:1;
    clock=setInterval(()=>{if(!busy)void ask({type:"step",count});},500*count/speed);
  }
  function play(){
    if(running){pause();return;}
    if(!s||busy||modal.open||el("play").disabled)return;
    setMode("select");running=true;updatePlay();schedule();
  }
  function seek(t){
    pause();if(view)void ask({type:"seek",tick:clamp(t,0,view.tip)});
  }
  function requestCondition(){
    if(condition){pause();toast("条件暂停已取消");return;}
    const a=current();
    const expr=pane==="inspect"&&!body.classList.contains("collapsed")?el("expression").value:
      a?.kind==="lamp"?"cell.energy === 0":a?.kind==="rover"?"self.blocked":"world.time >= "+Math.min(s.tick+10,view.limit);
    const kinds=["attention","save","load","refused","blocked","empty","light","fault","process","move","edit"];
    const caption=k=>k==="attention"?"异常、耗尽、拒绝或受阻":O.eventNames[k];
    show("条件暂停",'<label>暂停依据<select id="conditionType"><option value="">LOGOS 表达式</option>'+
      kinds.map(k=>'<option value="'+k+'">事件 · '+caption(k)+'</option>').join("")+'</select></label>'+
      '<div id="byValue"><label>只读布尔表达式 · '+(a?.id||"world")+
      '<input id="condition" maxlength="200" required spellcheck="false" autocomplete="off" value="'+esc(expr)+'"></label>'+
      '<p class="note">'+Object.keys(O.variables(s,a)).map(k=>'<code>'+esc(k)+'</code>').join("　")+'</p></div>'+
      '<div id="byEvent" hidden><label>事件范围<select id="eventSubject"><option value="">整个世界</option>'+
      (a?'<option value="'+a.id+'">仅 '+a.id+'</option>':"")+'</select></label>'+
      '<p class="note">按事件中的对象或卡 ID 匹配。耗尽记录归属耗能的电池或移动装置。单拍超出可见窗口而未找到匹配时，会暂停提示。</p></div>'+
      '<p class="note">从下一拍起逐拍检查。更换选中项不改变条件。手动暂停、查阅历史或回放到末端时取消。</p>',"开始运行",()=>{
        const kind=el("conditionType").value,expression=el("condition").value;
        if(!kind)O.testCondition(s,a?.id,expression);
        condition=kind?{kind,id:el("eventSubject").value}:{expression,id:a?.id};
        pressed(el("until"),true);el("until").title="取消 · "+(kind?caption(kind):expression);
        modal.close();play();
        if(!running){clearCondition();toast("未开始运行，请检查分支状态",true);}
        return true;
      });
    el("conditionType").onchange=e=>{
      el("condition").disabled=el("byValue").hidden=!!e.target.value;
      el("byEvent").hidden=!e.target.value;set("error","");
    };
    el("condition").select();
  }
  function goToTick(){
    if(!view)return;
    show("跳转到指定时刻",'<label>目标拍 · T0 – T'+view.tip+
      '<input id="seekTick" type="number" required min="0" max="'+view.tip+'" value="'+s.tick+'"></label>'+
      '<p class="note">只能访问已有历史。要保留此时刻并继续编辑，请跳转后分叉。</p>',"跳转",()=>{
        seek(Number(el("seekTick").value));return true;
      });
    el("seekTick").select();
  }
  function paintTime(){
    set("clock","T "+String(s.tick).padStart(6,"0"));set("seed","SEED "+s.seed);
    const day=s.tick%W.DAY;
    const sun="第 "+(Math.floor(s.tick/W.DAY)+1)+" 日 · "+(day<45||day>=200?"日间":day<80?"黄昏":day<160?"夜间":"清晨");
    set("sun",sun);html("dayIcon",icon(day>=80&&day<160?"moon":"sun"));set("worldMeta",sun+" / "+s.seed);
    el("history").toggleAttribute("hidden",view.live);
    if(!view.live)set("history","历史只读 · T"+s.tick+" / "+view.tip+"　分叉后可编辑");
    el("back").disabled=el("origin").disabled=s.tick===0;
    el("tip").toggleAttribute("disabled",view.live);
    el("step").disabled=el("play").disabled=el("until").disabled=view.live&&s.tick>=view.limit;
    el("fork").disabled=view.branches.length>=globalThis.Logos.Replay.BRANCHES;
    const span=Math.max(view.tip,1);
    attr(el("time"),"max",span);el("time").value=s.tick;el("time").disabled=!view.tip;
    attr(el("time"),"aria-valuetext","T"+s.tick+" / T"+view.tip);
    el("time").style.setProperty("--progress",(view.tip?100*s.tick/view.tip:0)+"%");
    const marks=new Map();
    for(const e of s.events)if(!["origin","move","edit"].includes(e.kind)&&marks.get(e.tick)!=="alert")
      marks.set(e.tick,O.groups.attention.includes(e.kind)?"alert":"event");
    for(const e of view.edits)marks.set(e.tick,"edit");
    // Scale the existing markers as the branch grows. Only replace their DOM
    // when an edit or event enters or leaves the visible history.
    el("marks").style.setProperty("--span",span);
    html("marks",Array.from(marks,([t,cls])=>'<i class="'+cls+'" style="left:calc('+(100*t)+'% / var(--span))"></i>').join(""));
    set("to","T"+view.tip);
    html("branches",view.branches.map(b=>'<option value="'+b.id+'">'+esc(b.name)+(b.parent?" · B"+b.parent.id+" @"+b.parent.tick:"")+'</option>').join(""));
    el("branches").value=view.id;
    for(const b of all("[data-mode]"))b.toggleAttribute("disabled",b.dataset.mode!=="select"&&(!view.live||b.dataset.mode==="move"&&!current()));
    updatePlay();
  }
  function paintTree(){
    if(!s)return;
    const q=el("query").value.trim().toLowerCase();
    const signature=[s.seed,s.revision,view.id,q,selected?.id??selected,treeOpen].join("|");
    if(signature!==lastPaint){
      lastPaint=signature;
      const old=new Set(all("#objects details[open]").map(n=>n.dataset.key));
      let content="";
      for(const [key,label,kinds] of [["live","装置与程序卡",["lamp","cell","rover","card"]],["flora","植被",["pine","maple"]],["rock","岩矿",["rock","crystal"]]]){
        const group=s.entities.filter(a=>kinds.includes(a.kind)&&(!q||(O.names[a.kind]+" "+W.NAMES[a.kind]+" "+a.id).includes(q)));
        if(!group.length)continue;
        const active=key==="live";
        if(!active)content+='<details data-key="'+key+'" '+(q||old.has(key)||group.some(a=>a.id===selected)?"open":"")+
          '><summary>'+label+'<span>'+group.length+'</span></summary>';
        for(const a of group){
          content+='<button class="item '+a.kind+(selected===a.id?' current':'')+'" data-jump="'+a.id+
            '" aria-pressed="'+(selected===a.id)+'"><span class="thumb">'+sprite(a)+'</span><span class="item-text">'+
            O.names[a.kind]+' <span class="index">'+U.idNum(a.id)+'</span>'+
            (active?'<small id="state-'+a.id+'"></small>':'')+'</span>'+
            (active?'<i id="led-'+a.id+'" class="led"></i>':'')+'</button>';
        }
        if(!active)content+='</details>';
      }
      html("objects",content||'<p class="note">没有匹配项</p>');
      if(!treeOpen)el("objects").querySelector(".current")?.scrollIntoView({block:"nearest"});
    }
    let count=0;
    for(const a of s.entities){
      const dot=el("led-"+a.id);
      if(!dot)continue;
      count++;
      const img=dot.parentNode.querySelector("img"),portrait=Art.portrait(a);
      if(img._portrait!==portrait){img.src=portrait.url;img._portrait=portrait;}
      const status=U.brief(a);
      set("state-"+a.id,status+(a.capacity&&status.includes("/")?" E":""));
      attr(dot,"class","led "+(a.proc?.error?"fault":a.light||a.energy||a.program?"on":""));
      attr(dot,"title",U.status(a));
    }
    el("objects").classList.toggle("empty",!count&&!treeOpen);
  }
  function stateReadout(obj){
    for(const axis of ["x","y","z"])set("axis-"+axis,obj[axis]);
    if(obj.kind==="rover")set("travel",obj.travel);
    const meter=el("energyMeter");
    if(!meter)return;
    const b=W.power(s,obj);
    set("energyReading",b.energy+" / "+b.capacity);
    attr(el("energyReading"),"class",b.energy?"good":"error");
    attr(meter,"aria-valuemax",b.capacity);attr(meter,"aria-valuenow",b.energy);
    meter.firstChild.style.width=100*b.energy/b.capacity+"%";
  }
  function inspect(){
    if(!s)return;
    const a=current(),obj=target();
    const title=a?tag(a):obj?"地形 · "+O.mats[W.surface(s,obj.x,obj.z)]:"未选中";
    const subtitle=a?a.id:obj?"X "+obj.x+" · Z "+obj.z:"点选地图中的对象";
    const portrait=sprite(a||"cube");
    html("identity",'<div class="identity '+(a?.kind||"")+'"><div class="avatar">'+portrait+'</div><div><h2>'+title+
      '</h2><span class="mono">'+subtitle+'</span></div>'+
      (obj?'<button id="locate" title="聚焦 [F]" aria-label="聚焦">'+icon("home")+'</button>':"")+'</div>');
    html("quickSelection",portrait+'<span>'+title+'</span>'+(a?'<small>'+U.brief(a)+'</small>':"")+icon("next"));
    if(obj)on("locate",focus);
    if(!a?.proc&&["process","ports"].includes(tab))tab="state";
    if(!a&&tab==="log")tab="state";
    for(const b of all("[data-tab]")){
      const key=b.dataset.tab,active=key===tab;
      b.classList.toggle("active",active);pressed(b,active);
      b.disabled=key==="log"?!a:["ports","process"].includes(key)&&!a?.proc;
    }
    el("comparison").toggleAttribute("hidden",!pin);
    el("pin").disabled=!a&&!pin;pressed(el("pin"),!!pin);
    attr(el("pin"),"title",pin?"清除对照 [P]":"固定当前对象的状态 [P]");
    if(pin){
      const next=O.snapshot(view,a);
      html("comparison",U.comparison(pin,next,W.get(s,pin.id)));
      on("unpin",togglePin);
      if(el("compareSource"))on("compareSource",()=>show("源码对照 · "+pin.id,U.compareSource(pin,next),"知道了",null,"editor"));
    }
    let changed=false;
    if(tab==="log")paintEvents("details",O.filterEvents(s.events,{id:a.id}));
    else changed=html("details",tab==="process"?U.processInfo(a):tab==="ports"?U.ports(s,a):U.describe(s,obj));
    if(tab==="state"&&obj)stateReadout(obj);
    if(changed){
      const code=el("details").querySelector(".code"),line=code?.querySelector(".line");
      if(line&&code.scrollHeight>code.clientHeight){
        const top=line.offsetTop;
        if(top<code.scrollTop||top+line.offsetHeight>code.scrollTop+code.clientHeight)
          code.scrollTop=top-code.clientHeight*.4;
      }
    }
    html("actions",a?(a.proc?'<button id="editor" aria-label="编辑程序" title="编辑程序">'+icon("code")+'编辑</button>':"")+
      '<button id="follow" aria-pressed="'+follow+'">'+icon("scope")+(follow?"取消":"跟随")+
      '</button><button id="move" title="研究者干预 · 移动此对象">'+icon("move")+'重定位</button><button id="delete" aria-label="移除" title="移除所选实体">'+icon("trash")+'</button>':"");
    for(const id of ["power","editor","restart","move","delete"])el(id)?.toggleAttribute("disabled",!view.live);
    document.querySelector('[data-mode="move"]').toggleAttribute("disabled",!a||!view.live);
    if(a){
      on("follow",()=>{
        follow=!follow;
        if(follow)r.zoom=Math.max(2.8,r.zoom);
        inspect();draw();panel("");
      });
      on("move",()=>setMode("move"));on("delete",()=>remove(a));
      if(el("editor"))on("editor",()=>editProgram(a));
      if(el("power"))on("power",()=>editPower(W.power(s,a)));
      if(el("restart"))on("restart",()=>applyEdit({op:"restart",id:a.id}));
    }
  }
  function togglePin(){
    if(!pin&&!current())return;
    pin=pin?null:O.snapshot(view,current());
    inspect();
    toast(pin?"已固定 "+pin.id+" · B"+pin.branch+" / T"+pin.tick+"，可切换分支对照":"对照已清除");
  }
  function openTab(key){
    const b=document.querySelector('[data-tab="'+key+'"]');
    if(!b||b.disabled)return;
    tab=key;el("details").scrollTop=0;inspect();draw();
  }
  function evaluate(){
    try{set("answer","= "+VM.inspect(el("expression").value,O.variables(s,current())));}
    catch(err){set("answer",err.message);}
  }
  function watch(){
    const keys=Object.keys(O.variables(s,current()));
    const label=(current()?.id||"world")+" · 研究者只读";
    html("variables",label+keys.map(k=>'<button data-watch="'+esc(k)+'">'+esc(k)+'</button>').join(""));
    evaluate();
  }
  function paintLog(){
    if(!s)return;
    const collapsed=body.classList.contains("collapsed");
    attr(el("collapse"),"aria-expanded",!collapsed);
    for(const b of all("[data-pane]")){
      const active=b.dataset.pane===pane&&!collapsed;
      b.classList.toggle("active",active);pressed(b,active);
    }
    const {event:latest,scope,light,others}=O.report(s,current()?.id,watchHit);
    set("scope",scope);
    attr(el("scope"),"class",latest?.kind==="edit"?"intervention":"");
    const subject=latest?.id&&W.get(s,latest.id);
    attr(el("latest"),"title",latest?"查看事件关联":"查看事件流");
    el("latest").classList.toggle("matched",!!watchHit);
    const result=light?"耗尽，同拍"+light.message:latest?.kind==="blocked"?"移动受阻，原因未记录":
      latest?.kind==="light"&&subject?latest.message.replace("信标灯",""):latest?.message.replaceAll("漫游体","移动装置");
    html("latest",latest?'<span>T'+latest.tick+'</span><strong>'+esc(subject?tag(subject):latest.id||"世界")+
      '</strong><span class="outcome">'+esc(result)+'</span>'+
      (others?'<small>同拍另 '+others+' 条</small>':"")+icon("next"):
      '<span>T'+s.tick+'</span>本拍没有事件记录'+icon("next"));
    if(collapsed)return;
    el("filters").hidden=pane!=="events";
    el("evaluation").hidden=pane!=="inspect";el("console").hidden=pane==="inspect";
    if(pane==="inspect"){watch();return;}
    let content="";
    if(pane==="events"){
      pressed(el("related"),relatedOnly);el("related").disabled=!current();
      const list=O.filterEvents(s.events,{id:relatedOnly?current()?.id:null,group:el("eventType").value,query:el("eventSearch").value});
      set("eventCount",list.length+" / 最近 "+s.events.length+" 条");
      paintEvents("console",list);return;
    }else if(pane==="processes"){
      content=s.entities.filter(e=>e.proc).map(a=>U.line(s.tick,a.id,U.status(a),
        "PC "+a.proc.pc+"  ·  L"+a.proc.line+"  ·  "+a.proc.steps+" 条指令  ·  "+a.proc.yields+" yields")).join("")||'<p class="note">没有进程</p>';
    }else{
      content=view.edits.slice().reverse().map(e=>U.line(e.tick,e.id,O.edits[e.op],
        e.tick>s.tick?"后续干预":"研究者操作",true)).join("")||'<p class="note">本分支尚无干预。修改地形、程序、实体或能源都会留下记录。</p>';
    }
    html("console",content);
  }
  function paneTo(key){
    if(compact.matches)panel("");
    pane=key;body.classList.remove("collapsed","focus");pressed(el("expand"),false);
    el("console").scrollTop=0;paintLog();syncPanels();
  }
  function eventDetail(seq){
    const e=s.events.find(e=>e.seq===seq);
    if(!e){toast("此事件已离开最近 90 条记录");return;}
    const {transfers,sameTick,preceding}=O.related(s.events,e);
    const eventLine=ev=>'<div class="relation">'+U.ticks(ev.tick)+'<span>'+(ev.id||"world")+' · '+esc(ev.message)+'</span></div>';
    const source=e.kind==="edit"?"研究者干预":e.kind==="origin"?"世界初始化":"装置结算";
    let content='<div class="relationTitle">'+icon("pulse")+source+" · T"+e.tick+" · "+(e.id||"world")+"</div><h3>"+esc(e.message)+"</h3>";
    if(e.kind==="edit")content+='<p class="note">此项由研究者直接修改，计入分支干预记录。</p>';
    if(e.kind==="blocked")content+='<p class="note">本次位移未成功。记录未给出具体原因，可能涉及格位、同拍冲突或能量。</p>';
    if(e.card){
      content+=section("同一程序卡 · "+e.card)+
        (transfers.length?transfers.map(eventLine).join(""):'<p class="note">当前窗口内没有其他读写记录。</p>');
    }
    if(preceding)content+=section("此对象的上一条记录")+eventLine(preceding);
    if(sameTick.length)content+=section("同拍的其他事件")+sameTick.map(eventLine).join("");
    content+='<p class="note">仅关联最近 90 条事件中的对象、程序卡与时间。同拍或相邻记录不一定存在因果。跳转显示该拍全部干预后的状态。</p>';
    show(O.eventNames[e.kind]+" · #"+e.seq,content,"定位到 T"+e.tick,async()=>{
      if(!await ask({type:"seek",tick:e.tick}))return false;
      const obj=W.get(s,e.id);
      if(obj){select(obj.id);focus();}
      else if(e.id)toast("该拍结束时对象已移除");
      return true;
    });
  }
  function render(){
    if(!el("loading").hidden){
      el("loading").hidden=true;
      controls.forEach(node=>{node.inert=false;});
    }
    set("total",s.entities.length);set("spent",s.spent+" E");set("revisions",s.revision);
    paintTime();paintTree();inspect();paintLog();draw();
  }
  function show(title,body,ok,fn,cls=""){
    if(!el("bench").hidden)pause();else river?.pause();
    applyForm=fn;
    el("error").textContent="";modal.className=cls;el("modalTitle").textContent=title;
    el("modalBody").innerHTML=body;
    el("cancel").hidden=!fn;el("confirm").textContent=ok;el("confirm").classList.toggle("danger",cls==="dangerous");
    el("modalBody").scrollTop=0;modal.showModal();
  }
  function remove(a){
    show("研究者干预 · 移除 "+a.id,"该实体及其进程将从当前分支移除。若要保留原状态，请先分叉。","移除",async()=>{
      const ok=await applyEdit({op:"remove",id:a.id});if(ok)setMode("select");return ok;
    },"dangerous");
  }
  function editPower(a){
    show("研究者干预 · "+a.id,'<label>当前能量 E<input type="number" required id="energy" min="0" max="9999" value="'+a.energy+'"></label>'+
      '<label>可变上限 C<input type="number" required id="capacity" min="1" max="9999" value="'+a.capacity+'"></label><p class="note">每拍执行耗费 1 E，移动装置成功移动再消耗 1 E。修改计入干预记录。</p>',
      "应用",()=>applyEdit({op:"power",id:a.id,energy:Number(el("energy").value),capacity:Number(el("capacity").value)}));
  }
  function editProgram(a){
    const fields=VM.fields(a.kind);
    show("干预 · 安装程序 · "+a.id,
      '<p class="note">JS 生成器函数体子集 · 每拍最多 48 条指令。yield; 提交并让出，进程断电后等待恢复。安装将重置局部变量。</p>'+
      '<button type="button" id="example">默认程序</button><button type="button" id="alt">'+(a.kind==="lamp"?"双拍闪烁":"沿 Z 轴巡航")+'</button>'+
      '<button type="button" id="saveCard">写入自身程序</button><button type="button" id="loadCard">等待并读卡</button>'+
      '<button type="button" id="restore">恢复原文</button>'+
      '<textarea id="source" spellcheck="false" maxlength="2048" rows="11" aria-label="LOGOS 程序" wrap="off"></textarea><div class="diagnostic"><span id="diagnostic"></span><span id="sourceCount"></span></div>'+
      '<p class="note">可读　<code>'+esc(fields.read.join(", "))+'</code><br>可写　<code>'+esc(fields.write.join(", "))+'</code></p>'+
      '<p class="note">同高四邻格只有一张程序卡时可读写。写卡保存当前源码，读卡在下一拍从头执行。成功额外耗 1 E，不能同拍调灯或移动。</p>'+
      '<p class="note">可用顶层 let、整数、布尔、if / else、while、赋值、yield 和 return。支持 else if，局部整数支持独立的 ++、--、+=、-=、*=、%=。语句带分号。'+
      (a.kind==="rover"?"X 向东、Z 向南，单拍仅沿一轴移动 ±1。sense 表示相邻格是否可达。":"电池同高度相邻才供电，亮灯需持续运行。")+'</p>',
      "安装并重启",()=>{
        const source=el("source").value;VM.compile(source,a.kind);
        return applyEdit({op:"program",id:a.id,source});
      },"editor");
    const source=el("source"),editorEvents=new AbortController();
    modal.addEventListener("close",()=>editorEvents.abort(),{once:true});
    function diagnose(){
      const line=source.value.slice(0,source.selectionStart).split("\n").length;
      set("sourceCount","L"+line+" · "+source.value.length+" / 2048");
      try{
        const code=VM.compile(source.value,a.kind);
        set("diagnostic","编译通过 · "+code.length+" 条指令");el("diagnostic").className="good";
      }catch(err){set("diagnostic",err.message);el("diagnostic").className="error";}
    }
    source.value=a.proc.source;
    source.oninput=source.onselect=source.onkeyup=source.onclick=diagnose;
    el("modalBody").addEventListener("click",e=>{if(e.target.tagName==="BUTTON")diagnose();},{signal:editorEvents.signal});
    on("restore",()=>{source.value=a.proc.source;});
    source.focus();source.setSelectionRange(0,0);diagnose();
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
    show("Genesis · 操作指南",'<h3>工作台与示例</h3><p>这里查看 LOGOS/0 会话。移动装置 rover 按预写程序运行。工具栏的重定位、放置、地形与移除会记为研究者干预。左上角 + 可重新打开“历史回归 · 灯与电池”。</p><h3>从 T4 到灯光熄灭</h3><p>选择信标灯，在时间轴旁点击“条件暂停”，用 <code>cell.energy === 0</code> 运行。默认世界在 T100 断电。点时间跳至 T40，分叉后修改程序，按 P 固定状态，再切回原分支对照。</p>'+
      '<h3>用程序卡追踪因果</h3><p>点左上角 +，选择程序传递实验。按 → 观察 T1 写卡、T2 安装和 T3 起步。点事件正文查看关联。在 T1 分叉移除程序卡，对照接收者的累计步数。重要分支请先逐个导出。</p>'+
      '<h3>地图与选择</h3><p>点选对象展开详情。桌面点标题栏的叠窗图标，可拖动标题栏或拉伸右下角，再点一次停靠。手机用标题栏箭头展开或收起。</p><p>立体地图拖动旋转，右键或 Shift 拖动平移。俯视地图直接拖动平移。滚轮或双指缩放。单击选择，双击聚焦。点击小地图定位。Y 层只显示地表高度，8 × 8 粗网格仅供定位。</p>'+
      '<p>按 L 显示全局连接。实线是灯选定的电池，虚线是该进程唯一相邻的程序卡。连线只代表当前连接，供电余量和实际读写请看状态与记录。</p>'+
      '<h3>键盘</h3><dl class="keys">'+[
        ["空格 · ← →","运行 / 暂停 · 退一拍 / 前进一拍"],["T · P","跳转时刻 · 固定或清除对照"],["/ · F · I","查找实体 · 聚焦 · 检查器"],["M · G · Y","地图切换 · 网格 · 俯视高度"],["H · R · N","全图 · 初始视角 · 小地图"],["W A S D · + −","平移 · 缩放"],["V · Esc","专注视图 · 取消操作或关闭"],["1 2 3 4 5","选择 · 重定位 · 放置 · 地形 · 移除"],
        ["[　] · O","上一个 / 下一个装置 · 世界状态"],["地图焦点","方向键逐格定位，Enter 选择或应用工具。按 Esc 退出逐格操作。"],["按钮焦点","空格和 Enter 激活按钮。输入框内不触发全局快捷键。"]
      ].map(([k,v])=>'<dt>'+k+'</dt><dd>'+v+'</dd>').join("")+'</dl>'+
      '<h3>数据边界</h3><p>地图、事件与 LOGOS 求值供研究者使用。端口页只列下一拍可读输入与可写输出。灯和移动装置执行 LOGOS/0，没有接入模型或 Creature 生命周期。昼夜只影响表现。</p>'+
      '<p>历史只读，回放到最新拍即停。导出保存当前分支完整历史，离线刷新会重置。每分支最多 12,000 拍、256 次干预，每会话最多 8 条分支。</p>',"知道了",null);
  }
  async function applyEdit(command){
    pause();return ask({type:"edit",command});
  }
  function showBrush(){
    const box=el("palette");box.hidden=mode==="select";
    if(mode==="add"||mode==="terrain"){
      const add=mode==="add",values=add?W.KINDS:[1,3,4,5,7,0],active=add?kind:material;
      const label=v=>add?O.names[v]:v?"垒高 · "+O.mats[v]:"移除顶层";
      box.innerHTML='<div class="brushes">'+values.map(v=>'<button data-brush="'+v+'" aria-label="'+label(v)+'" title="'+label(v)+
        '" aria-pressed="'+(v===active)+'">'+(add?sprite(v):v?'<i style="background:'+Atlas.swatch[v]+'"></i>':icon("minus"))+'</button>').join("")+
        '</div><div class="brushInfo"><select id="brush" aria-label="工具类型">'+
        values.map(v=>'<option value="'+v+'" '+(v===active?"selected":"")+'>'+label(v)+'</option>').join("")+
        '</select><span>干预 · 点空地</span><button id="exitMode" data-icon="close" aria-label="退出工具">'+icon("close")+'</button></div>';
      el("brush").onchange=e=>{
        if(add)kind=e.target.value;else material=Number(e.target.value);
        for(const b of all("[data-brush]"))pressed(b,b.dataset.brush===e.target.value);
      };
      for(const b of all("[data-brush]"))b.onclick=()=>{el("brush").value=b.dataset.brush;el("brush").onchange({target:el("brush")});};
    }else box.innerHTML=(mode==="remove"?"研究者干预 · 选择移除对象":mode==="move"?"研究者重定位 "+editTarget+" · 点目标格":"")+
      '<button id="exitMode" aria-label="退出工具">'+icon("close")+'</button>';
    on("exitMode",()=>setMode("select"));
  }
  function setMode(next){
    if(next!=="select"&&!view?.live){toast("历史只读，请先分叉或回到最新时刻");return;}
    if(next==="move"&&!current()){toast("请先选择一个实体");return;}
    if(next!=="select"){pause();panel("");follow=false;inspect();}
    mode=next;editTarget=current()?.id;
    canvas.classList.toggle("edit",mode!=="select");
    body.classList.toggle("editing",mode!=="select");
    for(const b of all("[data-mode]"))pressed(b,b.dataset.mode===mode);
    showBrush();draw();
  }
  async function clickScene(hit){
    if(mode==="select"){select(hit);return;}
    if(!hit){toast("请点击地图中的目标");return;}
    if(mode==="remove"){
      const a=typeof hit==="string"&&W.get(s,hit);
      if(a)remove(a);else toast("请点击实体。地形编辑可移除顶层。");
      return;
    }
    if(typeof hit==="string"){toast("目标格已占用");return;}
    if(mode==="move"){
      if(await applyEdit({op:"move",id:editTarget,...hit})){select(editTarget,false);setMode("select");}
    }else if(mode==="add")await applyEdit({op:"add",kind,...hit});
    else if(mode==="terrain"&&await applyEdit({op:"terrain",material,...hit}))select(hit,false);
  }
  const fingers=new Map();
  let dragged=false,mouseFocus=false;
  function pick(e){
    const rect=canvas.getBoundingClientRect();
    return r.pick((e.clientX-rect.left)*r.w/rect.width,(e.clientY-rect.top)*r.h/rect.height);
  }
  function hitInfo(hit){
    const a=typeof hit==="string"?W.get(s,hit):hit;
    if(!a)return null;
    const y=a.y??W.top(s,a.x,a.z);
    return {coords:"X "+a.x+"　Y "+y+"　Z "+a.z,title:a.id?tag(a)+" · "+U.brief(a):O.mats[W.surface(s,a.x,a.z)]+" · 地表 Y "+y};
  }
  function showHit(hit,x,y,keyboard=false){
    const info=hitInfo(hit),hint=el("hint");
    const changed=hover!==hit&&(typeof hit==="string"||typeof hover==="string"||hover?.x!==hit?.x||hover?.z!==hit?.z);
    hover=hit;
    if(!info)clearHover();
    else{
      set("coords",info.coords);el("coords").hidden=false;
      const message=info.title+(mode!=="select"&&mode!=="remove"&&typeof hit==="string"?" · 已占用":"");
      set("hint",message);hint.hidden=false;
      hint.style.left=clamp(x+12,3,canvas.clientWidth-hint.offsetWidth-4)+"px";
      hint.style.top=clamp(y-43,3,canvas.clientHeight-hint.offsetHeight-4)+"px";
      if(keyboard)set("mapReadout",message+"，"+info.coords);
    }
    if(changed)draw();
  }
  function leaveFollow(){
    if(follow){follow=false;inspect();}
  }
  function zoom(f,px,py){
    const old=r.zoom;
    r.zoom=clamp(old*f,.6,7);
    if(!follow&&r.unit&&px!==undefined){
      const ratio=r.w/canvas.clientWidth;
      const k=1-old/r.zoom;
      r.pan((r.cx-px*ratio)*k,(r.my-py*ratio)*k);
    }
    draw();
  }
  canvas.oncontextmenu=e=>e.preventDefault();
  // A touch selection can open an inspector under the finger on pointerup.
  // Suppress the subsequent compatibility click onto its newly exposed actions.
  canvas.addEventListener("touchend",e=>{if(e.cancelable)e.preventDefault();},{passive:false});
  canvas.onpointerdown=e=>{
    if(!s||!r.ids)return;
    mouseFocus=true;
    canvas.setPointerCapture(e.pointerId);fingers.set(e.pointerId,e);
    dragged=fingers.size>1;clearHover();
  };
  canvas.onpointermove=e=>{
    if(!s||!r.ids)return;
    const prev=fingers.get(e.pointerId);
    if(!prev){
      if(e.pointerType==="mouse"){
        keyboardCell=null;pointerCell={x:e.offsetX,y:e.offsetY};
        showHit(pick(e),e.offsetX,e.offsetY);
      }
      return;
    }
    const dx=e.clientX-prev.clientX,dy=e.clientY-prev.clientY;
    if(!dragged&&Math.hypot(dx,dy)<(e.pointerType==="touch"?6:3))return;
    dragged=true;
    const ratio=r.w/canvas.clientWidth;
    if(fingers.size===2){
      const other=Array.from(fingers.values()).find(v=>v!==prev);
      const length=v=>Math.max(2,Math.hypot(v.clientX-other.clientX,v.clientY-other.clientY));
      leaveFollow();zoom(length(e)/length(prev));r.pan(dx*ratio/2,dy*ratio/2);
    }else if(r.plan||prev.buttons!==1||e.shiftKey){
      leaveFollow();r.pan(dx*ratio,dy*ratio);
    }else r.rotate(dx,dy);
    fingers.set(e.pointerId,e);draw();
  };
  canvas.onpointerup=e=>{
    const old=fingers.get(e.pointerId);fingers.delete(e.pointerId);
    if(!old||dragged||old.button!==0)return;
    const hit=pick(e);clearHover();draw();void clickScene(hit);
  };
  canvas.onpointercancel=canvas.onlostpointercapture=e=>{fingers.delete(e.pointerId);};
  canvas.onpointerleave=()=>{if(!keyboardCell){clearHover();draw();}};
  canvas.onblur=()=>{mouseFocus=false;if(keyboardCell){clearHover();draw();}};
  canvas.ondblclick=()=>{if(mode==="select")focus();};
  canvas.onwheel=e=>{e.preventDefault();clearHover();zoom(Math.exp(-Math.sign(e.deltaY)*.13),e.offsetX,e.offsetY);};
  const arrows={arrowup:[0,-1],arrowright:[1,0],arrowdown:[0,1],arrowleft:[-1,0]};
  function keyboardMove(dx,dz){
    const from=keyboardCell||target()||{x:Math.floor(r.tx),z:Math.floor(r.tz)};
    const x=clamp(from.x+dx,0,W.W-1),z=clamp(from.z+dz,0,W.D-1);
    pointerCell=null;keyboardCell={x,z};leaveFollow();
    const a=W.at(s,x,z),y=a?.y??W.top(s,x,z)+1;
    let [u,v]=r.project(x+.5,y,z+.5);
    if(u<r.w*.2||u>r.w*.8||v<r.h*.2||v>r.h*.8){r.focus({x,y,z});u=r.cx;v=r.my;}
    showHit(a?.id||keyboardCell,u*canvas.clientWidth/r.w,v*canvas.clientHeight/r.h,true);draw();
  }
  function centerMini(e){
    const rect=el("mini").getBoundingClientRect();
    leaveFollow();clearHover();
    r.tx=clamp((e.clientX-rect.left)*W.W/rect.width,.5,W.W-.5);
    r.tz=clamp((e.clientY-rect.top)*W.D/rect.height,.5,W.D-.5);
    r.ty=W.top(s,Math.floor(r.tx),Math.floor(r.tz))+1;
    r.zoom=Math.max(1.85,r.zoom);draw();
  }
  el("mini").onpointerdown=e=>{
    if(!s||e.button!==0)return;
    el("mini").setPointerCapture(e.pointerId);centerMini(e);
  };
  el("mini").onpointermove=e=>{if(el("mini").hasPointerCapture(e.pointerId))centerMini(e);};
  on("toggleMap",()=>{miniOverride=!miniClosed;syncMini();draw();});
  on("plan",()=>changeMap(true));on("perspective",()=>changeMap(false));
  on("heightMap",()=>{r.heightMap=!r.heightMap;changeMap(true);});
  on("zoomIn",()=>zoom(1.25));on("zoomOut",()=>zoom(.8));
  on("zoomReset",()=>resetMap(false));
  on("grid",()=>{r.grid=!r.grid;pressed(el("grid"),r.grid);draw();});
  on("links",()=>linkLayer(!showLinks));
  on("home",()=>resetMap(true));
  on("expand",isolate);
  on("play",play);on("back",()=>seek(s.tick-1));on("step",()=>{pause();void ask({type:"step"});});
  on("origin",()=>seek(0));on("tip",()=>seek(view.tip));
  on("fork",()=>{pause();setMode("select");void ask({type:"fork"});});
  on("verify",()=>{pause();void ask({type:"verify"});});
  on("until",requestCondition);on("goto",goToTick);
  el("speed").onchange=()=>{if(running)schedule();};
  el("time").oninput=e=>seek(+e.target.value);
  el("time").onpointermove=e=>{
    if(!view?.tip)return;
    const rect=e.target.getBoundingClientRect(),ratio=clamp((e.clientX-rect.left-7)/(rect.width-14),0,1);
    const tick=Math.round(view.tip*ratio),edits=view.edits.filter(e=>e.tick===tick);
    const events=s.events.filter(e=>e.tick===tick&&e.kind!=="edit"&&e.kind!=="move");
    const notes=[...edits.map(e=>O.edits[e.op]),...events.map(e=>O.eventNames[e.kind])];
    set("timeHint","T"+tick+(notes.length?" · "+[...new Set(notes)].join(" / "):""));
    const hint=el("timeHint");hint.hidden=false;
    const inset=hint.offsetWidth/2+5;
    hint.style.left=clamp(rect.width*ratio,inset-rect.left,innerWidth-rect.left-inset)+"px";
  };
  el("time").onpointerleave=()=>{el("timeHint").hidden=true;};
  el("branches").onchange=e=>{pause();setMode("select");void ask({type:"switch",id:+e.target.value});};
  el("query").oninput=paintTree;
  el("query").onkeydown=e=>{
    if(e.key==="Enter"){e.preventDefault();el("objects").querySelector("[data-jump]")?.click();}
    if(e.key==="Escape"){e.preventDefault();panel("");canvas.focus();}
  };
  on("showTree",()=>{panel("tree");paintTree();});
  function showWorld(){
    if(s)show("世界状态",U.worldStatus(view,el("sun").textContent),"知道了",null);
  }
  on("worldStatus",showWorld);on("worldTree",showWorld);
  on("findObject",openSearch);
  on("browse",()=>{panel("tree");paintTree();if(treeOpen)el("query").focus();});
  on("showInspector",()=>panel("inspector"));
  on("panelSize",()=>expandSheet(!body.classList.contains("reading")));
  on("quickSelection",()=>panel("inspector"));on("pin",togglePin);
  el("tree").querySelector(".close-panel").onclick=()=>{panel("");canvas.focus();};
  el("inspector").querySelector(".close-panel").onclick=()=>{panel("inspector");el("showInspector").focus();};
  all("[data-tab]").forEach(b=>b.onclick=()=>openTab(b.dataset.tab));
  all("[data-pane]").forEach(b=>b.onclick=()=>paneTo(b.dataset.pane));
  all("[data-mode]").forEach(b=>b.onclick=()=>setMode(mode===b.dataset.mode?"select":b.dataset.mode));
  on("collapse",()=>{
    if(body.classList.contains("collapsed"))paneTo(pane);
    else{body.classList.add("collapsed");paintLog();draw();}
  });
  on("latest",()=>{
    const {event}=O.report(s,current()?.id,watchHit);
    if(event){eventDetail(event.seq);return;}
    paneTo("events");el("eventSearch").value="";el("eventType").value="all";relatedOnly=false;paintLog();
  });
  el("eventType").onchange=el("eventSearch").oninput=()=>{el("console").scrollTop=0;paintLog();};
  on("related",()=>{relatedOnly=!relatedOnly;el("console").scrollTop=0;paintLog();});
  on("evaluate",evaluate);
  el("expression").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();evaluate();}};
  el("variables").onclick=e=>{
    const key=e.target.closest("[data-watch]")?.dataset.watch;
    if(key){el("expression").value=key;evaluate();}
  };
  compact.addEventListener("change",()=>{treeOpen=false;inspectorOpen=false;miniOverride=null;dock();});
  stacked.addEventListener("change",()=>{miniOverride=null;syncPanels();});
  syncPanels();
  on("fresh",()=>{show("生成新世界",'<label>启动方式<select id="preset"><option value="new">新种子 · 空白历史</option><option value="lamp">历史回归 · 灯与电池（T4）</option><option value="g2">Qwen3.7 · 三步东行（真实回执）</option><option value="g2Control">Qwen3.7 · 第二格受阻（离线对照）</option><option value="transfer">实验 · 程序传递（T0 到 T6）</option><option value="pulse">实验 · 断电与恢复（T39 到 T172）</option><option value="model">模型错例 · 常亮失败（T4）</option></select></label><label>种子<input type="number" required id="newSeed" min="0" max="999999" value="'+((s.seed+1)%1000000)+'"></label>'+
    '<p id="presetNote">新种子从 T0 开始。</p><p class="warn">当前会话的全部分支会被替换，重要分支请先逐个导出。</p>',"生成世界",
    async ()=>{
      setMode("select");
      if(el("preset").value==="lamp"){
        if(!await ask({type:"new",seed:42}))return false;
        return ask({type:"step",count:4});
      }
      if(["g2","g2Control"].includes(el("preset").value)){
        const control=el("preset").value==="g2Control";
        if(!await ask({type:"load",file:control?g2Control:g2Actual}))return false;
        if(!await ask({type:"seek",tick:0}))return false;
        select("rover-003",false);r.focus(current());r.zoom=2.7;draw();
        if(!compact.matches)paneTo("events");
        toast(control?"同一份程序，第二格有岩石。按 → 逐拍观察":"Qwen3.7-Flash 实际程序 · 按 → 逐拍观察三步东行");
        return true;
      }
      if(el("preset").value==="transfer"){
        if(!await ask({type:"load",file:transfer}))return false;
        if(!await ask({type:"seek",tick:0}))return false;
        const card=s.entities.find(a=>a.kind==="card");
        const reader=s.entities.find(a=>a.kind==="rover"&&a.id!=="rover-003");
        select(reader.id,false);r.focus(card);r.yaw=0.19;r.pitch=0.83;r.zoom=3.7;linkLayer(true);
        if(!compact.matches)paneTo("events");
        toast("逐拍观察 T1 写卡、T2 读卡、T3 接收者起步");
        return true;
      }
      if(el("preset").value==="model"){
        const loaded=await ask({type:"load",file:modelCase});
        if(loaded){
          tab="process";pane="inspect";document.body.classList.remove("collapsed");
          el("expression").value="cell.energy > 120";inspect();paintLog();
          if(!inspectorOpen)panel("inspector");
          toast("Qwen 0.5B 离线记录 · 任务要求常亮，但四拍都灭");
        }
        return loaded;
      }
      if(el("preset").value!=="pulse")return ask({type:"new",seed:+el("newSeed").value});
      if(!await ask({type:"load",file:example}))return false;
      const ok=await ask({type:"seek",tick:39});
      if(ok){tab="process";inspect();if(!compact.matches)paneTo("edits");toast("按播放观察 T40 改码、T80 断电、T92 重接");}
      return ok;
    });
    el("preset").onchange=()=>{const key=el("preset").value;
      el("newSeed").disabled=key!=="new";
      el("newSeed").parentElement.hidden=key!=="new";
      set("confirm",key==="new"?"生成世界":"打开实验");
      set("presetNote",({new:"新种子从 T0 开始。",lamp:"种子 42，回到灯光回归的 T4。可用条件暂停检查 T100 断电。",transfer:"逐拍看写入、读卡与起步。可在 T1 分叉移除程序卡。",pulse:"从 T39 回看改码、断开和重新连接电池。",g2:"离线记录。沿 X 轴前进，观察每拍位置。",g2Control:"同一段程序，第二格放置岩石作对照。",model:"离线记录。检查灯控条件为什么一直为假。"})[key]);};
  });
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
    if(!s||el("bench").hidden)return;
    const t=e.target.closest("[data-tick]");
    if(t){if(modal.open)modal.close();seek(+t.dataset.tick);return;}
    const jump=e.target.closest("[data-jump]");
    if(jump){
      if(modal.open)modal.close();
      const id=jump.dataset.jump;
      const a=W.get(s,id);
      if(!a){toast("该拍找不到对象，请回到更早的时间点");return;}
      const fromTree=!!jump.closest("#objects");
      const search=treeOpen;
      setMode("select");if(treeOpen)panel("");select(id);
      const [x,y]=r.project(a.x+.5,a.y,a.z+.5);
      if(search||!fromTree||x<r.w*.2||x>r.w*.85||y<r.h*.22||y>r.h*.85){
        r.focus(a);r.zoom=Math.max(2,r.zoom);draw();
      }
      if(compact.matches)el("inspector").querySelector(".close-panel").focus({preventScroll:true});
      else if(search)el("locate").focus({preventScroll:true});
      return;
    }
    const evt=e.target.closest("[data-event]");
    if(evt){eventDetail(+evt.dataset.event);return;}
    const open=e.target.closest("[data-open]");
    if(open)openTab(open.dataset.open);
  });
  document.addEventListener("keydown",e=>{
    if(!s||el("bench").hidden||modal.open||e.ctrlKey||e.metaKey||e.altKey||e.isComposing||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;
    const key=e.key.toLowerCase();
    if(key==="escape"){
      if(keyboardCell){clearHover();canvas.blur();draw();return;}
      if(mode!=="select"){setMode("select");return;}
      if(body.classList.contains("reading")){expandSheet(false);el("panelSize").focus();return;}
      if(treeOpen||compact.matches&&inspectorOpen){panel("");canvas.focus();return;}
      if(body.classList.contains("focus"))isolate();
      else if(!body.classList.contains("collapsed"))el("collapse").click();
      return;
    }
    if(e.target===el("mini")&&Object.hasOwn(arrows,key)){
      e.preventDefault();leaveFollow();
      const [dx,dz]=arrows[key];
      r.tx=clamp(r.tx+dx,.5,W.W-.5);r.tz=clamp(r.tz+dz,.5,W.D-.5);draw();return;
    }
    if(e.target===canvas&&(!mouseFocus||keyboardCell||key==="enter")){
      if(Object.hasOwn(arrows,key)){e.preventDefault();keyboardMove(...arrows[key]);return;}
      if(key==="enter"&&!e.repeat){
        e.preventDefault();
        if(!keyboardCell)keyboardMove(0,0);
        const {x,z}=keyboardCell;
        void clickScene(W.at(s,x,z)?.id||{x,z});return;
      }
    }
    if((key===" "||key==="enter")&&e.target.closest("button,summary"))return;
    if(key==="/"){e.preventDefault();openSearch();return;}
    if(key==="["||key==="]"){
      const list=s.entities.filter(a=>a.proc||a.kind==="card"||a.kind==="cell");
      if(!list.length){toast("没有可切换的装置");return;}
      const index=list.findIndex(a=>a.id===selected),forward=key==="]";
      const a=list[(index<0?(forward?0:list.length-1):index+(forward?1:-1)+list.length)%list.length];
      setMode("select");panel("");select(a.id);r.focus(a);clearHover();draw();return;
    }
    if(key==="f"){focus();return;}
    if(key==="m"){changeMap(!r.plan);return;}
    if(key==="y"){el("heightMap").click();return;}
    if(/^[1-5]$/.test(key)&&!e.repeat){all("[data-mode]")[Number(key)-1].click();return;}
    const pan={w:[0,1],a:[1,0],s:[0,-1],d:[-1,0]};
    if(Object.hasOwn(pan,key)){
      e.preventDefault();leaveFollow();clearHover();const [x,z]=pan[key];r.pan(x*r.unit,z*r.unit);draw();return;
    }
    const keys={" ":"play",arrowleft:"back",arrowright:"step",g:"grid",h:"home",v:"expand","?":"help",i:"showInspector",
      n:"toggleMap",l:"links",o:"worldStatus",r:"zoomReset",p:"pin",t:"goto","+":"zoomIn","=":"zoomIn","-":"zoomOut"};
    if(Object.hasOwn(keys,key)){
      e.preventDefault();
      if(!e.repeat||["arrowright","arrowleft","+","-","="].includes(key))el(keys[key]).click();
    }
  });
  document.addEventListener("visibilitychange",()=>{if(document.hidden&&!el("bench").hidden)pause();});
  new ResizeObserver(()=>{syncMini();draw();}).observe(canvas);
  async function boot(){
    transport=connect();
    if(!await ask({type:"view"})){
      if(document.documentElement.dataset.transport!=="server"){
        transport=inline();if(await ask({type:"view"}))return;
      }
      el("loading").textContent="引擎连接失败，请检查服务后刷新";
    }
  }
  // The floating object windows only own screen coordinates. On a phone
  // the workbench retains its bottom sheet and the example docks at the edge.
  function movable(node,enabled){
    const handle=node.querySelector(".heading");
    let drag=null;
    function place(x,y){
      const area=node.parentElement;
      node.style.left=clamp(x,0,Math.max(0,area.clientWidth-node.offsetWidth))+"px";
      node.style.top=clamp(y,0,Math.max(0,area.clientHeight-node.offsetHeight))+"px";
    }
    handle.onpointerdown=e=>{
      if(!enabled()||e.button!==0||e.target.closest("button"))return;
      drag={x:e.clientX-node.offsetLeft,y:e.clientY-node.offsetTop};
      handle.setPointerCapture(e.pointerId);
    };
    handle.onpointermove=e=>{
      if(drag&&enabled())place(e.clientX-drag.x,e.clientY-drag.y);
    };
    handle.onpointercancel=handle.onlostpointercapture=handle.onpointerup=()=>{drag=null;};
    const observer=new ResizeObserver(()=>{
      if(!enabled()){
        node.style.left=node.style.top="";
      }else if(node.style.left&&node.offsetWidth)place(node.offsetLeft,node.offsetTop);
    });
    observer.observe(node.parentElement);
    observer.observe(node);
  }
  function dock(floating=false){
    const panel=el("inspector"),button=el("floatPanel");
    body.classList.toggle("floating",floating);
    panel.style.left=panel.style.top=panel.style.width=panel.style.height="";
    pressed(button,floating);
    button.title=floating?"停靠对象窗":"浮动对象窗";
    attr(button,"aria-label",button.title);
    syncPanels();
  }
  on("floatPanel",()=>dock(!body.classList.contains("floating")));
  movable(el("inspector"),()=>body.classList.contains("floating")&&!compact.matches);
  movable(el("fieldWindow"),()=>!compact.matches);
  on("glossary",()=>show("术语对照 · 草案",U.glossary(),"知道了",null));
  html("openCreatures",sprite("pawn")+"<span>模拟</span>");

  // Deep links use only the fragment. Never replace a session to switch
  // workspaces. The river player cannot dispatch commands to the workbench.
  let started=false;
  function route(){
    const hash=location.hash;
    const lab=hash==="#workbench";
    const riverView=hash==="#river";
    const simView=!lab&&!riverView;
    if(modal.open)modal.close();
    if(!lab&&started){
      if(running)pause();
      if(mode!=="select")setMode("select");
      clearHover();
    }
    el("bench").hidden=!lab;
    el("river").hidden=!riverView;
    el("creatures").hidden=!simView;
    el("toast").hidden=true;
    pressed(el("openCreatures"),simView);
    set("deskTitle",lab?"装置工作台 · LOGOS/0":riverView?"河岸 · 最后一颗浆果":"Creature 模拟 · 离线观察台");
    document.title="Genesis · "+el("deskTitle").textContent;
    html("switchDesk",sprite(lab?"berry":"lamp")+(lab?"河岸示例":"工作台"));
    el("switchDesk").title=lab?"返回历史河岸脚本示例，保留当前会话":"进入历史回归 LOGOS/0 工作台（灯与电池/程序卡）";
    if(riverView&&!river)river=globalThis.Logos.River.player(show);
    river?.display(riverView);
    if(simView&&!creatures)creatures=globalThis.Logos.Creatures.mount(show,toast);
    creatures?.display(simView);
    if(lab){
      syncPanels();
      if(!started){started=true;void boot();}
    }
  }
  on("openCreatures",()=>{
    if(busy){if(running)pause();toast("本次操作完成后即可切换");return;}
    if(location.hash!=="#creatures")location.hash="creatures";
  });
  on("switchDesk",()=>{
    if(busy){if(running)pause();toast("本次操作完成后即可切换");return;}
    location.hash=el("bench").hidden?"workbench":"river";
  });
  window.addEventListener("hashchange",route);
  route();
})();
