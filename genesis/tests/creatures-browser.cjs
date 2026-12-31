// Browser acceptance & screenshots for the integrated frozen 3-Creature replay (d2483ef)
// plus non-regression checks on offline probes, #river, and #workbench.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { run } = require("./browser-host.cjs");

const VIEWPORTS = [
  [1440, 920],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [360, 740],
];

function layoutAudit() {
  const bad = [];
  for (const sel of ["#mast", "#creaturesBar", "#creatureLayout", "#creatureFoot"]) {
    const el = document.querySelector(sel);
    if (!el || getComputedStyle(el).display === "none") continue;
    if (el.scrollWidth > el.clientWidth + 2) {
      bad.push([sel, "horizontal overflow", el.scrollWidth - el.clientWidth]);
    }
  }
  if (document.body.scrollWidth > innerWidth + 1) {
    bad.push(["body", "overflow", document.body.scrollWidth - innerWidth]);
  }
  for (const b of document.querySelectorAll("#mast button, #creaturesBar button, #creatureNav button, #creatureHudLeft button, #creatureHudRight button, #creatureSteps button")) {
    const r = b.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(b).visibility === "hidden") continue;
    if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) {
      bad.push([b.id || b.textContent.trim(), "out of bounds"]);
    }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (hit && !b.contains(hit)) {
      bad.push([b.id || b.textContent.trim(), "obstructed by", hit.id || hit.className || hit.tagName]);
    }
  }
  return bad;
}

