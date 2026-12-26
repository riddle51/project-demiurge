"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {worldService}=require("../server.cjs");
const {bundle}=require("../build.cjs");
const {Worker}=require("node:worker_threads");
const {once}=require("node:events");

test("revision lease rejects stale edits and invalid operations leave the session readable",()=>{
  const handle=worldService();
  const send=(m,revision)=>JSON.parse(handle(JSON.stringify({m,revision})));
  const a=send({type:"view"});
  assert.equal(a.data.state.tick,4);
  assert.equal(a.data.state.voxels.length,16384);
  assert.throws(()=>send({type:"step"},42));
  assert.throws(()=>send({type:"edit",command:{op:"power",id:"cell-002",energy:101,capacity:100}},a.revision));
  const b=send({type:"step"},a.revision);
  assert.equal(b.data.state.tick,5);
  assert.throws(()=>send({type:"step"},a.revision));
  assert.equal(send({type:"save"},b.revision).data.file.tick,5);
  assert.equal(send({type:"view"}).revision,b.revision);
});
test("offline worker, loopback service and replay agree over the same commands",async()=>{
  const scripts=[...bundle().matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  assert.equal(scripts.length,4);
  for(const text of scripts)new (require("node:vm").Script)(text);
  const pre='const {parentPort}=require("node:worker_threads");const self={postMessage:m=>parentPort.postMessage(m)};';
  const bridge='parentPort.on("message",data=>self.onmessage({data}));';
  const worker=new Worker([pre,scripts[0],scripts[1],bridge].join("\n"),{eval:true});
  try{
    const handle=worldService();
    let revision=0;
    for(const m of [{type:"view"},{type:"step",count:120},{type:"seek",tick:33},{type:"fork"},
      {type:"edit",command:{op:"program",id:"lamp-001",source:"while(true){self.light=false;yield;}"}},
      {type:"step"},{type:"verify"},{type:"save"},
      {type:"load",file:require("../examples/transfer.json")},{type:"seek",tick:1},{type:"fork"},
      {type:"edit",command:{op:"remove",id:"rover-003"}},{type:"step",count:3},{type:"verify"},{type:"save"}]){
      const response=once(worker,"message");worker.postMessage(m);
      const [res]=await response;assert.equal(res.ok,true);
      const other=JSON.parse(handle(JSON.stringify({revision,m})));
      revision=other.revision;
      if(res.data.state)res.data.state.voxels=Array.from(res.data.state.voxels);
      assert.deepEqual(JSON.parse(JSON.stringify(res.data)),other.data);
    }
    const refusal=once(worker,"message");worker.postMessage({type:"seek",tick:-1});
    assert.equal((await refusal)[0].ok,false);
  }finally{await worker.terminate();}
});
