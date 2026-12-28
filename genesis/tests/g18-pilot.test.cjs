const test = require("node:test");
const assert = require("node:assert/strict");
test("G18 | paired CLI and mock responses only", () => {
  const r = require("node:child_process").spawnSync("python3",
    ["-B", require("node:path").join(__dirname, "../experiments/g18/test_pilot.py")],
    {encoding:"utf8", env:{PATH:process.env.PATH}, timeout:30000});
  assert.equal(r.status, 0, r.stderr || String(r.error));
  const plan = require("node:child_process").spawnSync("python3",
    ["-B", require("node:path").join(__dirname, "../experiments/g18/pilot.py")],
    {encoding:"utf8", env:{PATH:process.env.PATH}, timeout:30000});
  assert.equal(plan.status,0,plan.stderr);
  const data=JSON.parse(plan.stdout);
  assert.equal(data.fixed_sha256.length,12);
  assert.equal(Number(data.cap_CNY),0.0964608);
  console.log("G18 preflight",data.fixed_sha256.join(","));
  assert.match(r.stderr, /Ran 6 tests/);
});
