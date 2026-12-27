// Opt-in end-to-end test. Install playwright-core in an isolated test environment.
// Runs the checked-in file directly, then the HTTP service. No third-party web resources.
"use strict";
const assert=require("node:assert/strict");
const {once}=require("node:events");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const {chromium}=require("playwright-core");
const {createServer}=require("../server.cjs");

async function verify(browser,url,local){
  const page=await browser.newPage({viewport:{width:1440,height:920},acceptDownloads:true});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(6000);
  const text=async id=>(await page.locator("#"+id).innerText()).trim();
  const click=id=>page.locator("#"+id).click();
  const waitTick=async n=>page.waitForFunction(n=>document.querySelector("#clock").textContent==="T "+String(n).padStart(6,"0"),n);
  await page.goto(url);
  await page.waitForSelector("#loading",{state:"hidden"});
  assert.equal(await text("engine"),local?"LOGOS/0 · WORKER":"LOGOS/0 · LOCAL SERVICE");
  await waitTick(4);
  assert.match(await text("details"),/96 \/ 100/);
  const canvas=page.locator("canvas");
  await page.waitForFunction(()=>document.querySelector("canvas").width>400);
  if(process.env.GENESIS_SHOTS)await page.screenshot({path:path.join(process.env.GENESIS_SHOTS,(local?"file":"service")+"-default.png")});
  // Click via projection in a detached renderer at the same camera, without reading app internals.
  async function pick(x,y,z) {
    const pt=await page.evaluate(([x,y,z])=>{
      const c=document.querySelector("canvas");
      const r=new Logos.Renderer(document.createElement("canvas"));
      r.resize(c.width,c.height);
      const s=new Logos.Session();s.step(4);r.draw(s.cursor,null);
      const [u,v]=r.project(x,y,z);
      return {x:u*c.clientWidth/c.width,y:v*c.clientHeight/c.height};
    },[x,y,z]);
    await canvas.click({position:pt});
  }
  await pick(17.5,6.38,16.5);
  assert.match(await text("identity"),/lamp-001/);
  await page.locator('[data-mode="add"]').click();
  await page.selectOption("#brush","rock");
  await pick(15.5,4,16.5);
  await page.waitForFunction(()=>document.querySelector("#identity").innerText.includes("rock-"));
  await page.keyboard.press("Escape");
  await click("move");await pick(15.5,4,17.5);
  await page.waitForFunction(()=>document.querySelector("#revisions").textContent==="2");
  await click("delete");await click("confirm");
  await page.waitForFunction(()=>document.querySelector("#revisions").textContent==="3");
  await page.locator('#objects [data-jump="lamp-001"]').click();
  await page.locator('[data-pane="inspect"]').click();
  await page.fill("#expression","cell.energy + world.time");
  await click("evaluate");assert.equal(await text("answer"),"= 100");
  await page.fill("#expression","world.time = 4");await click("evaluate");
  assert.match(await text("answer"),/只接受/);
  await page.locator('[data-pane="events"]').click();
  await click("editor");
  await page.fill("#source","cell.energy = 100;");
  await click("confirm");
  assert.match(await text("error"),/不可写入/);
  await click("alt");await click("confirm");
  await page.waitForSelector("#modal",{state:"hidden"});
  await click("step");await waitTick(5);
  await page.locator('[data-tab="process"]').click();
  assert.match(await text("details"),/yield/);
  await page.locator('[data-tab="state"]').click();
  await click("power");await page.fill("#energy","1");await click("confirm");
  await page.waitForSelector("#modal",{state:"hidden"});
  await click("step");await waitTick(6);
  assert.match(await text("details"),/熄灭/);
  await click("back");await waitTick(5);
  assert.ok(await page.isDisabled("#editor"));
  await click("fork");
  await page.waitForFunction(()=>document.querySelector("#branches").value==="2");
  await click("power");await page.fill("#energy","50");await click("confirm");
  await page.waitForSelector("#modal",{state:"hidden"});
  await click("step");await waitTick(6);
  assert.match(await text("details"),/49 \/ 100/);
  await page.selectOption("#branches","1");
  await page.waitForFunction(()=>document.querySelector("#details").innerText.includes("0 / 100"));
  await click("verify");
  await page.waitForFunction(()=>document.querySelector("#toast").innerText.includes("回放通过"));
  const download=page.waitForEvent("download");
  await click("save");
  const file=await (await download).path();
  await click("fresh");await click("confirm");await waitTick(0);
  await page.setInputFiles("#file",file);await click("confirm");await waitTick(6);
  await click("play");
  await page.waitForFunction(()=>parseInt(document.querySelector("#clock").textContent.slice(2))>6);
  await click("play");
  await click("fresh");await page.selectOption("#preset","model");await click("confirm");await waitTick(4);
  assert.equal(await text("answer"),"= false");
  for(const name of ["g2-world.json","g2-control.json"]){
    const saved=require("../examples/"+name);
    await page.setInputFiles("#file",{name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(saved.tick);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const [preset,energy,fp] of [["g2",313,"1afcc5fb"],["g2Control",315,"d49a3be4"]]){
    await click("fresh");await page.selectOption("#preset",preset);await click("confirm");
    await page.waitForSelector("#modal",{state:"hidden"});await waitTick(0);
    assert.match(await text("identity"),/rover-003/);
    await click("tip");await waitTick(4);
    assert.ok((await text("details")).includes(energy+" / 320"));
    await click("verify");await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),fp);
  }
  for(const name of ["adopt-pre-actual.json","adopt-pre-control.json"]){
    const saved=require("../experiments/g14/"+name);
    await page.setInputFiles("#file",{name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(saved.tick);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const name of ["east-post2-actual.json","east-post2-control.json"]){
    const saved=require("../experiments/g13/"+name);
    await page.setInputFiles("#file",{name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(saved.tick);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const name of ["clock-42.json","pair-46.json"]){
    const saved=require("../experiments/g12/"+name);
    await page.setInputFiles("#file",{name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(saved.tick);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const name of ["clock-38.json","pair-42.json"]){
    const saved=require("../experiments/g11/"+name);
    await page.setInputFiles("#file",{name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(saved.tick);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const name of ["clock-34.json","pair-38.json"]){
    const saved=require("../experiments/g10/"+name);
    await page.setInputFiles("#file",{name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(saved.tick);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const name of ["clock-enum-30.json","pair-enum-34.json","pair-enum-26.json","clock-plain-30.json"]){
    const saved=require("../experiments/g9/"+name);
    await page.setInputFiles("#file",{name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(saved.tick);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const name of ["pair-rows-18.json","pair-rows-10.json","clock-columns-22.json","clock-columns-14.json","pair-columns-22.json","pair-columns-14.json"]){
    const saved=require("../experiments/g8/"+name);
    await page.setInputFiles("#file",{name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(saved.tick);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const task of ["flip","pair","clock"])for(const arm of ["actual","control"]){
    const name=task+"-"+arm+".json",saved=require("../experiments/g7/"+name);
    await page.setInputFiles("#file",{name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(6);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const name of ["1-band-actual","1-band-control","3-band-actual","3-band-control"]){
    const saved=require("../experiments/g5/"+name+".json");
    await page.setInputFiles("#file",{name:name+".json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(6);
    await click("verify");
    await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),saved.state);
  }
  for(const [name,fp] of [["g4-signal","ff9f76c5"],["g4-control","a04a745d"]]){
    const g4=require("../examples/"+name+".json");
    await page.setInputFiles("#file",{name:name+".json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(g4))});
    await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(12);
    await click("verify");await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),fp);
    await click("back");await waitTick(11);await click("back");await waitTick(10);
    assert.ok((await text("details")).includes(name==="g4-signal"?"点亮":"熄灭"));
  }
  const offlineG3=require("../examples/g3-syntax.json");
  await page.setInputFiles("#file",{name:"g3-syntax.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(offlineG3))});
  await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(12);
  assert.ok((await text("details")).includes("else if"));
  await click("verify");await page.waitForFunction(()=>document.querySelector("#toast").innerText.includes("64675e1c"));
  const lampDemo=require("../examples/g3-handwritten.json");
  await page.setInputFiles("#file",{name:"g3-handwritten.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(lampDemo))});
  await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});await waitTick(12);
  assert.match(await text("details"),/4 \/ 100/);
  await click("back");await waitTick(11);await click("back");await waitTick(10);
  assert.match(await text("details"),/点亮/);
  await click("tip");await waitTick(12);await click("verify");
  await page.waitForFunction(()=>document.querySelector("#toast").innerText.includes("172b5f02"));
  // Replay the historical source only under the extended syntax. G1 did not produce a world.
  const counter=require("../examples/g1-syntax.json");
  await page.setInputFiles("#file",{name:"g1-syntax.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(counter))});
  await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});
  await page.locator('#objects [data-jump="rover-003"]').click();
  assert.match(await text("details"),/314 \/ 320/);
  assert.ok((await text("details")).includes("tick++;"));
  await click("verify");await page.waitForFunction(()=>document.querySelector("#toast").innerText.includes("23f59a0a"));
  // Handwritten reference, never a model receipt. Exercise the same import path as flash.py.
  const trial=require("../experiments/settle.cjs").assess({id:"rover-003",format:"generator",
    source:"function* main(){if(sense.east){self.dx=1;}yield;if(sense.east){self.dx=1;}yield;return;}"});
  assert.ok(trial.settled);
  await page.setInputFiles("#file",{name:"world.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(trial.actual.file))});
  await click("confirm");await page.waitForSelector("#modal",{state:"hidden"});
  await page.locator('#objects [data-jump="rover-003"]').click();
  assert.match(await text("details"),/315 \/ 320/);
  await click("verify");
  await page.waitForFunction(fp=>document.querySelector("#toast").innerText.includes(fp),trial.actual.file.state);
  await click("fresh");await page.selectOption("#preset","transfer");await click("confirm");await waitTick(0);
  await page.waitForSelector("#modal",{state:"hidden"});
  assert.match(await text("identity"),/rover-058/);
  assert.match(await text("details"),/9 \/ 12/);
  assert.match(await text("details"),/self.load/);
  await click("step");await waitTick(1);
  await page.locator('#objects [data-jump="card-057"]').click();
  assert.match(await text("details"),/已写入/);
  assert.match(await text("details"),/rover-003/);
  assert.match(await text("details"),/self.save/);
  await page.locator('#objects [data-jump="rover-058"]').click();
  await click("step");await waitTick(2);
  assert.match(await text("details"),/6 \/ 12/);
  assert.match(await text("details"),/self.save/);
  assert.doesNotMatch(await text("details"),/self.load/);
  if(process.env.GENESIS_SHOTS)await page.screenshot({path:path.join(process.env.GENESIS_SHOTS,(local?"file":"service")+"-transfer.png")});
  await click("step");await waitTick(3);
  await click("step");await waitTick(4);
  assert.match(await text("details"),/累计步数\s*2/);
  await click("tip");await waitTick(6);await click("verify");
  await page.waitForFunction(()=>document.querySelector("#toast").innerText.includes("afbf11cc"));
  await click("origin");await waitTick(0);await click("step");await waitTick(1);
  await click("fork");await page.waitForFunction(()=>document.querySelector("#branches").value==="2");
  await page.locator('#objects [data-jump="card-057"]').click();
  await click("delete");await click("confirm");
  await page.waitForSelector("#modal",{state:"hidden"});
  await page.locator('#objects [data-jump="rover-058"]').click();
  for(const tick of [2,3,4]){await click("step");await waitTick(tick);}
  assert.match(await text("details"),/累计步数\s*0/);
  assert.match(await text("details"),/self.load/);
  await click("editor");await click("saveCard");
  assert.match(await page.inputValue("#source"),/self.save/);
  await click("loadCard");assert.match(await page.inputValue("#source"),/self.load/);await click("cancel");
  await click("fresh");await page.selectOption("#preset","pulse");await click("confirm");await waitTick(39);
  await click("tip");await waitTick(172);await click("verify");
  await page.waitForFunction(()=>document.querySelector("#toast").innerText.includes("02638778"));
  await click("grid");await click("zoomIn");await click("home");
  const rect=await canvas.boundingBox();
  await page.mouse.move(rect.x+120,rect.y+110);await page.mouse.down();
  await page.mouse.move(rect.x+250,rect.y+160,{steps:6});await page.mouse.up();
  for(const [width,height] of [[1440,920],[1100,710],[768,1024],[390,844],[360,740]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const size=await canvas.boundingBox();
    assert.ok(size.width>=width*0.46&&size.height>=height*0.48,"canvas layout "+width);
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),"overflow "+width);
    if(process.env.GENESIS_SHOTS)await page.screenshot({path:path.join(process.env.GENESIS_SHOTS,(local?"file":"service")+"-"+width+".png")});
  }
  await click("showTree");await page.locator('#objects [data-jump="rover-003"]').click();
  await page.waitForSelector("#inspector",{state:"visible"});
  assert.match(await text("identity"),/rover-003/);
  assert.deepEqual(errors,[]);
  console.log((local?"file":"service")+": selection, place/move/remove, VM, E/C, fork, import/export, card transfer and counterfactual, play, orbit and responsive layout passed");
  await page.close();
}
async function main(){
  const b=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:"chrome"});
  const server=createServer();
  try{
    console.log("Chromium",b.version());
    await verify(b,pathToFileURL(path.join(__dirname,"../index.html")).href,true);
    server.listen(0,"127.0.0.1");await once(server,"listening");
    await verify(b,"http://127.0.0.1:"+server.address().port+"/",false);
  }finally{server.close();await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
