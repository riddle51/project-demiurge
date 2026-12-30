"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
for(const name of ["vm","world","session","renderer","observation"])require("../"+name+".js");
const {World:W,VM,Session,Replay:R,Observation:O,Renderer}=globalThis.Logos;
const [lamp,cell,rover]=["lamp-001","cell-002","rover-003"];

test("observer | local panels expose exactly next-slice input and writable port names",()=>{
  const ss=new Session();ss.step(4);
  const v=ss.view(),s=v.state,fp=R.fingerprint(s);
  for(const a of s.entities){
    if(!a.proc){assert.equal(O.local(s,a),null);continue;}
    const {read,write}=O.local(s,a),fields=VM.fields(a.kind);
    assert.deepEqual(Object.keys(read).sort(),fields.read.sort());
    assert.deepEqual(read,W.inputs(s,a));
    assert.deepEqual(write,fields.write);
    assert.doesNotMatch(JSON.stringify(read),/world|lamp-|cell-|rover-|card-|source|author/);
    assert.equal(read["card.blank"],false);
    assert.equal(read["card.ready"],false);
  }
  const light=W.get(s,lamp);
  assert.equal(O.local(s,light).read["self.x"],undefined);
  assert.equal(O.variables(s,light)["self.x"],light.x);
  assert.equal(O.variables(s,light)["world.spent"],s.spent);
  assert.equal(R.fingerprint(s),fp);
  assert.equal(ss.save().state,fp);
});
test("observer | ambiguous card and blocked direction stay distinct from world identity",()=>{
  const ss=new Session(),s=ss.cursor,a=W.get(s,rover);
  const read=()=>O.local(s,a).read;
  assert.equal(read()["sense.east"],true);
  const first=ss.edit({op:"add",kind:"card",x:15,z:19});
  assert.equal(read()["sense.east"],false);
  assert.equal(read()["card.blank"],true);
  ss.edit({op:"add",kind:"card",x:13,z:19});
  assert.equal(read()["card.blank"],false);assert.equal(read()["card.ready"],false);
  assert.equal(read()["sense.west"],false);
  assert.ok(W.get(s,first));assert.equal(W.adjacentCard(s,a),null);
  assert.ok(!O.connections(s).some(link=>link.actor===a));
});
test("observer | supply and unique-slot overlays show connections, not energy or activity",()=>{
  const ss=new Session(),s=ss.cursor;
  const links=()=>O.connections(s).map(({actor,peer,kind})=>[actor.id,kind,peer.id]);
  const newer=ss.edit({op:"add",kind:"cell",x:16,z:16});
  ss.edit({op:"power",id:cell,energy:0,capacity:100});
  assert.deepEqual(links(),[[lamp,"cell",cell]]);
  ss.edit({op:"remove",id:cell});
  assert.deepEqual(links(),[[lamp,"cell",newer]]);
  ss.edit({op:"move",id:newer,x:16,z:17});
  assert.deepEqual(links(),[]);
  const card=ss.edit({op:"add",kind:"card",x:15,z:19});
  const second=ss.edit({op:"add",kind:"rover",x:16,z:19});
  const fp=R.fingerprint(s);
  assert.deepEqual(links(),[[rover,"card",card],[second,"card",card]]);
  assert.equal(W.get(s,card).program,null);
  assert.equal(R.fingerprint(s),fp);
  ss.edit({op:"add",kind:"card",x:13,z:19});
  assert.deepEqual(links(),[[second,"card",card]]);
});
test("observer | world readout counts one shared battery once and keeps actor flags",()=>{
  const ss=new Session(),s=ss.cursor;
  ss.edit({op:"add",kind:"lamp",x:19,z:16});
  ss.step();
  const fp=R.fingerprint(s);
  const view=O.overview(s);
  assert.equal(view.total,98+318);
  assert.equal(view.capacity,420);
  assert.equal(view.lights,2);
  assert.equal(view.processes.yield,3);
  assert.deepEqual(view.issues,[]);
  assert.equal(R.fingerprint(s),fp);
  ss.edit({op:"remove",id:cell});
  assert.equal(O.overview(s).issues.length,2);
});
test("observer | source comparison shows only the unequal span, including insertion or removal",()=>{
  assert.deepEqual(O.sourceSpan("x\nx\ny","x\nx\nx\ny"),{start:2,before:[],after:["x"]});
  assert.deepEqual(O.sourceSpan("a\nb\nc","a\nc"),{start:1,before:["b"],after:[]});
  assert.deepEqual(O.sourceSpan(undefined,"yield;"),{start:0,before:[],after:["yield;"]});
  assert.deepEqual(O.sourceSpan("a\nb\nc","a\nd\nc"),{start:1,before:["b"],after:["d"]});
});
test("observer | card links are explicit and distinct from same-tick or prior actions",()=>{
  const ss=new Session();
  ss.handle({type:"load",file:require("../examples/transfer.json")});
  ss.handle({type:"seek",tick:2});
  const {events}=ss.cursor;
  const filtered=O.filterEvents(events,{group:"card",id:"card-057",query:"CARD-"});
  assert.deepEqual(filtered.map(e=>[e.tick,e.kind]),[[2,"load"],[1,"save"]]);
  const relation=O.related(events,filtered[0]);
  assert.deepEqual(relation.transfers,[filtered[1]]);
  assert.equal(relation.preceding.id,"rover-058");
  assert.ok(relation.sameTick.some(e=>e.kind==="move"));
  assert.equal(O.related(events.slice(events.indexOf(filtered[0])),filtered[0]).transfers.length,0);
  assert.equal(O.filterEvents(events,{group:"move",query:"T2"}).length,1);
  assert.equal(ss.save().state,"afbf11cc");
});
test("observer | pinned data compares like IDs without advancing or contaminating branches",()=>{
  const ss=new Session();ss.step(4);
  const parent=ss.save();
  function snap(){const view=ss.view();return O.snapshot(view,W.get(view.state,lamp));}
  const pin=snap();ss.fork();
  ss.edit({op:"power",id:cell,energy:1,capacity:100});
  ss.edit({op:"program",id:lamp,source:W.ALT.lamp});
  ss.step();
  const changed=snap(),diff=O.compare(pin,changed);
  assert.ok(diff.find(row=>row[0]==="源码"));
  assert.ok(diff.find(row=>row[0]==="局部 i"));
  assert.deepEqual(diff.find(row=>row[0]==="能量"),["能量","96 / 100","0 / 100"]);
  assert.equal(pin.branch,1);assert.equal(changed.branch,2);
  assert.deepEqual(O.compare(pin,O.snapshot(ss.view(),W.get(ss.cursor,rover))),[]);
  ss.handle({type:"switch",id:1});
  assert.deepEqual(O.compare(pin,snap()),[]);assert.deepEqual(ss.save(),parent);
});
test("observer | conditions are typed read-only evaluations bound to the chosen actor",()=>{
  const ss=new Session();ss.step(5);
  const fp=ss.save();
  assert.equal(O.testCondition(ss.cursor,lamp,"cell.energy === 95"),true);
  assert.equal(O.testCondition(ss.cursor,rover,"self.energy === 95"),false);
  assert.throws(()=>O.testCondition(ss.cursor,lamp,"cell.energy"),/布尔/);
  assert.throws(()=>O.testCondition(ss.cursor,lamp,"self.light = false"),/只接受/);
  assert.throws(()=>O.testCondition(ss.cursor,"absent","true"),/跟踪对象/);
  assert.deepEqual(ss.save(),fp);
});
test("observer | event stops match only new records, including the card's explicit identity",()=>{
  const ss=new Session();
  ss.handle({type:"load",file:require("../examples/transfer.json")});
  ss.handle({type:"seek",tick:0});
  const begin=ss.cursor.serial;
  ss.step();
  const write=O.matchEvent(ss.cursor,{kind:"save",id:"card-057"},begin);
  assert.equal(write.id,rover);
  assert.equal(O.cue(ss.cursor,rover),write);
  assert.equal(O.matchEvent(ss.cursor,{kind:"save",id:"rover-058"},begin),null);
  assert.equal(O.matchEvent(ss.cursor,{kind:"save"},ss.cursor.serial),null);
  const before=ss.cursor.serial;
  ss.step();
  assert.equal(O.matchEvent(ss.cursor,{kind:"load",id:"rover-058"},before).card,"card-057");
  assert.equal(O.cue(ss.cursor,rover),undefined);
  assert.equal(O.matchEvent(ss.cursor,{kind:"save"},before),null);
  const fast=new Session();
  fast.step(85);
  assert.deepEqual(O.filterEvents(fast.cursor.events,{query:"T0002"}).map(e=>e.tick),[2]);
});
test("observer | overfull event windows stop the watch instead of silently skipping a match",()=>{
  const ss=new Session(),s=ss.cursor;
  for(let z=0;z<W.D&&s.entities.length<155;z++)for(let x=0;x<W.W&&s.entities.length<155;x++){
    if(!W.at(s,x,z)&&W.surface(s,x,z)!==5)ss.edit({op:"add",kind:"rover",x,z});
  }
  const before=s.serial;
  ss.step();
  assert.ok(s.serial-before>90);
  assert.throws(()=>O.matchEvent(s,{kind:"load"},before),/超出最近事件窗口/);
  assert.ok(O.matchEvent(s,{kind:"attention"},before));
});
test("atlas | inverse mapping picks every column, independent of canopy, height and zoom",()=>{
  const ss=new Session();ss.step(4);
  const s=ss.cursor,r=new Renderer({getContext:()=>({})});
  r.plan=true;r.state=s;r.w=r.h=1200;
  Object.assign(r,{cx:600,my:600,cy:1,sy:0,cp:0,sp:1});
  const fp=R.fingerprint(s);
  for(const unit of [12,21.57,35]){
    r.unit=unit;
    for(let z=0;z<W.D;z++)for(let x=0;x<W.W;x++){
      const [u,v]=r.project(x+.5,16,z+.5);
      assert.deepEqual(r.pick(u,v),W.at(s,x,z)?.id??{x,z});
      assert.deepEqual(r.project(x+.5,0,z+.5),[u,v,0]);
    }
    assert.equal(r.pick(0,0),null);
  }
  assert.equal(R.fingerprint(s),fp);
});
test("renderer | relighting reuses geometry and remains identical to an uncached redraw",()=>{
  const ctx=new Proxy({createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    createRadialGradient:()=>({addColorStop(){}})},{get:(o,key)=>o[key]??(()=>{})});
  const make=()=>{const r=new Renderer({getContext:()=>ctx});r.start();r.resize(420,300);return r;};
  const ss=new Session(),r=make();ss.step(4);r.draw(ss.cursor,lamp);
  const before=r.key,day=r.col.slice();
  ss.step(116);const fp=R.fingerprint(ss.cursor);r.draw(ss.cursor,lamp);
  const fresh=make();fresh.draw(ss.cursor,lamp);
  assert.equal(r.key,before);assert.notDeepEqual(r.col,day);
  assert.deepEqual(r.col,fresh.col);assert.deepEqual(r.ids,fresh.ids);
  assert.equal(R.fingerprint(ss.cursor),fp);
});

