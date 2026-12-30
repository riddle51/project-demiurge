// A five-frame illustrated example, deliberately separate from LOGOS/0.
// Absolute poses and captions can be read in either direction. No requests,
// action adjudication, inventory changes, replay journal or generated data.
(function(G){
  "use strict";
  const {Art,Meadow,Panels:U}=G;
  const frames=[
    {label:"出发",a:[-2,0],b:[2,1],fruit:true,
      title:["甲","乙"],line:"果丛只剩一颗浆果。甲和乙都在往这里走。"},
    {label:"甲先到",a:[-1,0],b:[2,0],fruit:true,
      title:["甲 · 先到","乙"],line:"甲先到达果丛旁。乙还差一格。"},
    {label:"采摘",a:[-1,0],b:[2,0],fruit:false,
      title:["甲 · 摘到 1 颗","乙"],line:"甲摘走最后一颗浆果，枝上没有果实了。"},
    {label:"乙赶到",a:[-2,0],b:[1,0],fruit:false,
      title:["甲 · 带走 1 颗","乙 · 后到"],line:"甲带着浆果离开。乙赶到时，果丛已经空了。"},
    {label:"结果",a:[-2,0],b:[1,0],fruit:false,
      title:["甲 · 摘到 1 颗","乙 · 没摘到"],line:"甲先摘走了最后一颗浆果，所以乙没能摘到。"}
  ];
  const subjects=["a","bush","b"];
  const names={a:"棋子甲",b:"棋子乙",bush:"浆果丛"};
  const icons={a:"pawn",b:"pawn-ochre",bush:"berry"};
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  function player(show){
    const el=id=>document.getElementById(id);
    const board=el("meadow"), c=board.getContext("2d",{alpha:false});
    const popup=el("fieldWindow"), bar=el("cast"), captions=el("captions");
    const {surface}=Meadow.create();
    const sprite=k=>U.sprite(icons[k]);
    const image=k=>Art.portrait(icons[k]).image;
    const pose=(f,k)=>k==="bush"?[0,0]:f[k];
    let active=false, timer=null, step=0, selected="", grid=true, previousFocus=null;
    let w=0,h=0,unit=0,zoom=1,tx=0,tz=0,queued=false;
    let cx=0,cy=0;
    const center=([x,z])=>[Math.round(cx+(x-tx)*unit),Math.round(cy+(z-tz)*unit)];
    const tags={};
    for(const k of subjects){
      const b=bar.querySelector('[data-subject="'+k+'"]');
      b.insertAdjacentHTML("afterbegin",sprite(k));
      b.onclick=()=>inspect(k,true);
      const tag=document.createElement("div");
      tag.className="caption "+k;
      captions.append(tag);tags[k]=tag;
    }
    const buttons=frames.map(({label},i)=>{
      const b=document.createElement("button");
      b.textContent=label;
      b.onclick=()=>seek(i);
      el("chapters").append(b);
      return b;
    });
    function draw(){
      queued=false;
      if(!active)return;
      w=board.clientWidth;h=board.clientHeight;
      if(!w||!h)return;
      const dpr=Math.min(2,window.devicePixelRatio||1,2400/Math.max(w,h));
      const bw=Math.round(w*dpr),bh=Math.round(h*dpr);
      if(board.width!==bw||board.height!==bh){board.width=bw;board.height=bh;}
      c.setTransform(bw/w,0,0,bh/h,0,0);c.imageSmoothingEnabled=false;
      // Preserve the group when a compact object window docks over the map.
      const sideWindow=selected&&w>=500&&h<360;
      cx=w/2-(sideWindow?popup.offsetWidth*.41:0);
      cy=h/2-(selected&&w<720&&!sideWindow?popup.offsetHeight*.45:0);
      const home=Math.min(114,w/6.9,Math.max(clamp(h/3.8,42,54),h/8.1));
      unit=Math.ceil(Math.max(home*zoom,w/Meadow.cols,h/Meadow.rows));
      tx=clamp(tx,cx/unit-Meadow.cols/2,Meadow.cols/2-(w-cx)/unit);
      tz=clamp(tz,cy/unit-Meadow.rows/2,Meadow.rows/2-(h-cy)/unit);
      const [x0,y0]=center([-Meadow.cols/2,-Meadow.rows/2]);
      c.drawImage(surface,x0,y0,Meadow.cols*unit,Meadow.rows*unit);
      if(grid){
        c.fillStyle="#233e4a29";
        for(let x=x0;x<w;x+=unit)c.fillRect(x,0,1,h);
        for(let y=y0;y<h;y+=unit)c.fillRect(0,y,w,1);
      }
      const f=frames[step], size=Math.round(unit*.86), side=Math.round(unit*.5);
      function fruit(x,y,r){
        c.drawImage(image("bush"),Math.round(x-r/2),Math.round(y-r/2),r,r);
      }
      for(const k of subjects){
        const [x,y]=center(pose(f,k));
        if(k===selected){
          for(const [width,color] of [[5,"#223934"],[3,"#ffdc75"]]){
            c.strokeStyle=color;c.lineWidth=width;
            c.strokeRect(x-side,y-side,unit,unit);
          }
        }
        if(k==="bush"){
          if(f.fruit)fruit(x,y-2,side+4);
        }else{
          c.fillStyle="#203a354d";
          c.fillRect(x-size*.38,y+size*.31,size*.8,size*.15);
          c.fillRect(x-size*.27,y+size*.46,size*.59,Math.max(1,unit*.04));
          c.drawImage(image(k),x-Math.floor(size/2),y-Math.floor(size/2),size,size);
          if(k==="a"&&!f.fruit)fruit(x+size*.36,y-size*.05,Math.round(size*.48));
        }
        const tag=tags[k];
        tag.style.left=x+"px";
        tag.style.top=y+(k==="bush"?side+5:-side-5)+"px";
        tag.hidden=x<0||x>w||y<0||y>h;
      }
      el("riverZoom").textContent=zoom+"×";
      el("riverIn").disabled=zoom>=1.75;
      el("riverOut").disabled=zoom<=.75;
    }
    function schedule(){
      if(active&&!queued){queued=true;requestAnimationFrame(draw);}
    }
    function destination(){
      if(step===2)return 1;
      if(selected==="b"&&step!==4)return 4;
      return 2;
    }
    function details(){
      popup.hidden=!selected;
      for(const b of bar.children)b.setAttribute("aria-pressed",String(b.dataset.subject===selected));
      if(!selected)return;
      const f=frames[step], bush=selected==="bush", first=selected==="a";
      const detail=bush?(f.fruit?"枝上还有最后一颗。":"第 3 幕，甲摘走了最后一颗。"):
        first?(f.fruit?"甲从左边靠近果丛。":"甲先到，摘得一颗浆果。"):
        step===4?"果丛已经空了，乙没有摘到浆果。":step===3?"乙抵达空果丛。":"乙从右边靠近果丛。";
      const value=bush?Number(f.fruit):Number(first&&!f.fruit);
      el("fieldBody").innerHTML='<div class="identity"><div class="avatar">'+sprite(selected)+
        '</div><div><h2>'+names[selected]+'</h2>'+(bush?"枝上剩余":"已摘到")+' <b>'+value+
        ' 颗</b></div></div><p>'+detail+'</p>';
      el("fieldJump").textContent=({1:"回到采摘前",2:"查看甲采摘",4:"查看最后结果"})[destination()];
    }
    function inspect(k,focus){
      if(!selected&&k)previousFocus=document.activeElement;
      selected=k;
      if(k&&timer)pause();
      if(k&&focus)home();
      details();schedule();
      if(!k&&previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
    }
    function controls(){
      const label=timer?"暂停":step===frames.length-1?"重播":"播放";
      el("storyPlay").innerHTML=U.icon(timer?"pause":"play")+label;
      el("storyReset").disabled=el("storyBack").disabled=step===0;
      el("storyNext").disabled=step===frames.length-1;
    }
    function pause(){clearInterval(timer);timer=null;controls();}
    function seek(i,playing=false){
      step=clamp(i,0,frames.length-1);
      if(!playing||step===frames.length-1)pause();
      const f=frames[step];
      el("chapter").textContent="第 "+(step+1)+" / "+frames.length+" 幕";
      el("narration").textContent=f.line;
      tags.a.textContent=f.title[0]; tags.b.textContent=f.title[1];
      tags.bush.textContent=f.fruit?"浆果 × 1":"果丛已空";
      buttons.forEach((b,j)=>b.setAttribute("aria-pressed",String(step===j)));
      controls();details();schedule();
    }
    function home(){zoom=1;tx=tz=0;schedule();}
    function play(){
      if(timer){pause();return;}
      home();
      if(step===frames.length-1)seek(0);
      timer=setInterval(()=>seek(step+1,true),1500);controls();
    }
    el("fieldClose").onclick=()=>inspect("");
    el("fieldJump").onclick=()=>{home();seek(destination());};
    el("storyPlay").onclick=play;
    el("storyNext").onclick=()=>seek(step+1);
    el("storyBack").onclick=()=>seek(step-1);
    el("storyReset").onclick=()=>{home();seek(0);};
    el("riverGrid").onclick=()=>{grid=!grid;el("riverGrid").setAttribute("aria-pressed",String(grid));schedule();};
    el("riverHome").onclick=home;
    el("riverHelp").onclick=()=>{
      pause();
      show("河岸 · 脚本示例",'<h3>看谁摘到了最后一颗浆果</h3>'+
        '<p>点击播放，或用左右方向键逐幕前后查看。点棋子、果丛或上方的对象按钮查看这一幕的结果。拖动地图平移，滚轮或双指缩放，R 归位，G 切换网格。</p>'+
        '<p>两枚棋子共用同一种造型。这五幕由作者预先编排，只用于演示画面和交互。没有运行模型、Creature 决策或采集结算，也不改写工作台会话。</p>'+
        '<h3>查看真实装置与回放</h3><p>点右上角“工作台”，可以检查灯、电池和移动装置，或导入存档。切换场景会暂停播放。</p>',"知道了",null);
    };
    function scale(value){zoom=clamp(Math.round(value*4)/4,.75,1.75);schedule();}
    el("riverIn").onclick=()=>scale(zoom+.25);
    el("riverOut").onclick=()=>scale(zoom-.25);
    el("riverZoom").onclick=()=>scale(1);
    board.onwheel=e=>{e.preventDefault();scale(zoom-.25*Math.sign(e.deltaY));};
    const points=new Map();
    let dragged=false, pinch=null;
    function distance(){
      const [a,b]=[...points.values()];
      return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
    }
    board.onpointerdown=e=>{
      if(e.button!==0||!unit)return;
      board.setPointerCapture(e.pointerId);
      points.set(e.pointerId,{x:e.clientX,y:e.clientY});
      dragged=points.size>1;
      if(points.size===2)pinch={base:zoom,d:distance()};
    };
    board.onpointermove=e=>{
      const from=points.get(e.pointerId);
      if(!from)return;
      const dx=e.clientX-from.x,dy=e.clientY-from.y;
      if(!dragged&&Math.hypot(dx,dy)<5)return;
      dragged=true;
      points.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(points.size===2&&pinch)scale(pinch.base*distance()/pinch.d);
      tx-=dx/unit/points.size;tz-=dy/unit/points.size;
      schedule();
    };
    board.onpointerup=e=>{
      if(!points.delete(e.pointerId)||dragged)return;
      const bounds=board.getBoundingClientRect(),u=e.clientX-bounds.left,v=e.clientY-bounds.top;
      const target=subjects.find(k=>{
        const [x,y]=center(pose(frames[step],k));
        const box=tags[k].getBoundingClientRect();
        return Math.max(Math.abs(u-x),Math.abs(v-y))<=unit*.5||
          e.clientX>=box.left&&e.clientX<box.right&&e.clientY>=box.top&&e.clientY<box.bottom;
      });
      inspect(target||"");
    };
    board.onpointercancel=board.onlostpointercapture=e=>points.delete(e.pointerId);
    board.addEventListener("touchend",e=>{if(e.cancelable)e.preventDefault();},{passive:false});
    new ResizeObserver(schedule).observe(board);
    document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
    document.addEventListener("keydown",e=>{
      if(!active||el("modal").open||e.altKey||e.metaKey||e.ctrlKey||e.isComposing)return;
      if(e.key==="Escape"){if(selected)inspect("");else pause();return;}
      if(e.key===" "&&e.target.closest("button"))return;
      const keys={arrowright:"storyNext",arrowleft:"storyBack"," ":"storyPlay",g:"riverGrid",r:"riverHome",
        "+":"riverIn","=":"riverIn","-":"riverOut","?":"riverHelp"};
      const key=e.key.toLowerCase();
      if(Object.hasOwn(keys,key)){e.preventDefault();if(!e.repeat)el(keys[key]).click();}
    });
    seek(0);
    return {
      pause,
      display(visible){
        active=visible;
        if(!visible){pause();points.clear();}
        else schedule();
      }
    };
  }
  G.River=Object.freeze({player});
})(globalThis.Logos);
