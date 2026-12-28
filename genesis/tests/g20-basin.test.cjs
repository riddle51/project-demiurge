const test = require("node:test");
const assert = require("node:assert/strict");
test("G20 | isolated shared world, resumable CLI, mock transports only", () => {
  const run = file => require("node:child_process").spawnSync("python3",
    ["-B", require("node:path").join(__dirname, "../experiments/g20",file)],
    {encoding:"utf8", env:{PATH:process.env.PATH}, timeout:30000});
  const r=run("test_g20.py");
  assert.equal(r.status,0,r.stderr||String(r.error));
  assert.match(r.stderr,/Ran 12 tests/);
  const plan=run("runner.py");
  assert.equal(plan.status,0,plan.stderr);
  const data=JSON.parse(plan.stdout);
  assert.equal(data.wake_limit,36);
  assert.equal(data.luna_limit,12);
  console.log("G20 preflight",plan.stdout);
});
