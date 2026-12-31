// Browser acceptance & real screenshot capture for the multi-Creature console (#creatures).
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
  const requests = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, acceptDownloads: true });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  page.on("request", (req) => {
    if (req.url().startsWith("http")) requests.push(`${req.method()} ${new URL(req.url()).pathname}`);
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
    // 1. Land on #river, assert zero #creatures requests, then open #creatures
    await page.goto(url);
    await paint();
    assert.ok(await page.locator("#river").isVisible());
    assert.ok(!await page.locator("#creatures").isVisible());
    assert.equal(requests.some((r) => r.includes("/creatures")), false, "must not query /creatures on #river");

    await page.click("#openCreatures");
    await page.locator("#creatures").waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#creatureFp").textContent.includes("1e39c8ce") || document.querySelector("#creatureClock").textContent.includes("/ 20"));
    await paint();

    // World-first defaults: inspector & drawer closed, scripted/offline badge visible
    assert.equal(await page.locator("#creatureInspector").isVisible(), false, "inspector should start hidden");
    assert.equal(await page.locator("#creatureDrawer").isVisible(), false, "drawer should start hidden");
    assert.match(await page.locator("#creatureSourceBadge").innerText(), /scripted\/offline.*非自主 Creature/);
    const mapBox = await page.locator("#creatureCanvas").boundingBox();
    assert.ok(mapBox.width >= 1200 && mapBox.height >= 600, `world canvas too small: ${JSON.stringify(mapBox)}`);
    await snap("creatures-map-default");

    // 2. Step through exp4_logos_py, verify discrete canvas updates and receipts
    const t0Canvas = await page.locator("#creatureCanvas").evaluate((c) => c.toDataURL());
    await page.click("#creatureNext");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.startsWith("T 01"));
    await paint();
    const t1Canvas = await page.locator("#creatureCanvas").evaluate((c) => c.toDataURL());
    assert.notEqual(t0Canvas, t1Canvas, "stepping T0 -> T1 must update canvas");

    // Jump to a contention tick (find via drawer filter)
    await page.click("#creatureShowDrawer");
    await page.locator("#creatureDrawer").waitFor({ state: "visible" });
    await page.selectOption("#creatureEventFilterSelect", "contention");
    await paint();
    const contentionCount = await page.locator("#creatureDrawerBody .c-ev").count();
    assert.ok(contentionCount > 0, "expected contention events in exp4_logos_py");
    await page.locator("#creatureDrawerBody .c-ev button[data-ctick]").last().click();
    await paint();

    // Open Creature inspector and visibility overlay
    await page.click('#creatureCast button[data-cactor="A"]');
    await page.locator("#creatureInspector").waitFor({ state: "visible" });
    await page.click("#creatureVisionToggle");
    await paint();
    // Collapse drawer temporarily for clean inspector shot
    await page.click("#creatureDrawerClose");
    await paint();
    await snap("creatures-contention-inspector");

    // 3. Check Soul · LOGOS tab & research drawer audit tab
    await page.click('#creatureTabs button[data-ctab="soul"]');
    await paint();
    const soulText = await page.locator("#creatureDetail").innerText();
    assert.match(soulText, /scripted_offline/);
    assert.match(soulText, /false（非自主）/);
    await page.click('#creatureTabs button[data-ctab="obs"]');
    await paint();
    assert.match(await page.locator("#creatureDetail").innerText(), /自我中心局部视角/);
    await page.click('#creatureTabs button[data-ctab="soul"]');
    await page.click("#creatureShowDrawer");
    await page.click('#creatureDrawerTabs button[data-cdtab="audit"]');
    await page.click("#creatureVerify");
    await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("1e39c8ce"));
    await paint();
    // Re-open drawer audit screenshot with toast hidden
    await page.evaluate(() => { document.getElementById("toast").hidden = true; });
    await paint();
    await snap("creatures-logos-audit-drawer");

    // 4. Switch to bridge_contention and perform real live stepping (+1 实算)
    await page.click("#creatureDrawerClose");
    await page.click("#creatureInspectorClose");
    await page.selectOption("#creaturePreset", "bridge_contention");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.includes("/ 16"));
    // Step to T1 (bridge pickup + bush depletion refusal)
    await page.click("#creatureNext");
    await paint();
    assert.match(await page.locator("#creatureLatest").innerText(), /bush-1|stick|果丛已空|采摘/);
    // Jump to end T16 and click live +1 step -> T17
    await page.locator("#creatureTime").fill("16");
    await page.locator("#creatureTime").dispatchEvent("input");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.startsWith("T 16"));
    const fp16 = await page.locator("#creatureFp").innerText();
    await page.click("#creatureLiveStep");
    await page.waitForFunction(() => document.querySelector("#creatureClock").textContent.startsWith("T 17"));
    const fp17 = await page.locator("#creatureFp").innerText();
    assert.notEqual(fp16, fp17, "live step must update fingerprint");
    await page.click('#creatureCast button[data-cactor="B"]');
    await paint();
    await snap("creatures-bridge-live");

    // 5. Verify import of synthetic live_model_redacted AND rejection of unredacted rawCode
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
    assert.match(await page.locator("#creatureSourceBadge").innerText(), /live_model_redacted.*qwen3\.7-flash/);

    await page.setInputFiles("#creatureFile", {
      name: "bad-unredacted.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...livePayload, rawCode: "should-reject" })),
    });
    await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("rawCode"));
    // Badge must stay on valid previously imported live snapshot
    assert.match(await page.locator("#creatureSourceBadge").getAttribute("class"), /badge-live/);

    // Switch back to exp4_logos_py for responsive viewport sweep
    await page.selectOption("#creaturePreset", "exp4_logos_py");
    await page.waitForFunction(() => document.querySelector("#creatureSourceBadge").className.includes("badge-offline"));
    await page.click("#creatureInspectorClose");

    const issues = [];
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height });
      await paint();
      const bad = await page.evaluate(layoutAudit);
      if (bad.length) issues.push([width, height, bad]);
    }
    assert.deepEqual(issues, [], `${mode} viewport issues: ${JSON.stringify(issues)}`);

    // Mobile screenshot (390×844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#creatureNext");
    await paint();
    await snap("creatures-phone");

    // 6. Workbench isolation check (#creatures -> #workbench -> #creatures)
    await page.setViewportSize({ width: 1440, height: 920 });
    await page.click("#switchDesk");
    await page.locator("#bench").waitFor({ state: "visible" });
    await page.locator("#loading").waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.querySelector("#clock").textContent === "T 000004");
    await page.click("#openCreatures");
    await page.locator("#creatures").waitFor({ state: "visible" });
    await page.click("#switchDesk");
    await page.locator("#bench").waitFor({ state: "visible" });
    assert.equal(await page.locator("#clock").textContent(), "T 000004", "workbench session must stay intact");

    // Direct #creatures deep link works
    await page.goto(url + "#creatures");
    await page.locator("#creatures").waitFor({ state: "visible" });
    await paint();
    assert.match(await page.locator("#creatureSourceBadge").innerText(), /scripted\/offline/);

    assert.deepEqual(errors, [], `${mode} console/page errors: ${errors.join(" | ")}`);
    console.log(`${mode}: #creatures map-first, discrete stepping, contention drawer, Soul/LOGOS & obs tabs, replay verify, live +1 step, import/redaction guard, ${VIEWPORTS.length} viewports, and #workbench isolation passed.`);
  } finally {
    await page.close();
  }
}

run(verify).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
