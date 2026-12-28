const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
test("LOGOS | offline semantic linking and ordered world effects", () => {
  const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"logos-"));
  function offline(file,...args) {
    const p = require("node:child_process").spawnSync("python3",
      ["-B",path.join(__dirname,"../experiments/logos-link",file),...args],
      {encoding:"utf8",env:{PATH:process.env.PATH},timeout:15000});
    assert.equal(p.status,0,p.stderr||String(p.error));
    return p;
  }
  try {
    const out=path.join(dir,"cases");
    const data=JSON.parse(offline("demo.py",out).stdout);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out,"audit.json"),"utf8")),data);
    for(const name of ["ab","ba","known","vague","impossible"]) {
      const row=data[name];
      console.log("LOGOS",name,row.status,row.mock_calls,row.trace.map(e=>e.target).join(""),row.ref||"-");
    }
    assert.match(offline("test_link.py").stderr,/Ran 12 tests/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
