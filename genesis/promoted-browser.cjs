"use strict";

// Bundle the same CommonJS sources for file://. Only the fixed mock recipe
// needs a synchronous digest. Compute it with Node at build time, fail closed
// on any other input. No checkpoint or arbitrary compiler support in this UI.
module.exports = function browserRuntime(read) {
  const world = require("./creature-world.cjs");
  const signature = world.signatureFor([{ type: "stick", qty: 1 }, { type: "fiber", qty: 1 }], ["bind"], "harvest_hook");
  const boundary = "experiments/logos-creature-boundary/";
  const files = ["creature-world.cjs", ...["world", "vm", "parse_py", "parse_js"].map(n => boundary + n + ".cjs"),
    "creature-logos.cjs", "promoted.cjs"];
  const modules = files.map(file => `
    {
      const module = { exports: {} };
      (function(module, exports, require) {
${read(file)}
      })(module, module.exports, require);
      modules.set("./${file}", module.exports);
    }`).join("\n");
  return `(function(G) {
    const Buffer = { byteLength: s => new TextEncoder().encode(s).length };
    const crypto = { createHash(alg) {
      return { update(input) {
        return { digest(format) {
          if (alg !== "sha256" || input !== ${JSON.stringify(signature)} || format !== "hex")
            throw Error("Unsupported digest in offline fixture");
          return "${world.sha256Hex(signature)}";
        }};
      }};
    }};
    const modules = new Map([["node:crypto", crypto], ["crypto", crypto], ["./creature-contract.js", G.CreatureContract]]);
    function require(name) {
      if (name === "./world.cjs") name = "./${boundary}world.cjs";
      if (!modules.has(name)) throw Error("Unknown module " + name);
      return modules.get(name);
    }
${modules}
    G.Promoted = require("./promoted.cjs");
  })(globalThis.Logos);`;
};
