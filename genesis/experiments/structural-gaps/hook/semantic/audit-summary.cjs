// Original consistency audit only. Never opens first answers or runs the pilot.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sha = data => require("node:crypto").createHash("sha256").update(data).digest("hex");
const read = file => fs.readFileSync(path.join(__dirname,file));
const {slots} = JSON.parse(read("RESULTS_REDACTED.json"));
const key = JSON.parse(read("fixed-oracle.json"));
const lines = read("requests.sha256").toString().trim().split("\n");
assert.deepEqual(Object.keys(slots), ["1","2","3","4","5","6"]);
assert.equal(lines.length, 6);
let uses=0, berries=0, bindings=0;
for (const n of Object.keys(slots)) {
  const hash=sha(read("inputs/"+n+".txt"));
  assert.equal(lines[Number(n)-1], hash+"  "+n);
  const expected=key[hash].status;
  const bound=expected==="accept";
  const count=bound?2:0;
  assert.deepEqual(slots[n], {expected, blind:[[expected,"pass"],[expected,"pass"]],
    false_binding:false,fixture_pass:true,outcome:{slot:Number(n),mode:"settle",
      verdict:expected,bound,consumed:count,uses:count,replay:true}});
  uses+=slots[n].outcome.uses;
  berries+=slots[n].outcome.consumed;
  bindings+=Number(slots[n].outcome.bound);
}
console.log({checked:lines.length, bindings, uses, berries, reruns:0});
