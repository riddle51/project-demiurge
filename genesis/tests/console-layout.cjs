// Hit-test actual controls after breakpoints, including the brush palette which
// must not cover the zoom buttons. Layout only, separate from timing measurements.
"use strict";
const assert=require("node:assert/strict");
const {run}=require("./browser-host.cjs");
const sizes=[
  [1920,1080],[1536,864],[1440,920],[1366,768],[1290,810],[1251,741],
  [1200,800],[1100,700],[1051,671],[1050,671],[1024,768],[960,720],
  [868,728],[851,700],[850,700],[820,1180],[768,1024],[721,600],
  [720,640],[719,540],[667,375],[640,360],[620,344],[600,800],
  [568,320],[540,360],[430,930],[414,896],[412,915],[393,852],
  [390,844],[375,812],[360,740],[356,640],[355,640],[320,568]
];

function audit(){
  const bad=[];
  const controls=[
    "header button","#labBar button","#labBar select","#latest",".replay button","nav button","nav select",".timeline button","#time",
    ".tools button",".hud button","#consoleHead button","#zoom button","#toggleMap","#quickSelection",
    "#inspector .heading button","#locate","#actions button","#detailTabs button","#tree .heading button",
    "#browse","#palette button","#brush","#filters input","#filters button","#filters select",
    "#console .lineitem:first-child button"
  ];
  for(const b of document.querySelectorAll(controls.join(","))){
    const r=b.getBoundingClientRect();
    if(!r.width||!r.height||getComputedStyle(b).visibility==="hidden")continue;
    const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    if(r.left<-.1||r.right>innerWidth+.1||r.top<-.1||r.bottom>innerHeight+.1||!b.contains(hit))
      bad.push([b.id||b.getAttribute("aria-label")||b.className,hit?.closest("button")?.id||hit?.id||hit?.nodeName]);
  }
  for(const sel of ["#inspector","#layout","body","#labBar","#observationBar","footer","header","#filters","#consoleHead","#palette","#scene","#console"]){
    const el=document.querySelector(sel);
    if(el.scrollWidth>el.clientWidth+1)bad.push([sel,"overflow",el.scrollWidth-el.clientWidth]);
  }
  return bad;
}
async function verify(browser,url,local){
  const p=await browser.newPage(),errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  const click=q=>p.locator(q).click();
  async function sweep(state){
    for(const [width,height] of sizes){
      await p.setViewportSize({width,height});
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const bad=await p.evaluate(audit);
      assert.deepEqual(bad,[],state+" "+width+"×"+height+" "+JSON.stringify(bad));
      assert.ok(await p.locator("#canvas").isVisible());
      if(state==="place")assert.ok(await p.locator("#brush").isVisible());
      if(state==="events")assert.ok(await p.locator("#eventType").isVisible());
    }
    await p.setViewportSize({width:1440,height:920});
  }
  try{
    await p.goto(url+"#workbench");await p.locator("#loading").waitFor({state:"hidden"});
    await click("#fork");await p.locator('#branches option[value="2"]').waitFor({state:"attached"});
    await click("#plan");await click("#heightMap");await click("#links");
    await sweep("height and links");
    await click('[data-mode="add"]');await sweep("place");
    await click('[data-mode="select"]');await click('[data-pane="events"]');await sweep("events");
    assert.deepEqual(errors,[]);
    console.log((local?"standalone":"service")+": "+sizes.length+" viewports × 3 layouts, center hit tests and horizontal bounds passed.");
  }finally{await p.close();}
}
run(verify).catch(e=>{console.error(e);process.exitCode=1;});
