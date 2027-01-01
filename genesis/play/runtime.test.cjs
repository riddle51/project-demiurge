"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const d = require("../creature-dispatcher.cjs");
const {open} = require("./runtime.cjs");

function fixture(t,mode="cross") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"genesis-play-"));
  const file = path.join(dir,"test.db");
  let host = open(file,mode);
  t.after(()=>{host.close();fs.rmSync(dir,{recursive:true,force:true});});
  let s = host.command({id:"A",op:"view"});
  return {
    get db(){return host.db;},
    get s(){return s;},
    do(op,id=s.id){s=host.command({...s,id,op});return s;},
    reopen(expectSame=true){
      assert.throws(()=>open(file,mode),/locked/);
      host.close();
      host=open(file,mode);
      const snapshot=host.command({id:s.id,op:"view"});
      if(expectSame) assert.deepEqual(snapshot,s);
      s=snapshot;
    },
    replay(){
      const {runtime} = d.inspectStore(host.db);
      assert.deepEqual(d.replayControl(host.db).state,runtime.state);
    }
  };
}

test("manual wait, busy takeover and release keep peers running without synthetic model turns",t=>{
  const g=fixture(t);
  g.do("step");
  assert.equal(g.do("takeover").controls[0].waiting,"vm_active");
  assert.throws(()=>g.do("north"));
  g.reopen();
  g.do("step");
  const ready=d.inspectControl(g.db,"A");
  g.do("step");
  assert.throws(()=>g.do("return self.wait()"));
  assert.deepEqual([...d.inspectStore(g.db).runtime.actions.values()],[1,2,2]);
  g.do("north");
  assert.equal(g.s.view.self.z,0);
  assert.equal(g.s.global.settlements.findLast(r=>r.actor==="A").source,"human");
  assert.throws(()=>d.submitHumanRun(g.db,ready,{source:"return self.wait()"}),/stale/);
  g.do("release");
  g.do("step");
  g.do("step");
  assert.equal(g.s.global.settlements.findLast(r=>r.actor==="A").source,"mock_model");
  const calls=d.listMockAcceptances(g.db).filter(r=>r.binding.actorId==="A");
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].request.messages.map(m=>m.role),["user","assistant","tool","user"]);
  g.replay();
});

test("compiler and craft survive reopen and allow a real reap and eat",t=>{
  const g=fixture(t);
  for(const op of ["takeover","take0","step","take0","step","bind"])g.do(op);
  assert.equal(g.s.controls[0].waiting,"compiler_staged");
  g.reopen();
  assert.equal(g.do("step").controls[0].waiting,"craft");
  g.reopen();
  g.do("step");
  g.do("step");
  assert.equal(g.s.view.self.items[0].kind,"harvest_hook");
  assert.ok(g.s.view.self.hungry);
  assert.equal("S" in g.s.view.self,false);
  g.do("reap0");
  g.do("step");
  g.do("eat1");
  assert.equal(g.s.view.self.last.ok,true);
  assert.equal(g.s.view.self.hungry,undefined);
  g.replay();
});

test("slots-v3 corpse, displacement and full bag rejection through human LOGOS",t=>{
  const g=fixture(t,"crowd");
  g.do("takeover");
  g.do("step");
  assert.equal(g.s.global.events.filter(e=>e.kind==="displaced").length,2);
  assert.equal(g.s.controls[1].waiting,"dead");
  for(let count=0;count<4;count++){
    const i=g.s.view.nearby.findIndex(n=>n.contained);
    assert.ok(i>=0);
    g.do("take"+i);
    g.do("step");
  }
  g.reopen();
  assert.equal(g.s.view.self.bagUsed,4);
  assert.equal(g.s.view.self.items.find(i=>i.kind==="fiber").qty,3);
  g.do("take"+g.s.view.nearby.findIndex(n=>n.qty===2));
  assert.equal(g.s.view.self.last.reason,"capacity");
  g.replay();
});

test("a sent but undelivered reply stays quarantined while both peers progress",t=>{
  const g=fixture(t);
  d.dispatchNativeWake(g.db,"A",(_,key)=>({
    finish_reason:"tool_calls",message:{role:"assistant",tool_calls:[
      {id:key.jobId,type:"function",function:{name:"run",arguments:JSON.stringify({code:"return self.wait()"})}}
    ]}
  }));
  assert.equal(g.do("takeover").controls[0].waiting,"wake_sent");
  g.reopen(false);
  assert.equal(g.s.controls[0].waiting,"wake_unknown");
  for(let i=0;i<3;i++)g.do("step");
  assert.deepEqual([...d.inspectStore(g.db).runtime.actions.values()],[0,2,2]);
  assert.equal(g.do("release").controls[0].waiting,"wake_unknown");
  g.do("step");
  assert.equal(d.listMockAcceptances(g.db).filter(r=>r.binding.actorId==="A").length,1);
  g.replay();
});

