// Optional browser acceptance at the existing world and replay limits. Generate
// records with public commands, then import them through the normal file control.
"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {run}=require("./browser-host.cjs");
const {Session,World:W,Replay:R}=globalThis.Logos;

function denseWorld(){
  const ref=new Session(),s=ref.cursor;
  for(let z=0;z<W.D&&s.entities.length<W.MAX_ENTITIES;z++){
    for(let x=0;x<W.W&&s.entities.length<W.MAX_ENTITIES;x++){
      if(!W.at(s,x,z)&&W.surface(s,x,z)!==5)ref.edit({op:"add",kind:"rover",x,z});
    }
  }
  assert.equal(s.entities.length,W.MAX_ENTITIES);
  return ref;
}
function longHistory(){
  const ref=new Session();
  for(let i=0;i<R.OPS;i++){
    const t=Math.floor(i*(R.LIMIT-1)/(R.OPS-1));
    while(ref.cursor.tick<t)ref.step(Math.min(256,t-ref.cursor.tick));
    ref.edit({op:"power",id:"cell-002",energy:100,capacity:100});
  }
  ref.step();assert.equal(ref.cursor.tick,R.LIMIT);
  return ref.save();
}

async function verify(browser,url,standalone){
  const page=await browser.newPage({viewport:{width:1440,height:920},acceptDownloads:true});
  page.setDefaultTimeout(15000);
  const loc=q=>page.locator(q),click=q=>loc(q).click(),errors=[];
  const tick=t=>page.waitForFunction(t=>document.querySelector("#clock").textContent==="T "+String(t).padStart(6,"0"),t);
  const load=async record=>{
    await page.setInputFiles("#file",{name:"limit.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(record))});
    await click("#confirm");await loc("#modal").waitFor({state:"hidden"});await tick(record.tick);
  };
  const checkSave=async expected=>{
    const download=page.waitForEvent("download");await click("#save");
    assert.deepEqual(JSON.parse(fs.readFileSync(await (await download).path(),"utf8")),expected);
  };
  page.on("pageerror",e=>errors.push(e.message));
  try{
    await page.goto(url+"#workbench");await loc("#loading").waitFor({state:"hidden"});
    const ref=denseWorld(),before=ref.cursor.serial;
    await load(ref.save());
    assert.equal(Number(await loc("#total").textContent()),W.MAX_ENTITIES);
    await click("#plan");await click("#home");await click("#links");
    await page.selectOption("#speed","20");
    await click("#until");await page.selectOption("#conditionType","load");await click("#confirm");
    await tick(1);ref.step();assert.ok(ref.cursor.serial-before>ref.cursor.events.length);
    assert.match(await loc("#toast").textContent(),/超出最近事件窗口/);
    assert.equal(await loc("#play").getAttribute("aria-label"),"运行");
    await click('[data-pane="events"]');
    assert.equal(await loc("#console [data-event]").count(),ref.cursor.events.length);
    await checkSave(ref.save());

    const record=longHistory();
    await load(record);
    for(const id of ["play","until","step","tip"])assert.ok(await loc("#"+id).isDisabled(),id);
    assert.equal(await loc("#marks .edit").count(),R.OPS);
    const off=await loc("#marks .edit").evaluateAll((nodes,limit)=>nodes.map((node,i)=>{
      const t=Math.floor(i*(limit-1)/(nodes.length-1));
      return Math.abs(node.offsetLeft-node.parentElement.clientWidth*t/limit);
    }),R.LIMIT);
    assert.ok(Math.max(...off)<1,"misplaced intervention at a large time");
    await click('[data-pane="edits"]');
    assert.equal(await loc("#console .lineitem").count(),R.OPS);
    await click("#back");await tick(R.LIMIT-1);
    assert.ok(await loc("#editor").isDisabled());
    await click("#play");await tick(R.LIMIT);
    assert.equal(await loc("#play").getAttribute("aria-label"),"运行");
    await click("#goto");await page.fill("#seekTick","0");await click("#confirm");await tick(0);
    await checkSave(record);
    // A fork at T0 copies its one edit, not the parent's later commands.
    for(let i=2;i<=R.BRANCHES;i++){
      await click("#fork");await page.waitForFunction(i=>+document.querySelector("#branches").value===i,i);
    }
    assert.ok(await loc("#fork").isDisabled());
    assert.equal(await loc("#console .lineitem").count(),1);
    await page.selectOption("#branches","1");await tick(R.LIMIT);await checkSave(record);
    assert.deepEqual(errors,[]);
    console.log((standalone?"standalone":"service")+": "+W.MAX_ENTITIES+" entities, event overflow, "+R.OPS+
      " intervention markers, T"+R.LIMIT+", "+R.BRANCHES+" branches and exact parent export passed.");
  }finally{await page.close();}
}
run(verify).catch(e=>{console.error(e);process.exitCode=1;});
