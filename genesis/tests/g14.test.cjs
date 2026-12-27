const test=require("node:test"),assert=require("node:assert/strict");
const {evaluate}=require("../experiments/g14/world.cjs");
const {World:W,Replay}=globalThis.Logos;
const raw=n=>require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g14",n),"utf8");
const hashes={
  "adopt-pre-control.json": "ff8e98808a210d98e72826ac2c4f20d20024555948dfbb70e96c84c1cb89e4cb",
  "adopt-pre-actual.json": "1bed71b93c34999de4a421114f55b548b9e66938f07ee210687e7f94b75e0f10",
  "journal.jsonl": "609d70f70b909b6e80ebc97a3929f1aad592e0ac2d5873096273778a3768a8fc"
};
const rows=raw("journal.jsonl").trim().split("\n").map(JSON.parse);
const file=require("../experiments/g12/pair-46.json");
test("G14 byte integrity, accounting and distinct pre-execution outcomes",()=>{
  for(const [n,d] of Object.entries(hashes))
    assert.equal(require("node:crypto").createHash("sha256").update(raw(n)).digest("hex"),d);
  const receipts=rows.filter(r=>r.http===200);
  assert.deepEqual(receipts.map(r=>r.decision??r.code),["install","observe","query","report","mixed_content"]);
  let total=0;
  for(const [i,r] of receipts.entries()){
    const reservations=rows.filter(x=>x.transport==="reserved"&&x.slot===i+1);
    assert.equal(reservations.length,1);
    for(const k of ["slot","phase","bytes","tick","task","thinking_budget"])assert.equal(r[k],reservations[0][k]);
    assert.ok(r.H<=r.P&&r.R<=r.O&&r.T===r.P+r.O);
    const cost=20*(r.P-r.H)+4*r.H+80*r.O;
    assert.equal(cost,Math.round(Number(r.CNY)*1e8));total+=cost;
  }
  assert.equal(total,167140);
  assert.equal(rows.at(-1).prior_plus_batch_CNY,"0.25384404");
  assert.equal(receipts.filter(r=>r.protocol).length,4);
  assert.equal(rows.find(r=>r.rejected==="compile").stage,"read");
  assert.equal(rows.find(r=>r.query_ok===false).diagnostic.stage,"namespace");
  assert.deepEqual(rows.filter(r=>r.understood).map(r=>[r.task,r.installed]),[["adopt",false]]);
  assert.deepEqual(rows.filter(r=>r.file).map(r=>r.tag),["pre","pre"]);
});
test("G14 identical observed history, opposite real card inputs at T51",()=>{
  const arms=evaluate({task:"adopt",file,pre:1,source:null,windows:[]});
  const local=rows.find(r=>r.visible).visible;
  const ports=[];
  for(const r of rows.filter(x=>x.file)){
    const arm=arms[r.arm];
    assert.deepEqual(arm.file,JSON.parse(raw(r.file+".json")));
    assert.deepEqual(arm.visible,local);
    assert.deepEqual(arm.score,r.score);
    assert.deepEqual(arm.audit,[]);
    const s=Replay.recover(arm.file).head;
    assert.equal(s.tick,51);
    const a=W.get(s,local.id);
    assert.equal(a.proc.status,"done");
    const input=W.inputs(s,a);
    assert.equal(input["card.ready"],r.arm==="actual");
    assert.equal(input["card.blank"],r.arm==="control");
    assert.equal(input["sense.east"],false);
    ports.push(input);
  }
  assert.deepEqual(Object.keys(ports[0]).filter(k=>ports[0][k]!==ports[1][k]),["card.blank","card.ready"]);
});
