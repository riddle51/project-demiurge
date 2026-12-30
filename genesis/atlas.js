// Original observer cartography. A cell is always one X/Z column. The 8 × 8
// divisions and all levels of detail are drawing aids, never simulation chunks.
(function(G){
  "use strict";
  const {W,D,top,surface,noise,inside,get,index}=G.World;
  const swatch=["#35464a","#98bf80","#b59670","#8b9ca1","#e4cb9a","#64babe","#e3f5ef","#c8876e"];
  const operational=a=>a.proc||a.kind==="card"||a.kind==="cell";
  const dirs=[["north",0,-1],["east",1,0],["south",0,1],["west",-1,0]];
  function baseMap(s,heights){
    const tile=16,canvas=document.createElement("canvas");
    canvas.width=W*tile;canvas.height=D*tile;
    const c=canvas.getContext("2d",{alpha:false});
    const paint=(color,x,z,w,h)=>{c.fillStyle=color;c.fillRect(x,z,w,h);};
    for(let z=0;z<D;z++)for(let x=0;x<W;x++){
      const y=top(s,x,z),m=surface(s,x,z),l=x*tile,t=z*tile;
      const deep=m===5&&s.voxels[index(x,y-1,z)]===5;
      const n=noise(s.seed,x,z),q=noise(s.seed+1,x,z);
      const col=heights?"hsl("+(191-y*11)+" 38% "+(30+y*3.3)+"%)":
        deep?"#4098a4":m===1&&y>=5?"#75a780":swatch[m];
      paint(col,l,t,tile,tile);
      if(!heights){
        paint("rgba(25,73,68,"+(.14*n)+")",l,t,tile,tile);
        paint(m===5?"#b9f0f697":"#ffffba44",l+2+Math.floor(q*7),t+2+Math.floor(n*10),m===5?5:2,1);
        if(m===1&&q>.38)paint("#32553055",l+Math.floor(n*12),t+Math.floor(q*12),2,2);
      }
      if(top(s,x,z-1)>y)paint("#0e2c3647",l,t,tile,3);
      if(top(s,x-1,z)>y)paint("#0e2c3633",l,t,2,tile);
      if(top(s,x,z+1)<y)paint("#fefad74a",l,t+tile-1,tile,1);
    }
    return canvas;
  }
  function terrain(r,s,heights){
    const key=[s.seed,s.revision,heights].join("/");
    if(r.atlasKey!==key){
      r.atlasKey=key;
      r.atlas=baseMap(s,heights);
    }
    return r.atlas;
  }
  function draw(r,s,selected,hover){
    const c=r.ctx,u=r.unit,w=r.w,h=r.h;
    const left=r.cx-r.tx*u,upper=r.my-r.tz*u;
    c.save();c.imageSmoothingEnabled=false;
    c.fillStyle="#badbdc";c.fillRect(0,0,w,h);
    c.drawImage(terrain(r,s,r.heightMap),left,upper,u*W,u*D);
    const line=(a,b,x,y,major)=>{
      c.strokeStyle=major?"#142e365e":"#17334532";
      c.lineWidth=major?1.7:1;c.beginPath();c.moveTo(a,b);c.lineTo(x,y);c.stroke();
    };
    if(r.grid||r.heightMap) {
      for(let i=0;i<=W;i++)if(i%8===0||u>=11)line(left+i*u,upper,left+i*u,upper+D*u,i%8===0);
      for(let i=0;i<=D;i++)if(i%8===0||u>=11)line(left,upper+i*u,left+W*u,upper+i*u,i%8===0);
    }
    if(r.heightMap&&u>=24) {
      c.font="bold "+Math.min(18,Math.floor(u*.43))+"px monospace";c.textAlign="center";c.textBaseline="middle";
      const blocked=new Set(s.entities.map(a=>a.x+a.z*W));
      for(let z=0;z<D;z++)for(let x=0;x<W;x++)if(!blocked.has(x+z*W)){
        const y=top(s,x,z);c.fillStyle=y>5?"#102b2c":"#e1faf6";
        c.fillText(y,left+(x+.5)*u,upper+(z+.5)*u);
      }
    }
    const a=typeof selected==="string"?get(s,selected):selected;
    if(a?.trail?.length) {
      c.strokeStyle="#15323c";c.lineWidth=2;c.setLineDash([3,4]);c.beginPath();
      for(const [x,,z] of a.trail)c.lineTo(left+(x+.5)*u,upper+(z+.5)*u);
      c.lineTo(left+(a.x+.5)*u,upper+(a.z+.5)*u);c.stroke();c.setLineDash([]);
    }
    for(const obj of s.entities){
      const x=left+u*obj.x,y=upper+u*obj.z;
      if(x+u<0||y+u<0||x>w||y>h)continue;
      if(operational(obj)){
        c.fillStyle=obj.id===selected?"#ffe5a0ef":"#e0e6cb99";c.fillRect(x,y,u,u);
      }
      const inset=operational(obj)?0.07:0.03;
      c.drawImage(G.Art.portrait(obj).image,Math.round(x+inset*u),Math.round(y+inset*u),
        Math.max(1,Math.round((1-2*inset)*u)),Math.max(1,Math.round((1-2*inset)*u)));
    }
    function mark(obj,active){
      if(!obj)return;
      const x=left+u*obj.x,y=upper+u*obj.z;
      c.strokeStyle="#162120";c.lineWidth=active?5:3;c.strokeRect(x,y,u,u);
      c.strokeStyle=active?"#ffda72":"#fff";c.lineWidth=active?3:1.5;c.strokeRect(x,y,u,u);
    }
    mark(typeof hover==="string"?get(s,hover):hover,false);mark(a,true);
    c.restore();
  }

  function miniature(r,s,selected,svg){
    const key=[s.seed,s.revision].join("/");
    if(r.miniKey!==key) {
      const map=document.createElement("canvas");map.width=W*4;map.height=D*4;
      const c=map.getContext("2d");
      c.drawImage(terrain(r,s,false),0,0,map.width,map.height);
      for(const a of s.entities)if(!operational(a)){
        c.fillStyle=({maple:"#e99246",pine:"#1b694a",rock:"#6b777f",crystal:"#c0afff"})[a.kind];
        c.fillRect(a.x*4,a.z*4,4,4);
      }
      svg.querySelector("image").setAttribute("href",map.toDataURL());
      // Between revisions the same objects keep their order. Retain only
      // indices and SVG nodes, never objects from an earlier snapshot.
      const group=svg.querySelector("g");
      group.replaceChildren();
      r.miniDots=[];
      function dot(radius,fill,stroke,width){
        const node=document.createElementNS(svg.namespaceURI,"circle");
        node.setAttribute("r",radius);node.setAttribute("fill",fill);
        node.setAttribute("stroke",stroke);node.setAttribute("stroke-width",width);
        group.append(node);return node;
      }
      s.entities.forEach((a,index)=>{
        if(!operational(a))return;
        const color=a.kind==="lamp"?"#ffe693":a.kind==="rover"?"#ffffff":"#9dffdf";
        r.miniDots.push({index,node:dot(.63,color,"#0e313b",.32)});
      });
      r.miniSelection=dot(1.2,"none","#fff3a9",.48);
      r.miniKey=key;
    }
    const points=[[0,0],[r.w,0],[r.w,r.h],[0,r.h]].map(([x,y])=>{
      const u=(x-r.cx)/r.unit,v=(y-r.my)/r.unit/r.sp;
      return [(r.tx+r.cy*u+r.sy*v).toFixed(2),(r.tz-r.sy*u+r.cy*v).toFixed(2)].join(",");
    }).join(" ");
    const polygon=svg.querySelector("polygon");
    if(polygon.getAttribute("points")!==points)polygon.setAttribute("points",points);
    function position(node,obj){
      if(node.getAttribute("cx")!==String(obj.x+.5))node.setAttribute("cx",obj.x+.5);
      if(node.getAttribute("cy")!==String(obj.z+.5))node.setAttribute("cy",obj.z+.5);
    }
    for(const {index,node} of r.miniDots)position(node,s.entities[index]);
    const a=typeof selected==="string"?get(s,selected):selected;
    r.miniSelection.style.display=a?"":"none";
    if(a)position(r.miniSelection,a);
  }

  // This overlay is on the observer's map. A failed sense port gives no reason.
  function senseOverlay(r,s,a){
    if(a?.kind!=="rover")return;
    const input=G.World.inputs(s,a),c=r.ctx;
    c.save();c.lineJoin="round";c.lineWidth=Math.max(1,Math.min(2.5,r.unit*.1));
    // The north or far cell may lie behind the selected body. Cut out only
    // its visible pixels, using the same depth winners as pointer selection.
    if(!r.plan){
      const [u,v]=r.project(a.x+.5,a.y,a.z+.5),id=s.entities.indexOf(a)+1;
      const left=Math.max(0,Math.floor(u-r.unit)),right=Math.min(r.w,Math.ceil(u+r.unit));
      const bottom=Math.min(r.h,Math.ceil(v+r.unit));
      c.beginPath();c.rect(0,0,r.w,r.h);
      for(let y=Math.max(0,Math.floor(v-3*r.unit));y<bottom;y++){
        let start=-1;
        for(let x=left;x<=right;x++){
          if(x<right&&r.ids[y*r.w+x]===id){if(start<0)start=x;}
          else if(start>=0){c.rect(start,y,x-start,1);start=-1;}
        }
      }
      c.clip("evenodd");
    }
    for(const [dir,dx,dz] of dirs){
      const x=a.x+dx,z=a.z+dz;
      if(!inside(x,z))continue;
      const y=top(s,x,z)+1.04,ok=input["sense."+dir];
      const screen=(u,v)=>r.project(x+u,y,z+v);
      c.beginPath();
      for(const [u,v] of [[.04,.04],[.96,.04],[.96,.96],[.04,.96]])c.lineTo(...screen(u,v).slice(0,2));
      c.closePath();
      const obscureNumber=r.plan&&r.heightMap&&!G.World.at(s,x,z);
      c.fillStyle=(ok?"#113c3b":"#572a23")+(obscureNumber?"ff":"9e");c.fill();
      c.strokeStyle=ok?"#9fffd4":"#ffb39c";c.stroke();
      const [px,py]=screen(.5,.5),size=Math.min(10,r.unit*.18);
      if(r.pick(px,py)===a.id||r.unit<10)continue;
      c.beginPath();c.moveTo(px-size,py);
      if(ok){c.lineTo(px-size*.28,py+size*.7);c.lineTo(px+size,py-size*.65);}
      else c.lineTo(px+size,py);
      c.stroke();
    }
    c.restore();
  }
  function drawLinks(r,links){
    const c=r.ctx,scale=Math.min(1.4,Math.max(.55,r.unit/45));
    c.save();c.lineCap="round";
    for(const {actor,peer,kind} of links){
      const point=a=>r.project(a.x+.5,a.y+.25,a.z+.5);
      const [x,y]=point(actor),[u,v]=point(peer);
      const color=kind==="cell"?"#ffdb76":"#69ffed";
      const start=r.plan ? .28 : .1,end=1-start;
      const a=x+(u-x)*start,b=y+(v-y)*start,d=x+(u-x)*end,e=y+(v-y)*end;
      c.beginPath();c.moveTo(a,b);c.lineTo(d,e);
      c.lineWidth=6*scale;c.strokeStyle="#0a222ce0";c.stroke();
      if(kind==="card")c.setLineDash([2*scale,6*scale]);
      c.lineWidth=3*scale;c.strokeStyle=color;c.stroke();c.setLineDash([]);
      c.lineWidth=1.8*scale;c.strokeStyle="#0a222c";c.fillStyle=color;
      for(const [px,py] of [[a,b],[d,e]]){
        c.beginPath();c.arc(px,py,3.7*scale,0,Math.PI*2);c.fill();c.stroke();
      }
    }
    c.restore();
  }
  G.Atlas=Object.freeze({draw,miniature,senseOverlay,drawLinks,swatch,dirs});
})(globalThis.Logos);
