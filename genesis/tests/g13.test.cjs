const test=require("node:test"),assert=require("node:assert/strict");
const {evaluate}=require("../experiments/g13/world.cjs");
const {VM,World:W,Replay}=globalThis.Logos;
const raw=n=>require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g13",n),"utf8");
const hashes={
  "east-post2-control.json": "833343be02c86678630bf8884f06ecad6b8096aa866540ef68a94f7e45c56b2f",
  "east-post2-actual.json": "8bcd8a227e67c043f786cbdea6dc61627777e5650e0c206c5747bf04d25e68c0",
  "east-post1-control.json": "b27bef6937f1b53cbfec1f386a2a436a39620a9b8bc09a0ca125e94e11d2ec6b",
  "east-post1-actual.json": "7686ffd231500455f0a73a4b3ad51cc2b0e7f471f9bbf600ac2cde6ad83d3ea4",
  "east-install-control.json": "09ffa60d235bc563bc9f38db5b25d58b0cf3a80f4d1d4a1d6f0048f679c021fe",
  "east-install-actual.json": "5fc8bde1c76c0163d4c9704d0c82d14dead3a032b0e4be421d9bbdda32878471",
  "east-pre-actual.json": "aa85ce75ae330582d50c3494d64aa2e11ccb6a21890488393d68d7de54e3534b",
  "journal.jsonl": "22a3a93264d6339e29fc606cd0f316eb154fda90aac31bc8c56bd79465fe8223"
};
const rows=raw("journal.jsonl").trim().split("\n").map(JSON.parse);
const file=require("../experiments/g12/pair-46.json");
const saved=n=>JSON.parse(raw("east-"+n+".json"));
const source=saved("install-actual").log.at(-1).command.source;
test("G13 original bytes, decisions, usage and closure",()=>{
  for(const [n,d] of Object.entries(hashes))
    assert.equal(require("node:crypto").createHash("sha256").update(raw(n)).digest("hex"),d);
  const receipts=rows.filter(r=>r.http===200);
  assert.deepEqual(receipts.map(x=>x.decision??x.code),["observe","install","observe","observe","report","mixed_content"]);
  let total=0;
  for(const [i,r] of receipts.entries()){
    const reserved=rows.filter(x=>x.transport==="reserved"&&x.slot===i+1);
    assert.equal(reserved.length,1);
    for(const k of ["slot","phase","bytes","tick","task","thinking_budget"])assert.equal(r[k],reserved[0][k]);
    assert.ok(r.H<=r.P&&r.R<=r.O&&r.T===r.P+r.O);
    const cost=20*(r.P-r.H)+4*r.H+80*r.O;
    assert.equal(cost,Math.round(Number(r.CNY)*1e8));total+=cost;
  }
  assert.equal(total,250800);
  assert.equal(rows.at(-1).prior_plus_batch_CNY,"0.25217264");
  assert.equal(rows.filter(r=>r.understood).length,1);
  assert.equal(receipts.filter(r=>r.protocol).length,5);
});
test("G13 reproduce every checkpoint and local observation without dispatch",()=>{
  const stages={pre:[],install:[],post1:[2],post2:[2,1]};
  assert.equal(rows.filter(r=>r.file).length,7);
  for(const [tag,windows] of Object.entries(stages)){
    const result=evaluate({file,task:"east",source:tag==="pre"?null:source,pre:1,windows});
    for(const r of rows.filter(x=>x.tag===tag)){
      const arm=result[r.arm];
      assert.deepEqual(arm.file,saved(tag+"-"+r.arm));
      assert.deepEqual(arm.audit,r.audit);
      assert.deepEqual(arm.score,r.score);
      assert.equal(r.score.success,false);
    }
    if(tag!=="install")assert.deepEqual(result.actual.visible,rows.find(x=>x.visible&&x.tick===result.actual.file.tick).visible);
  }
});
test("G13 strict Boolean guard never produces a movement or save",()=>{
  const s=Replay.recover(saved("install-actual")).head;
  const a=W.get(s,"rover-003"),inputs=W.inputs(s,a);
  assert.equal(inputs["sense.east"],false);
  assert.equal(inputs["card.blank"],true);
  for(const b of [false,true]){
    const i={...inputs,"sense.east":b},p=VM.start(source,"rover");
    assert.equal(VM.inspect("sense.east === 0",i),false);
    for(let n=0;n<12;n++)assert.deepEqual(VM.resume(p,"rover",i),{});
  }
  for(let n=0;n<12;n++){
    assert.equal(W.inputs(s,a)["card.blank"],true);
    W.advance(s);
    assert.equal(a.proc.status,"yield");
    assert.equal(a.energy,19-n);
    assert.equal(a.x,18);
  }
  assert.equal(Replay.fingerprint(s),saved("post2-actual").state);
});
