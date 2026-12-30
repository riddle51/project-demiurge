// Original pixel scenery for the scripted river vignette only. Coordinates
// here are paint positions. Nothing in this file queries or updates a Session.
(function(G){
  "use strict";
  const tile=24, cols=33, rows=25;
  const width=cols*tile, height=rows*tile;
  const px=x=>width/2+x*tile, py=z=>height/2+z*tile;
  const canvas=(w,h)=>Object.assign(document.createElement("canvas"),{width:w,height:h});
  function brushes(surface){
    const c=surface.getContext("2d");
    c.imageSmoothingEnabled=false;
    function rect(x,y,w,h,ink){
      c.fillStyle=ink;c.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h));
    }
    // Horizontal pixel strips keep small crowns and shadows stepped at zoom.
    function oval(x,y,rx,ry,ink){
      for(let j=-ry;j<=ry;j++){
        const span=Math.round(rx*Math.sqrt(1-(j/(ry+.3))**2));
        rect(x-span,y+j,2*span+1,1,ink);
      }
    }
    return {rect,oval};
  }
  function create(){
    const surface=canvas(width,height), {rect,oval}=brushes(surface);
    let seed=729;
    function roll(n){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return Math.floor(seed*n/4294967296);
    }
    const {abs,sin,cos}=Math;
    const ground=new Uint8Array(width*height);
    const turf=["#88bb76","#93c379","#9ecb7e","#a9d184","#b1d887"];
    const sand=["#dfbd88","#e7c693","#eed09c","#efd6a6"];
    const river=["#409bb0","#45adbd","#52bdc4","#6ccfc7","#97ddd1","#cdf0d6"];
    const channel=z=>-4.55-1.1*sin(z*.76)+1.82*sin(z*.32)**4+.13*cos(z*2.1);
    const trail=x=>x<0?.1*sin(x*1.72):.11*sin(x*1.8)-Math.max(0,x-2)*.62+.2*cos(x*1.3);
    const bridge=(x,z)=>x>=-6.4&&x<=-2.63&&abs(z)<=.58;
    // The stream, banks and fork in the path follow continuous curves. Break
    // the edges into small bands, with a few isolated pebbles on the shore.
    for(let j=0;j<height;j++)for(let i=0;i<width;i++){
      const x=(i-width/2)/tile,z=(j-height/2)/tile;
      const grain=.025*sin(i*.7+j*.5)+.044*cos(j*.48-i*.31)+.05*sin(j*.35+i*.15);
      const bank=abs(x-channel(z))-(1.12+.14*sin(z*1.6)+.06*sin(z*4))+grain;
      const fork=z>0?abs(x-(2.65+.75*sin(z*.83)+z*.62)):99;
      const path=Math.min(abs(z-trail(x)),fork)-.42+grain*1.1+.055*cos(x*3.4);
      const m=sin(x*1.6+cos(z*3))+cos(z*1.64-x*.75)+.48*sin(x*3.3+z*5.1)+grain*3;
      let color=turf[Math.max(0,Math.min(4,Math.round(2+m*.8)))], type=0;
      if(path<.075&&roll(6)>0||path<-.04){
        color=path<-.08?sand[m>0?2:1]:path<.015?"#d9be88":"#b8c780";
        type=1;
      }
      if(bank<.24) {
        type=1;
        color=bank<.06?"#cfa978":bank<.14?sand[2]:bank<.21?sand[3]:"#becb82";
        if(bank<0){
          type=2;
          color=river[bank>-.055?5:bank>-.16?4:bank>-.3?3:bank>-.54?2:bank>-.83?1:0];
        }
      }
      ground[j*width+i]=type;
      rect(i,j,1,1,color);
    }
    for(let i=0;i<width*height/19;i++){
      const x=roll(width),y=roll(height),type=ground[y*width+x],v=roll(10);
      if(type===2){
        if(v<2){
          rect(x,y,2+roll(5),1,v?"#daf3e5ac":"#b2f5e0b0");
          if(roll(3)===0)rect(x+4,y-1,2,1,"#f5fbd1bd");
        }else if(v<6)rect(x,y,1+roll(6),1,"#26789742");
      }else if(type===1){
        rect(x,y,1+roll(3),1,v<5?"#fff0bd98":"#b88e645e");
        if(!v)rect(x,y+1,2,1,"#f9dfa7");
      }else if(v===0){
        rect(x-1,y,3,1,"#77a862");
        rect(x-1,y-1,1,1,"#669d60");rect(x+1,y-2,1,2,"#84b362");
        if(!roll(2))rect(x+1,y-2,1,1,"#d4e787");
      }else if(v<6)rect(x,y,1+roll(3),1,v<4?"#dbea9959":"#60975e49");
    }
    // A short timber footbridge and its reflection.
    const left=Math.round(px(-6.5)), top=py(0)-11, length=94;
    rect(left+3,top+4,length,26,"#2c535d66");
    rect(left,top,length,24,"#604639");
    for(let u=0;u<length-1;u+=6){
      const x=left+u+1;
      rect(x,top+1,5,21,["#c38d58","#d19f67","#d9aa72"][roll(3)]);
      rect(x,top+1,1,20,"#edc08a");rect(x+2,top+roll(8),1,7,"#a6714370");
      rect(x,top+19,5,3,"#a06b48");
    }
    for(const v of [top-3,top+19]){
      rect(left,v,length,4,"#644333");rect(left,v,length,2,"#cb9251");
      rect(left,v-1,length,1,"#f7ce8b");
      for(const u of [0,30,60,90]){
        rect(left+u-1,v-4,6,10,"#503c31");
        rect(left+u,v-4,4,8,"#996440");rect(left+u,v-4,1,7,"#d99453");
        rect(left+u-1,v-4,6,3,"#f2cf91");rect(left+u+1,v-3,2,1,"#c89058");
      }
    }
    function patch(x,y,r,colors){
      // Dark lower silhouette, then two planes of foliage and a sunlit edge.
      const [deep,shade,leaf,tip]=colors;
      oval(x,y,r,r-1,deep);oval(x,y-1,r,r-2,shade);
      oval(x-1,y-2,r-1,r-2,leaf);
      for(let i=0;i<r*2;i++){
        const u=roll(2*r-3)-r+1,v=roll(r)-r+1;
        if(u*u+v*v<r*r)rect(x+u,y+v,1+roll(2),1,roll(3)?tip:shade);
      }
      rect(x-2,y-r,3,1,tip);
    }
    const leaves=[
      ["#2d634c","#418057","#66a75c","#9aca62"],
      ["#245946","#377451","#55965a","#78b668"],
      ["#3a6945","#629153","#93b952","#c0d55a"]
    ];
    function trunk(x,y){
      oval(x+4,y+1,12,4,"#36624550");oval(x,y,6,2,"#28533e6b");
      rect(x-3,y-11,6,12,"#513c32");rect(x-2,y-9,3,10,"#996442");
      rect(x-1,y-9,1,8,"#bd824e");rect(x-4,y,9,1,"#634831");
      rect(x-3,y,2,1,"#ad7649");
    }
    function oak(x,y,k){
      oval(x+8,y+1,17,6,"#346b5336");trunk(x,y);
      const colors=leaves[k];
      for(const [u,v,r] of [[1,15,12],[9,15,7],[-8,15,8],[7,21,7],[-3,24,9],
        [1,12,6],[-9,18,6],[6,18,7],[-4,21,7],[2,25,6]]){
        patch(x+u,y-v,r,colors);
      }
    }
    function pine(x,y,s){
      const colors=s>1?["#204e45","#266153","#38845e","#5ba563","#89c970"]:
        ["#24584c","#31705a","#419765","#72b969","#a5d272"];
      trunk(x,y);
      for(let i=0;i<4;i++){
        const w=Math.round((12-2*i)*s), h=Math.round((14-i)*s);
        const base=Math.round(y-(6+i*6)*s);
        for(let x0=-w;x0<=w;x0++){
          const d=abs(x0)/w, jag=roll(3)+Math.floor(1.5*cos(x0*1.55));
          const b=base+Math.round((1-d)*3)+jag, a=base-h+Math.round(h*d*.87);
          rect(x+x0,a,1,b-a,colors[0]);
          rect(x+x0,a-1,1,b-a-2,colors[x0<-.23*w?2:1]);
          rect(x+x0,a-1,1,Math.max(1,(b-a)*.48+jag),colors[x0<0?3:2]);
          if(x0<0&&roll(3))rect(x+x0,a-1,1,2,colors[4]);
        }
      }
      rect(x-1,y-39*s,2,5,colors[3]);rect(x-1,y-39*s,1,3,colors[4]);
    }
    function rock(x,y,r){
      oval(x+2,y,Math.round(r*1.25),Math.round(r*.35),"#456a5857");
      oval(x,y-2,r,Math.ceil(r*.51),"#4e6161");
      oval(x-1,y-4,r-1,Math.ceil(r*.52),"#798989");
      oval(x-2,y-5,r-2,Math.ceil(r*.42),"#a4b1a7");
      rect(x-r+3,y-7,Math.max(2,r-2),1,"#dce2c8");
      rect(x+1,y-5,2,2,"#718785");
    }
    function flowers(x,y){
      const centers=["#fcf6cf","#feeebb","#f2bd5b","#e7e0fc"], color=centers[roll(4)];
      for(let i=0;i<3+roll(4);i++){
        const u=x+roll(11)-5,v=y+roll(7)-3;
        if(ground[v*width+u]!==0)continue;
        rect(u,v,1,3,"#628c4f");rect(u+1,v+1,1,1,"#6fa159");
        rect(u-1,v-1,3,1,color);rect(u,v-2,1,3,color);rect(u,v-1,1,1,"#d19a42");
      }
    }
    // River reeds, tiny flowers and stones grow around the clearing, never on
    // the bridge. No decorative plant repeats the red fruit silhouette.
    for(let i=0;i<560;i++){
      const x=roll(width),y=roll(height),u=(x-width/2)/tile,v=(y-height/2)/tile;
      if((abs(u)<3.2&&abs(v)<1.7)||bridge(u,v))continue;
      const type=ground[y*width+x];
      if(type===0&&roll(5)===0)flowers(x,y);
      if(type===2&&abs(u-channel(v))>.94){
        for(let k=-3;k<4;k++){
          const h=2+roll(6);
          rect(x+k,y-h,1,h,k%2?"#557f51":"#8eae58");
          if(h===7)rect(x+k,y-h-2,1,3,"#8c583c");
        }
      }
    }
    // Draw from back to front. The opening around (0,0) stays unobstructed at
    // the portrait crop as well as in the wider landscape.
    const groves=[];
    for(let z=-12;z<=13;z++)for(let x=-16;x<17;x++){
      if(abs(x)<9&&abs(z)<6||roll(10)>3||abs(x-channel(z))<1.5)continue;
      groves.push([x+roll(6)*.12,z+roll(6)*.12,roll(3)]);
    }
    groves.push(
      [-7.9,-3.2,0],[-6.8,-3.5,2],[-6.7,-2.1,1],[-7.9,-1.9,0],[-5.8,-3,0],
      [-3.5,-4.4,0],[-2.5,-4.1,2],[-1.1,-3.8,0],[1.2,-4.6,2],[2,-3.4,1],[2.9,-2.6,0],
      [4,-3.1,2],[1.8,-2.25,4],[5.9,-4.3,1],[7,-3.1,0],[8.3,-2.7,0],
      [-5.7,-1.15,4],[-1.1,-1.65,4],[5.2,-.5,1],[6.2,.2,0],[7.2,.65,0],[7.8,1.6,2],
      [-7.7,1.8,0],[-7.4,3.5,1],[-6.3,4.75,2],[-5.4,4.3,0],[-4.2,4.7,0],
      [-3.1,1.95,4],[-2.1,3.9,0],[-1,4.6,2],[0,5.4,1],[.75,3.2,4],[1.7,4.8,0],
      [2.8,3.8,1],[2.85,2.6,4],[4,4.3,0],[5.35,1.65,4],[6.5,3,0],[7.8,3.7,1],
      [-3.2,-5.4,1],[-.1,-5.8,0],[.9,-5.7,0],[-1.1,-2.55,5],[-7.3,1.4,5],
      [1.4,-1.65,5],[3.8,.7,5],[-1.45,1.8,5],[1.86,2.4,5],[-1,3.2,5],[6,-1.8,5]
    );
    for(const [u,v,k] of groves.sort((a,b)=>a[1]-b[1])){
      const x=Math.round(px(u)),y=Math.round(py(v));
      if(k===0)pine(x,y,roll(2)?.95:1.1);
      else if(k===4){rock(x,y,7);rock(x+7,y+1,4);}
      else if(k===5)flowers(x,y);
      else oak(x,y,k===1?1:2);
    }
    // The fruit is drawn separately by the player, so the same branches
    // remain visible after it is picked.
    function bush(x,y){
      oval(x+2,y+6,12,4,"#32604273");
      rect(x-5,y,11,9,"#69412e");
      for(const [u,v,r] of [[-5,2,6],[5,2,6],[0,-4,7],[-6,-2,4],[0,4,5],[6,-2,4]]){
        patch(x+u,y+v,r,leaves[0]);
      }
    }
    bush(px(0),py(0));
    return {surface};
  }
  G.Meadow=Object.freeze({create,cols,rows});
})(globalThis.Logos);
