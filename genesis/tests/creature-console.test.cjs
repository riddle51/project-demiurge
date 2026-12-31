// Unit & loopback service integration tests for the multi-Creature console contract,
// offline witnesses, anti-impersonation/redaction guardrails, and Astra live-snapshot drop-in.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const http = require("node:http");

const crypto = require("node:crypto");
const repairSim = require("../experiments/creature-bootstrap-repair/sim.cjs");
const adapter = require("../experiments/creature-logos-integration-audit/adapter.cjs");
const logosRunner = require("../experiments/logos-creature-boundary/runner.cjs");
const contract = require("../creature-contract.js");
const witnessGen = require("../creature-witness.cjs");
const { createServer } = require("../server.cjs");

function loadExample(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "../examples", name), "utf8"));
}

test("All three generated offline witnesses validate and replay bit-exactly", () => {
  const names = [
    "creatures-exp4-logos-py.json",
    "creatures-bridge-contention.json",
    "creatures-starvation-drop.json",
  ];
  for (const name of names) {
    const w = loadExample(name);
    const val = contract.validateWitness(w);
    assert.equal(val.ok, true, name);
    assert.equal(w.provenance.sourceKind, "scripted_offline");
    assert.equal(w.provenance.autonomousCreature, false);
    const rp = contract.verifyWitnessReplay(repairSim, w);
    assert.equal(rp.verifiable, true, name);
    assert.equal(rp.match, true, `${name} replay mismatch: ${JSON.stringify(rp)}`);
  }
});

test("exp4_logos_py witness matches unmodified adapter.runAdapted exactly", () => {
  const w = loadExample("creatures-exp4-logos-py.json");
  const ref = adapter.runAdapted(
    witnessGen.makeExp4Config(),
    () => ({ source: logosRunner.FORAGER_PY, lang: "py" }),
    { totalTicks: 20, maxTicksPerWake: 20, fuel: 512 }
  );
  assert.equal(w.summary.finalFingerprint, "1e39c8ce");
  assert.equal(w.summary.finalFingerprint, ref.fp);
  assert.equal(w.summary.finalFingerprintLabelInv, "c748e8b3");
  assert.equal(w.summary.finalFingerprintLabelInv, ref.fpLabelInv);
  assert.equal(w.summary.finalAlive, 3);
  assert.equal(w.summary.stats.berriesHarvested, 14);
  assert.equal(w.summary.stats.berriesConsumed, 12);
  assert.equal(w.summary.stats.harvestConflicts, 6);
  assert.equal(w.summary.replayVerified, true);
  assert.equal(w.frames.length, 21);
});

test("Offline witnesses cover all core Kernel event kinds honestly", () => {
  const kinds = new Set();
  const refusedReasons = new Set();
  for (const name of [
    "creatures-exp4-logos-py.json",
    "creatures-bridge-contention.json",
    "creatures-starvation-drop.json",
  ]) {
    const w = loadExample(name);
    const ev = witnessGen.collectEventKinds(w);
    for (const k of Object.keys(ev.counts)) kinds.add(k);
    for (const r of Object.keys(ev.refusedReasons)) refusedReasons.add(r);
  }
  for (const required of ["moved", "blocked", "harvested", "refused", "picked_up", "ate", "regenerated", "starved"]) {
    assert.ok(kinds.has(required), `Missing required event kind "${required}" across witnesses`);
  }
  assert.ok(refusedReasons.has("depleted"), "Missing refused reason 'depleted'");
});

test("Anti-impersonation and redaction guardrails reject invalid bundles", () => {
  const valid = loadExample("creatures-exp4-logos-py.json");

  // 1. scripted_offline claiming autonomousCreature: true
  const impersonated = JSON.parse(JSON.stringify(valid));
  impersonated.provenance.autonomousCreature = true;
  assert.throws(() => contract.validateWitness(impersonated), /Anti-impersonation/);

  // 2. Forbidden unredacted / secret keys at any nesting depth
  for (const key of ["rawCode", "generatedSource", "apiKey", "promptText", "rawReply"]) {
    const bad = JSON.parse(JSON.stringify(valid));
    bad.frames[0].bodies[0].logos = { ...(bad.frames[0].bodies[0].logos || {}), [key]: "REDACTED_TEST" };
    assert.throws(() => contract.validateWitness(bad), new RegExp(key));
  }

  // 3. live_model_redacted missing redacted: true or model
  const unredactedLive = {
    schemaVersion: contract.LIVE_SNAPSHOT_SCHEMA_VERSION,
    provenance: { sourceKind: "live_model_redacted", redacted: false, model: "qwen3.7-flash" },
    world: { map: ["gg", "gg"] },
    actors: [{ id: "A" }],
    frames: [{ tick: 0, bodies: [{ id: "A", x: 0, z: 0 }], bushes: [], groundItems: [], events: [] }],
  };
  assert.throws(() => contract.normalizeRedactedLiveBundle(unredactedLive), /Redaction violation/);

  const noModelLive = {
    schemaVersion: contract.LIVE_SNAPSHOT_SCHEMA_VERSION,
    provenance: { sourceKind: "live_model_redacted", redacted: true, model: "" },
    world: { map: ["gg", "gg"] },
    actors: [{ id: "A" }],
    frames: [{ tick: 0, bodies: [{ id: "A", x: 0, z: 0 }], bushes: [], groundItems: [], events: [] }],
  };
  assert.throws(() => contract.normalizeRedactedLiveBundle(noModelLive), /provenance\.model/);
});

