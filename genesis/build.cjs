// node genesis/build.cjs [--check] — build a shareable offline artifact, no dependencies.
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const {FROZEN_REPLAY_HASHES}=require("./creature-contract.js");
function bundle(read=file=>fs.readFileSync(path.join(__dirname,file),"utf8")){
  const literal=file=>JSON.stringify(JSON.parse(read(file))).replaceAll("<","\\u003c");
  const verifiedReplayLiteral=(file,presetId)=>{
    const raw=read(file).replace(/\r\n/g,"\n");
    const expected=FROZEN_REPLAY_HASHES[presetId];
    const actual=crypto.createHash("sha256").update(raw,"utf8").digest("hex");
    if(actual!==expected)throw Error(`Frozen replay SHA-256 mismatch for ${presetId}: expected ${expected}, got ${actual}`);
    return JSON.stringify(JSON.parse(raw)).replaceAll("<","\\u003c");
  };
  const cjsShim=(file,globalName)=>`(function(G){const module={exports:{}};const exports=module.exports;\n${read(file)}\nG.${globalName}=module.exports;})(globalThis.Logos);`;
  const entries={
    logic:["vm.js","world.js","session.js"].map(read).join("\n"),
    dispatch:read("worker.js"),
    style:["style.css","river.css","creatures.css"].map(read).join("\n"),
    render:[
      cjsShim("experiments/creature-bootstrap-repair/sim.cjs","CreatureSim"),
      cjsShim("experiments/creature-bootstrap-repair/policies.cjs","CreaturePolicies"),
      read("creature-contract.js"),
      require("./promoted-browser.cjs")(read),
      ...["art.js","atlas.js","renderer.js","observation.js","panels.js","meadow.js","river.js","creatures.js"].map(read)
    ].join("\n")
      .replace("null /* @realContinuousReplay */",()=>verifiedReplayLiteral("experiments/multicreature-continuous/replay.json","real_continuous_replay"))
      .replace("null /* @realOneActionReplay */",()=>verifiedReplayLiteral("experiments/multicreature-one-action/replay.json","real_one_action_replay"))
      .replace("null /* @creatureExp4LogosPy */",()=>literal("examples/creatures-exp4-logos-py.json"))
      .replace("null /* @creatureBridge */",()=>literal("examples/creatures-bridge-contention.json"))
      .replace("null /* @creatureStarvation */",()=>literal("examples/creatures-starvation-drop.json")),
    app:read("app.js")
      .replace("null /* @example */",()=>literal("examples/pulse.json"))
      .replace("null /* @modelCase */",()=>literal("examples/model-constant.json"))
      .replace("null /* @transfer */",()=>literal("examples/transfer.json"))
      .replace("null /* @g2Actual */",()=>literal("examples/g2-world.json"))
      .replace("null /* @g2Control */",()=>literal("examples/g2-control.json"))
  };
  return read("shell.html").replace(/\/\* @(logic|dispatch|style|render|app) \*\//g,(tag,key)=>entries[key]);
}
if(require.main===module){
  const html=bundle(),out=path.join(__dirname,"index.html");
  if(process.argv.includes("--check")) {
    if(fs.readFileSync(out,"utf8")!==html)throw Error("Rebuild genesis/index.html with node genesis/build.cjs");
    console.log("Standalone bundle is current.");
  } else {
    fs.writeFileSync(out,html);console.log("Built "+out);
  }
}
module.exports={bundle};
