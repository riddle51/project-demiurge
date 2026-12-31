// Offline multi-Creature witness generator & live loopback runtime service.
// Connects unmodified creature-bootstrap-repair/sim.cjs + policies.cjs and
// unmodified creature-logos-integration-audit/adapter.cjs + logos-creature-boundary/{parse_py,parse_js,vm,runner}.cjs.
// Never embeds raw generated model source, credentials, or private logs in emitted witnesses.
//
// CLI usage:
//   node genesis/creature-witness.cjs --write
//
// Provenance (per AGENTS.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/{sim,policies}.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Adapted from genesis/experiments/creature-logos-integration-audit/adapter.cjs (f63fd713e8e7454d7b9c19773f81bf3fd04b5253)
// - Adapted from genesis/experiments/logos-creature-boundary/{parse_py,parse_js,vm,runner}.cjs (040f092bd30b212e86d1be48236653fbd0a71558)
// - Original witness serialization and loopback observer service; zero new world physics, zero model API calls.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const repairSim = require("./experiments/creature-bootstrap-repair/sim.cjs");
const { greedyForager } = require("./experiments/creature-bootstrap-repair/policies.cjs");
const adapter = require("./experiments/creature-logos-integration-audit/adapter.cjs");
const logosVm = require("./experiments/logos-creature-boundary/vm.cjs");
const { parsePy } = require("./experiments/logos-creature-boundary/parse_py.cjs");
const { parseJs } = require("./experiments/logos-creature-boundary/parse_js.cjs");
const logosRunner = require("./experiments/logos-creature-boundary/runner.cjs");
const contract = require("./creature-contract.js");

const RIVER_MAP = Object.freeze([
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggbgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
  "ggwgggggggg",
]);

const MAX_LIVE_TICK = 120;