test("Synthetic Astra live_model_redacted snapshot normalizes cleanly without claiming replay", () => {
  const synthetic = {
    schemaVersion: "genesis.creature.live_snapshot.v1",
    provenance: {
      sourceKind: "live_model_redacted",
      redacted: true,
      model: "qwen3.7-flash",
      runId: "synthetic-unit-test",
    },
    world: {
      map: ["ggwgg", "ggbgg", "ggwgg"],
    },
    actors: [
      { id: "A", model: "qwen3.7-flash" },
      { id: "B", model: "qwen3.7-flash" },
    ],
    frames: [
      {
        tick: 0,
        bodies: [
          { id: "A", x: 1, z: 1, E: 80, C: 100, S: 60, receipt: { ok: true, op: "move" } },
          { id: "B", x: 3, z: 1, E: 80, C: 100, S: 60 },
        ],
        bushes: [{ id: "bush-1", x: 4, z: 1, berries: 1, max: 1 }],
        groundItems: [],
        events: [{ tick: 0, kind: "moved", actor: "A", from: [0, 1], to: [1, 1] }],
      },
    ],
  };

  const normalized = contract.normalizeRedactedLiveBundle(synthetic);
  assert.equal(normalized.schemaVersion, contract.SCHEMA_VERSION);
  assert.equal(normalized.provenance.sourceKind, "live_model_redacted");
  const badge = contract.provenanceBadge(normalized.provenance);
  assert.equal(badge.tone, "live");
  assert.match(badge.detailLabel, /live_model_redacted.*qwen3\.7-flash/);

  const rp = contract.verifyWitnessReplay(repairSim, normalized);
  assert.equal(rp.verifiable, false);
  assert.equal(rp.reason, "snapshot_only_no_kernel_journal");
});

function httpReq(port, method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path: urlPath, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try { json = JSON.parse(text); } catch { /* non-json */ }
          resolve({ status: res.statusCode, text, json });
        });
      }
    );
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test("Frozen real 3-Creature replay (d2483ef) adapts honestly with exact 4 frames and zero fabrication", () => {
  const replayPath = path.join(__dirname, "../experiments/multicreature-one-action/replay.json");
  const rawTextLf = fs.readFileSync(replayPath, "utf8").replace(/\r\n/g, "\n");
  const sha = crypto.createHash("sha256").update(rawTextLf, "utf8").digest("hex");
  assert.equal(sha, contract.REPLAY_ONE_ACTION_SHA256);

  const raw = JSON.parse(rawTextLf);
  const adapted = contract.adaptFrozenOneActionReplay(raw);
  assert.equal(adapted.provenance.sourceKind, "frozen_model_replay");
  assert.equal(adapted.provenance.live, false);
  assert.equal(adapted.provenance.redacted, true);
  assert.equal(adapted.provenance.model, "qwen3.7-flash");
  assert.equal(adapted.defaultFrameIndex, 1);
  assert.deepEqual(adapted.frames.map((f) => f.tick), [0, 1, 2, 13]);

  // No fabricated unobserved fields
  for (const f of adapted.frames) {
    assert.equal(f.ledger, null);
    assert.equal(f.fingerprint, null);
    for (const b of f.bodies) {
      assert.equal(b.S, null);
      assert.equal(b.C, null);
      assert.equal(b.L, null);
      assert.equal(b.inventory, null);
      assert.equal(b.grants, null);
      assert.equal(b.localObs, null);
    }
  }

  // Round 1 (T0->1): A harvests plant0, B & C depleted
  assert.deepEqual(
    adapted.frames[1].events.map((e) => [e.actor, e.kind, e.target || e.bush, e.ok, e.reason]),
    [
      ["A", "harvested", "plant0", true, undefined],
      ["B", "refused", "plant0", false, "depleted"],
      ["C", "refused", "plant0", false, "depleted"],
    ]
  );

  // Round 2 (T1->2): A eats wberry-0001, B moves east (4,2)->(5,2), C harvests plant1
  assert.deepEqual(
    adapted.frames[2].events.map((e) => [e.actor, e.kind, e.target || e.dir, e.ok]),
    [
      ["A", "ate", "wberry-0001", true],
      ["B", "moved", "east", true],
      ["C", "harvested", "plant1", true],
    ]
  );
  assert.deepEqual(adapted.frames[2].events[1].from, [4, 2]);
  assert.deepEqual(adapted.frames[2].events[1].to, [5, 2]);

  // Passive time skip (T2->13)
  assert.equal(adapted.frames[3].phase, "passive");
  assert.equal(adapted.frames[3].timeSkip.from, 2);
  assert.equal(adapted.frames[3].timeSkip.to, 13);
  assert.deepEqual(adapted.frames[3].bodies.map((b) => b.alive), [true, false, false]);
  assert.deepEqual(adapted.frames[3].bodies.map((b) => b.score.goal), [true, false, false]);

  const badge = contract.provenanceBadge(adapted.provenance);
  assert.equal(badge.tone, "replay");
  assert.match(badge.detailLabel, /非 live/);
  assert.equal(contract.verifyWitnessReplay(repairSim, adapted).verifiable, false);

  // Default server service starts on real_one_action_replay (non-live, non-steppable)
  const svc = witnessGen.createCreatureService();
  const initState = svc.getState();
  assert.equal(initState.preset, "real_one_action_replay");
  assert.equal(initState.liveSteppable, false);
  assert.equal(initState.witness.provenance.sourceKind, "frozen_model_replay");
});

