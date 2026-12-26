// node genesis/build.cjs [--check] — build a shareable offline artifact, no dependencies.
"use strict";
const fs=require("node:fs");
const path=require("node:path");
function bundle(read=file=>fs.readFileSync(path.join(__dirname,file),"utf8")){
  const entries={
    logic:["vm.js","world.js","session.js"].map(read).join("\n"),
    dispatch:read("worker.js"), style:read("style.css"), render:read("renderer.js"), app:read("app.js").replace("null /* @example */",()=>JSON.stringify(JSON.parse(read("examples/pulse.json"))))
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
