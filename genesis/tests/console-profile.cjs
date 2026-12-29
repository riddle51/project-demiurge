// Repeatable, opt-in browser measurements. No private app hooks or substituted Session.
"use strict";
const {chromium}=require("playwright-core");
const {serve,standalone}=require("./browser-host.cjs");
const path=require("node:path");
const fs=require("node:fs");
const {createServer}=require("../server.cjs");

async function measure(browser,url,mode){
  const p=await browser.newPage({viewport:{width:1440,height:920},deviceScaleFactor:1});
  p.setDefaultTimeout(12000);
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  try{
    await p.goto(url);
    await p.waitForSelector("#loading",{state:"hidden"});
    await p.waitForFunction(()=>document.querySelector("#canvas").width>400);
    const stats=await p.evaluate(async()=>{
      const el=id=>document.getElementById(id),tick=()=>parseInt(el("clock").textContent.slice(2),10);
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      const summary=ds=>{
        ds.sort((a,b)=>a-b);
        const q=p=>+ds[Math.min(ds.length-1,Math.floor(ds.length*p))].toFixed(2);
        return {samples:ds.length,p50:q(.5),p95:q(.95),max:q(1)};
      };
      const rect=el("canvas").getBoundingClientRect();
      const scene={width:Math.round(rect.width),height:Math.round(rect.height),
        areaPct:+(100*rect.width*rect.height/(innerWidth*innerHeight)).toFixed(1)};
      // Wait until the clock changed and the next paint opportunity completed.
      const step=async id=>{
        const old=tick(),t=performance.now();
        el(id).click();
        do{await frame();if(performance.now()-t>4000)throw Error("step timeout");}while(tick()===old);
        await frame();return performance.now()-t;
      };
      await step("step");await step("back");
      const single=[];
      for(let i=0;i<30;i++)single.push(await step(i%2?"back":"step"));
      if(!el("tip").disabled)await step("tip");
      el("speed").value="20";
      el("speed").dispatchEvent(new Event("change"));
      const frameTimes=[],begin=tick(),start=performance.now();
      let prev=start;
      el("play").click();
      while(performance.now()-start<4000){
        await frame();
        const n=performance.now();frameTimes.push(n-prev);prev=n;
      }
      if(el("play").getAttribute("aria-label")!=="暂停")throw Error("playback stopped early");
      el("play").click();
      const elapsed=performance.now()-start;
      await frame();await frame();
      const end=tick();
      return {scene,stepPaintMs:summary(single),fast:{begin,end,elapsedMs:Math.round(elapsed),
        ticksPerSecond:+((end-begin)*1000/elapsed).toFixed(2),frameGapMs:summary(frameTimes)}};
    });
    if(errors.length)throw Error(errors.join("\n"));
    return {mode,...stats};
  }finally{await p.close();}
}
async function main(){
  const b=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:"chrome"});
  try{
    const out={chromium:b.version(),node:process.version,viewport:[1440,920],dpr:1,measurements:[]};
    const files=process.argv.slice(2);
    for(const filename of files.length?files:[path.join(__dirname,"../index.html")]){
      if(!fs.existsSync(filename))throw Error("Missing bundle: "+filename);
      out.measurements.push(await serve(standalone(filename),url=>measure(b,url,"standalone:"+path.basename(filename))));
    }
    out.measurements.push(await serve(createServer(),url=>measure(b,url,"service")));
    console.log(JSON.stringify(out,null,2));
  }finally{await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
