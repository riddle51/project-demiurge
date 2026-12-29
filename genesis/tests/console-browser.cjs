// Exercise the same HTML and loopback endpoints a user opens. No exposed app
// state or synthetic transport. Compare exported records with an independent Session.
"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {run}=require("./browser-host.cjs");
const {Session}=globalThis.Logos;
const modeName=local=>local?(process.env.GENESIS_STATIC_HTTP?"static":"file"):"service";
const errors=[];
async function verify(browser,url,local){
  const page=await browser.newPage({viewport:{width:1440,height:920},acceptDownloads:true,reducedMotion:"reduce"});
  const mode=modeName(local),loc=q=>page.locator(q),click=q=>loc(q).click();
  const key=k=>page.keyboard.press(k);
  const content=q=>loc(q).innerText();
  const waitTick=n=>page.waitForFunction(n=>document.querySelector("#clock").textContent==="T "+String(n).padStart(6,"0"),n);
  const paint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const modalClosed=()=>loc("#modal").waitFor({state:"hidden"});
  const shots=process.env.GENESIS_SHOTS;
  const snap=async name=>{
    await paint();
    if(shots)await page.screenshot({path:path.join(shots,mode+"-"+name+".png")});
  };
  const assertClean=async tag=>{
    if(!process.env.GENESIS_AXE)return;
    if(!await page.evaluate(()=>!!window.axe))await page.addScriptTag({path:process.env.GENESIS_AXE});
    const violations=await page.evaluate(async()=>{
      const out=await window.axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]}});
      return out.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>[n.target,n.failureSummary])}));
    });
    assert.deepEqual(violations,[],tag+" "+JSON.stringify(violations));
  };
  const open=async()=>{
    await page.goto(url);await loc("#loading").waitFor({state:"hidden"});await paint();
  };
  const preset=async value=>{
    await click("#fresh");await page.selectOption("#preset",value);await click("#confirm");await modalClosed();
  };
  const exported=async()=>{
    const item=page.waitForEvent("download");await click("#save");
    return JSON.parse(fs.readFileSync(await (await item).path(),"utf8"));
  };
  const jump=async tick=>{
    await click("#goto");await page.fill("#seekTick",String(tick));await click("#confirm");await modalClosed();await waitTick(tick);
  };
  const condition=async expression=>{
    await click("#until");await page.fill("#condition",expression);await click("#confirm");await modalClosed();
  };
  const stopped=async()=>page.waitForFunction(()=>document.querySelector("#play").getAttribute("aria-label")==="运行");
  const messages=[],network=new Set();
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",req=>{
    const requestUrl=req.url();
    if(requestUrl.startsWith("http"))network.add(requestUrl);
    if(req.method()==="POST")messages.push(req.postDataJSON().m);
  });
  page.setDefaultTimeout(8000);
  try{
    await open();await waitTick(4);
    const reference=new Session();reference.step(4);
    assert.deepEqual(await exported(),reference.save());
    await assertClean("initial");
    await snap("launch");
    const initialWrites=messages.length;
    await key("o");assert.match(await content("#modalBody"),/408 \/ 420 E/);
    await assertClean("world status");await key("Escape");
    await key("]");assert.match(await content("#identity"),/cell-002/);
    await key("[");assert.match(await content("#identity"),/lamp-001/);
    await key("r");

    // Select a terrain column with keyboard focus on the map. Navigate to a
    // rover by searching, and require the actual sense ports, not a world dump.
    await loc("#canvas").focus();await key("ArrowLeft");await key("Enter");
    assert.match(await content("#identity"),/地形/);
    assert.match(await content("#details"),/地表剖面/);
    await key("/");assert.equal(await page.evaluate(()=>document.activeElement.id),"query");
    await page.fill("#query","rover-003");await key("Enter");
    assert.match(await content("#identity"),/rover-003/);
    await click('[data-tab="ports"]');await paint();
    assert.equal(await loc(".sense .yes").count(),4);
    const ports=await content("#details");
    assert.match(ports,/sense.east/);assert.match(ports,/self\.dx/);
    assert.doesNotMatch(ports,/cell-002|world\.|rover-003|lamp-001/);
    assert.ok(await loc("#overlayLegend").isVisible());
    await assertClean("ports");await snap("senses");
    await key("m");await key("g");await key("h");await paint();
    assert.equal(await loc("#plan").getAttribute("aria-pressed"),"true");
    await key("y");await snap("heights");
    assert.equal(await loc("#heightMap").getAttribute("aria-pressed"),"true");
    assert.match(await content("#overlayLegend"),/表层 Y/);
    await key("l");await paint();
    assert.match(await content("#overlayLegend"),/电池连接 1/);
    assert.match(await content("#overlayLegend"),/唯一邻卡 0/);
    assert.match(await content("#overlayLegend"),/可达/);
    await key("l");
    // A north-up full map spans exactly 36 columns including two margins per side.
    const box=await loc("#canvas").boundingBox(),unit=Math.min(box.width,box.height)/36;
    await loc("#canvas").click({position:{x:box.width/2+1.5*unit,y:box.height/2+.5*unit}});
    assert.match(await content("#identity"),/lamp-001/);
    await key("m");await key("r");await key("g");
    await key("v");assert.ok(!await loc("#inspector").isVisible());await key("v");
    await key("i");assert.ok(!await loc("#inspector").isVisible());await key("i");
    await click("#pin");assert.match(await content("#comparison"),/B1 · T4/);
    assert.equal(messages.length,initialWrites,"map inspection sent a session command");
    assert.deepEqual(await exported(),reference.save());

    // 20× normally advances in pairs. A one-tick condition at an odd offset must fire.
    await page.selectOption("#speed","20");
    await click("#until");await page.fill("#condition","cell.energy");await click("#confirm");
    assert.match(await content("#error"),/布尔/);await click("#cancel");
    await condition("world.time === 7");await waitTick(7);await stopped();
    reference.step(3);
    assert.match(await content("#comparison"),/96 \/ 100 → 93 \/ 100/);
    assert.deepEqual(await exported(),reference.save());
    await jump(5);assert.ok(await loc("#editor").isDisabled());
    await click("#play");await waitTick(7);await stopped();
    assert.deepEqual(await exported(),reference.save(),"historical play overshot its tip");
    await click('[data-pane="events"]');
    const parentEvents=await content("#console");
    await jump(5);await click("#fork");await page.waitForFunction(()=>document.querySelector("#branches").value==="2");
    await click("#power");await page.fill("#energy","8");await click("#confirm");await modalClosed();
    assert.match(await content("#comparison"),/96 \/ 100 → 8 \/ 100/);
    assert.match(await content("#console"),/设置 E \/ C = 8 \/ 100/);
    assert.equal(await loc("#energyMeter").getAttribute("aria-valuenow"),"8");
    await click("#collapse");
    await snap("pin");
    await click("#editor");await click("#alt");await click("#confirm");await modalClosed();
    await click("#compareSource");
    assert.match(await content(".code.after"),/let i = 0/);
    assert.match(await content(".code.before"),/self.light = true/);
    await assertClean("source comparison");await click("#close");
    await click("#unpin");
    await page.selectOption("#branches","1");await waitTick(7);
    await click('[data-pane="events"]');
    assert.equal(await content("#console"),parentEvents,"same-sequence fork events leaked back into the parent");
    await click("#collapse");
    assert.deepEqual(await exported(),reference.save(),"fork changed parent");
    await click("#editor");await page.fill("#source","self.light = true;\nworld.time = 3;");
    assert.match(await content("#diagnostic"),/L2/);
    await click("#restore");assert.match(await content("#diagnostic"),/编译通过/);
    await assertClean("editor");await click("#cancel");
    assert.deepEqual(await exported(),reference.save(),"editor preview changed the world");

    await preset("transfer");await waitTick(0);
    await paint();assert.match(await content("#overlayLegend"),/唯一邻卡 2/);
    await click("#until");await page.selectOption("#conditionType","load");await page.selectOption("#eventSubject","rover-058");
    await assertClean("event watch");await click("#confirm");await modalClosed();await waitTick(2);await stopped();await paint();
    assert.match(await content("#tags"),/安装/);
    assert.match(await content("#latest"),/card-057/);
    await click("#latest");assert.match(await content("#modalTitle"),/安装/);await click("#close");
    await paint();assert.match(await content("#overlayLegend"),/唯一邻卡 1/);
    await click('[data-pane="events"]');await page.selectOption("#eventType","card");
    assert.equal(await loc("#console .lineitem").count(),2);
    await page.fill("#eventSearch","T1");assert.equal(await loc("#console .lineitem").count(),1);
    await page.fill("#eventSearch","");
    await click("#related");assert.equal(await loc("#console .lineitem").count(),1);
    await page.fill("#eventSearch","CARD-057");await click("#console [data-event]");
    assert.match(await content("#modalBody"),/同一程序卡 · card-057/);
    assert.match(await content("#modalBody"),/rover-003 · 写入 card-057/);
    assert.match(await content("#modalBody"),/同拍的其他事件/);
    await assertClean("relation");await snap("cause");
    await click('#modalBody [data-tick="1"]');await waitTick(1);await modalClosed();
    await click("#tip");await waitTick(6);await click("#verify");
    await page.waitForFunction(()=>document.querySelector("#toast").textContent.includes("afbf11cc"));
    assert.deepEqual(await exported(),require("../examples/transfer.json"));

    await preset("pulse");await waitTick(39);await jump(80);
    await click("#links");await paint();
    assert.match(await content("#overlayLegend"),/电池连接 0/);
    await click('[data-tab="ports"]');
    assert.doesNotMatch(await content("#details"),/self\.x|sense\.north|cell-002/);
    assert.match(await content("#details"),/cell.energy\s*0/);
    await jump(92);await click('[data-tab="process"]');
    await paint();assert.match(await content("#overlayLegend"),/电池连接 1/);
    await click("#links");
    assert.match(await content("#details"),/\bi\s*40/);
    await click("#step");await waitTick(93);assert.match(await content("#details"),/\bi\s*41/);
    assert.deepEqual(await exported(),require("../examples/pulse.json"));
    await snap("pulse");
    // Exhaust the visible history window. Reconcile the UI against Session
    // in both directions, then rewind to the original inspection point.
    await click('[data-pane="events"]');await click('[data-tab="log"]');
    const pulse=new Session();pulse.handle({type:"load",file:require("../examples/pulse.json")});
    for(const time of [172,121,119,42,93]){
      await jump(time);pulse.handle({type:"seek",tick:time});
      const ids=async root=>loc(root+" [data-event]").evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.event)));
      const ordered=pulse.cursor.events.slice().reverse();
      assert.deepEqual(await ids("#console"),ordered.map(e=>e.seq),"event window T"+time);
      assert.deepEqual(await ids("#details"),ordered.filter(e=>e.id==="lamp-001").map(e=>e.seq),"actor events T"+time);
    }

    // No focus or camera reset is allowed to change the replay when rotating devices.
    await click("#collapse");
    for(const [width,height] of [[1920,1080],[1280,720],[1051,671],[851,700],[768,1024],[844,390],[667,375],[390,844],[360,740],[320,568]]){
      await page.setViewportSize({width,height});await paint();
      const report=await page.evaluate(()=>{
        const bad=[];
        for(const sel of ["header button","header select",".replay button","nav button","nav select",".tools button",".hud button","#consoleHead button","#zoom button","#toggleMap","#quickSelection"]){
          for(const b of document.querySelectorAll(sel)){
            const r=b.getBoundingClientRect();
            if(r.width===0||r.height===0)continue;
            const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
            if(r.left<-.1||r.right>innerWidth+.1||r.top<-.1||r.bottom>innerHeight+.1||!b.contains(hit))
              bad.push([b.id||b.dataset.mode||b.dataset.pane,hit?.id,hit?.className?.toString()]);
          }
        }
        if(document.body.scrollWidth>innerWidth)bad.push("body overflow");
        return bad;
      });
      assert.deepEqual(report,[],width+"×"+height+" controls "+JSON.stringify(report));
    }
    await page.setViewportSize({width:390,height:844});await paint();await snap("compact");
    await assertClean("compact");
    await click("#showTree");await click('#objects [data-jump="rover-003"]');
    assert.ok(await loc("#inspector").isVisible());await click('[data-tab="ports"]');
    await assertClean("compact ports");await snap("compact-ports");
    const map=await loc("#canvas").boundingBox(),sheet=await loc("#inspector").boundingBox();
    assert.ok(map.height>=220&&map.y+map.height<=sheet.y+.5,"phone inspector covers the map");
    await click("#panelSize");await paint();
    assert.ok((await loc("#inspector").boundingBox()).height>sheet.height);
    await key("Escape");await paint();
    assert.ok(await loc("#canvas").isVisible()&&await loc("#inspector").isVisible());
    await page.setViewportSize({width:667,height:375});await paint();
    assert.ok((await loc("#details").boundingBox()).height>90);
    assert.ok((await loc("#canvas").boundingBox()).width>=330);
    await click('[data-pane="events"]');await paint();
    assert.ok(!await loc("#inspector").isVisible()&&await loc("#filters").isVisible());
    await click("#showInspector");await paint();
    assert.ok(await loc("#inspector").isVisible()&&!await loc("#filters").isVisible());
    await key("Escape");assert.ok(!await loc("#inspector").isVisible());
    assert.deepEqual(await exported(),require("../examples/pulse.json"));
    if(!local)assert.ok(messages.some(m=>m.type==="fork")&&messages.some(m=>m.type==="edit"));
    for(const request of network)assert.ok(request===url||(!local&&request===url+"session"),"Unexpected resource "+request);
    assert.deepEqual(errors,[]);
    console.log(mode+": exact exports, ports, keyboard, pauses, replay, comparisons, event links and 10 viewports passed"+(process.env.GENESIS_AXE?" with axe":""));
  }finally{await page.close();}

  if(local){
    const inline=await browser.newPage();
    try{
      await inline.addInitScript(()=>Object.defineProperty(window,"Worker",{value:undefined}));
      await inline.goto(url);await inline.waitForSelector("#loading",{state:"hidden"});
      assert.equal(await inline.locator("#engine").textContent(),"LOGOS/0 · LOCAL");
      await inline.locator("#step").click();assert.equal(await inline.locator("#clock").textContent(),"T 000005");
      console.log("Inline fallback stepped from T4 to T5.");
    }finally{await inline.close();}
  }
}
run(verify).catch(e=>{console.error(e,errors);process.exitCode=1;});
