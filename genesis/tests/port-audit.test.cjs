const test=require("node:test"),assert=require("node:assert/strict");
require("../vm.js");require("../world.js");require("../session.js");
const {VM,World:W,Replay}=globalThis.Logos;
const {classify}=require("../experiments/port-audit/classify.cjs");
const {query}=require("../experiments/g12/query.cjs");
const id="rover-003",peer="rover-058",card="card-057";
const state=()=>Replay.recover(require("../experiments/g14/adopt-pre-control.json")).head;
const read=s=>W.inputs(s,W.get(s,id));
const install=(s,k,source)=>W.command(s,{op:"program",id:k,source});
test("port audit | no slot and ambiguous slots share false/false",()=>{
  const s=state();
  const flags=()=>[read(s)["card.blank"],read(s)["card.ready"]];
  assert.deepEqual(flags(),[true,false]);
  const extra=W.command(s,{op:"add",kind:"card",x:17,z:19});
  assert.deepEqual(flags(),[false,false]);
  W.command(s,{op:"remove",id:extra});
  W.command(s,{op:"remove",id:card});
  assert.deepEqual(flags(),[false,false]);
});
test("port audit | all readers see start state, failure is latched until success",()=>{
  const s=state();
  W.command(s,{op:"power",id:peer,capacity:4,energy:4});
  install(s,peer,"self.save = true; yield;");
  install(s,id,"self.load = true; yield; yield; self.load = true; yield;");
  const old=read(s);
  W.advance(s);
  assert.equal(old["card.ready"],false);
  assert.equal(read(s)["card.ready"],true);
  assert.equal(read(s)["self.copyFailed"],true);
  W.advance(s);
  assert.equal(read(s)["self.copyFailed"],true);
  W.advance(s);
  assert.equal(read(s)["self.copyFailed"],false);
  assert.equal(W.get(s,id).proc.pc,0);
  W.verify(s);
});
test("port audit | free does not reserve a move, flags survive waiting but not program edits",()=>{
  const s=state();
  W.command(s,{op:"power",id,energy:1,capacity:20});
  install(s,id,"self.dx = -1; yield; yield;");
  assert.equal(read(s)["sense.west"],true);
  W.advance(s);
  assert.equal(read(s)["self.blocked"],true);
  assert.equal(read(s)["self.x"],18);
  W.command(s,{op:"power",id,energy:20,capacity:20});
  W.advance(s);
  assert.equal(read(s)["self.blocked"],true);
  const tick=s.tick;
  install(s,id,"self.load = true; yield;");
  assert.equal(s.tick,tick);
  assert.equal(read(s)["self.blocked"],false);
  W.advance(s);
  assert.equal(read(s)["self.copyFailed"],true);
  W.command(s,{op:"restart",id});
  assert.equal(read(s)["self.copyFailed"],false);
});
test("port audit | equal readings can hide different programs, snapshots do not mutate history",()=>{
  const bodies=["self.save = true; yield;","self.save = true; yield; yield;"];
  const traces=bodies.map(source=>{
    const s=state();
    const before=read(s);
    install(s,id,source);
    W.advance(s);
    const after=read(s);
    assert.equal(before["card.blank"],true);
    assert.equal(after["card.blank"],false);
    assert.equal(W.get(s,card).program.source,source);
    assert.deepEqual(Object.keys(after).sort(),[...VM.fields("rover").read].sort());
    return after;
  });
  assert.deepEqual(...traces);
});
test("port audit | the existing history query cannot acquire a sensor namespace",()=>{
  const visible={id,initial:{tick:50,x:18,energy:20},trace:[{before:{tick:50,x:18,energy:20},after:{tick:51,x:18,energy:20}}]};
  for(const expression of ["card.ready","current.ready","after.ready","after.blank","sense.east"])
    assert.equal(query({visible,expression}).ok,false);
  assert.throws(()=>query({visible:{...visible,ports:read(state())},expression:"true"}));
  visible.trace[0].after.ready=true;
  assert.throws(()=>query({visible,expression:"after.ready"}));
});
test("port audit | compile read is not a diagnosis of authority or intent",()=>{
  for(const [word,category] of Object.entries({"self.save":"output_only","card.PRIVATE_MARKER":"member",
    "after.x":"query_namespace","PRIVATE_MARKER.x":"namespace","PRIVATE_MARKER":"bare",";":"operand",
    "1000001":"integer_literal","01":"integer_literal","":"end"})){
    const source="yield;\nself.save = "+word;
    assert.throws(()=>VM.compile(source,"rover"),e=>{
      assert.match(e.message,/不可读取 /);
      assert.deepEqual(classify(e,VM.fields("rover")),{line:2,category});
      return true;
    });
  }
  for(const [source,category] of [["self.save = @;","lex"],["card.ready = true;","target"],
    ["if (card.ready == 1) { yield; }","syntax"],["let self = 1;","declaration"]]){
    assert.throws(()=>VM.compile(source,"rover"),e=>classify(e,VM.fields("rover")).category===category);
  }
  const p=VM.start("self.save = 1; yield;","rover");
  VM.resume(p,"rover",read(state()));
  assert.equal(p.status,"fault");
});
