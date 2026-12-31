// Browser acceptance & screenshots for the integrated frozen 6-tick continuous replay (3b9780f)
// and retained 4-frame replay (d2483ef), plus non-regression checks on offline probes, #river, and #workbench.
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
  const stepsEl = document.querySelector("#creatureSteps");
  const stepsScrolls = stepsEl && stepsEl.scrollWidth > stepsEl.clientWidth + 1;
  for (const b of document.querySelectorAll("#mast button, #creaturesBar button, #creatureNav button, #creatureHudLeft button, #creatureHudRight button, #creatureSteps button")) {
    const r = b.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(b).visibility === "hidden") continue;
    if (stepsScrolls && stepsEl.contains(b)) continue;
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
    // 1. Bare / lands on #creatures showing real 6-tick continuous replay (3b9780f) at T1 (contention #1)
    await page.goto(url);
    await page.locator("#creatures").waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#creatureSteps").children.length === 8);
    await paint();

    assert.equal(await page.locator("#river").isVisible(), false);
    assert.equal(await page.locator("#bench").isVisible(), false);
    assert.equal(await page.locator("#creatureInspector").isVisible(), false);
    assert.equal(await page.locator("#creatureDrawer").isVisible(), false);
    assert.equal(await page.locator("#creaturePreset").inputValue(), "real_continuous_replay");
    assert.match(await page.locator("#creatureSourceBadge").getAttribute("class"), /badge-replay/);
    assert.match(await page.locator("#creatureSourceBadge").innerText(), /qwen3\.7-flash.*非 live/);
    assert.match(await page.locator("#creatureStepMode").innerText(), /非 live.*仅 8 帧/);
    assert.equal(await page.locator("#creatureLiveStep").isVisible(), false, "frozen replay must hide +1 live step");
    assert.equal(await page.locator("#creatureClock").innerText(), "T 01 / 13");
    assert.match(await page.locator("#creatureLatest").innerText(), /争抢 plant0.*A 采摘成功.*B\/C 失败/);
    assert.equal(await page.locator("#creatureSteps button").count(), 8);

    // 2. Step to T2 (contention #2 on plant1, B retargets plant2, all 3 bushes exhausted 0/3)
    await page.click('#creatureSteps button[data-cstep="2"]');
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent === "T 02 / 13");
    await paint();
    assert.match(await page.locator("#creatureLatest").innerText(), /争抢 plant1.*B 转向 plant2.*耗尽 0\/3/);
    await snap("continuous-t2-retarget-exhausted-desktop");

    // Inspect Creature C at T2: real E and S shown; C/L/inventory remain undisclosed
    await page.click('#creatureCast button[data-cactor="C"]');
    await page.locator("#creatureInspector").waitFor({ state: "visible" });
    await paint();
    const cT2 = await page.locator("#creatureDetail").innerText();
    assert.match(cT2, /38\.00 \/ 未公开/);
    assert.match(cT2, /56\.57/);
    assert.match(cT2, /未公开（脱敏回放不补造）/);

    // 3. Step to T3 (meals & model-selected wait) and T6 (final model frame)
    await page.click('#creatureSteps button[data-cstep="3"]');
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent === "T 03 / 13");
    assert.match(await page.locator("#creatureLatest").innerText(), /A\/B 进食.*C 等待/);
    await page.click('#creatureSteps button[data-cstep="6"]');
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent === "T 06 / 13");
    assert.match(await page.locator("#creatureLatest").innerText(), /A 等待.*B 西移.*C 南移/);

    // 4. Discrete skip to T13 (T6->13 passive decay, no T7-T12 frames, E/S public, C dead)
    await page.click('#creatureSteps button[data-cstep="7"]');
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent === "T 13 / 13");
    await paint();
    assert.match(await page.locator("#creatureLatest").innerText(), /T6→13 无模型衰减.*无 T7–T12 中间帧.*A\/B 存活.*C 已死亡/);
    const cT13 = await page.locator("#creatureDetail").innerText();
    assert.match(cT13, /T6→T13 无模型衰减区间/);
    assert.match(cT13, /0\.00 \/ 未公开/);
    assert.match(cT13, /10\.00/);
    assert.match(cT13, /争抢失败=2/);
    assert.match(cT13, /未公开（脱敏回放不补造）/);
    await snap("continuous-t13-timeskip-desktop");

    // Verify replay button reports SHA-256 & 8 public frames
    await page.click("#creatureVerify");
    await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("99e3325f384f"));

    // 5. Switch to retained 4-frame real_one_action_replay (d2483ef)
    await page.selectOption("#creaturePreset", "real_one_action_replay");
    await page.waitForFunction(() => document.querySelector("#creatureSteps").children.length === 4);
    assert.match(await page.locator("#creatureStepMode").innerText(), /仅 4 帧/);
    await page.click('#creatureCast button[data-cactor="B"]');
    await paint();
    const bOne = await page.locator("#creatureDetail").innerText();
    assert.match(bOne, /饱腹 S\s+未公开（脱敏回放不补造）/);
    await page.click('#creatureSteps button[data-cstep="3"]');
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent === "T 13 / 13");
    assert.match(await page.locator("#creatureLatest").innerText(), /T2→13 无模型衰减/);

    // 6. Switch to offline scripted probe & verify live +1 stepping + provenance distinction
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

    // Switch back to real continuous replay for navigation & responsive checks
    await page.selectOption("#creaturePreset", "real_continuous_replay");
    await page.waitForFunction(() => document.querySelector("#creatureSteps").children.length === 8);

    // 7. Non-regression navigation to optional old paths (#river and #workbench)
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

    // 8. Responsive sweep across 5 viewports on 6-tick real replay
    const issues = [];
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height });
      await paint();
      assert.equal(await page.locator("#creatureToRiver").isVisible(), true, `#creatureToRiver hidden at ${width}x${height}`);
      const bad = await page.evaluate(layoutAudit);
      if (bad.length) issues.push([width, height, bad]);
    }
    assert.deepEqual(issues, [], `${mode} viewport issues: ${JSON.stringify(issues)}`);

    // 9. Mobile (390×844) screenshot on T2 (contention #2 + retarget + exhaustion)
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    phone.on("pageerror", (e) => errors.push(`phone pageerror: ${e.message}`));
    try {
      await phone.goto(url);
      await phone.locator("#creatures").waitFor({ state: "visible" });
      await phone.waitForFunction(() => document.querySelector("#creatureSteps").children.length === 8);
      await phone.click('#creatureSteps button[data-cstep="2"]');
      await phone.waitForFunction(() => document.querySelector("#creatureClock").textContent === "T 02 / 13");
      await phone.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await phone.evaluate(() => { const t = document.getElementById("toast"); if (t) t.hidden = true; });
      assert.deepEqual(await phone.evaluate(layoutAudit), [], "mobile T2 layout audit failed");
      if (shotsDir) await phone.screenshot({ path: path.join(shotsDir, "continuous-t2-phone.png") });
    } finally {
      await phone.close();
    }

    assert.deepEqual(errors, [], `${mode} console/page errors: ${errors.join(" | ")}`);
    console.log(`${mode}: real 6-tick continuous replay ([0..6,13], E/S, 2 contentions, exhaustion, T6->13 skip), retained 4-frame replay, offline probe + live +1 step, #river/#workbench non-regression, ${VIEWPORTS.length} viewports, and mobile T2 passed.`);
  } finally {
    await page.close();
  }
}

run(verify).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
