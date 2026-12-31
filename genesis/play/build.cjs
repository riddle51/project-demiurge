// Adapted from 5f597be:genesis/promoted-browser.cjs. See README.md.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const W = require("../creature-world.cjs");
const signature = W.signatureFor([{type:"stick",qty:1},{type:"fiber",qty:1}],["bind"],"harvest_hook");
const read = name => fs.readFileSync(path.join(__dirname,name),"utf8").replace(/\r\n/g,"\n");
const history = ["continuous","one-action"].map(n=>JSON.parse(read("../experiments/multicreature-"+n+"/replay.json")));
const bundle = `
const Buffer = {byteLength: s=>new TextEncoder().encode(s).length};
const modules = {"./cross.json":${read("cross.json")}, "node:crypto":{
  createHash:alg=>({update:s=>({digest:fmt=>{
    if (alg !== "sha256" || fmt !== "hex" || s !== ${JSON.stringify(signature)}) throw Error("Unknown offline signature");
    return "${W.sha256Hex(signature)}";
  }})})
}};
function require(name){if(!Object.hasOwn(modules,name))throw Error(name);return modules[name]}
${["../creature-world.cjs","./session.cjs"].map(file=>`{
  const module={exports:{}};
  (function(module,exports,require){
  ${read(file)}
  })(module,module.exports,require);
  modules[${JSON.stringify(file)}]=module.exports;
}`).join("\n")}
const traces=${JSON.stringify(history)};
${read("ui.js")}`;
fs.writeFileSync(path.join(__dirname,"index.html"),read("shell.html").replace("/*bundle*/",()=>bundle.replace(/<\/script/gi,"<\\/script")));