test("observer | captions separate device movement, researcher relocation and quiet ticks",()=>{
  const ss=new Session();
  const read=()=>O.report(ss.cursor,rover);
  assert.equal(read().scope,"全局观察");
  assert.equal(read().event.kind,"origin");
  ss.step(4);
  assert.equal(read().event.kind,"move");
  assert.equal(read().scope,"装置结算");
  const distance=W.get(ss.cursor,rover).travel;
  ss.edit({op:"move",id:rover,x:18,z:18});
  const before=ss.save();
  const {scope,event,others}=read();
  assert.equal(scope,"研究者干预");
  assert.equal(event.op,"move");
  assert.equal(event.kind,"edit");
  assert.equal(O.cue(ss.cursor,rover),event);
  assert.equal(others,1);
  assert.equal(W.get(ss.cursor,rover).travel,distance);
  assert.equal(O.names.rover,"移动装置");
  assert.equal(W.NAMES.rover,"漫游体");
  assert.deepEqual(ss.save(),before);
  ss.step(164);
  const quiet=O.report(ss.cursor,rover,event);
  assert.equal(quiet.event,undefined);
  assert.equal(quiet.scope,"全局观察");
  assert.equal(quiet.others,0);
});
test("observer | only pair committed light and energy events on an unedited shared supply",()=>{
  const ss=new Session();
  ss.step(100);
  const {scope,event,light,others}=O.report(ss.cursor,lamp);
  assert.equal(scope,"装置结算");
  assert.equal(event.kind,"empty");
  assert.equal(event.id,cell);
  assert.equal(light.id,lamp);
  assert.equal(light.kind,"light");
  assert.equal(light.tick,event.tick);
  assert.equal(others,1);
  assert.equal(O.report(ss.cursor,lamp,light).event,light);
  ss.edit({op:"move",id:cell,x:18,z:17});
  assert.equal(O.report(ss.cursor,lamp,event).light,undefined);
  assert.equal(O.report(ss.cursor,lamp).scope,"研究者干预");
  ss.handle({type:"seek",tick:99});
  assert.equal(O.report(ss.cursor,lamp,event).event.tick,99);
});
test("observer | a blocked event wins over routine events without inventing a blocker",()=>{
  const ss=new Session();
  ss.edit({op:"add",kind:"rock",x:15,z:19});
  ss.step();
  const {event,others}=O.report(ss.cursor,lamp);
  assert.equal(event.kind,"blocked");
  assert.equal(event.id,rover);
  assert.equal(event.message,"移动被阻止");
  assert.equal(others,1);
  assert.equal(O.report(ss.cursor,rover).light,undefined);
});