function sha256(text) {
  return crypto.createHash("sha256").update(String(text), "utf8").digest("hex");
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function makeExp4Config() {
  return {
    seed: 42,
    map: [...RIVER_MAP],
    visibility: 4,
    halfLife: 4,
    berryNutrition: { e: 25, s: 50 },
    bodies: [
      { id: "A", x: 4, z: 2, S: 55, E: 80 },
      { id: "B", x: 6, z: 2, S: 55, E: 80 },
      { id: "C", x: 8, z: 5, S: 55, E: 80 },
    ],
    bushes: [
      { id: "bush-1", x: 5, z: 2, berries: 1, max: 2, regenEvery: 3, regenAmount: 1, phase: 0 },
      { id: "bush-2", x: 7, z: 2, berries: 1, max: 2, regenEvery: 3, regenAmount: 1, phase: 0 },
    ],
    items: [{ id: "stick-C", type: "stick", kind: "stick", edible: false, holder: "C" }],
  };
}

function makeBridgeContentionConfig() {
  return {
    seed: 42,
    map: [...RIVER_MAP],
    visibility: 6,
    halfLife: 4,
    berryNutrition: { e: 25, s: 50 },
    bodies: [
      { id: "A", x: 1, z: 3, S: 60, E: 80 },
      { id: "B", x: 4, z: 2, S: 55, E: 80 },
      { id: "C", x: 6, z: 2, S: 55, E: 80 },
    ],
    bushes: [
      { id: "bush-1", x: 5, z: 2, berries: 1, max: 2, regenEvery: 3, regenAmount: 1, phase: 0 },
      { id: "bush-2", x: 7, z: 4, berries: 1, max: 2, regenEvery: 4, regenAmount: 1, phase: 1 },
    ],
    items: [
      { id: "stick-bridge", type: "stick", x: 2, z: 3 },
      { id: "stick-east", type: "stick", x: 5, z: 4 },
    ],
  };
}

function makeStarvationDropConfig() {
  return {
    seed: 42,
    map: [...RIVER_MAP],
    visibility: 4,
    halfLife: 4,
    berryNutrition: { e: 25, s: 50 },
    bodies: [
      { id: "A", x: 4, z: 2, S: 55, E: 80 },
      { id: "B", x: 6, z: 2, S: 55, E: 80 },
      { id: "C", x: 0, z: 5, S: 20, E: 40 },
    ],
    bushes: [
      { id: "bush-1", x: 5, z: 2, berries: 1, max: 2, regenEvery: 3, regenAmount: 1, phase: 0 },
      { id: "bush-2", x: 7, z: 2, berries: 1, max: 2, regenEvery: 3, regenAmount: 1, phase: 0 },
    ],
    items: [{ id: "stick-C", type: "stick", holder: "C" }],
  };
}

function buildActors(config, { soulKind, driverLabel }) {
  const palettes = ["ceramic", "ochre", "plum"];
  const labels = { A: "Creature A", B: "Creature B", C: "Creature C" };
  return config.bodies.map((b, i) => ({
    id: b.id,
    label: labels[b.id] || `Creature ${b.id}`,
    palette: palettes[i % palettes.length],
    soulKind,
    driverLabel,
  }));
}

function createScenarioRunner(presetId) {
  const defs = {
    exp4_logos_py: {
      witnessId: "exp4_logos_py",
      title: "Exp 4 · 河岸双丛争用（LOGOS Py 离线探针）",
      description:
        "由 unmodified repair/sim.cjs + adapter.cjs + parse_py.cjs + vm.cjs 运行 FORAGER_PY（非自主模型）。",
      mode: "logos",
      lang: "py",
      defaultTicks: 20,
      maxTicksPerWake: 20,
      fuel: 512,
      config: makeExp4Config(),
      soulKind: "logos_offline_probe",
      driverLabel: "LOGOS/FORAGER_PY (offline probe)",
    },
    exp4_logos_js: {
      witnessId: "exp4_logos_js",
      title: "Exp 4 · 河岸双丛争用（LOGOS JS 离线探针）",
      description:
        "由 unmodified repair/sim.cjs + adapter.cjs + parse_js.cjs + vm.cjs 运行 FORAGER_JS（非自主模型）。",
      mode: "logos",
      lang: "js",
      defaultTicks: 20,
      maxTicksPerWake: 20,
      fuel: 512,
      config: makeExp4Config(),
      soulKind: "logos_offline_probe",
      driverLabel: "LOGOS/FORAGER_JS (offline probe)",
    },
    exp4_policy_live: {
      witnessId: "exp4_policy_live",
      title: "Exp 4 · 离线实时策略步进（greedyForager）",
      description: "由确定性本地策略探针实时驱动 repair/sim.cjs（非自主模型）。",
      mode: "policy",
      defaultTicks: 20,
      eatThreshold: 45,
      wantMaterials: false,
      config: makeExp4Config(),
      soulKind: "policy_probe",
      driverLabel: "policies.greedyForager (eat<45)",
    },
    bridge_contention: {
      witnessId: "bridge_contention",
      title: "桥头与浆果争用 · 移动/采摘/拾取/进食",
      description:
        "演示过桥移动、浆果枯竭拒收、地面树枝拾取、进食、再生、能量不足受阻与掉落再拾取的确定性离线策略探针（非自主模型）。",
      mode: "policy",
      defaultTicks: 16,
      eatThreshold: 55,
      wantMaterials: true,
      config: makeBridgeContentionConfig(),
      soulKind: "policy_probe",
      driverLabel: "policies.greedyForager (eat<55, materials)",
    },
    starvation_drop: {
      witnessId: "starvation_drop",
      title: "饥饿边界与死亡掉落 · S≤10",
      description:
        "Creature C 在西岸低饱腹度起局，无法抵达浆果丛，演示 S≤10 饿死与持有物掉落守恒（非自主模型）。",
      mode: "policy",
      defaultTicks: 15,
      eatThreshold: 55,
      wantMaterials: false,
      config: makeStarvationDropConfig(),
      soulKind: "policy_probe",
      driverLabel: "policies.greedyForager (eat<55)",
    },
  };

  const def = defs[presetId];
  if (!def) throw new Error(`Unknown creature preset "${presetId}"`);

  const config = clone(def.config);
  const state = repairSim.createWorld(config);
  const spawns = Object.fromEntries(config.bodies.map((b) => [b.id, { x: b.x, z: b.z }]));
  const actors = buildActors(config, { soulKind: def.soulKind, driverLabel: def.driverLabel });

  const isLogos = def.mode === "logos";
  const programSource = isLogos
    ? def.lang === "js"
      ? logosRunner.FORAGER_JS
      : logosRunner.FORAGER_PY
    : null;
  const programSha256 = isLogos ? sha256(programSource) : null;

  const procs = new Map();
  const wakes = new Map(config.bodies.map((b) => [b.id, 0]));
  const actions = new Map(config.bodies.map((b) => [b.id, 0]));
  const lastMeta = {};
  for (const b of config.bodies) {
    lastMeta[b.id] = isLogos
      ? {
          lang: def.lang,
          wakes: 0,
          actions: 0,
          vmStatus: "idle",
          intentOp: null,
          receipt: null,
          programSha256,
        }
      : {
          lang: "policy",
          wakes: 0,
          actions: 0,
          vmStatus: "policy_probe",
          intentOp: null,
          receipt: null,
          programSha256: null,
        };
  }

  const policyMap = isLogos
    ? null
    : Object.fromEntries(
        config.bodies.map((b) => [
          b.id,
          greedyForager({
            eatThreshold: def.eatThreshold,
            wantMaterials: def.wantMaterials,
          }),
        ])
      );

  const frames = [
    contract.captureFrame(repairSim, state, {
      prevEventCount: 0,
      actorMeta: lastMeta,
      spawns,
    }),
  ];

  function stepOne() {
    if (state.tick >= MAX_LIVE_TICK) return false;
    const prevEventCount = state.events.length;
    const intentsSubmitted = {};

    if (isLogos) {
      const policies = {};
      for (const body of state.bodies.values()) {
        if (!body.alive) {
          lastMeta[body.id] = {
            ...lastMeta[body.id],
            vmStatus: "dead",
            intentOp: null,
          };
          continue;
        }
        policies[body.id] = (simObs) => {
          const view = adapter.projectView(simObs, spawns[body.id]);
          let proc = procs.get(body.id);
          if (!proc || ["done", "return", "horizon", "fault"].includes(proc.status)) {
            wakes.set(body.id, wakes.get(body.id) + 1);
            const ast = def.lang === "js" ? parseJs(programSource) : parsePy(programSource);
            proc = logosVm.start(logosVm.compileProgram(ast), {
              maxTicks: def.maxTicksPerWake,
              fuel: def.fuel,
            });
            procs.set(body.id, proc);
          }
          const step = logosVm.resume(proc, { sense: () => view, allowInvent: false });
          const translated = step.intent ? adapter.translateIntent(step.intent) : { op: "wait" };
          if (step.intent) {
            actions.set(body.id, actions.get(body.id) + 1);
          }
          intentsSubmitted[body.id] = translated.op;
          lastMeta[body.id] = {
            lang: def.lang,
            wakes: wakes.get(body.id),
            actions: actions.get(body.id),
            vmStatus: proc.status,
            intentOp: translated.op,
            receipt: null,
            programSha256,
          };
          return translated;
        };
      }
      repairSim.stepTick(state, policies);
      for (const body of state.bodies.values()) {
        const proc = procs.get(body.id);
        if (proc && (proc.status === "awaiting_settlement" || proc.status === "preempted")) {
          const receipt = adapter.normalizeReceipt(body.lastResult, state.tick);
          logosVm.deliver(proc, receipt);
          lastMeta[body.id] = {
            ...lastMeta[body.id],
            vmStatus: proc.status,
            receipt,
          };
        } else if (body.alive) {
          lastMeta[body.id] = {
            ...lastMeta[body.id],
            receipt: body.lastResult ? clone(body.lastResult) : null,
          };
        }
      }
    } else {
      const policies = {};
      for (const body of state.bodies.values()) {
        if (!body.alive) {
          lastMeta[body.id] = {
            ...lastMeta[body.id],
            vmStatus: "dead",
            intentOp: null,
          };
          continue;
        }
        policies[body.id] = (simObs) => {
          const intent = policyMap[body.id](simObs);
          actions.set(body.id, actions.get(body.id) + 1);
          intentsSubmitted[body.id] = intent.op;
          lastMeta[body.id] = {
            ...lastMeta[body.id],
            actions: actions.get(body.id),
            vmStatus: "policy_probe",
            intentOp: intent.op,
            receipt: null,
          };
          return intent;
        };
      }
      repairSim.stepTick(state, policies);
      for (const body of state.bodies.values()) {
        if (body.alive || body.lastResult) {
          lastMeta[body.id] = {
            ...lastMeta[body.id],
            receipt: body.lastResult ? clone(body.lastResult) : null,
          };
        }
      }
    }

    frames.push(
      contract.captureFrame(repairSim, state, {
        prevEventCount,
        actorMeta: lastMeta,
        spawns,
      })
    );
    return true;
  }

  function step(count = 1) {
    const n = Math.max(0, Math.min(MAX_LIVE_TICK, Math.floor(Number(count) || 0)));
    for (let i = 0; i < n; i++) {
      if (!stepOne()) break;
    }
    return toWitness();
  }

  function toWitness() {
    const last = frames[frames.length - 1];
    const witness = {
      schemaVersion: contract.SCHEMA_VERSION,
      witnessId: def.witnessId,
      title: def.title,
      description: def.description,
      provenance: {
        sourceKind: contract.SOURCE_KINDS.SCRIPTED_OFFLINE,
        autonomousCreature: false,
        redacted: true,
        kernel: "creature-bootstrap-repair/sim.cjs@480c969",
        adapter: isLogos ? "creature-logos-integration-audit/adapter.cjs@f63fd71" : null,
        vm: isLogos ? `logos-creature-boundary/${def.lang === "js" ? "parse_js" : "parse_py"}+vm@040f092` : null,
        model: null,
        programSha256,
        note: "确定性离线探针见证，非真实模型自主 Creature。仅保存结果、局部观察与哈希，不包含原始代码。",
      },
      world: {
        width: config.map[0].length,
        height: config.map.length,
        map: [...config.map],
        visibility: config.visibility,
        halfLife: config.halfLife,
        berryNutrition: { ...config.berryNutrition },
        replayConfig: clone(config),
      },
      actors: clone(actors),
      frames: clone(frames),
      journal: clone(state.journal),
      summary: {
        totalTicks: state.tick,
        finalAlive: last.bodies.filter((b) => b.alive).length,
        finalFingerprint: last.fingerprint,
        finalFingerprintLabelInv: last.fingerprintLabelInv,
        stats: clone(last.stats),
        totalWakes: [...wakes.values()].reduce((a, b) => a + b, 0),
        totalActions: [...actions.values()].reduce((a, b) => a + b, 0),
        replayVerified: false,
      },
    };
    const check = contract.verifyWitnessReplay(repairSim, witness);
    witness.summary.replayVerified = Boolean(check.verifiable && check.match);
    contract.validateWitness(witness);
    return witness;
  }

  return { def, state, step, toWitness };
}

function generateWitness(presetId, totalTicks) {
  const runner = createScenarioRunner(presetId);
  const ticks = totalTicks ?? runner.def.defaultTicks;
  const witness = runner.step(ticks);

  if (presetId === "exp4_logos_py") {
    const ref = adapter.runAdapted(
      makeExp4Config(),
      () => ({ source: logosRunner.FORAGER_PY, lang: "py" }),
      { totalTicks: 20, maxTicksPerWake: 20, fuel: 512 }
    );
    if (witness.summary.finalFingerprint !== ref.fp) {
      throw new Error(`exp4_logos_py fingerprint mismatch: ${witness.summary.finalFingerprint} !== ${ref.fp}`);
    }
    if (witness.summary.finalFingerprintLabelInv !== ref.fpLabelInv) {
      throw new Error(
        `exp4_logos_py label-inv fingerprint mismatch: ${witness.summary.finalFingerprintLabelInv} !== ${ref.fpLabelInv}`
      );
    }
    if (!witness.summary.replayVerified) {
      throw new Error("exp4_logos_py replay verification failed");
    }
  }
  return witness;
}

function collectEventKinds(witness) {
  const counts = {};
  const refusedReasons = {};
  for (const frame of witness.frames) {
    for (const ev of frame.events) {
      counts[ev.kind] = (counts[ev.kind] || 0) + 1;
      if (ev.kind === "refused" && ev.reason) {
        refusedReasons[ev.reason] = (refusedReasons[ev.reason] || 0) + 1;
      }
    }
  }
  return { counts, refusedReasons };
}

const FROZEN_REPLAY_SPECS = Object.freeze({
  real_continuous_replay: {
    file: path.join(__dirname, "experiments/multicreature-continuous/replay.json"),
    sha256: contract.REPLAY_CONTINUOUS_SHA256,
  },
  real_one_action_replay: {
    file: path.join(__dirname, "experiments/multicreature-one-action/replay.json"),
    sha256: contract.REPLAY_ONE_ACTION_SHA256,
  },
});

function loadFrozenReplay(presetId) {
  const spec = FROZEN_REPLAY_SPECS[presetId];
  if (!spec) throw new Error(`Unknown frozen replay preset "${presetId}"`);
  const normalized = fs.readFileSync(spec.file, "utf8").replace(/\r\n/g, "\n");
  const actualSha256 = sha256(normalized);
  if (actualSha256 !== spec.sha256) {
    throw new Error(`Frozen replay SHA-256 mismatch for ${presetId}: expected ${spec.sha256}, got ${actualSha256}`);
  }
  const raw = JSON.parse(normalized);
  return contract.adaptFrozenModelReplay(raw, {
    verifiedSha256: actualSha256,
    hashVerified: true,
  });
}

function loadRealContinuousReplay() {
  return loadFrozenReplay("real_continuous_replay");
}

function loadRealOneActionReplay() {
  return loadFrozenReplay("real_one_action_replay");
}

function createCreatureService({ watchPath = null } = {}) {
  const resolvedWatch = watchPath ? path.resolve(watchPath) : null;
  let runner = null;
  let currentWitness = loadFrozenReplay("real_continuous_replay");
  let activePreset = "real_continuous_replay";
  let sourceMode = "frozen_replay";
  let watchMtime = null;
  let watchError = null;
  let revision = 0;

  function loadWatchFileIfChanged(force = false) {
    if (!resolvedWatch) return false;
    try {
      const stat = fs.statSync(resolvedWatch);
      if (!force && watchMtime === stat.mtimeMs) return false;
      const raw = JSON.parse(fs.readFileSync(resolvedWatch, "utf8"));
      const normalized = contract.normalizeRedactedLiveBundle(raw);
      currentWitness = normalized;
      runner = null;
      activePreset = normalized.witnessId;
      sourceMode = "watch_file";
      watchMtime = stat.mtimeMs;
      watchError = null;
      revision += 1;
      return true;
    } catch (err) {
      watchError = err.message;
      return false;
    }
  }

  if (resolvedWatch) {
    loadWatchFileIfChanged(true);
  }

  function snapshot() {
    const replayCheck = contract.verifyWitnessReplay(repairSim, currentWitness);
    return {
      ok: true,
      revision,
      preset: activePreset,
      sourceMode,
      liveSteppable: Boolean(runner),
      watchActive: Boolean(resolvedWatch),
      watchFile: resolvedWatch ? path.basename(resolvedWatch) : null,
      watchError,
      replayCheck,
      presets: [
        "real_continuous_replay",
        "real_one_action_replay",
        "exp4_logos_py",
        "exp4_logos_js",
        "exp4_policy_live",
        "bridge_contention",
        "starvation_drop",
      ],
      witness: currentWitness,
    };
  }

  function handleCommand(rawBody) {
    let msg;
    try {
      msg = typeof rawBody === "string" ? JSON.parse(rawBody) : rawBody;
    } catch {
      throw new Error("需要合法 JSON 请求");
    }
    if (!msg || typeof msg !== "object") throw new Error("无效请求体");

    switch (msg.type) {
      case "select": {
        const preset = String(msg.preset || "real_continuous_replay");
        if (Object.hasOwn(FROZEN_REPLAY_SPECS, preset)) {
          runner = null;
          currentWitness = loadFrozenReplay(preset);
          activePreset = preset;
          sourceMode = "frozen_replay";
          watchError = null;
          revision += 1;
          return snapshot();
        }
        runner = createScenarioRunner(preset);
        const startTicks = Number.isInteger(msg.initialTicks)
          ? msg.initialTicks
          : preset === "exp4_policy_live"
            ? 0
            : runner.def.defaultTicks;
        currentWitness = runner.step(startTicks);
        activePreset = preset;
        sourceMode = "builtin_live";
        watchError = null;
        revision += 1;
        return snapshot();
      }
      case "reset": {
        if (!runner) {
          runner = createScenarioRunner("exp4_logos_py");
          activePreset = "exp4_logos_py";
        } else {
          runner = createScenarioRunner(activePreset);
        }
        currentWitness = runner.step(0);
        sourceMode = "builtin_live";
        revision += 1;
        return snapshot();
      }
      case "step": {
        if (!runner) throw new Error("当前为外部脱敏快照，不能直接步进底层内核");
        const count = Math.max(1, Math.min(20, Math.floor(Number(msg.count) || 1)));
        currentWitness = runner.step(count);
        revision += 1;
        return snapshot();
      }
      case "verify": {
        return snapshot();
      }
      case "import": {
        const normalized = contract.normalizeRedactedLiveBundle(msg.witness);
        currentWitness = normalized;
        runner = null;
        activePreset = normalized.witnessId;
        sourceMode = "imported";
        watchError = null;
        revision += 1;
        return snapshot();
      }
      case "poll": {
        loadWatchFileIfChanged(false);
        return snapshot();
      }
      default:
        throw new Error(`未知命令类型: ${msg.type}`);
    }
  }

  return { getState: snapshot, handleCommand };
}

function writeOfflineExamples(outDir = path.join(__dirname, "examples")) {
  fs.mkdirSync(outDir, { recursive: true });
  const specs = [
    ["exp4_logos_py", "creatures-exp4-logos-py.json", 20],
    ["bridge_contention", "creatures-bridge-contention.json", 16],
    ["starvation_drop", "creatures-starvation-drop.json", 15],
  ];
  const results = [];
  for (const [presetId, filename, ticks] of specs) {
    const witness = generateWitness(presetId, ticks);
    const fullPath = path.join(outDir, filename);
    fs.writeFileSync(fullPath, JSON.stringify(witness) + "\n", "utf8");
    const ev = collectEventKinds(witness);
    results.push({
      presetId,
      filename,
      bytes: fs.statSync(fullPath).size,
      ticks: witness.summary.totalTicks,
      alive: witness.summary.finalAlive,
      fp: witness.summary.finalFingerprint,
      fpLabelInv: witness.summary.finalFingerprintLabelInv,
      replayVerified: witness.summary.replayVerified,
      stats: witness.summary.stats,
      eventCounts: ev.counts,
      refusedReasons: ev.refusedReasons,
    });
  }
  return results;
}

if (require.main === module) {
  if (process.argv.includes("--write")) {
    const results = writeOfflineExamples();
    console.log(JSON.stringify(results, null, 2));
  } else {
    const w = generateWitness("exp4_logos_py", 20);
    console.log(JSON.stringify({ witnessId: w.witnessId, summary: w.summary, events: collectEventKinds(w) }, null, 2));
  }
}

module.exports = {
  RIVER_MAP,
  MAX_LIVE_TICK,
  makeExp4Config,
  makeBridgeContentionConfig,
  makeStarvationDropConfig,
  FROZEN_REPLAY_SPECS,
  loadFrozenReplay,
  loadRealContinuousReplay,
  loadRealOneActionReplay,
  createScenarioRunner,
  generateWitness,
  collectEventKinds,
  createCreatureService,
  writeOfflineExamples,
};
