"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { run } = require("./browser-host.cjs");
const { create } = require("../promoted.cjs");

run(async (browser, url, standalone) => {
  for (const [width, height] of [[1440, 920], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    await page.route("**/*", route => {
      const dest = new URL(route.request().url());
      if (dest.protocol === "file:") return route.continue();
      if (dest.hostname !== "127.0.0.1") return route.abort();
      return route.continue();
    });
    const response = await page.goto(url);
    assert.equal(response.status(), 200, await page.title());
    const preset = page.locator("#creaturePreset");
    await page.waitForSelector("#creatureSteps button", { state: "attached" }).catch(async e => {
      console.error(await page.textContent("#creatureStepMode"), await page.textContent("#toast"));
      throw e;
    });
    assert.equal(await preset.inputValue(), "real_continuous_replay");
    await preset.selectOption("promoted");
    const session = create();
    for (let t = 1; t <= 3; t++) {
      await page.click(t === 1 ? "#creatureLiveStep" : "#creatureNext");
      const frame = session.step().frames.at(-1);
      assert.ok((await page.textContent("#creatureFp")).includes(frame.fingerprint));
      assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth + 1), false);
      if (standalone && t !== 2) await page.screenshot({
        path: path.resolve(__dirname, "../console/creature-runtime/promoted-" + width + "-t" + t + ".png"),
      });
    }
    assert.ok(await page.isDisabled("#creatureNext"));
    assert.match(await page.textContent("#creatureLatest"), /harvest_hook/);
    await page.click('[data-cactor="A"]');
    await page.click('[data-ctab="obs"]');
    const sense = () => page.locator("#creatureDetail pre").evaluate(el => JSON.parse(el.textContent));
    assert.equal((await sense()).self.last.type, "harvest_hook");
    if (standalone && width === 390) await page.screenshot({
      path: path.resolve(__dirname, "../console/creature-runtime/promoted-390-sense.png"),
    });
    await page.click('[data-cactor="C"]');
    assert.ok(!JSON.stringify(await sense()).includes("harvest_hook"));
    await preset.selectOption("real_continuous_replay");
    await page.waitForSelector("#creatureSteps button");
    assert.equal(await page.locator("#creatureSteps button").count(), 8);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("passed", width, standalone ? "standalone" : "service");
  }
}).catch(e => { console.error(e); process.exitCode = 1; });
