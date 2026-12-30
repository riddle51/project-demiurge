// Opt-in smoke test for the documented user command. Own the child process:
// never operate on a session that was already listening on the chosen port.
"use strict";
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const path=require("node:path");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright-core");
require("../vm.js");require("../world.js");require("../session.js");
const {Session,World}=globalThis.Logos;
const port=process.env.GENESIS_ENTRY_PORT,url="http://127.0.0.1:"+(port||4380)+"/";
const root=path.resolve(__dirname,"../..");

async function verify(browser){
  const reference=new Session(42);reference.step(4);
  const context=await browser.newContext({hasTouch:true,isMobile:true,deviceScaleFactor:2,
    viewport:{width:390,height:844},acceptDownloads:true});
  const p=await context.newPage(),other=await browser.newPage({viewport:{width:1251,height:750}});
  const errors=[],messages=[];
  for(const page of [p,other]){
    page.setDefaultTimeout(10000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",request=>{
      if(request.method()==="POST")messages.push(request.postDataJSON().m.type);
    });
    const response=await page.goto(url);
    assert.equal(response.status(),200);
    await page.locator("#switchDesk").click();
    await page.locator("#bench").waitFor({state:"visible"});
    await page.locator("#loading").waitFor({state:"hidden"});
    assert.match(await page.locator("#engine").textContent(),/LOCAL SERVICE/);
    assert.equal(await page.locator("#clock").textContent(),"T 000004");
  }
  const tap=q=>p.locator(q).tap();
  const paint=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const clickWorld=async(x,z)=>{
    await paint();
    const b=await p.locator("#canvas").boundingBox(),u=Math.min(b.width,b.height)/36;
    const px=b.x+b.width/2+(x+.5-16)*u,py=b.y+b.height/2+(z+.5-16)*u;
    await p.touchscreen.tap(px,py);await paint();
    return {px,py};
  };
  await tap("#plan");await tap("#home");
  // The sheet's expand button appears under this column on a 390 × 844 phone.
  const {px,py}=await clickWorld(28,11),expand=await p.locator("#panelSize").boundingBox();
  assert.ok(px>=expand.x&&px<=expand.x+expand.width&&py>=expand.y&&py<=expand.y+expand.height);
  assert.equal(await p.locator("#panelSize").getAttribute("aria-expanded"),"false","ghost tap opened the sheet");
  await tap("#inspector .close-panel");
  await clickWorld(18,19);
  assert.match(await p.locator("#identity").innerText(),/rover-003/);
  await tap('[data-tab="ports"]');await paint();
  assert.equal(await p.locator(".sense .yes").count(),4);
  await tap("#pin");await tap("#panelSize");await paint();
  assert.equal(await p.locator("#canvas").isVisible(),false);
  await tap("#panelSize");await tap("#inspector .close-panel");await paint();
  const start=await p.locator("#zoomReset").textContent();
  const cdp=await context.newCDPSession(p);
  const send=(type,points)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:points.map(([x,y],id)=>({x,y,id}))});
  await send("touchStart",[[155,315],[235,315]]);
  await send("touchMove",[[130,300],[260,300]]);
  await send("touchMove",[[115,285],[275,285]]);
  await send("touchEnd",[]);await paint();
  assert.ok(parseFloat(await p.locator("#zoomReset").textContent())>parseFloat(start));
  assert.equal(await p.locator("#inspector").isVisible(),false,"pinch selected an entity");
  assert.deepEqual(messages,["view","view"],"touch navigation modified the session");
  // Delimit the multi-touch gesture. Chromium suppresses click synthesis
  // for a new tap immediately following two simultaneous touchEnd events.
  await p.waitForTimeout(450);
  await tap("#step");
  await p.waitForFunction(()=>document.getElementById("clock").textContent==="T 000005");
  reference.step();
  await tap("#quickSelection");await paint();
  const a=World.get(reference.cursor,"rover-003");
  assert.match(await p.locator("#comparison").innerText(),/312 \/ 320 → 310 \/ 320/);
  assert.equal(a.energy,310);
  await tap("#inspector .close-panel");

  // A separate open tab sees revision zero. A stale attempt must leave the
  // world untouched. Refresh and verify via a real downloaded record.
  await other.locator("#step").click();
  await other.waitForFunction(()=>document.getElementById("toast").textContent.includes("另一窗口"));
  assert.equal(await other.locator("#clock").textContent(),"T 000004");
  await other.reload();await other.locator("#loading").waitFor({state:"hidden"});
  assert.equal(await other.locator("#clock").textContent(),"T 000005");
  const download=other.waitForEvent("download");
  await other.locator("#save").click();
  assert.deepEqual(JSON.parse(fs.readFileSync(await (await download).path(),"utf8")),reference.save());
  assert.deepEqual(messages,["view","view","step","step","view","save"]);
  assert.deepEqual(errors,[]);
  console.log("T4 touchscreen selection, 2× DPR pinch and inspection, T5, stale-tab rejection, refresh and exact export passed.");
}
async function main(){
  const args=["genesis/server.cjs",...(port?[port]:[])];
  const child=spawn(process.execPath,args,{cwd:root,stdio:["ignore","pipe","inherit"]});
  let browser;
  try{
    const [banner]=await Promise.race([
      once(child.stdout,"data"),
      once(child,"exit").then(([code])=>{throw Error("Server exited at startup ("+code+"). Check the port.");})
    ]);
    assert.ok(String(banner).includes(url));
    console.log("node "+args.join(" ")+" · "+url);
    browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:"chrome"});
    console.log("Chromium",browser.version());
    await verify(browser);
  }finally{
    if(child.exitCode===null&&child.signalCode===null)child.kill();
    await browser?.close();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