test("Loopback server /creatures endpoints support select/step/verify/import/poll and keep /session isolated", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-watch-"));
  const watchPath = path.join(tmpDir, "live-snapshot.json");
  const initialSnap = {
    schemaVersion: "genesis.creature.live_snapshot.v1",
    provenance: { sourceKind: "live_model_redacted", redacted: true, model: "qwen3.7-flash", runId: "watch-1" },
    world: { map: ["ggg", "ggg"] },
    actors: [{ id: "A" }],
    frames: [{ tick: 0, bodies: [{ id: "A", x: 0, z: 0, E: 80, C: 100, S: 70 }], bushes: [], groundItems: [], events: [] }],
  };
  fs.writeFileSync(watchPath, JSON.stringify(initialSnap), "utf8");

  const server = createServer({ watchWitness: watchPath });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const originHeaders = {
    Host: `127.0.0.1:${port}`,
    Origin: `http://127.0.0.1:${port}`,
    "Content-Type": "application/json",
  };

  try {
    // Initial state reads watched snapshot cleanly
    const s0 = await httpReq(port, "GET", "/creatures/state", { Host: `127.0.0.1:${port}` });
    assert.equal(s0.status, 200);
    assert.equal(s0.json.watchActive, true);
    assert.equal(s0.json.witness.provenance.sourceKind, "live_model_redacted");
    assert.equal(s0.json.witness.frames.length, 1);

    // Cross-origin POST rejected with 403
    const badOrigin = await httpReq(
      port,
      "POST",
      "/creatures/command",
      { ...originHeaders, Origin: "http://evil.example" },
      JSON.stringify({ type: "poll" })
    );
    assert.equal(badOrigin.status, 403);

    // Update watched file and poll
    await new Promise((r) => setTimeout(r, 25));
    const updatedSnap = JSON.parse(JSON.stringify(initialSnap));
    updatedSnap.frames.push({
      tick: 1,
      bodies: [{ id: "A", x: 1, z: 0, E: 78, C: 100, S: 65 }],
      bushes: [],
      groundItems: [],
      events: [{ tick: 0, kind: "moved", actor: "A", from: [0, 0], to: [1, 0] }],
    });
    fs.writeFileSync(watchPath, JSON.stringify(updatedSnap), "utf8");
    const polled = await httpReq(port, "POST", "/creatures/command", originHeaders, JSON.stringify({ type: "poll" }));
    assert.equal(polled.status, 200);
    assert.equal(polled.json.witness.frames.length, 2);
    assert.ok(polled.json.revision > s0.json.revision);

    // Select exp4_logos_js and live-step +1 on server VM
    const sel = await httpReq(
      port,
      "POST",
      "/creatures/command",
      originHeaders,
      JSON.stringify({ type: "select", preset: "exp4_logos_js", initialTicks: 20 })
    );
    assert.equal(sel.status, 200);
    assert.equal(sel.json.witness.summary.finalFingerprint, "1e39c8ce");
    assert.equal(sel.json.liveSteppable, true);

    const stepped = await httpReq(
      port,
      "POST",
      "/creatures/command",
      originHeaders,
      JSON.stringify({ type: "step", count: 1 })
    );
    assert.equal(stepped.status, 200);
    assert.equal(stepped.json.witness.summary.totalTicks, 21);
    assert.equal(stepped.json.replayCheck.match, true);

    // Unredacted import rejected with 400
    const badImport = await httpReq(
      port,
      "POST",
      "/creatures/command",
      originHeaders,
      JSON.stringify({
        type: "import",
        witness: { ...initialSnap, rawCode: "secret" },
      })
    );
    assert.equal(badImport.status, 400);
    assert.match(badImport.json.error, /rawCode/);

    // Original /session remains isolated at T4
    const sess = await httpReq(
      port,
      "POST",
      "/session",
      originHeaders,
      JSON.stringify({ m: { type: "view" }, revision: 0 })
    );
    assert.equal(sess.status, 200);
    assert.equal(sess.json.data.state.tick, 4);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
