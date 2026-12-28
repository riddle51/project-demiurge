const test=require("node:test"),assert=require("node:assert/strict");
test("G16 | offline CLI, material ledger and mock protocol only",()=>{
  function offline(file){
    const r=require("node:child_process").spawnSync("python3",["-B",require("node:path").join(__dirname,"../experiments/g16",file)],
      {encoding:"utf8",env:{PATH:process.env.PATH},timeout:30000});
    assert.equal(r.status,0,r.stderr||String(r.error));
    return r;
  }
  const plan=JSON.parse(offline("batch.py").stdout);
  assert.equal(plan.limit,11);
  assert.equal(Number(plan.cap_CNY),0.0884224);
  assert.match(offline("test_g16.py").stderr,/Ran 8 tests/);
});
