const test = require("node:test");
const assert = require("node:assert/strict");
test("G17 | archived G16 evidence and isolated diagnostics only", () => {
  const r = require("node:child_process").spawnSync("python3",
    ["-B", require("node:path").join(__dirname, "../experiments/g17/test_audit.py")],
    {encoding:"utf8", env:{PATH:process.env.PATH}, timeout:30000});
  assert.equal(r.status, 0, r.stderr || String(r.error));
  assert.match(r.stderr, /Ran 4 tests/);
});
