// Observer markup only. Escape all values from saves and source text.
(function(G){
  "use strict";
  const {Art,Atlas,World:W,VM,Observation:O}=G;
  const {mats,stages}=O;
  const esc=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const idNum=id=>id.split("-")[1];
  const paths={
    sun:"M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z",
    moon:"M21 14A9.5 9.5 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z",
    plan:"M3 3h8v8H3zM14 3h7v8h-7zM3 14h8v7H3zM14 14h7v7h-7z",
    height:"M2 19 9 6l4 7 3-5 6 11zM6.5 11.5 9 13l2.4-2.2",
    map:"M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16m6-14v16",
    scope:"M5 5h4m6 0h4v4m0 6v4h-4m-6 0H5v-4M5 9V5M12 8v8M8 12h8",
    pulse:"M2 12h5l3-8 4 16 3-8h5",
    edit:"M4 20h4L21 7l-4-4L4 16ZM13 7l4 4",
    chip:"M5 5h14v14H5zM9 9h6v6H9ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m14 0h3M2 15h3m14 0h3",
    target:"M12 3a9 9 0 1 0 9 9M12 8a4 4 0 1 0 4 4m-4 0 8-8m-4 0h4v4",
    bolt:"M13 2 4 14h7l-1 8 10-13h-8z",
    next:"M5 12h14m-6-6 6 6-6 6",
    link:"M9 15 15 9m-6 2 4-4a4 4 0 1 1 6 6l-3 3m-1-3-4 4a4 4 0 1 1-6-6l3-3",
    eye:"M2 12c4-9 16-9 20 0-4 9-16 9-20 0Zm13 0a3 3 0 1 0-6 0 3 3 0 1 0 6 0Z",
    dot:"M12 7a5 5 0 1 0 .01 0",
    check:"M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9M7 12l3 3 7-7",
    expand:"M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
    branch:"M6 5v13M17 7v1a6 6 0 0 1-6 6H6M4 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M4 19a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
    search:"M17 10a7 7 0 1 0-14 0 7 7 0 1 0 14 0m-2 5 6 6",
    cube:"M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5m-9 5v10",
    layers:"M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5",
    move:"M3 12h18M12 3v18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3",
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
  // 16-unit grid, integer edges and stepped diagonals for small controls.
  const pixels={
    book:["M1 2h6v1h2V2h6v12H9v1H7v-1H1z","#fcf6d8 M2 3h4v1h1v9H6v-1H2zM10 3h4v9h-4v1H9V4h1z","#328072 M3 5h3v1H3zm0 3h3v1H3zm7-3h3v1h-3zm0 3h3v1h-3z"],
    script:["M2 1h12v14H2z","#fff8dc M3 2h10v12H3z","#27655a M5 4h2v1h2v1h2v1h1v2h-1v1H9v1H7v1H5z"],
    folder:["M1 2h6v1h1v1h7v10H1z","#fff2ae M2 3h4v1h1v1h7v1H2z","#e5ac45 M2 7h12v6H2z"],
    save:["M1 1h12v1h1v1h1v12H1z","#376896 M2 2h11v1h1v11H2z","#fffbe4 M4 2h7v4H4zm0 7h8v5H4z","#203953 M8 2h2v3H8zm-3 8h6v1H5zm0 2h6v1H5z"],
    grid:["M1 1h14v14H1z","#a1bdce M2 2h3v3H2zm4 0h4v3H6zm5 0h3v3h-3zM2 6h3v4H2zm4 0h4v4H6zm5 0h3v4h-3zM2 11h3v3H2zm4 0h4v3H6zm5 0h3v3h-3z","#fff9dc M6 6h4v4H6z"],
    home:["M1 7h2V5h2V3h2V1h2v2h2v2h2v2h2v2h-2v6H3V9H1z","#ad6145 M4 6h2V4h1V3h2v1h1v2h2v1H4z","#fff4cc M4 9h8v5h-2v-4H6v4H4z"],
    float:["M1 1h11v3H4v8H1zM5 5h10v10H5z","#fbf5e3 M6 8h8v6H6z","#4f84b6 M6 6h8v1H6zM2 2h9v1H2z"],
    panel:["M1 2h14v12H1z","#fefbe9 M2 5h7v8H2z","#5887ae M2 3h12v1H2zm8 2h4v8h-4z"],
    help:["M4 1h8v1h2v2h1v8h-1v2h-2v1H4v-1H2v-2H1V4h1V2h2z","#24629e M4 2h8v1h1v1h1v8h-1v1h-1v1H4v-1H3v-1H2V4h1V3h1z","#fff M5 3h6v1h1v3h-1v1h-1v1H9v1H7V8h1V7h1V6h1V5H6v1H4V4h1zm2 8h2v2H7z"],
    play:["M3 1h2v1h2v1h1v1h2v1h1v1h2v1h1v2h-1v1h-2v1h-1v1H8v1H7v1H5v1H3z","#388060 M4 3h1v1h2v1h1v1h2v1h2v2h-2v1H8v1H7v1H5v1H4z"],
    pause:["M3 2h4v12H3zm6 0h4v12H9z"],
    back:["M2 2h2v12H2zM12 2h2v12h-2v-1h-1v-1H9v-1H8v-1H6V9H5V7h1V6h2V5h1V4h2V3h1z"],
    step:["M12 2h2v12h-2zM2 2h2v1h1v1h2v1h1v1h2v1h1v2h-1v1H8v1H7v1H5v1H4v1H2z"],
    first:["M1 3h2v10H1zM8 3h1v10H8v-1H7v-1H6v-1H5V9H4V7h1V6h1V5h1V4h1zM14 3h1v10h-1v-1h-1v-1h-1v-1h-1V9h-1V7h1V6h1V5h1V4h1z"],
    last:["M13 3h2v10h-2zM1 3h1v1h1v1h1v1h1v1h1v2H5v1H4v1H3v1H2v1H1zM7 3h1v1h1v1h1v1h1v1h1v2h-1v1h-1v1H9v1H8v1H7z"],
    plus:["M7 2h2v5h5v2H9v5H7V9H2V7h5z"],
    minus:["M2 7h12v2H2z"],
    close:["M2 3h3v1h1v1h1v1h2V5h1V4h1V3h3v2h-1v1h-1v1h-1v2h1v1h1v1h1v2h-3v-1h-1v-1H9v-1H7v1H6v1H5v1H2v-2h1v-1h1V9h1V7H4V6H3V5H2z"],
    down:["M3 6h10v1h-1v1h-1v1h-1v1H9v1H7v-1H6V9H5V8H4V7H3z"],
    cursor:["M2 1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1H8v2h1v2h1v1H7v-1H6v-2H5v-1H4v1H3v1H2z","#fff M3 4h1v1h1v1h1v1h1v1h1v1H6v1H4v1H3z"],
    pin:["M4 1h8v2h-1v4h1v1h1v2H9v4H8v1H7v-5H3V8h1V7h1V3H4z","#bf6951 M6 3h4v4H6zM5 8h6v1H5z"],
    trash:["M6 1h4v2h4v2H2V3h4zM3 6h10v8h-1v1H4v-1H3z","#f3f6e6 M5 7h1v6H5zm3 0h1v6H8zm3 0h1v6h-1z"]
  };
  function icon(k){
    const p=pixels[k];
    if(p)return '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">'+
      p.map((layer,i)=>i?'<path fill="'+layer.split(" ")[0]+'" d="'+layer.slice(layer.indexOf(" ")+1)+'"/>':'<path d="'+layer+'"/>').join("")+'</svg>';
    return '<svg viewBox="0 0 24 24" shape-rendering="crispEdges" stroke="currentColor" stroke-width="2" stroke-linecap="square" fill="none" aria-hidden="true"><path d="'+(paths[k]||paths.cube)+'"/></svg>';
  }
  const colors={card:"#216961",lamp:"#905715",cell:"#287141",rover:"#275e8b",crystal:"#704f8a",pine:"#21664f",maple:"#914824",rock:"#475561"};
  const symbol=k=>'<span style="color:'+(colors[k]||"#304452")+'">'+icon(k)+'</span>';
  const section=t=>'<div class="section">'+t+'</div>';
  const row=(label,value,cls="")=>'<div class="row"><span>'+label+'</span><strong class="'+cls+'">'+value+'</strong></div>';
  const button=(id,label,k="")=>'<button class="plain" id="'+id+'">'+(k?icon(k):"")+label+'</button>';
  const jump=id=>'<button type="button" class="link" data-jump="'+id+'">'+id+'</button>';
  const status=a=>a.proc?stages[a.proc.status]:a.kind==="cell"?(a.energy?"可供电":"空"):a.kind==="card"?(a.program?"已写入":"空白"):"静态";
  const sprite=a=>'<img class="sprite" alt="" draggable="false" src="'+Art.portrait(a).url+'">';
  const brief=a=>a.kind==="lamp"?(a.light?"点亮":"熄灭"):a.proc&&["unpowered","fault","done"].includes(a.proc.status)?status(a):
    a.capacity?a.energy+" / "+a.capacity:status(a);
  const tag=a=>O.names[a.kind]+" "+idNum(a.id);
  function tint(source){
    return source.split(/(\/\/.*|\b(?:yield|let|return|while|if|else|true|false)\b|\b(?:self|cell|card|sense)\.\w+|\b\d+\b)/g)
      .map((token,i)=>{
        if(i%2===0)return esc(token);
        const style=token.startsWith("//")?"comment":token.includes(".")?"port":/^(?:true|false|\d+)$/.test(token)?"value":"keyword";
        return '<span class="'+style+'">'+esc(token)+'</span>';
      }).join("");
  }
  function codeView(proc){
    return '<div class="code" tabindex="0" role="region" aria-label="程序源码">'+proc.source.split("\n").map((line,i)=>
      '<div class="'+(proc.line===i+1?"line":"")+'"><b aria-hidden="true">'+(i+1)+'</b>'+tint(line)+'</div>').join("")+'</div>';
  }
  // Frequently changing values have stable slots. Energy drain and movement
  // should not recreate source lines, keyboard targets or the inspector.
  const meter=(label="能量")=>'<div class="supply">'+row(symbol("cell")+label,'<span id="energyReading"></span>')+
    '<div id="energyMeter" role="meter" aria-label="'+label+'" aria-valuemin="0" class="meter"><i></i></div></div>';
  const coordinates='<div class="xyz">'+["x","y","z"].map(k=>'<span><b>'+k.toUpperCase()+
    '</b><i id="axis-'+k+'"></i></span>').join("")+'</div>';
  function describe(s,a){
    if(!a)return '<p class="note">在地图中选择一格，或按 / 查找实体。</p>';
    if(!a.id){
      const obj=W.at(s,a.x,a.z);
      let strata="";
      for(let y=a.y;y>=0;y--){
        const m=s.voxels[W.index(a.x,y,a.z)];
        strata+='<div class="stratum"><span style="background:'+Atlas.swatch[m]+'"></span>Y '+y+' · '+mats[m]+'</div>';
      }
      return coordinates+section("地表剖面")+row("占用",obj?jump(obj.id):"空闲")+strata+
        '<p class="note">坐标 Y 指向表层。地形工具只改空闲列的最上层。</p>';
    }
    let body=coordinates;
    if(a.kind==="lamp"){
      const b=W.power(s,a);
      body+=section("供电回路")+row("光源",a.light?"点亮":"熄灭",a.light?"gold":"")+
        row("相邻电池",b?jump(b.id):"未连接");
      if(b)body+=meter("可用电量")+button("power","调整供电","bolt");
      else body+='<p class="note">在同高度的四邻格放置电池。连接变化会影响灯光。</p>';
    } else if(a.kind==="card"){
      const p=a.program;
      body+=section("程序卡")+row("存储",p?"已写入":"空白",p?"good":"");
      if(p)body+=row("写入时刻",ticks(p.tick))+row("写入者",W.get(s,p.author)?jump(p.author):p.author+"（已移除）")+
        section("卡内源码")+codeView(p);
      else body+='<p class="note">相邻程序可用 self.save = true; 写入自身源码。写入后不能覆盖。</p>';
      body+=section("唯一连接到本卡的进程");
      const nearby=s.entities.filter(e=>e.proc&&W.adjacentCard(s,e)===a);
      for(const e of nearby)body+=row(O.names[e.kind],jump(e.id));
      if(!nearby.length)body+='<p class="note">当前没有唯一连接。</p>';
      body+='<p class="note">接收者需要执行 self.load = true; 才会安装。只传源码，读写成功各额外消耗 1 E。</p>';
    } else if(a.capacity) {
      body+=section(a.proc?"移动装置状态":"电池状态")+meter()+button("power","调整能量","bolt");
      if(a.kind==="cell"){
        const lamps=s.entities.filter(e=>e.cell===a.id);
        body+=row("连接负载",lamps.length);
        for(const l of lamps)body+=row("供电对象",jump(l.id));
      } else {
        body+='<p class="note">移动装置按 LOGOS/0 程序执行。研究者重定位不计入程序步数。</p>'+row("累计步数",'<span id="travel"></span>')+row("阻挡标志",a.blocked?"受阻":"未置位",a.blocked?"warn":"")+
          '<button class="toline" data-open="ports">'+icon("eye")+'查看四邻输入与输出端口'+icon("next")+'</button>';
      }
    } else body+=section("空间结构")+row("类型",a.kind)+row("高度",W.HEIGHT[a.kind]+" 格")+row("占用","1 列")+
      '<p class="note">静态实体没有执行进程。外观可能跨格，实际只占用一列。</p>';
    if(a.proc){
      const card=W.adjacentCard(s,a);
      if(card)body+=row(card.program?"已写程序卡":"空白程序卡",jump(card.id));
      if(a.copyFailed)body+=row("最近读写","失败，详见记录","error");
      body+='<div class="programHead"><button data-open="process">'+icon("code")+'LOGOS / 0'+icon("next")+'</button>'+
        '<span class="'+(a.proc.error?"error":a.proc.status==="unpowered"?"warn":"good")+'">'+status(a)+" · L"+a.proc.line+'</span></div>'+
        codeView(a.proc);
      if(a.proc.error)body+='<p class="error">'+esc(a.proc.error)+'</p>';
    }
    return body;
  }
  function entries(obj){
    return Object.entries(obj).map(([k,v])=>row(esc(k),esc(v),v===true?"good":"")).join("")||'<p class="note">空</p>';
  }
  function processInfo(a){
    const p=a.proc;
    return section("进程 · LOGOS / 0")+row("调度",status(a))+row("PC · 指令位置",p.pc)+
      row(p.status==="ready"?"入口行":"记录行", "L"+p.line)+row("最近时间片",p.lastCost+" / "+VM.FUEL)+
      row("累计指令",p.steps)+row("yield 次数",p.yields)+
      (p.error?'<p class="error">'+esc(p.error)+'</p>':"")+codeView(p)+
      button("restart","重置进程")+
      section("局部变量")+entries(p.locals)+section("未提交输出")+entries(p.pending)+
      '<button class="toline" data-open="ports">'+icon("eye")+'下一拍可读输入'+icon("next")+'</button>';
  }
  function ports(s,a){
    const {read,write}=O.local(s,a);
    let html='<div class="portTitle">'+icon("eye")+'下一拍可读输入</div>';
    if(a.kind==="rover"){
      html+='<div class="sense" aria-label="方向可达性">'+Atlas.dirs.map(([dir],i)=>{
        const ok=read["sense."+dir];
        return '<span class="'+dir+(ok?" yes":" no")+'">'+["北","东","南","西"][i]+'<b>'+(ok?"可达":"不通")+'</b></span>';
      }).join("")+'<span class="here">'+sprite(a)+'</span></div>'+
        '<p class="note">北为 −Z，东为 +X。可达性来自 sense，不能据此推断障碍物类型或保证提交成功。</p>';
    }else{
      const cell={kind:"cell",energy:read["cell.energy"],capacity:read["cell.capacity"]};
      html+='<div class="circuit">'+(cell.capacity?sprite(cell):icon("cell"))+'<span>'+cell.energy+" / "+cell.capacity+" E</span>"+
        (cell.capacity?icon("next"):icon("minus"))+sprite(a)+'</div>'+
        '<p class="note">灯的供电端口只读数值，无法获知电池身份。灯没有方向端口。</p>';
    }
    html+='<div class="ports">'+entries(read)+'</div>'+
      '<p class="note">card.blank 与 card.ready 同为 false 时，无法区分缺卡和多卡。</p>'+
      section("可写输出 · 仍需内核结算")+'<div class="outputs">'+write.map(k=>'<code>'+k+'</code>').join("")+'</div>'+
      '<p class="note">'+(a.kind==="rover"?"位移每拍限单轴一格。":"调灯写入布尔值。")+
      '读写卡需要同高四邻唯一连接，不能与其他动作同拍提交。</p>'+
      '<p class="scopeNote">地图是全局观察。此处只列 LOGOS 端口。独立的 Creature 生命周期、记忆与权限区域在本会话不可用。</p>';
    return html;
  }
  function ticks(t){
    return '<button type="button" class="tick" data-tick="'+t+'" title="跳转 T'+t+'">T'+t+'</button>';
  }
  function line(t,id,kind,message,warn=false,seq){
    return '<div class="lineitem">'+ticks(t)+(id?jump(id):'<span>world</span>')+
      '<em class="'+(warn?"warn":"")+'">'+esc(kind)+'</em>'+
      (seq===undefined?'<span class="body">'+esc(message)+'</span>':'<button type="button" data-event="'+seq+
       '" class="body" title="查看事件关联">'+esc(message)+icon("next")+'</button>')+'</div>';
  }
  function events(list){
    return list.map(e=>line(e.tick,e.id,O.eventNames[e.kind]||e.kind,e.message,
      O.groups.attention.includes(e.kind)||e.kind==="edit",e.seq)).join("")||'<p class="note">当前事件窗口内没有匹配记录。</p>';
  }
  function worldStatus(view,date){
    const s=view.state,{counts,processes,issues,total,capacity,lights,travel}=O.overview(s);
    const entities=W.KINDS.filter(k=>counts[k]).map(k=>'<span>'+symbol(k)+O.names[k]+" "+counts[k]+'</span>').join("");
    const flags=issues.map(a=>row(jump(a.id),a.flags.join(" · "),"warn")).join("");
    return '<div class="relationTitle">'+icon("layers")+'全局观察 · B'+view.id+" · T"+s.tick+" / "+view.tip+'</div>'+
      row("日期与种子",date+" · "+s.seed)+row("累计干预",s.revision+" / "+G.Replay.OPS)+
      section("在场实体 · "+s.entities.length+" / "+W.MAX_ENTITIES)+'<div class="census">'+entities+'</div>'+
      row("当前亮灯",lights+" / "+(counts.lamp||0))+row("在场移动装置累计步数",travel)+
      row("现有储能 / 容量",total+" / "+capacity+" E")+row("世界累计支出",s.spent+" E")+
      '<p class="note">储能合计只计在场电池和移动装置。研究者可以增减实体和能量。</p>'+
      section("进程与状态标志")+
      (Object.entries(processes).map(([k,n])=>row(stages[k],n)).join("")||'<p class="note">当前没有进程。</p>')+
      (flags||'<p class="note">没有故障、断电、阻挡或读写失败标志。</p>');
  }
  function comparison(pin,next,present){
    if(!pin)return "";
    const diff=O.compare(pin,next).filter(([key])=>key!=="源码");
    const source=next?.id===pin.id&&pin.source!==next.source;
    const content=!present?'<div class="note">此拍没有该 ID，暂时无法对照。</div>':
      pin.id!==next?.id?'<div class="note">选择 '+jump(pin.id)+' 查看同 ID 差异</div>':
      diff.length?diff.map(([label,before,after])=>row(esc(label),esc(before)+" → "+esc(after))).join(""):
      '<p class="note">'+(source?"源码有变化，其余对照字段相同":"对照字段相同")+'</p>';
    return '<div class="pinHead">'+icon("pin")+'<span>对照 B'+pin.branch+" · T"+pin.tick+" · "+pin.id+'</span>'+
      (source?'<button id="compareSource" title="查看源码变化" aria-label="查看源码变化">'+icon("code")+'变化</button>':"")+
      '<button id="unpin" aria-label="清除对照">'+icon("close")+'</button></div>'+content;
  }
  function compareSource(pin,next){
    const {start,before,after}=O.sourceSpan(pin.source,next.source);
    const part=(a,label,lines,side)=>section(label+" · B"+a.branch+" · T"+a.tick)+
      (lines.length?'<div class="code '+side+'" tabindex="0" role="region" aria-label="'+label+'">'+lines.map((line,i)=>
        '<div><b aria-hidden="true">'+(start+i+1)+'</b>'+tint(line)+'</div>').join("")+'</div>':
        '<p class="note">此侧在该范围内没有行。</p>');
    return '<p class="note">从第 '+(start+1)+' 行开始不同。这里省略相同的开头和结尾，保留中间所有行。</p>'+
      part(pin,"固定时",before,"before")+part(next,"当前",after,"after");
  }
  function glossary(){
    return '<h3>研究者看到的世界</h3>'+
      '<p><b>查看 · 全局观察</b>　选择对象、平移地图、查阅历史和只读求值。查看不会向世界写入干预。</p>'+
      '<p><b>研究者干预</b>　重定位、放置、移除、地形编辑、改供电或程序等操作。记录在当前分支的干预日志中。</p>'+
      '<h3>LOGOS/0 工作台</h3>'+
      '<p><b>装置结算</b>　每一拍（T）运行既有程序后，世界实际记录的移动、受阻、灯光等事件。<code>rover</code> 是确定性的移动装置。</p>'+
      '<p><b>端口</b>　程序可以读取的输入和允许写入的字段。全局地图与研究者的记录不属于这些输入。</p>'+
      '<h3>Creature 用词 · 待审</h3>'+
      '<p><b>Creature 感知</b>　拟指个体能接收的信息。<b>Creature 动作结算</b>　拟指世界对个体动作请求的判定和结果。此工作台未接入这两项。</p>'+
      '<h3>多 Creature 模拟观察台（#creatures）</h3>'+
      '<p><b>Kernel / Creature / Soul / LOGOS</b>　Kernel（<code>repair/sim.cjs</code>）负责世界结算与守恒校验；Creature 为网格上的身体状态（E/C/S/L 与背包）；Soul / LOGOS 记录驱动该身体的程序来源与回执。</p>'+
      '<p><b>scripted/offline vs live_model_redacted</b>　离线见证（如 Exp 4 LOGOS 探针、策略探针）明确标注 <code>autonomousCreature: false</code>，绝不冒充自主模型。真实模型脱敏快照必须标记 <code>live_model_redacted</code> 与 <code>redacted: true</code>。</p>'+
      '<p class="scopeNote">河岸棋子和采摘过程只演示画面。用词仅用于界面，存档键、事件原文和 LOGOS 语义不变。</p>';
  }
  G.Panels=Object.freeze({glossary,esc,idNum,icon,symbol,sprite,tag,brief,status,describe,processInfo,ports,
    ticks,line,events,worldStatus,comparison,compareSource,section,row,jump});
})(globalThis.Logos);
