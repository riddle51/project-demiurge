const test = require("node:test");
const assert = require("node:assert/strict");
test("G20 | read archived receipts and parse rejected text only", () => {
  const r = require("node:child_process").spawnSync("python3",
    ["-B",require("node:path").join(__dirname,"../experiments/port-audit/verify_g20.py")],
    {encoding:"utf8",env:{PATH:process.env.PATH},timeout:10000});
  assert.equal(r.status,0,r.stderr || String(r.error));
  console.log(r.stdout);
});
