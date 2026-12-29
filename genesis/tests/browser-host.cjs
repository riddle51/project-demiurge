// The default still exercises file://. For managed browsers blocking local files,
// serve the exact standalone HTML (no Session API) on a temporary loopback port.
"use strict";
const http=require("node:http");
const {once}=require("node:events");
const path=require("node:path");
const fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright-core");
const {createServer}=require("../server.cjs");

function standalone(filename){
  const html=fs.readFileSync(filename);
  return http.createServer((req,res)=>{
    if(req.method!=="GET"||req.url!=="/"){res.writeHead(404);res.end();return;}
    res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"});
    res.end(html);
  });
}
async function serve(server,fn){
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try{return await fn("http://127.0.0.1:"+server.address().port+"/");}
  finally{server.close();}
}
async function run(verify){
  const b=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:"chrome"});
  try{
    const html=path.join(__dirname,"../index.html");
    console.log("Chromium",b.version(),process.env.GENESIS_STATIC_HTTP?"static HTTP + service":"file + service");
    if(process.env.GENESIS_STATIC_HTTP)await serve(standalone(html),url=>verify(b,url,true));
    else await verify(b,pathToFileURL(html).href,true);
    await serve(createServer(),url=>verify(b,url,false));
  }finally{await b.close();}
}
module.exports={run,serve,standalone};
