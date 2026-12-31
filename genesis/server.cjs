// Optional, loopback-only world service. One in-memory world, one active operator.
// Clients never send an arbitrary world or execute host code. Only Session messages cross this boundary.
"use strict";
const http=require("node:http");
const {bundle}=require("./build.cjs");
require("./vm.js");require("./world.js");require("./session.js");

function worldService(){
  const session=new globalThis.Logos.Session(42);
  session.step(4);
  let revision=0;
  return body=>{
    let envelope;
    try{envelope=JSON.parse(body);}catch{throw Error("需要 JSON");}
    const {m,revision:expected}=envelope;
    if(m?.type!=="view"&&expected!==revision)throw Error("另一窗口已操作世界，请刷新以同步状态");
    const data=session.handle(m);
    if(!["view","save","verify"].includes(m.type))revision++;
    if(data.state)data.state.voxels=Array.from(data.state.voxels);
    return JSON.stringify({ok:true,revision,data});
  };
}

const {createCreatureService}=require("./creature-witness.cjs");

function createServer({watchWitness=process.env.GENESIS_CREATURE_WITNESS||null}={}){
  const handle=worldService();
  const creatures=createCreatureService({watchPath:watchWitness});
  const html=bundle().replace('<html lang="zh-CN">','<html lang="zh-CN" data-transport="server">');
  const server=http.createServer(async(req,res)=>{
    const host="127.0.0.1:"+server.address().port;
    const send=(status,obj,type="application/json; charset=utf-8")=>{
      res.writeHead(status,{"Content-Type":type,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
        "X-Frame-Options":"DENY","Referrer-Policy":"no-referrer",
        "Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'"});
      res.end(typeof obj==="string"?obj:JSON.stringify(obj));
    };
    if(req.headers.host!==host)return send(403,{ok:false,error:"仅允许本机回环主机"});
    if(req.method==="GET"&&req.url==="/")return send(200,html,"text/html; charset=utf-8");
    if(req.method==="GET"&&req.url==="/health")return send(200,{ok:true});
    if(req.method==="GET"&&req.url==="/creatures/state")return send(200,creatures.getState());
    if(req.method==="POST"&&req.url==="/creatures/command"){
      if(req.headers.origin!=="http://"+host||req.headers["content-type"]!=="application/json")
        return send(403,{ok:false,error:"请从同源面板操作"});
      try{
        const chunks=[];let bytes=0;
        for await(const chunk of req){
          bytes+=chunk.length;if(bytes>4000000)return send(413,{ok:false,error:"请求过大"});
          chunks.push(chunk);
        }
        return send(200,creatures.handleCommand(Buffer.concat(chunks).toString("utf8")));
      }catch(err){return send(400,{ok:false,error:err.message});}
    }
    if(req.method!=="POST"||req.url!=="/session")return send(404,{ok:false,error:"未知请求"});
    if(req.headers.origin!=="http://"+host||req.headers["content-type"]!=="application/json")
      return send(403,{ok:false,error:"请从同源面板操作"});
    try{
      const chunks=[];let bytes=0;
      for await(const chunk of req){
        bytes+=chunk.length;if(bytes>2000000)return send(413,{ok:false,error:"请求过大"});
        chunks.push(chunk);
      }
      send(200,handle(Buffer.concat(chunks).toString("utf8")));
    }catch(err){send(400,{ok:false,error:err.message});}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  return server;
}
if(require.main===module){
  const args=process.argv.slice(2);
  let port=4380,watchWitness=process.env.GENESIS_CREATURE_WITNESS||null;
  for(let i=0;i<args.length;i++){
    if(args[i]==="--witness"&&args[i+1]){watchWitness=args[++i];}
    else if(/^\d+$/.test(args[i])){port=Number(args[i]);}
    else throw Error("未知参数: "+args[i]);
  }
  if(!Number.isInteger(port)||port<1||port>65535)throw Error("端口应为 1–65535");
  const server=createServer({watchWitness});
  server.listen(port,"127.0.0.1",()=>console.log("Genesis · http://127.0.0.1:"+port+"/"+(watchWitness?" (watch "+watchWitness+")":"")));
}
module.exports={createServer,worldService};
