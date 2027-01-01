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
