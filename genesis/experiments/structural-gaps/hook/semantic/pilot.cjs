// Offline-only, no provider. See README.md for protocol.
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const {hash,trial}=require("./bridge.cjs");
const proposals=require("./proposals.json");
const manifest=fs.readFileSync(path.join(__dirname,"requests.sha256"),"utf8").trim().split("\n");
const [mode,slot]=process.argv.slice(2);
assert(["prompt","settle","oracle"].includes(mode));
if(mode!=="oracle") assert(/^[1-6]$/.test(slot));
for(const n of mode==="oracle"?[1,2,3,4,5,6]:[Number(slot)]) {
  let calls=0;
  const {world,log}=trial(proposals[n-1],text=>{
    calls++;
    const key=hash(text);
    assert.equal(manifest[n-1],key+"  "+n);
    if(mode==="prompt") {
      process.stdout.write(text);
      return '{"status":"clarify"}'; // dry-run only
    }
    if(mode==="settle") return fs.readFileSync(0,"utf8");
    const oracle=require("./fixed-oracle.json");
    assert(Object.hasOwn(oracle,key));
    return JSON.stringify(oracle[key]);
  });
  assert.equal(calls,1);
  if(mode!=="prompt") console.log(JSON.stringify({
    mode,slot:n,verdict:log[0].verdict,bound:world.items.has("twig")&&!!world.items.get("twig").hook,
    uses:world.items.get("twig").hook?.uses??0,consumed:world.stats.berriesConsumed,replay:true
  }));
}