async function verify(browser, url, standalone) {
  const mode = standalone ? "standalone" : "service";
  const shotsDir = !standalone ? process.env.GENESIS_SHOTS : null;
  if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });

  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, acceptDownloads: true });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });

  const paint = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const snap = async (name) => {
    if (!shotsDir) return;
    await page.evaluate(() => {
      const t = document.getElementById("toast");
      if (t) t.hidden = true;
    });
    await paint();
    await page.screenshot({ path: path.join(shotsDir, name + ".png") });
  };

  try {
    // 1. Bare / lands on #creatures showing real frozen 3-Creature replay at T1 (contention)
    await page.goto(url);
    await page.locator("#creatures").waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#creatureSteps").children.length === 4);
    await paint();

    assert.equal(await page.locator("#river").isVisible(), false);
    assert.equal(await page.locator("#bench").isVisible(), false);
    assert.equal(await page.locator("#creatureInspector").isVisible(), false);
    assert.equal(await page.locator("#creatureDrawer").isVisible(), false);
    assert.match(await page.locator("#creatureSourceBadge").getAttribute("class"), /badge-replay/);
    assert.match(await page.locator("#creatureSourceBadge").innerText(), /qwen3\.7-flash.*非 live/);
    assert.match(await page.locator("#creatureStepMode").innerText(), /非 live.*4 帧/);
    assert.equal(await page.locator("#creatureLiveStep").isVisible(), false, "frozen replay must hide +1 live step");
    assert.equal(await page.locator("#creatureClock").innerText(), "T 01 / 13");
    assert.match(await page.locator("#creatureLatest").innerText(), /三方争抢 plant0.*A 采摘成功.*B\/C 失败/);
    assert.equal(await page.locator("#creatureSteps button").count(), 4);
    await snap("replay-t1-contention-desktop");

    // 2. Discrete step to T2 (divergence: A eats, B moves east, C harvests plant1)
    await page.click('#creatureSteps button[data-cstep="2"]');
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent === "T 02 / 13");
    await paint();
    assert.match(await page.locator("#creatureLatest").innerText(), /A 进食.*B 东移.*C 采摘 plant1/);
    await snap("replay-t2-divergence-desktop");

    // 3. Discrete skip to T13 (passive decay, no intermediate frames, honest unknown inspector fields)
    await page.click('#creatureSteps button[data-cstep="3"]');
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent === "T 13 / 13");
    await page.click('#creatureCast button[data-cactor="B"]');
    await page.locator("#creatureInspector").waitFor({ state: "visible" });
    await paint();
    assert.match(await page.locator("#creatureLatest").innerText(), /T2→13 无模型衰减.*无中间帧/);
    const bText = await page.locator("#creatureDetail").innerText();
    assert.match(bText, /T2→T13 无模型衰减区间/);
    assert.match(bText, /未公开（脱敏回放不补造）/);
    await snap("replay-t13-timeskip-desktop");

    // Check Soul · LOGOS tab at T1 for slot & token usage (zero raw model output)
    await page.click('#creatureSteps button[data-cstep="1"]');
    await page.click('#creatureTabs button[data-ctab="soul"]');
    await paint();
    const soulText = await page.locator("#creatureDetail").innerText();
    assert.match(soulText, /frozen_model_replay/);
    assert.match(soulText, /永久封存真实回放（非 live）/);
    assert.match(soulText, /931\/0\/286\/256\/1217/);

    // Verify replay button gracefully explains snapshot-only frozen replay
    await page.click("#creatureVerify");
    await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("check-replay.cjs"));

    // 4. Switch to offline scripted probe & verify live +1 stepping + provenance distinction
    await page.click("#creatureInspectorClose");
    await page.selectOption("#creaturePreset", "exp4_logos_py");
    await page.waitForFunction(() => document.querySelector("#creatureSourceBadge").className.includes("badge-offline"));
    assert.match(await page.locator("#creatureSourceBadge").innerText(), /scripted\/offline.*非自主 Creature/);
    await page.selectOption("#creaturePreset", "bridge_contention");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.includes("/ 16"));
    await page.locator("#creatureTime").fill("16");
    await page.locator("#creatureTime").dispatchEvent("input");
    const fp16 = await page.locator("#creatureFp").innerText();
    await page.click("#creatureLiveStep");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.startsWith("T 17"));
    assert.notEqual(fp16, await page.locator("#creatureFp").innerText());

    // Switch back to real replay for navigation & responsive checks
    await page.selectOption("#creaturePreset", "real_one_action_replay");
    await page.waitForFunction(() => document.querySelector("#creatureSourceBadge").className.includes("badge-replay"));

    // 5. Non-regression navigation to optional old paths (#river and #workbench)
    await page.click("#creatureToRiver");
    await page.locator("#river").waitFor({ state: "visible" });
    await page.click("#openCreatures");
    await page.locator("#creatures").waitFor({ state: "visible" });
    await page.click("#switchDesk");
    await page.locator("#bench").waitFor({ state: "visible" });
    await page.locator("#loading").waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.querySelector("#clock").textContent === "T 000004");
    await page.click("#openCreatures");
    await page.locator("#creatures").waitFor({ state: "visible" });

    // 6. Responsive sweep across 5 viewports on real replay
    const issues = [];
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height });
      await paint();
      assert.equal(await page.locator("#creatureToRiver").isVisible(), true, `#creatureToRiver hidden at ${width}x${height}`);
      const bad = await page.evaluate(layoutAudit);
      if (bad.length) issues.push([width, height, bad]);
    }
    assert.deepEqual(issues, [], `${mode} viewport issues: ${JSON.stringify(issues)}`);

    // 7. Mobile (390×844) fresh landing screenshot on T1 contention
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    phone.on("pageerror", (e) => errors.push(`phone pageerror: ${e.message}`));
    try {
      await phone.goto(url);
      await phone.locator("#creatures").waitFor({ state: "visible" });
      await phone.waitForFunction(() => document.querySelector("#creatureSteps").children.length === 4);
      await phone.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await phone.evaluate(() => { const t = document.getElementById("toast"); if (t) t.hidden = true; });
      assert.deepEqual(await phone.evaluate(layoutAudit), [], "mobile T1 layout audit failed");
      if (shotsDir) await phone.screenshot({ path: path.join(shotsDir, "replay-t1-phone.png") });
    } finally {
      await phone.close();
    }

    assert.deepEqual(errors, [], `${mode} console/page errors: ${errors.join(" | ")}`);
    console.log(`${mode}: real 3-Creature replay (T0/T1/T2/skip-T13, non-live, null-safe), offline probe + live +1 step, #river/#workbench non-regression, ${VIEWPORTS.length} viewports, and mobile T1 passed.`);
  } finally {
    await page.close();
  }
}

run(verify).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
