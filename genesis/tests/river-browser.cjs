// Run against both delivered entry points. Exercise the UI as a reader would.
// GENESIS_SHOTS captures unmodified service views during this test.
"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {run}=require("./browser-host.cjs");
const {Session}=globalThis.Logos;
const sizes=[
  [1920,1080],[1440,920],[1280,720],[1024,768],[900,600],[851,700],[850,700],[820,1180],
  [768,1024],[721,600],[720,600],[719,540],[640,920],[560,760],[540,640],[500,790],
  [430,932],[414,896],[390,844],[375,812],[360,740],[356,640],[320,568],
  [932,430],[844,390],[736,414],[667,375],[640,360],[568,320],[540,360]
];

function audit(){
  const bad=[],bounds=e=>e.getBoundingClientRect(),visible=e=>!!e.getClientRects().length;
  const bank=bounds(document.querySelector("#bank"));
  const boxes=[...document.querySelectorAll("#fieldWindow,#riverScale,.caption")].filter(visible);
  for(const [i,node] of boxes.entries()){
    const box=bounds(node),name=node.id||node.className;
    if(box.x<bank.left||box.right>bank.right||box.top<bank.top||box.bottom>bank.bottom)bad.push([name,"outside map"]);
    for(const other of boxes.slice(i+1)){
      const r=bounds(other);
      if(r.left<box.right&&r.right>box.left&&r.top<box.bottom&&r.bottom>box.top)
        bad.push([name,"covers",other.id||other.className]);
    }
  }
  for(const b of document.querySelectorAll("#mast button,#river button")){
    if(!visible(b))continue;
    const r=bounds(b),name=b.id||b.textContent;
    if(!b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))bad.push([name,"obstructed"]);
    if(r.x<0||r.right>innerWidth+.1||r.y<0||r.bottom>innerHeight+.1)bad.push([name,"out of bounds"]);
    if(b.scrollWidth>b.clientWidth+1||b.scrollHeight>b.clientHeight+1)bad.push([name,"clipped"]);
  }
  for(const el of document.querySelectorAll("body,#mast,#river,#riverBar,#fieldWindow,#storyFoot,#storyLine,#deskTitle")){
    if(el.scrollWidth>el.clientWidth+1)bad.push([el.id||el.tagName,"horizontal overflow"]);
  }
  return bad;
}
async function drag(page,locator,dx,dy){
  const {x,y}=await locator.boundingBox();
  await page.mouse.move(x+25,y+14);await page.mouse.down();
  await page.mouse.move(x+25+dx,y+14+dy,{steps:6});await page.mouse.up();
}
async function verify(browser,url,standalone){
  const outputs=standalone?null:process.env.GENESIS_SHOTS;
  if(outputs)fs.mkdirSync(outputs,{recursive:true});
  const errors=[],posts=[],network=new Set();
  const observe=page=>{
    page.setDefaultTimeout(10000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",e=>{if(e.type()==="error")errors.push(e.text());});
    page.on("request",r=>{
      if(r.url().startsWith("http"))network.add(r.url());
      if(r.method()==="POST")posts.push(r.postDataJSON().m.type);
    });
  };
  const paint=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const capture=async(page,name)=>{
    if(!outputs)return;
    await page.locator("#toast").waitFor({state:"hidden"});await page.evaluate(()=>document.fonts.ready);
    await page.mouse.move(0,0);await paint(page);
    await page.screenshot({path:path.join(outputs,name+".png")});
  };
  const axe=async(page,name)=>{
    if(!process.env.GENESIS_AXE)return;
    if(!await page.evaluate(()=>!!window.axe))await page.addScriptTag({path:process.env.GENESIS_AXE});
    const violations=await page.evaluate(async()=>{
      const {violations}=await window.axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]}});
      return violations.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])]);
    });
    assert.deepEqual(violations,[],name+" "+JSON.stringify(violations));
  };
  const p=await browser.newPage({viewport:{width:1440,height:920},acceptDownloads:true,deviceScaleFactor:1});
  observe(p);
  const loc=q=>p.locator(q),click=q=>loc(q).click(),text=q=>loc(q).innerText();
  const frame=i=>click("#chapters button:nth-child("+i+")");
  const tick=n=>p.waitForFunction(n=>document.querySelector("#clock").textContent==="T "+String(n).padStart(6,"0"),n,{timeout:18000});
  const save=async()=>{
    const download=p.waitForEvent("download");await click("#save");
    return JSON.parse(fs.readFileSync(await (await download).path(),"utf8"));
  };
  const map=async()=>{await paint(p);return loc("#meadow").evaluate(c=>c.toDataURL());};
  const left=async q=>{await paint(p);return loc(q).evaluate(e=>parseInt(e.style.left,10));};
  const pick=async(x,z)=>{
    await paint(p);
    const {width:w,height:h}=await loc("#canvas").boundingBox(),u=Math.min(w,h)/36;
    await loc("#canvas").click({position:{x:w/2+(x+.5-16)*u,y:h/2+(z+.5-16)*u}});
  };
  try{
    await p.goto(url+"#river");await paint(p);
    assert.ok(await loc("#river").isVisible()&&!await loc("#bench").isVisible());
    assert.match(await text("#illustration"),/脚本示例.*未接入模型/s);
    assert.equal(await loc("#chapters button").count(),5);
    assert.equal(await loc(".caption").count(),3);
    assert.equal(await loc("#storyBack").isDisabled(),true);
    // Compare the actual loaded portraits. Only the neck band may differ.
    const differentRows=await p.evaluate(async()=>{
      const pixels=async k=>{
        const source=document.querySelector('[data-subject="'+k+'"] img');
        await source.decode();
        const c=document.createElement("canvas").getContext("2d");
        c.drawImage(source,0,0);
        return new Uint32Array(c.getImageData(0,0,16,16).data.buffer);
      };
      const a=await pixels("a"),b=await pixels("b"),rows=new Set();
      for(let i=0;i<256;i++){
        if((a[i]>>>24)!==(b[i]>>>24))throw Error("Pawn silhouettes differ");
        if(a[i]!==b[i])rows.add(Math.floor(i/16));
      }
      return [...rows];
    });
    assert.deepEqual(differentRows,[7]);
    await axe(p,"river");await capture(p,"river");
    const first=await map();
    const x0=await left(".caption.a"),b0=await left(".caption.b"),center=await left(".caption.bush");
    await p.keyboard.press("ArrowRight");
    const x1=await left(".caption.a");
    assert.equal(x1-x0,center-x1,"first pawn advances exactly one square");
    assert.match(await text(".caption.a"),/先到/);
    assert.equal(await left(".caption.b"),b0);
    const second=await map();
    await click("#storyNext");const third=await map();
    assert.ok(second!==third,"fruit should leave the branch");
    assert.match(await text(".caption.bush"),/已空/);
    assert.match(await text(".caption.a"),/摘到 1 颗/);
    await capture(p,"harvest");
    await click("#storyBack");assert.ok(await map()===second,"reverse restores every map pixel");
    await frame(4);assert.equal(await left(".caption.b"),b0-(x1-x0));
    await frame(5);
    assert.match(await text("#narration"),/甲.*最后一颗.*乙.*没能摘到/);
    assert.match(await text(".caption.b"),/没摘到/);
    assert.ok(await loc("#storyNext").isDisabled());
    await capture(p,"result");
    await click("#riverIn");await click("#riverIn");await paint(p);assert.equal(await text("#riverZoom"),"1.5×");
    await click('[data-subject="a"]');assert.match(await text("#fieldBody"),/已摘到\s*1/);
    await click("#riverIn");await click("#riverIn");await paint(p);
    await capture(p,"pawn");
    await axe(p,"object");
    const before=await loc("#fieldWindow").boundingBox();
    await drag(p,loc("#fieldWindow .heading"),-96,75);
    const after=await loc("#fieldWindow").boundingBox();
    assert.ok(after.x<before.x-90&&after.y>=before.y+70);
    await click("#fieldJump");assert.match(await text("#chapter"),/3 \/ 5/);
    await p.keyboard.press("Escape");assert.ok(!await loc("#fieldWindow").isVisible());
    await click("#storyReset");assert.ok(await map()===first);
    await p.keyboard.press("g");assert.ok(await map()!==first);
    await click("#riverGrid");assert.ok(await map()===first);
    await drag(p,loc("#meadow"),118,52);
    assert.ok(await map()!==first&&!await loc("#fieldWindow").isVisible());
    await p.keyboard.press("r");assert.ok(await map()===first);
    await click("#storyPlay");await p.waitForFunction(()=>document.querySelector("#chapter").textContent.includes("2 / 5"));
    await click("#glossary");assert.match(await text("#modalBody"),/研究者干预.*装置结算.*待审.*Creature 感知.*Creature 动作结算/s);
    assert.equal(await text("#storyPlay"),"播放");await axe(p,"terms");await click("#confirm");
    await click("#storyPlay");await p.waitForFunction(()=>document.querySelector("#storyPlay").textContent==="重播");
    assert.match(await text("#chapter"),/5 \/ 5/);
    assert.deepEqual(posts,[],"the example must not access a session");
    await frame(1);
    const issues=[];
    for(const state of ["initial","result","inspecting"]){
      if(state==="result")await frame(5);
      if(state==="inspecting"){await frame(1);await click('[data-subject="b"]');}
      for(const [width,height] of sizes){
        await p.setViewportSize({width,height});await paint(p);
        const bad=await p.evaluate(audit);
        if(bad.length)issues.push([state,width,height,bad]);
      }
    }
    assert.deepEqual(issues,[],"script viewport bounds "+JSON.stringify(issues));
    await p.setViewportSize({width:1440,height:920});await click("#fieldClose");await frame(5);
    assert.deepEqual(posts,[]);
    await click("#switchDesk");await loc("#bench").waitFor();await loc("#loading").waitFor({state:"hidden"});
    assert.ok(p.url().endsWith("#workbench"));
    await tick(4);const ref=new Session(42);ref.step(4);
    assert.ok(!await loc("#inspector").isVisible());
    assert.equal(await text("#scope"),"装置结算");assert.match(await text("#latest"),/移动装置 003.*移动至/s);
    assert.deepEqual(await save(),ref.save());
    await capture(p,"workbench");
    await click("#showInspector");await capture(p,"lamp");
    const docked=await loc("#canvas").boundingBox();
    await click("#floatPanel");await paint(p);
    assert.ok((await loc("#canvas").boundingBox()).width>docked.width);
    const old=await loc("#inspector").boundingBox();
    await drag(p,loc("#inspector .heading"),-120,18);
    const moved=await loc("#inspector").boundingBox();
    assert.ok(moved.x<old.x-110);
    await click("#floatPanel");await paint(p);
    assert.equal((await loc("#canvas").boundingBox()).width,docked.width);
    await click("#plan");await click("#home");await pick(18,19);
    assert.match(await text("#identity"),/rover-003/);
    await click("#move");await pick(18,18);
    await p.waitForFunction(()=>document.querySelector("#scope").textContent==="研究者干预");
    ref.edit({op:"move",id:"rover-003",x:18,z:18});
    assert.match(await text("#latest"),/重定位至 18 · 4 · 18/);
    assert.match(await text("#details"),/研究者重定位/);
    await click("#latest");assert.match(await text("#modalBody"),/研究者直接修改/);await click("#close");
    await click("#back");await tick(3);
    assert.equal(await text("#scope"),"装置结算");assert.ok(await loc("#move").isDisabled());
    await click("#tip");await tick(4);assert.deepEqual(await save(),ref.save());
    const count=posts.length;
    await click("#switchDesk");await loc("#river").waitFor();
    assert.match(await text("#chapter"),/5 \/ 5/);
    await click("#storyReset");await click("#storyPlay");
    await click("#switchDesk");await loc("#bench").waitFor();
    assert.equal(posts.length,count);assert.equal(await text("#scope"),"研究者干预");
    assert.deepEqual(await save(),ref.save(),"script cannot edit a session");
    await click("#fresh");await p.selectOption("#preset","lamp");await click("#confirm");
    await loc("#modal").waitFor({state:"hidden"});await tick(4);
    const lamp=new Session(42);lamp.step(4);assert.deepEqual(await save(),lamp.save());
    await p.selectOption("#speed","20");await click("#until");await click("#confirm");await tick(100);
    assert.match(await text("#latest"),/电池 002.*耗尽，同拍信标灯熄灭/s);
    assert.ok(!await loc("#logBody").isVisible());
    await capture(p,"blackout");
    await click("#latest");assert.match(await text("#modalBody"),/信标灯熄灭/);await click("#close");
    lamp.step(96);assert.deepEqual(await save(),lamp.save());
    await click("#back");await tick(99);assert.doesNotMatch(await text("#latest"),/耗尽/);
    await click("#play");await tick(100);assert.equal(await loc("#play").getAttribute("aria-label"),"运行");
    await click("#fresh");await p.selectOption("#preset","lamp");await click("#confirm");
    await loc("#modal").waitFor({state:"hidden"});await tick(4);

    const phone=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,isMobile:true});
    observe(phone);
    try{
      const tap=q=>phone.locator(q).tap();
      const prior=posts.length;
      await phone.goto(url+"#river");await paint(phone);
      await capture(phone,"phone");await axe(phone,"phone");
      const box=await phone.locator("#meadow").boundingBox();
      await phone.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
      assert.match(await phone.locator("#fieldBody").innerText(),/枝上剩余\s*1/);
      await tap("#fieldJump");assert.match(await phone.locator("#fieldBody").innerText(),/枝上剩余\s*0/);
      await tap("#fieldClose");await tap("#chapters button:last-child");await capture(phone,"phone-result");
      await tap('[data-subject="b"]');await capture(phone,"phone-object");
      assert.match(await phone.locator("#fieldBody").innerText(),/乙没有摘到/);
      await axe(phone,"phone object");
      await tap("#fieldJump");assert.match(await phone.locator("#chapter").innerText(),/3 \/ 5/);
      await tap("#fieldJump");assert.match(await phone.locator(".caption.bush").innerText(),/浆果 × 1/);
      await tap("#fieldClose");
      const cdp=await phone.context().newCDPSession(phone);
      const send=(type,touches)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:touches.map(([x,y],id)=>({x,y,id}))});
      await send("touchStart",[[156,365],[234,365]]);await send("touchMove",[[132,365],[258,365]]);
      await send("touchEnd",[]);await paint(phone);
      assert.ok(parseFloat(await phone.locator("#riverZoom").textContent())>1);
      assert.ok(!await phone.locator("#fieldWindow").isVisible());
      assert.equal(posts.length,prior);
      await tap("#switchDesk");await phone.locator("#bench").waitFor();await phone.locator("#loading").waitFor({state:"hidden"});
      await capture(phone,"phone-workbench");
      await tap("#worldStatus");assert.match(await phone.locator("#modalBody").innerText(),/全局观察/);
      await tap("#close");await tap("#showTree");await tap('#objects [data-jump="rover-003"]');
      await tap('[data-tab="ports"]');await capture(phone,"phone-ports");
    }finally{await phone.close();}
    assert.deepEqual(errors,[]);
    for(const r of network)assert.ok(r===url||(!standalone&&r===url+"session"),"Unexpected request "+r);
    console.log((standalone?"standalone":"service")+": script, 5 frames, "+sizes.length+" viewports × 3 states, direct taps, zoom, drag, dock, isolation, exact relocation, lamp T100, replay"+(process.env.GENESIS_AXE?", axe":"")+" passed.");
  }finally{await p.close();}
}
run(verify).catch(e=>{console.error(e);process.exitCode=1;});
