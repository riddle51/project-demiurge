// Loopback only. The printed URL is a per-process capability.
"use strict";
const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const {open} = require("./runtime.cjs");

function serve(file,mode) {
  const page = fs.readFileSync(path.join(__dirname,"runtime.html"));
  const route = "/"+crypto.randomBytes(32).toString("hex");
  const host = open(file,mode);
  let version = 0;
  let authority;
  const server = http.createServer({maxHeaderSize:8192,requestTimeout:5000},(req,res)=>{
    if (!server.listening) return res.destroy();
    const origin = "http://"+authority;
    const h = req.headers;
    res.setHeader("Connection","close");
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader("X-Content-Type-Options","nosniff");
    const deny = code=>{res.writeHead(code); res.end();};
    if (h.host!==authority || req.url!==route || h["transfer-encoding"] ||
        (h["content-length"] && h["content-length"]!=="0") ||
        (h.origin && h.origin!==origin) ||
        (h["sec-fetch-site"] && !["none","same-origin"].includes(h["sec-fetch-site"]))) return deny(403);
    if (req.method==="GET") {
      res.setHeader("Content-Type","text/html; charset=utf-8");
      return res.end(page);
    }
    if (req.method!=="POST" || h.origin!==origin || !h["x-command"]) return deny(403);
    try {
      const input = JSON.parse(h["x-command"]);
      if (input.op!=="view") {
        if (input.version!==version) return deny(409);
        version++; // invalidate old views even after partially committed dispatch
      }
      const snapshot = host.command(input);
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify({...snapshot,version}));
    } catch(e) {
      console.error(e.message);
      deny(409);
    }
  });
  server.once("close",host.close);
  server.listen(0,"127.0.0.1",()=>{
    authority = "127.0.0.1:"+server.address().port;
    console.log("http://"+authority+route);
  });
  return server;
}

if (require.main===module) {
  const mode = process.argv[2] || "cross";
  if (!["cross","crowd","inventory","archive"].includes(mode)) throw Error("Use cross, crowd, inventory or archive");
  const folder = path.resolve(process.argv[3] || path.join(__dirname,".local-saves"));
  fs.mkdirSync(folder,{recursive:true});
  const file = path.join(folder,mode+".sqlite");
  console.log(file);
  const server = serve(file,mode);
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    process.stdin.destroy();
    server.close();
    server.closeAllConnections();
  }
  process.once("SIGINT",stop);
  process.stdin.on("data",chunk=>{if (String(chunk).trim()==="quit") stop();});
  process.stdin.once("end",stop);
}
module.exports = {serve};
