// Capture real service views by interacting with public controls. No injected
// state, hidden UI, remote assets or model calls. Pass an output directory.
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const {chromium}=require("playwright-core");
const {serve}=require("./browser-host.cjs");
const {createServer}=require("../server.cjs");
const output=process.argv[2]||process.env.GENESIS_SHOTS;

async function capture(url){
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:"chrome"});
  try{
    const desktop={width:1440,height:920},p=await browser.newPage({viewport:desktop,deviceScaleFactor:1});
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.setDefaultTimeout(10000);
    const click=q=>p.locator(q).click();
    const tick=t=>p.waitForFunction(t=>document.getElementById("clock").textContent==="T "+String(t).padStart(6,"0"),t);
    const snap=async name=>{
      await p.locator("#toast").waitFor({state:"hidden"});
      await p.evaluate(()=>document.fonts.ready);
      await p.mouse.move(0,0);
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await p.screenshot({path:path.join(output,name+".png")});
      console.log(name,await p.locator("#clock").textContent(),p.viewportSize());
    };
    const preset=async(value,time)=>{
      await click("#fresh");await p.selectOption("#preset",value);await click("#confirm");
      await p.locator("#modal").waitFor({state:"hidden"});await tick(time);
    };
    await p.goto(url+"#workbench");await p.locator("#loading").waitFor({state:"hidden"});await tick(4);
    await snap("preview");await click("#home");await click("#expand");await snap("island");
    await click("#expand");
    await preset("transfer",0);
    await click("#step");await tick(1);await click("#step");await tick(2);
    await p.selectOption("#eventType","card");
    assert.equal(await p.locator("#console [data-event]").count(),2);
    await snap("transfer");await p.locator("#console [data-event]").first().click();
    await snap("cause");await click("#close");
    await preset("g2Control",0);await click("#step");await tick(1);await click("#collapse");
    await click("#plan");await click("#grid");await click('[data-tab="ports"]');
    assert.equal(await p.locator(".sense .east.no").count(),1);
    assert.match(await p.locator("#details").innerText(),/self.blocked\s*false/);
    await snap("ports");await click("#heightMap");await snap("height");
    await click("#perspective");await click("#grid");
    await p.setViewportSize({width:390,height:844});
    await click("#zoomIn");await click("#zoomIn");
    await click("#showTree");await click('#tree [data-jump="rover-003"]');
    await click('[data-tab="ports"]');await snap("mobile");
    await p.setViewportSize(desktop);
    await preset("pulse",39);await click("#pin");
    await click("#goto");await p.fill("#seekTick","93");await click("#confirm");await tick(93);
    await snap("pulse");await click("#compareSource");await snap("source");
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
}
if(!output)throw Error("Pass a directory for the screenshots");
fs.mkdirSync(output,{recursive:true});
serve(createServer(),capture).catch(e=>{console.error(e);process.exitCode=1;});
