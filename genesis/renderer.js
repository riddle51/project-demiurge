// Orthographic voxel renderer. The same per-pixel depth winners drive object and terrain picking.
// Everything in this module is view state. Never mutates simulation objects.
(function(G){
  "use strict";
  const {W,D,DAY,top,noise,index}=G.World;
  const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
  const palette=[0,0x8ebd68,0xa67554,0x81949d,0xf3cc88,0x35b6ce,0xe4f4fa,0xbf674d];
  const mix=(a,b,t)=>(((a>>16)*(1-t)+(b>>16)*t)<<16)|
    ((((a>>8)&255)*(1-t)+((b>>8)&255)*t)<<8)|(((a&255)*(1-t)+(b&255)*t)|0);
  const rgb=(hex,k,sun)=>{
    const r=hex>>16, g=(hex>>8)&255, b=hex&255;
    return (255<<24) | (Math.min(255,b*k*(0.76+sun*0.24)+24*(1-sun))<<16)
      | (Math.min(255,g*k*(0.37+sun*0.63)+6*(1-sun))<<8)
      | Math.min(255,r*k*(0.28+sun*0.72));
  };
  class Renderer {
    constructor(canvas) {
      this.canvas=canvas; this.ctx=canvas.getContext("2d",{alpha:false});
      this.reset();this.grid=false;this.plan=false;this.heightMap=false;
    }
    reset() {
      this.yaw=0.57;this.pitch=0.61;this.zoom=1;this.tx=16;this.tz=16;this.ty=3;
    }
    // Start inside the clearing. reset() still frames the entire island.
    start() {
      this.tx=16;this.ty=4;this.tz=16.5;this.yaw=0.41;this.pitch=0.8;this.zoom=2.58;
    }
    pan(dx,dy) {
      const u=dx/this.unit,v=dy/this.unit/this.sp;
      this.tx-=this.cy*u+this.sy*v;this.tz+=this.sy*u-this.cy*v;
      this.tx=clamp(this.tx,-5,37);this.tz=clamp(this.tz,-5,37);
    }
    rotate(dx,dy) {
      this.yaw-=dx*0.007;this.pitch=clamp(this.pitch+dy*0.006,0.17,1.48);
    }
    focus(a) { this.tx=a.x+0.5;this.tz=a.z+0.5;this.ty=a.y+0.4; }
    resize(w,h) {
      if(this.w===w&&this.h===h)return;
      this.w=this.canvas.width=w; this.h=this.canvas.height=h;
      this.img=this.ctx.createImageData(w,h);
      this.daylight=new Uint32Array(w*h);this.staticCol=new Uint32Array(w*h);
      this.staticZ=new Float32Array(w*h);this.staticIds=new Int32Array(w*h);
      this.col=new Uint32Array(this.img.data.buffer);
      this.zbuf=new Float32Array(w*h);this.ids=new Int32Array(w*h);
      this.key=null;
    }
    project(x,y,z) {
      x-=this.tx;z-=this.tz;y-=this.ty;
      if(this.plan)return [this.cx+this.unit*x,this.my+this.unit*z,0];
      const d=this.sy*x+this.cy*z;
      return [this.cx+this.unit*(this.cy*x-this.sy*z),this.my+this.unit*(d*this.sp-y*this.cp),d*this.cp+y*this.sp];
    }
    // Convex parallelogram scan converter. Sample pixel centers, use a half-open span on each edge.
    face(a,b,c,d,color,id) {
      const w=this.w,h=this.h;
      const ymin=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1],d[1])-0.5));
      const ymax=Math.min(h,Math.ceil(Math.max(a[1],b[1],c[1],d[1])-0.5));
      const u=b[0]-a[0],v=b[1]-a[1],p=d[0]-a[0],q=d[1]-a[1];
      const det=u*q-p*v;
      if(ymin>=ymax||Math.abs(det)<0.000001)return;
      const dzdx=((b[2]-a[2])*q-(d[2]-a[2])*v)/det;
      const dzdy=((d[2]-a[2])*u-(b[2]-a[2])*p)/det;
      const pts=[a,b,c,d,a];
      for(let y=ymin;y<ymax;y++) {
        const row=y+0.5;
        let x0=1e9,x1=-1e9;
        for(let i=0;i<4;i++){
          const l=pts[i],r=pts[i+1];
          if((l[1]>row)===(r[1]>row))continue;
          const x=l[0]+(row-l[1])*(r[0]-l[0])/(r[1]-l[1]);
          if(x<x0)x0=x;if(x>x1)x1=x;
        }
        x0=Math.max(0,Math.ceil(x0-0.5));x1=Math.min(w,Math.ceil(x1-0.5));
        let depth=a[2]+dzdx*(x0+0.5-a[0])+dzdy*(row-a[1]),pos=y*w+x0;
        for(let x=x0;x<x1;x++,pos++,depth+=dzdx) {
          if(depth+0.000002<this.zbuf[pos])continue;
          this.zbuf[pos]=depth;this.col[pos]=color;
          if(id!==0)this.ids[pos]=id;
        }
      }
    }
    box(x,y,z,sx,sy,sz,hex,id,k=1,emit=false,mask=7) {
      // Reject distant geometry before allocating faces at close zoom.
      const u=x+sx/2-this.tx,v=z+sz/2-this.tz;
      const px=this.cx+this.unit*(this.cy*u-this.sy*v);
      const py=this.my+this.unit*((this.sy*u+this.cy*v)*this.sp-(y+sy/2-this.ty)*this.cp);
      const radius=(sx+sz)*this.unit/2+1,vertical=radius*this.sp+sy*this.unit*this.cp/2+1;
      if(px< -radius||px>this.w+radius||py< -vertical||py>this.h+vertical)return;
      const sun=emit?1:this.sun;
      const l=this.cy>=0?z+sz:z,r=this.cy>=0?z:z+sz;
      const n=this.sy>=0?x+sx:x,f=this.sy>=0?x:x+sx;
      const a=this.project(n,y+sy,l),b=this.project(f,y+sy,l),d=this.project(n,y+sy,r);
      if(mask&4)this.face(a,b,this.project(f,y+sy,r),d,rgb(hex,k,sun),id);
      if(mask&3){
        const low=this.project(n,y,l);
        if(mask&1)this.face(a,b,this.project(f,y,l),low,rgb(hex,k*(this.cy>0?0.83:0.62),sun),id);
        if(mask&2)this.face(a,d,this.project(n,y,r),low,rgb(hex,k*(this.sy>0?0.63:0.88),sun),id);
      }
    }
    terrain(s) {
      const h=new Int8Array(W*D), shade=new Float32Array(W*D);
      for(let z=0;z<D;z++)for(let x=0;x<W;x++)h[z*W+x]=top(s,x,z);
      const read=(x,z)=>x<0||z<0||x>=W||z>=D?-1:h[z*W+x];
      for(const a of s.entities) if(a.kind==="pine"||a.kind==="maple") {
        shade[a.x+a.z*W]=.17;
      }
      for(let z=0;z<D;z++)for(let x=0;x<W;x++) {
        const j=z*W+x,hi=h[j],id=-1-j;
        const [left,up]=this.project(x+.5,hi+1,z+.5);
        if(left< -this.unit||left>this.w+this.unit||up>this.h+this.unit||up+(hi+2)*this.unit<0)continue;
        const ez=read(x,z+(this.cy>=0?1:-1)),ex=read(x+(this.sy>=0?1:-1),z);
        const north=read(x,z-1),west=read(x-1,z);
        let shadow=shade[j]+(north>hi?0.09:0)+(west>hi?0.17:0);
        if(read(x-2,z+1)>=hi+3)shadow+=0.13;
        const n=noise(s.seed+17,x,z),m=noise(s.seed+18,x,z);
        for(let y=Math.max(0,Math.min(hi,ez+1,ex+1));y<=hi;y++){
          const mat=s.voxels[index(x,y,z)],water=mat===5;
          const mask=(y===hi?4:0)|(y>ez?1:0)|(y>ex?2:0);
          let hex=palette[mat];
          if(mat===1) {
            // Low-frequency meadow patches, with cooler slopes above the plain.
            const patch=Math.sin(x*0.63+z*0.41)+Math.cos(z*0.89-x*0.23);
            hex=hi>=5?0x69a969:mix(0x65b277,0xafd36c,0.54+patch*0.20);
          }
          if(water)hex=s.voxels[index(x,y-1,z)]===5?0x1686ac:0x35c8c1;
          const k=(0.963+n*0.068+(y%2)*0.018)*(y===hi?1-shadow:0.74+0.24*y/Math.max(hi,1));
          if(mat===1&&mask&3){
            this.box(x,y,z,1,0.76,1,0xa57854,id,k,false,mask&3);
            this.box(x,y+0.76,z,1,0.24,1,hex,id,k,false,mask);
          }else this.box(x,y,z,1,1,1,hex,id,k,false,mask);
          if(y!==hi)continue;
          if(this.unit>=15) this.surfaceDetail(x,y+1,z,id,mat,n,m,k,read,s);
          if(water&&m<0.41){
            this.box(x+0.1,y+1,z+0.17+n*0.61,0.2+m,0.014,0.064,0x98edf0,id,k);
          } else if(mat===1&&m>0.77&&shade[j]<0.16) {
            this.box(x+0.24,y+1,z+0.28,0.10,0.13,0.10,0x61984e,id,k);
            this.box(x+0.39,y+1,z+0.35,0.08,0.21,0.10,0x62944d,id,k);
            if(m>0.94)this.box(x+0.37,y+1.21,z+0.32,0.14,0.12,0.14,n>0.5?0xffe8a1:0xf59275,id,k);
          }
          if(this.grid) {
            this.box(x,y+1.001,z,1,0.004,0.035,hex,id,k*0.66);
            this.box(x,y+1.001,z,0.035,0.004,1,hex,id,k*0.66);
          }
        }
      }
    }
    // The ID mask limits the penumbra to the ground, even when a tree is
    // in front of a device. Shadows have no depth or picking authority.
    shadow(a){
      const tree=a.kind==="pine"||a.kind==="maple";
      const radius=tree?1.74:a.kind==="rock"?0.62:0.72;
      const [x,y]=this.project(a.x+.5+(tree?1.05:.21),a.y,a.z+.5-(tree?0.32:0.08));
      const rx=this.unit*radius,ry=rx*this.sp;
      const x0=Math.max(0,Math.floor(x-rx)),x1=Math.min(this.w,Math.ceil(x+rx));
      const y0=Math.max(0,Math.floor(y-ry)),y1=Math.min(this.h,Math.ceil(y+ry));
      if(x0>=x1||y0>=y1)return;
      for(let j=y0;j<y1;j++){
        const q=(j+.5-y)/ry;
        for(let i=x0,pos=j*this.w+i;i<x1;i++,pos++){
          if(this.ids[pos]>=0)continue;
          const p=(i+.5-x)/rx,d=p*p+q*q;
          if(d>=1)continue;
          const value=this.col[pos];
          const k=Math.min(.36,(1-d)*(tree?0.47:0.75));
          const red=(value&255)*(1-k),green=((value>>8)&255)*(1-k*.83),blue=((value>>16)&255)*(1-k*.55);
          this.col[pos]=0xff000000|red|(green<<8)|(blue<<16);
        }
      }
    }
    // Relight the cached opaque geometry with three channel tables. A time
    // change need not rasterize the terrain, rebuild trees or recalculate depth.
    light(sun){
      if(sun===1){this.staticCol.set(this.daylight);return;}
      const red=new Uint32Array(256),green=new Uint32Array(256),blue=new Uint32Array(256);
      for(let i=0;i<256;i++){
        const c=rgb(i*0x010101,1,sun);
        red[i]=c&0xff0000ff;green[i]=c&0xff00;blue[i]=c&0xff0000;
      }
      for(let i=0;i<this.daylight.length;i++){
        const c=this.daylight[i];
        this.staticCol[i]=red[c&255]|green[(c>>8)&255]|blue[(c>>16)&255];
      }
    }
    surfaceDetail(x,y,z,id,mat,n,m,k,read,s){
      // A few sub-tile pixels break up large faces. They inherit the terrain ID.
      const spot=(u,v,w,d,c,f=1)=>{
        const a=this.project(x+u,y+0.002,z+v),b=this.project(x+u+w,y+0.002,z+v);
        const q=this.project(x+u+w,y+0.002,z+v+d),t=this.project(x+u,y+0.002,z+v+d);
        this.face(a,b,q,t,rgb(c,k*f,this.sun),id);
      };
      if(mat===5) {
        const edge=(i,j)=>read(i,j)>=y-1&&G.World.surface(s,i,j)!==5;
        if(edge(x-1,z))spot(0,0,0.08+m*.08,1,0x91e6ce);
        if(edge(x+1,z))spot(.86,0,.14,1,0x9ce9d5);
        if(edge(x,z+1))spot(0,.9,1,.1,0x82e2d5);
        if(edge(x,z-1))spot(0,0,1,.1,0x9ce9d5);
        if(n>.25)spot(n*.45,m*.88,.22+m*.27,.05,n>.64?0x60d5da:0x209eba);
        if(m>.6)spot(.42+n*.34,.08+n*.5,.19,.04,0x8ce9d8);
      }else if(mat===1){
        if(n<.77)spot(n,m*.77,.16,.11,n<.28?0xb3d76e:0x74b567);
        if(m>.31)spot(.16+m*.55,n*.92,.12,.075,m>.69?0x80bf63:0x9acc77);
        if(this.unit>29&&n>.45)spot(.23+m*.43,.04+n*.83,.12,.085,0xc5db74);
      }else if(mat===4||mat===3){
        spot(n*.71,m*.6,.14+n*.06,.10,mat===4?0xe3b576:0xb5c2c8);
        if(m>.4)spot(m*.72,.67+n*.19,.11,.065,mat===4?0xffdf96:0x657484);
      }
    }
    entity(a,id,s) {
      const x=a.x+0.5,y=a.y,z=a.z+0.5;
      const n=noise(871,a.x,a.z);
      const cube=(h,w,t,c,b=0,d=0,l=w,em=false,k=1)=>this.box(x-w/2+b,y+h,z-l/2+d,w,t,l,c,id,k,em);
      const pt=this.project(x,y,z),r=this.unit*2.5;
      if(pt[0]<-r||pt[0]>this.w+r||pt[1]<-r||pt[1]>this.h+r*3)return;
      if(a.kind==="pine"){
        const k=0.88+0.12*n;
        cube(0,0.39,2,0x855039);
        const leaves=[0x11544f,0x157660,0x309268,0x63b766];
        for(let i=0;i<4;i++) {
          const w=(2.45-i*0.56)*k;
          cube(0.88+i*0.86,w,0.88,leaves[i],0,0,w,false,k);
          if(i<3)cube(0.92+i*0.86,w+0.42,0.61,leaves[i],0,0,w*0.54,false,k);
        }
        if(this.unit>=15)for(let i=0;i<3;i++){
          const w=(2.45-i*.56)*k,base=.89+i*.86;
          for(let j=0;j<4;j++){
            const side=j%2?1:-1,corner=j<2?1:-1;
            const q=noise(i+41,a.x*8+j,a.z);
            cube(base-.18+q*.31,w*.38,.49+q*.42,leaves[i],
              side*w*.36,corner*w*.31,w*.44,false,k*(.87+.29*q));
            cube(base+.55,w*.21,.23+q*.18,leaves[i+1],side*w*.33,corner*w*.31,w*.28,false,.97);
          }
        }
        cube(4.34,0.36,0.52,0x99d37b);
      } else if(a.kind==="maple"){
        const c=n>0.48?[0xb44639,0xdb5732,0xfa883b,0xffbf57]:[0xc47123,0xe39928,0xf5b734,0xffdf76];
        cube(0,0.48,2.3,0x734831);cube(1.32,2.12,1.3,c[0]);
        cube(1.65,2.94,1.03,c[1],0,0,1.64);cube(1.73,1.6,1.14,c[2],0,0,2.81);
        cube(2.5,2.1,0.85,c[2],-0.1);cube(3.32,1.15,0.56,c[3],0.12,0);
        if(this.unit>=15)for(let i=0;i<16;i++){
          const q=noise(i+28,a.x,a.z),f=2*Math.PI*i/16;
          const u=Math.cos(f),v=Math.sin(f);
          cube(1.3+.6*q,.58+q*.32,.66+.5*q,c[i%3],u*1.12,v*1.12,.7,false,.87+.2*q);
          cube(2.16+.5*q,.72,.68,c[1+i%3],u*.84,v*.84,.7,false,.84+.24*q);
          cube(3+.51*q,.42,.28,c[2+i%2],u*.6,v*.6,.4,false,.98+.06*q);
        }
      } else if(a.kind==="rock"){
        cube(0,0.92,0.54,0x818e93);cube(0.45,0.6,0.34,0x9ea8a7,-0.09,0,0.68);
        cube(0,0.35,0.36,0x6b7984,0.33,0.31);
      } else if(a.kind==="crystal"){
        cube(0,0.92,0.27,0x596479);cube(0.21,0.39,1.47,0x8f96fc,-0.12,0.02);
        cube(1.61,0.24,0.32,0xc6d7ff,-0.12,0.02);
        cube(1.88,.13,.13,0xf5eeff,-.13,0);
        cube(0.23,0.27,0.87,0x89d0ff,0.24,0.12);cube(0.2,0.31,0.64,0xd2abfc,-0.22,0.32);
      } else if(a.kind==="lamp"){
        cube(0,0.96,0.26,0x334451);cube(0.26,0.72,0.23,0xe99d39);
        cube(0.45,0.28,1.3,0x364654);cube(1.55,0.44,0.28,0xeb9d43);
        cube(1.78,0.94,0.15,0x293949);cube(1.93,0.76,0.77,a.light?0xffef96:0x788698,0,0,0.76,a.light,1.12);
        cube(2.7,1,0.15,0x384554);cube(2.85,0.48,0.12,0xe0a347);
        cube(2.84,.84,.06,0xffc662);cube(2.95,.2,.09,0xffde91);
        cube(1.95,.54,.65,a.light?0xfff7c2:0x516574,0,0,.8,a.light);
        for(const p of [-.38,.38])for(const q of [-.38,.38])cube(1.91,.055,.8,0x5b4e40,p,q);
        cube(.71,.34,.1,0xd59f4d);cube(1.4,.34,.09,0xd59f4d);
      } else if(a.kind==="card"){
        const color=a.program?0x50f3df:0x8297b1;
        cube(0,0.97,0.21,0x323d56);
        cube(0.21,0.81,0.16,0x455b70,0,0,0.81);
        cube(0.37,0.9,0.48,0xcbdbe5,0,0,0.39);
        cube(0.43,0.72,0.32,0x20334b,0,0.2,0.04);
        for(let i=-1;i<=1;i++)cube(0.48,0.12,0.22,color,i*0.2,0.23,0.04,!!a.program);
        cube(0.85,0.87,0.11,color,0,0,0.39,!!a.program);
      } else if(a.kind==="cell"){
        cube(0,0.91,0.81,0x374453);cube(0.81,0.94,0.12,0xc4d1d3);
        cube(0.94,0.49,0.06,a.energy?0x97f99e:0xfe8b73,0,0,0.47,true);
        for(let i=0;i<4;i++)cube(0.13+0.16*i,0.58,0.10,i<a.energy*4/a.capacity?0x8ff9ad:0x172736,0,0.46,0.03,true);
      } else if(a.kind==="rover"){
        for(const t of [-1,1]){cube(0,0.31,0.43,0x263951,0.245*t,0,0.55);cube(0.5,0.17,0.49,0xd4dfde,0.43*t,0,0.42);}
        cube(0.35,0.65,0.64,0xefae4f,0,0,0.54);cube(0.98,0.88,0.73,0xf9f8e1,0,0,0.78);
        cube(1.12,0.77,0.42,0x233b50,0,0.39,0.08);
        for(const t of [-1,1])cube(1.24,0.10,0.15,a.energy?0x86edff:0x546074,t*0.17,0.44,0.06,true);
        cube(1.62,.45,.11,0xf7b348,.05,-.04,.79);
        cube(.42,.4,.28,0x28485a,0,.29,.08);
        cube(.48,.22,.12,a.energy?0x88efe7:0x68787b,0,.35,.07,true);
        cube(1.71,0.08,0.21,0x444f58,-0.23);cube(1.9,0.15,0.1,0xf57342,-0.23);
      }
    }
    pick(x,y) {
      if(x<0||x>=this.w||y<0||y>=this.h)return null;
      if(this.plan){
        const u=Math.floor(this.tx+(x-this.cx)/this.unit),v=Math.floor(this.tz+(y-this.my)/this.unit);
        if(!G.World.inside(u,v))return null;
        return G.World.at(this.state,u,v)?.id??{x:u,z:v};
      }
      const id=this.ids[Math.floor(y)*this.w+Math.floor(x)];
      if(id>0)return this.state.entities[id-1]?.id??null;
      if(id<0)return {x:(-id-1)%W,z:Math.floor((-id-1)/W)};
      return null;
    }
    draw(s,selected,hover=null) {
      this.state=s;
      const w=this.w,h=this.h,ctx=this.ctx;
      if(this.plan){
        this.sy=this.cp=0;this.cy=this.sp=1;this.cx=w/2;this.my=h/2;
        this.unit=Math.min(w,h)*this.zoom/36;
        return G.Atlas.draw(this,s,selected,hover);
      }
      this.cy=Math.cos(this.yaw);this.sy=Math.sin(this.yaw);this.sp=Math.sin(this.pitch);this.cp=Math.cos(this.pitch);
      // Fit the full relief, including the tallest canopy, to the home view at any yaw.
      const reach=16*(Math.abs(this.sy)+Math.abs(this.cy))*this.sp;
      const near=reach+3*this.cp;
      let high=reach;
      if(this.fitSeed!==s.seed||this.fitRev!==s.revision||this.key===null){
        this.profile=[];
        for(let z=0;z<D;z++)for(let x=0;x<W;x++)this.profile.push([x+0.5,z+0.5,top(s,x,z)+1,0.5]);
        for(const a of s.entities)if(!a.proc)this.profile.push([a.x+0.5,a.z+0.5,a.y+G.World.HEIGHT[a.kind],1.5]);
        this.fitSeed=s.seed;this.fitRev=s.revision;
      }
      for(const [x,z,y,margin] of this.profile)
        high=Math.max(high,(y-3)*this.cp-((x-16)*this.sy+(z-16)*this.cy)*this.sp+margin*reach/16);
      this.unit=Math.min(w/49,h/(high+near+4))*this.zoom;
      this.cx=w*0.5;this.my=h*0.5+(high-near)*this.unit*0.5/this.zoom*clamp(2-this.zoom,0,1);
      const phase=Math.floor((s.tick%DAY)/6)*6;
      const sun=0.59+0.41*Math.cos(phase*Math.PI*2/DAY);
      const key=[s.seed,s.revision,this.yaw,this.pitch,this.zoom,this.tx,this.ty,this.tz,this.grid].join("/");
      const dynamic=a=>!!a.proc||a.kind==="cell"||a.kind==="card";
      const rebuild=key!==this.key;
      if(rebuild){
        this.key=key;this.sun=1;
        this.background(s);
        this.zbuf.fill(-1e6);this.ids.fill(0);
        this.terrain(s);
        for(const a of s.entities)if(!dynamic(a))this.shadow(a);
        s.entities.forEach((a,i)=>{if(!dynamic(a))this.entity(a,i+1,s);});
        this.daylight.set(this.col);this.staticZ.set(this.zbuf);this.staticIds.set(this.ids);
      }else{
        this.zbuf.set(this.staticZ);this.ids.set(this.staticIds);
      }
      if(rebuild||sun!==this.sun)this.light(sun);
      this.sun=sun;this.col.set(this.staticCol);
      for(const a of s.entities)if(dynamic(a))this.shadow(a);
      s.entities.forEach((a,i)=>{if(dynamic(a))this.entity(a,i+1,s);});
      ctx.putImageData(this.img,0,0);
      for(const a of s.entities)if(a.kind==="lamp"&&a.light) {
        const [x,y]=this.project(a.x+0.5,a.y+2.32,a.z+0.5);
        if(this.pick(x,y)!==a.id)continue;
        const r=this.unit*2.2;
        const g=ctx.createRadialGradient(x,y,0,x,y,r);
        g.addColorStop(0,"rgba(255,247,153,0.78)");g.addColorStop(0.38,"rgba(255,195,42,0.32)");g.addColorStop(1,"rgba(255,157,30,0)");
        ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);
      }
      const mark=(target,active)=>{
        if(!target)return;
        const a=typeof target==="string"?G.World.get(s,target):target;
        if(!a)return;
        const base=top(s,a.x,a.z)+1.03;
        const [x,y]=this.project(a.x+0.5,base,a.z+0.5);
        ctx.save();ctx.lineJoin="round";ctx.strokeStyle=active?"#fff4b3":"#ffffff";ctx.lineWidth=active?2.8:1.6;
        ctx.shadowColor="#081a1c";ctx.shadowBlur=3;
        ctx.beginPath();
        for(const [dx,dz] of [[0,0],[1,0],[1,1],[0,1],[0,0]]){
          const pt=this.project(a.x+dx,base,a.z+dz);
          ctx.lineTo(pt[0],pt[1]);
        }
        ctx.stroke();
        if(active&&a.trail?.length){
          ctx.setLineDash([3,4]);ctx.beginPath();
          for(const [u,v,w] of a.trail){const t=this.project(u+0.5,v+0.12,w+0.5);ctx.lineTo(t[0],t[1]);}
          ctx.lineTo(x,y);ctx.stroke();ctx.setLineDash([]);
        }
        if(active&&a.id) {
          const q=this.project(a.x+0.5,base+G.World.HEIGHT[a.kind],a.z+0.5);
          const bx=q[0],by=q[1]-8;
          ctx.beginPath();ctx.moveTo(bx-6,by-7);ctx.lineTo(bx,by);ctx.lineTo(bx+6,by-7);
          ctx.stroke();
        }
        ctx.restore();
      };
      mark(hover,false);mark(selected,true);
    }
    background(s) {
      const w=this.w,h=this.h;
      if(this.zoom>1.4){
        this.col.fill(this.sun>0.5?0xff32281b:0xff241911);
        return;
      }
      const sky=this.ctx.createRadialGradient(w*0.52,h*0.36,0,w*0.52,h*0.42,Math.max(w,h)*0.76);
      sky.addColorStop(0,this.sun>0.5?"#31495a":"#202f55");
      sky.addColorStop(0.64,this.sun>0.5?"#182735":"#131e32");
      sky.addColorStop(1,"#0d151f");
      const c=this.ctx;c.fillStyle=sky;c.fillRect(0,0,w,h);
      c.fillStyle="rgba(184,221,244,0.145)";
      for(let i=12;i<w;i+=24)for(let j=12;j<h;j+=24)c.fillRect(i,j,1,1);
      c.save();c.translate(this.cx,this.my+this.unit*4);c.scale(this.unit*20,this.unit*(13*this.sp+3));
      const shade=c.createRadialGradient(0,0,0,0,0,1);
      shade.addColorStop(0,"#020809d9");shade.addColorStop(0.73,"#060c12c9");shade.addColorStop(1,"#07101600");
      c.fillStyle=shade;c.fillRect(-1,-1,2,2);c.restore();
      this.col.set(new Uint32Array(c.getImageData(0,0,w,h).data.buffer));
    }
  }
  G.Renderer=Renderer;
})(globalThis.Logos);
