const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
test("G21 | material ledger, method effects and offline ticket CLI",()=>{
  function run(...args) {
    const p=require("node:child_process").spawnSync("python3",["-B",path.join(__dirname,"../experiments/g21",args[0]),...args.slice(1)],
      {encoding:"utf8",env:{PATH:process.env.PATH},timeout:30000});
    assert.equal(p.status,0,p.stderr);
    return p;
  }
  const plan=JSON.parse(run("runner.py","plan").stdout);
  assert.equal(plan.limit,6);
  console.log("G21 preflight",JSON.stringify(plan));
  assert.match(run("test_g21.py").stderr,/Ran 12 tests/);
});
