"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
require("../vm.js");
require("../world.js");
require("../session.js");
require("../renderer.js");
const {Session,Renderer,World:W,Replay:R}=globalThis.Logos;

// Minimal canvas host for checking projection, culling, depth and ID buffer independently of fonts/GPU.
function viewport(){
  const ctx={
    createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    getImageData:(x,y,w,h)=>ctx.createImageData(w,h),
    createRadialGradient:()=>({addColorStop(){}})
  };
  const fallback=new Proxy(ctx,{get:(o,k)=>o[k]??(()=>{})});
  const view=new Renderer({getContext:()=>fallback});
  view.resize(640,480);return view;
}
test("default framing, daylight and rotated camera preserve depth picking",()=>{
  const s=new Session();s.step(4);
  const a=W.get(s.cursor,"lamp-001"),v=viewport(),fp=R.fingerprint(s.cursor);
  for(const yaw of [0.57,0,Math.PI/2,Math.PI,Math.PI*1.5,5.4]){
    v.yaw=yaw;v.draw(s.cursor,a.id);
    const [x,y]=v.project(a.x+0.5,a.y+2.35,a.z+0.5);
    assert.equal(v.pick(x,y),a.id);
    assert.equal(v.pick(-1,-1),null);
    assert.ok(v.ids.some(i=>i<0));
    assert.ok(v.ids.slice(0,640).every(i=>!i));
  }
  assert.equal(fp,R.fingerprint(s.cursor));
});
test("moving and removing an entity invalidates pick data and reveals the voxel beneath",()=>{
  const s=new Session(),v=viewport();v.pitch=1.47;
  const id=s.edit({op:"add",kind:"rock",x:15,z:16});
  v.draw(s.cursor,null);
  const [x,y]=v.project(15.5,4.3,16.5);assert.equal(v.pick(x,y),id);
  s.edit({op:"move",id,x:15,z:17});v.draw(s.cursor,null);
  assert.deepEqual(v.pick(x,y),{x:15,z:16});
  const [u,t]=v.project(15.5,4.3,17.5);assert.equal(v.pick(u,t),id);
  s.edit({op:"remove",id});v.draw(s.cursor,null);
  assert.deepEqual(v.pick(u,t),{x:15,z:17});
});

test("a card is selectable and changes appearance without a camera or terrain cache invalidation",()=>{
  const s=new Session(),v=viewport();
  s.handle({type:"load",file:require("../examples/transfer.json")});
  s.handle({type:"seek",tick:0});
  const card=W.get(s.cursor,"card-057");
  v.focus(card);v.yaw=0.19;v.pitch=0.83;v.zoom=3.7;
  v.draw(s.cursor,null);
  const [x,y]=v.project(card.x+0.5,card.y+0.88,card.z+0.5);
  assert.equal(v.pick(x,y),card.id);
  const key=v.key;
  const pixels=()=>v.col.filter((_,i)=>v.ids[i]===s.cursor.entities.findIndex(e=>e.id===card.id)+1);
  const before=pixels();
  assert.ok(before.length>30);
  s.step();v.draw(s.cursor,null);
  assert.equal(v.key,key);
  assert.equal(v.pick(x,y),card.id);
  assert.notDeepEqual(before,pixels());
});

test("rotate and pan preserve color, depth and picking across day and night",()=>{
  const ss=new Session(),v=viewport();
  v.start();
  for(const advance of [4,96,35,65]){
    ss.step(advance);
    const actor="lamp-001",a=W.get(ss.cursor,actor);
    v.draw(ss.cursor,actor);
    v.rotate(58,8);v.pan(7,-4);
    v.draw(ss.cursor,actor);
    const fresh=viewport();
    for(const key of ["yaw","pitch","tx","ty","tz","zoom"])fresh[key]=v[key];
    fresh.draw(ss.cursor,actor);
    assert.ok(v.col.every((value,i)=>value===fresh.col[i]),"color mismatch at "+ss.cursor.tick);
    assert.ok(v.zbuf.every((value,i)=>value===fresh.zbuf[i]),"depth mismatch at "+ss.cursor.tick);
    assert.ok(v.ids.every((value,i)=>value===fresh.ids[i]),"pick mismatch at "+ss.cursor.tick);
    const [x,y]=v.project(a.x+.5,a.y+2.35,a.z+.5);
    assert.equal(v.pick(x,y),actor);
  }
});
