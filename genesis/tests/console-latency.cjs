// Focused follow-up for the variable short standalone step test. Supply the old
// index.html. Use both unmodified bundles through the same static loopback host.
"use strict";
const path=require("node:path");
const assert=require("node:assert/strict");
const {chromium}=require("playwright-core");
const {serve,standalone}=require("./browser-host.cjs");

async function sample(browser,url){
  const p=await browser.newPage({viewport:{width:1440,height:920},deviceScaleFactor:1});
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  try{
    await p.goto(url+"#workbench");
    await p.locator("#loading").waitFor({state:"hidden"});
    assert.equal(await p.locator("#engine").textContent(),"LOGOS/0 · WORKER");
    const stats=await p.evaluate(async()=>{
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      const clock=document.getElementById("clock"),tick=()=>parseInt(clock.textContent.slice(2),10);
      const summary=values=>{
        const ms=values.slice().sort((a,b)=>a-b);
        const percentile=f=>+ms[Math.min(ms.length-1,Math.floor(ms.length*f))].toFixed(2);
        return {samples:ms.length,p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),
          max:percentile(1),atLeast100ms:ms.filter(n=>n>=100).length};
      };
      let updated=0;
      // Read only the visible clock. DOM delivery and the following display
      // opportunity are separate timings from the same click.
      const observer=new MutationObserver(()=>{updated=performance.now();});
      observer.observe(clock,{childList:true,characterData:true,subtree:true});
      async function step(back){
        const initial=tick(),start=performance.now();
        updated=0;
        document.getElementById(back?"back":"step").click();
        do{
          await frame();
          if(performance.now()-start>8000)throw Error("Step timeout at T"+initial);
        }while(tick()===initial);
        await frame();
        const end=performance.now();
        if(tick()!==initial+(back?-1:1)||updated<start)throw Error("Unexpected clock");
        return [updated-start,end-start];
      }
      const batch=async(count,alternate)=>{
        const start=tick(),clockMs=[],nextFrameMs=[];
        for(let i=0;i<count;i++){
          const [dom,frame]=await step(alternate&&i%2===1);
          clockMs.push(dom);nextFrameMs.push(frame);
        }
        return {start,end:tick(),clockMs:summary(clockMs),nextFrameMs:summary(nextFrameMs)};
      };
      try{
        await document.fonts.ready;await frame();await frame();
        await batch(20,true);
        const replay=await batch(180,true);
        await step(false); // T5 is now the live tip
        const live=await batch(95,false);
        return {replay,live};
      }finally{observer.disconnect();}
    });
    assert.deepEqual(errors,[]);
    assert.deepEqual([stats.replay.start,stats.replay.end,stats.live.start,stats.live.end],[4,4,5,100]);
    return stats;
  }finally{await p.close();}
}
async function main(){
  if(!process.argv[2])throw Error("Supply the baseline index.html");
  const files={base:process.argv[2],current:path.join(__dirname,"../index.html")};
  const order=["base","current","current","base","base","current"];
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:"chrome"});
  try{
    const result={chromium:browser.version(),node:process.version,viewport:[1440,920],dpr:1,runs:[]};
    for(const key of order){
      const stats=await serve(standalone(files[key]),url=>sample(browser,url));
      result.runs.push({version:key,...stats});
      console.error(key,"replay p95",stats.replay.nextFrameMs.p95,"live p95",stats.live.nextFrameMs.p95);
    }
    console.log(JSON.stringify(result,null,2));
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
