// Browser acceptance & real screenshot capture for the default #creatures research workbench.
// Runs against both standalone genesis/index.html (via static HTTP when GENESIS_STATIC_HTTP=1)
// and live genesis/server.cjs. Zero model/API calls; zero external network requests.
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
  for (const b of document.querySelectorAll("#mast button, #creaturesBar button, #creatureNav button, #creatureHudLeft button, #creatureHudRight button")) {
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
    // 1. Landing on bare / (NO hash) opens #creatures directly
    await page.goto(url);
    await page.locator("#creatures").waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#creatureFp").textContent.includes("cacac795") || document.querySelector("#creatureClock").textContent.includes("/ 20"));
    await paint();

    assert.equal(await page.locator("#creatures").isVisible(), true, "default / must show #creatures");
    assert.equal(await page.locator("#river").isVisible(), false, "default / must hide #river");
    assert.equal(await page.locator("#bench").isVisible(), false, "default / must hide #bench");
    assert.equal(await page.locator("#creatureInspector").isVisible(), false, "inspector should start hidden");
    assert.equal(await page.locator("#creatureDrawer").isVisible(), false, "drawer should start hidden");
    assert.match(await page.locator("#creatureSourceBadge").innerText(), /scripted\/offline.*非自主 Creature/);
    assert.match(await page.locator("#creatureStepMode").innerText(), /无模型/);
    const mapBox = await page.locator("#creatureCanvas").boundingBox();
    assert.ok(mapBox.width >= 1200 && mapBox.height >= 600, `world canvas too small: ${JSON.stringify(mapBox)}`);
    await snap("creatures-default-desktop");

    // 2. Step T0 -> T1 and verify discrete canvas change
    const t0Canvas = await page.locator("#creatureCanvas").evaluate((c) => c.toDataURL());
    await page.click("#creatureNext");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.startsWith("T 01"));
    await paint();
    assert.notEqual(t0Canvas, await page.locator("#creatureCanvas").evaluate((c) => c.toDataURL()));

    // 3. Event-to-Creature locate from Research Drawer (contention -> click row -> inspect actor + attribution)
    await page.click("#creatureShowDrawer");
    await page.locator("#creatureDrawer").waitFor({ state: "visible" });
    await page.selectOption("#creatureEventFilterSelect", "contention");
    await paint();
    const contentionCount = await page.locator("#creatureDrawerBody .c-ev").count();
    assert.ok(contentionCount > 0, "expected contention events in exp4_logos_py");
    const firstContentionRow = page.locator("#creatureDrawerBody .c-ev").last();
    const actorBtn = firstContentionRow.locator("button[data-cactor-jump]").first();
    const targetActor = await actorBtn.getAttribute("data-cactor-jump");
    await actorBtn.click();
    await page.locator("#creatureInspector").waitFor({ state: "visible" });
    await paint();
    assert.match(await page.locator("#creatureIdentity").innerText(), new RegExp(targetActor));
    const inspectorText = await page.locator("#creatureDetail").innerText();
    assert.match(inspectorText, /行为来源/);
    assert.match(inspectorText, /非自主/);
    assert.match(inspectorText, /depleted/);

    // Inline "筛选此对象事件" button filters drawer to selected actor
    await page.click("#cFilterActorEvents");
    await paint();
    assert.equal(await page.locator("#creatureSelectedOnly").getAttribute("aria-pressed"), "true");
    assert.ok((await page.locator("#creatureDrawerBody .c-ev").count()) > 0);
    await page.selectOption("#creatureEventFilterSelect", "all");
    await paint();
    const filteredActors = await page.locator("#creatureDrawerBody .c-ev .ev-actor-btn").allInnerTexts();
    for (const a of filteredActors) assert.equal(a, targetActor, "selectedOnly filter leaked another actor");

    // 4. Soul · LOGOS tab, obs tab + visibility diamond, replay verify, desktop workbench screenshot
    await page.click("#cOpenSoulTab");
    await paint();
    assert.match(await page.locator("#creatureDetail").innerText(), /scripted_offline/);
    assert.match(await page.locator("#creatureDetail").innerText(), /false（非自主）/);
    await page.click('#creatureTabs button[data-ctab="obs"]');
    await paint();
    assert.match(await page.locator("#creatureDetail").innerText(), /自我中心局部视角/);
    await page.click("#creatureVisionToggle");
    await page.click('#creatureDrawerTabs button[data-cdtab="audit"]');
    await page.click("#creatureVerify");
    await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("1e39c8ce"));
    await snap("creatures-workbench-research");

    // Check 契约与来源 explicitly records Qwen first slot status
    await page.click('#creatureDrawerTabs button[data-cdtab="contract"]');
    await paint();
    assert.match(await page.locator("#creatureDrawerBody").innerText(), /首槽因超出输出上限已停止/);

    // 5. bridge_contention live +1 step (T16 -> T17)
    await page.click("#creatureDrawerClose");
    await page.click("#creatureInspectorClose");
    await page.selectOption("#creaturePreset", "bridge_contention");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.includes("/ 16"));
    await page.locator("#creatureTime").fill("16");
    await page.locator("#creatureTime").dispatchEvent("input");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.startsWith("T 16"));
    const fp16 = await page.locator("#creatureFp").innerText();
    await page.click("#creatureLiveStep");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.startsWith("T 17"));
    assert.notEqual(fp16, await page.locator("#creatureFp").innerText(), "live step must update fingerprint");

    // 6. Import synthetic live_model_redacted (test-only) & reject unredacted rawCode
    const livePayload = {
      schemaVersion: "genesis.creature.live_snapshot.v1",
      provenance: { sourceKind: "live_model_redacted", redacted: true, model: "qwen3.7-flash", runId: "browser-test" },
      world: { map: ["ggwgg", "ggbgg", "ggwgg"] },
      actors: [{ id: "A" }, { id: "B" }],
      frames: [
        {
          tick: 0,
          bodies: [
            { id: "A", x: 1, z: 1, E: 80, C: 100, S: 65, receipt: { ok: true, op: "move" } },
            { id: "B", x: 3, z: 1, E: 80, C: 100, S: 65 },
          ],
          bushes: [{ id: "bush-1", x: 4, z: 1, berries: 1, max: 1 }],
          groundItems: [],
          events: [{ tick: 0, kind: "moved", actor: "A", from: [0, 1], to: [1, 1] }],
        },
      ],
    };
    await page.setInputFiles("#creatureFile", {
      name: "synthetic-live.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(livePayload)),
    });
    await page.waitForFunction(() => document.querySelector("#creatureSourceBadge").className.includes("badge-live"));
    await page.setInputFiles("#creatureFile", {
      name: "bad-unredacted.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...livePayload, rawCode: "should-reject" })),
    });
    await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("rawCode"));
    assert.match(await page.locator("#creatureSourceBadge").getAttribute("class"), /badge-live/);

    // Switch back to exp4_logos_py
    await page.selectOption("#creaturePreset", "exp4_logos_py");
    await page.waitForFunction(() => document.querySelector("#creatureSourceBadge").className.includes("badge-offline"));

    // 7. Non-regression navigation to optional old paths (#river and #workbench)
    await page.click("#creatureToRiver");
    await page.locator("#river").waitFor({ state: "visible" });
    assert.equal(await page.locator("#chapters button").count(), 5);
    await page.click("#openCreatures");
    await page.locator("#creatures").waitFor({ state: "visible" });
    await page.click("#switchDesk");
    await page.locator("#bench").waitFor({ state: "visible" });
    await page.locator("#loading").waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.querySelector("#clock").textContent === "T 000004");
    await page.click("#openCreatures");
    await page.locator("#creatures").waitFor({ state: "visible" });
    await page.click("#switchDesk");
    await page.locator("#bench").waitFor({ state: "visible" });
    assert.equal(await page.locator("#clock").textContent(), "T 000004", "workbench session must stay intact");

    // 8. Responsive sweep on #creatures (ensures #creatureToRiver stays visible & unobstructed)
    await page.click("#openCreatures");
    await page.locator("#creatures").waitFor({ state: "visible" });
    const issues = [];
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height });
      await paint();
      assert.equal(await page.locator("#creatureToRiver").isVisible(), true, `#creatureToRiver hidden at ${width}x${height}`);
      const bad = await page.evaluate(layoutAudit);
      if (bad.length) issues.push([width, height, bad]);
    }
    assert.deepEqual(issues, [], `${mode} viewport issues: ${JSON.stringify(issues)}`);

    // 9. Fresh mobile (390×844) landing, mutual-exclusion check (inspector vs drawer), screenshots
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    phone.on("pageerror", (e) => errors.push(`phone pageerror: ${e.message}`));
    try {
      await phone.goto(url);
      await phone.locator("#creatures").waitFor({ state: "visible" });
      await phone.waitForFunction(() => document.querySelector("#creatureClock").textContent.includes("/ 20"));
      await phone.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await phone.evaluate(() => { const t = document.getElementById("toast"); if (t) t.hidden = true; });
      if (shotsDir) await phone.screenshot({ path: path.join(shotsDir, "creatures-default-phone.png") });

      await phone.click("#creatureNext");
      await phone.click('#creatureCast button[data-cactor="A"]');
      await phone.locator("#creatureInspector").waitFor({ state: "visible" });
      await phone.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      assert.equal(await phone.locator("#creatureDrawer").isVisible(), false, "drawer must stay closed when inspector opens on mobile");
      const phoneCanvas = await phone.locator("#creatureCanvas").boundingBox();
      assert.ok(phoneCanvas.height >= 180, `mobile map canvas too short: ${phoneCanvas.height}`);
      assert.deepEqual(await phone.evaluate(layoutAudit), [], "mobile inspector layout audit failed");
      if (shotsDir) await phone.screenshot({ path: path.join(shotsDir, "creatures-phone-inspector.png") });

      // Mutual exclusion: opening drawer on mobile closes inspector
      await phone.click("#creatureShowDrawer");
      await phone.locator("#creatureDrawer").waitFor({ state: "visible" });
      await phone.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      assert.equal(await phone.locator("#creatureInspector").isVisible(), false, "inspector must auto-close when drawer opens on mobile");
      assert.deepEqual(await phone.evaluate(layoutAudit), [], "mobile drawer layout audit failed");
    } finally {
      await phone.close();
    }

    assert.deepEqual(errors, [], `${mode} console/page errors: ${errors.join(" | ")}`);
    console.log(`${mode}: default / -> #creatures, event locate, attribution, replay verify, live +1 step, import/redaction guard, #river/#workbench non-regression, ${VIEWPORTS.length} viewports, and mobile mutual exclusion passed.`);
  } finally {
    await page.close();
  }
}

run(verify).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