for(const mode of ["inventory","archive"])
test(mode+" uses local programs, settles whole stacks, recovers and replays",t=>{
  const g=fixture(t,mode);
  assert.deepEqual(g.s.actions,[]);
  g.do("takeover");
  const stale=d.inspectControl(g.db,"A");
  assert.equal(g.s.actions.filter(k=>k.startsWith("place/")).length,20);
  for(const op of ["place/0/1,1","place/0/0,2","place/0/0,3","place/4/0,0","place/held-0/0,0"])
    assert.throws(()=>g.do(op),/Unavailable/);
  g.do("place/0/0,-1");
  assert.equal(g.s.view.self.last.reason,"full");
  assert.equal(g.s.view.self.bagUsed,4);
  g.do("step");
  assert.throws(()=>d.submitHumanRun(g.db,stale,{source:"return self.wait()"}),/stale/);
  const ref=g.s.view.self.items[0].ref;
  g.do("place/0/-1,0");
  assert.equal(g.s.global.settlements.findLast(r=>r.actor==="A").source,"human");
  const event=g.s.global.events.find(e=>e.kind==="placed");
  assert.deepEqual([event.x,event.z,event.qty],[3,2,3]);
  assert.deepEqual(g.s.global.items.find(i=>i.id===event.item).loc,{kind:"ground",x:3,z:2});
  g.reopen();
  g.do("step");
  g.do("take"+g.s.view.nearby.findIndex(n=>n.ref===ref));
  assert.equal(g.s.view.self.items.find(i=>i.ref===ref).qty,3);
  g.do("release");
  g.do("step");
  g.do("step");
  assert.equal(g.s.global.settlements.findLast(r=>r.actor==="A").source,"mock_model");
  if(mode==="inventory") return g.replay();
  assert.equal(g.s.tick,7);
  const full=d.replayControl(g.db);
  assert.equal(full.state.events.length,13);
  assert.deepEqual(g.s.global.events,full.state.events.slice(-10));
  assert.equal(d.inspectStore(g.db).runtime.state.events.length,0);
  assert.equal(full.fingerprint,d.replayControl(g.db,{mode:"streaming"}).fingerprint);
  d.verifyWorldArchive(g.db);
  g.reopen();
});

test("old scenarios expose no placement commands",t=>{
  for(const mode of ["cross","crowd"]){
    const g=fixture(t,mode);
    g.do("takeover",mode==="crowd"?"B":"A");
    assert.ok(!g.s.actions.some(k=>k.startsWith("place/")));
    assert.throws(()=>g.do("place/0/0,0"),/Unavailable/);
    g.reopen();
  }
});

test("manual v2 keeps inline events and archive slots reject mismatched formats",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"genesis-slots-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"ledger.db");
  d.initStore(file,require("./session.cjs").scenario("placement"),{manualControl:true,historyStorage:"ledger"});
  assert.throws(()=>open(file,"archive"),/format mismatch/);
  const host=open(file,"inventory");
  try {
    const first=host.command({id:"A",op:"view"});
    const next=host.command({...first,op:"step"});
    assert.deepEqual(next.global.events,d.replayControl(host.db).state.events.slice(-10));
  } finally {host.close();}
  const archive=path.join(dir,"archive.db");
  open(archive,"archive").close();
  assert.throws(()=>open(archive,"inventory"),/format mismatch/);
});

test("partitioned crowd exposes death and rejects damaged event history",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"genesis-death-"));
  const file=path.join(dir,"crowd.db");
  d.initStore(file,require("./session.cjs").scenario("crowd"),
    {manualControl:true,historyStorage:"ledger",worldStorage:"partitioned"});
  const db=d.openStore(file);
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  d.tick(db);
  const read=()=>d.inspectResearchView(db,"B",["A","B","C"]);
  const snap=read();
  assert.equal(snap.status.waiting,"dead");
  assert.equal(snap.view,null);
  assert.deepEqual(snap.events,d.replayControl(db).state.events.slice(-10));
  assert.equal(snap.events.filter(e=>e.kind==="displaced").length,2);
  db.exec("UPDATE world_events SET entry='{}' WHERE seq=1");
  assert.throws(read,/world_events/);
});
