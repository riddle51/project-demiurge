// Multi-Creature offline replay & live observer console (#creatures).
// Renders real Kernel witness snapshots (repair/sim.cjs) and optional redacted live snapshots
// with discrete chess-pawn grid stepping, explicit scripted/offline vs live_model_redacted labels,
// on-demand Creature/Soul/LOGOS inspector, and collapsible conservation/event research drawer.
//
// Provenance (per AGENTS.md):
// - Adapted from genesis/river.js & genesis/panels.js (pixel UI conventions, discrete tile stepping)
// - Consumes unmodified genesis/experiments/creature-bootstrap-repair/{sim,policies}.cjs via build shim
//   and genesis/creature-contract.js for witness validation, capture, and replay verification.
// - Original frontend observer module; zero model/API calls, zero new world physics rules.
(function (G) {
  "use strict";

  const { Art, Panels: U, CreatureContract: C, CreatureSim: Sim, CreaturePolicies: Policies } = G;
  const { esc, icon, sprite } = U;

  const REAL_CONTINUOUS_REPLAY = null /* @realContinuousReplay */;
  const REAL_ONE_ACTION_REPLAY = null /* @realOneActionReplay */;
  const BUILTIN_WITNESSES = {
    exp4_logos_py: null /* @creatureExp4LogosPy */,
    bridge_contention: null /* @creatureBridge */,
    starvation_drop: null /* @creatureStarvation */,
  };
  const FROZEN_REPLAY_SOURCES = {
    real_continuous_replay: REAL_CONTINUOUS_REPLAY,
    real_one_action_replay: REAL_ONE_ACTION_REPLAY,
  };
  const frozenReplayCache = new Map();
  function getFrozenReplay(presetId) {
    const raw = FROZEN_REPLAY_SOURCES[presetId];
    if (!raw) return null;
    if (!frozenReplayCache.has(presetId)) {
      frozenReplayCache.set(
        presetId,
        C.adaptFrozenModelReplay(raw, {
          verifiedSha256: C.FROZEN_REPLAY_HASHES?.[presetId] || null,
          hashVerified: Boolean(C.FROZEN_REPLAY_HASHES?.[presetId]),
        })
      );
    }
    return clone(frozenReplayCache.get(presetId));
  }

  const MAX_LIVE_TICK = 120;
  const RIVER_MAP = [
    "ggwgggggggg",
    "ggwgggggggg",
    "ggwgggggggg",
    "ggbgggggggg",
    "ggwgggggggg",
    "ggwgggggggg",
    "ggwgggggggg",
  ];

  const PALETTE_ICON = {
    ceramic: "pawn",
    ochre: "pawn-ochre",
    plum: "pawn-plum",
  };

  const KIND_LABELS = {
    moved: "移动",
    blocked: "受阻",
    harvested: "采摘",
    picked_up: "拾取",
    ate: "进食",
    refused: "拒收",
    regenerated: "再生",
    starved: "饿死",
    time_skip: "时间跳跃",
    wait: "等待",
  };

  const REASON_LABELS = {
    depleted: "果丛已空",
    blocked: "目标受阻",
    no_energy: "能量不足",
    unauthorized: "无授权",
    capacity: "背包已满",
    unavailable: "不可用",
    no_target: "无目标",
    inaccessible: "不可达",
    ambiguous: "目标歧义",
    invalid_op: "非法操作",
    invalid_dir: "非法方向",
  };

  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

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

  function makePolicySession(presetId, config, { eatThreshold = 45, wantMaterials = false, title, desc }) {
    if (!Sim || !Policies) return null;
    const cfg = clone(config);
    const state = Sim.createWorld(cfg);
    const spawns = Object.fromEntries(cfg.bodies.map((b) => [b.id, { x: b.x, z: b.z }]));
    const policyMap = Object.fromEntries(
      cfg.bodies.map((b) => [b.id, Policies.greedyForager({ eatThreshold, wantMaterials })])
    );
    const actions = Object.fromEntries(cfg.bodies.map((b) => [b.id, 0]));
    const lastMeta = {};
    for (const b of cfg.bodies) {
      lastMeta[b.id] = {
        lang: "policy",
        wakes: 0,
        actions: 0,
        vmStatus: "policy_probe",
        intentOp: null,
        receipt: null,
        programSha256: null,
      };
    }
    const frames = [C.captureFrame(Sim, state, { prevEventCount: 0, actorMeta: lastMeta, spawns })];

    function buildWitness() {
      const last = frames[frames.length - 1];
      const w = {
        schemaVersion: C.SCHEMA_VERSION,
        witnessId: presetId,
        title,
        description: desc,
        provenance: {
          sourceKind: C.SOURCE_KINDS.SCRIPTED_OFFLINE,
          autonomousCreature: false,
          redacted: true,
          kernel: "creature-bootstrap-repair/sim.cjs@480c969",
          adapter: null,
          vm: null,
          model: null,
          programSha256: null,
          note: "浏览器内实时步进的确定性策略探针，非自主模型 Creature。",
        },
        world: {
          width: cfg.map[0].length,
          height: cfg.map.length,
          map: [...cfg.map],
          visibility: cfg.visibility,
          halfLife: cfg.halfLife,
          berryNutrition: { ...cfg.berryNutrition },
          replayConfig: clone(cfg),
        },
        actors: cfg.bodies.map((b, i) => ({
          id: b.id,
          label: `Creature ${b.id}`,
          palette: ["ceramic", "ochre", "plum"][i % 3],
          soulKind: "policy_probe",
          driverLabel: `policies.greedyForager (eat<${eatThreshold}${wantMaterials ? ", materials" : ""})`,
        })),
        frames: clone(frames),
        journal: clone(state.journal),
        summary: {
          totalTicks: state.tick,
          finalAlive: last.bodies.filter((b) => b.alive).length,
          finalFingerprint: last.fingerprint,
          finalFingerprintLabelInv: last.fingerprintLabelInv,
          stats: clone(last.stats),
          totalWakes: 0,
          totalActions: Object.values(actions).reduce((a, b) => a + b, 0),
          replayVerified: false,
        },
      };
      const check = C.verifyWitnessReplay(Sim, w);
      w.summary.replayVerified = Boolean(check.verifiable && check.match);
      return w;
    }

    function stepOne() {
      if (state.tick >= MAX_LIVE_TICK) return false;
      const prevEventCount = state.events.length;
      const wrapped = {};
      for (const body of state.bodies.values()) {
        if (!body.alive) {
          lastMeta[body.id] = { ...lastMeta[body.id], vmStatus: "dead", intentOp: null };
          continue;
        }
        wrapped[body.id] = (obs) => {
          const intent = policyMap[body.id](obs);
          actions[body.id] += 1;
          lastMeta[body.id] = {
            ...lastMeta[body.id],
            actions: actions[body.id],
            vmStatus: "policy_probe",
            intentOp: intent.op,
            receipt: null,
          };
          return intent;
        };
      }
      Sim.stepTick(state, wrapped);
      for (const body of state.bodies.values()) {
        if (body.alive || body.lastResult) {
          lastMeta[body.id] = {
            ...lastMeta[body.id],
            receipt: body.lastResult ? clone(body.lastResult) : null,
          };
        }
      }
      frames.push(C.captureFrame(Sim, state, { prevEventCount, actorMeta: lastMeta, spawns }));
      return true;
    }

    return {
      step(count = 1) {
        for (let i = 0; i < count; i++) {
          if (!stepOne()) break;
        }
        return buildWitness();
      },
      toWitness: buildWitness,
    };
  }

  function makeLivePolicyFromWitness(witness) {
    if (!Sim || !Policies || !witness?.world?.replayConfig || !Array.isArray(witness.journal)) return null;
    if (witness.provenance?.sourceKind !== C.SOURCE_KINDS.SCRIPTED_OFFLINE) return null;
    if (witness.provenance?.adapter) return null; // LOGOS adapter requires Node VM unless server mode
    const cfg = clone(witness.world.replayConfig);
    const eatThreshold = witness.witnessId === "exp4_policy_live" ? 45 : 55;
    const wantMaterials = witness.witnessId === "bridge_contention";
    const state = Sim.replay(cfg, witness.journal);
    const spawns = Object.fromEntries(cfg.bodies.map((b) => [b.id, { x: b.x, z: b.z }]));
    const policyMap = Object.fromEntries(
      cfg.bodies.map((b) => [b.id, Policies.greedyForager({ eatThreshold, wantMaterials })])
    );
    const frames = clone(witness.frames);
    const actions = Object.fromEntries(
      cfg.bodies.map((b) => {
        const last = frames[frames.length - 1]?.bodies.find((x) => x.id === b.id);
        return [b.id, last?.logos?.actions || 0];
      })
    );
    const lastMeta = Object.fromEntries(
      cfg.bodies.map((b) => {
        const last = frames[frames.length - 1]?.bodies.find((x) => x.id === b.id);
        return [
          b.id,
          last?.logos
            ? clone(last.logos)
            : {
                lang: "policy",
                wakes: 0,
                actions: actions[b.id],
                vmStatus: "policy_probe",
                intentOp: null,
                receipt: null,
                programSha256: null,
              },
        ];
      })
    );
    return {
      step(count = 1) {
        for (let i = 0; i < count; i++) {
          if (state.tick >= MAX_LIVE_TICK) break;
          const prevEventCount = state.events.length;
          const wrapped = {};
          for (const body of state.bodies.values()) {
            if (!body.alive) {
              lastMeta[body.id] = { ...lastMeta[body.id], vmStatus: "dead", intentOp: null };
              continue;
            }
            wrapped[body.id] = (obs) => {
              const intent = policyMap[body.id](obs);
              actions[body.id] += 1;
              lastMeta[body.id] = {
                ...lastMeta[body.id],
                actions: actions[body.id],
                vmStatus: "policy_probe",
                intentOp: intent.op,
                receipt: null,
              };
              return intent;
            };
          }
          Sim.stepTick(state, wrapped);
          for (const body of state.bodies.values()) {
            if (body.alive || body.lastResult) {
              lastMeta[body.id] = {
                ...lastMeta[body.id],
                receipt: body.lastResult ? clone(body.lastResult) : null,
              };
            }
          }
          frames.push(C.captureFrame(Sim, state, { prevEventCount, actorMeta: lastMeta, spawns }));
        }
        const last = frames[frames.length - 1];
        const next = {
          ...clone(witness),
          frames: clone(frames),
          journal: clone(state.journal),
          summary: {
            ...witness.summary,
            totalTicks: state.tick,
            finalAlive: last.bodies.filter((b) => b.alive).length,
            finalFingerprint: last.fingerprint,
            finalFingerprintLabelInv: last.fingerprintLabelInv,
            stats: clone(last.stats),
            totalActions: Object.values(actions).reduce((a, b) => a + b, 0),
            replayVerified: false,
          },
        };
        const check = C.verifyWitnessReplay(Sim, next);
        next.summary.replayVerified = Boolean(check.verifiable && check.match);
        return next;
      },
    };
  }

  function formatEventText(ev) {
    if (ev.kind === "craft_failed") return `${ev.actor} 制造失败 · ${ev.reason}`;
    if (ev.kind === "craft_started") return `${ev.actor} 开始制造 · T${ev.due} 结算`;
    if (ev.kind === "craft_completed") return `${ev.actor} 制成 ${ev.type}`;
    if (ev.kind === "recipe_registered") return `登记配方 ${ev.recipeId}`;
    const k = KIND_LABELS[ev.kind] || ev.kind;
    if (ev.kind === "moved") {
      return `${ev.actor} 移至 (${ev.to?.[0]},${ev.to?.[1]})`;
    }
    if (ev.kind === "harvested") {
      const rem = ev.remaining !== undefined ? `（余 ${ev.remaining}）` : "";
      return `${ev.actor} 从 ${ev.bush || ev.target} 采摘 1 颗浆果${ev.item ? ` (${ev.item})` : ""}${rem}`;
    }
    if (ev.kind === "time_skip") {
      return `⏭ T${ev.from}→T${ev.to} ${ev.note || "无模型衰减 · 无中间帧"}`;
    }
    if (ev.kind === "picked_up") {
      return `${ev.actor} 拾取 ${ev.type || "物品"}`;
    }
    if (ev.kind === "ate") {
      return `${ev.actor} 食用 1 颗浆果${ev.item ? ` (${ev.item})` : ""}`;
    }
    if (ev.kind === "refused") {
      const tgt = ev.target || ev.bush ? ` ${ev.target || ev.bush}` : "";
      return `${ev.actor} ${ev.op || "动作"}${tgt}被拒（${REASON_LABELS[ev.reason] || ev.reason || "未知"}）`;
    }
    if (ev.kind === "blocked") {
      return `${ev.actor} 移动受阻（${REASON_LABELS[ev.reason] || ev.reason || "受阻"}）`;
    }
    if (ev.kind === "regenerated") {
      return `${ev.actor} 再生 +${ev.amount} 颗浆果（现 ${ev.berries}）`;
    }
    if (ev.kind === "starved") {
      const dropText = ev.dropped?.length ? `，掉落 ${ev.dropped.join(",")}` : "";
      return `${ev.actor} 饱腹 ≤10 饿死${dropText}`;
    }
    if (ev.kind === "wait") {
      return `${ev.actor} 等待`;
    }
    return `${ev.actor || ""} ${k}`;
  }

  const DIR_CUE = {
    east: "东移",
    west: "西移",
    north: "北移",
    south: "南移",
  };

  function shortCueForBody(body, events, frame) {
    if (!body.alive) return "已死亡";
    if (frame?.phase === "passive") return body.score?.goal ? "存活✓" : "存活";
    const isModel = frame?.phase === "model";
    const mine = events.filter((e) => e.actor === body.id && e.kind !== "time_skip" && (isModel || e.kind !== "wait"));
    if (body.localObs?.self?.busy) return body.localObs.self.last?.ok === false ? "冷却中" : "制造中";
    if (!mine.length) return Number.isFinite(body.load) && body.load > 0 ? `携${body.load}` : "";
    const last = mine[mine.length - 1];
    if (last.kind === "craft_completed") return "制成✓";
    if (last.kind === "harvested") return isModel ? "采摘✓" : "采摘+1";
    if (last.kind === "ate") return isModel ? "进食✓" : "进食";
    if (last.kind === "picked_up") return "拾取";
    if (last.kind === "refused") return last.reason === "depleted" ? (isModel ? "已空×" : "空丛") : "拒收";
    if (last.kind === "blocked") return "受阻";
    if (last.kind === "moved") return DIR_CUE[last.dir] || "移动";
    if (last.kind === "wait") return "等待";
    return KIND_LABELS[last.kind] || "";
  }

  function mount(showModal, toast) {
    const el = (id) => document.getElementById(id);
    const canvas = el("creatureCanvas");
    const ctx = canvas.getContext("2d", { alpha: false });
    const serverMode = document.documentElement.dataset.transport === "server";

    let active = false;
    let witness = null;
    let liveSession = null;
    let serverConnected = false;
    let serverLiveSteppable = false;
    let serverWatchActive = false;
    let serverWatchFile = null;
    let serverRevision = -1;
    let pollTimer = null;

    let frameIdx = 0;
    let selectedId = "";
    let inspectorOpen = false;
    let inspectorTab = "creature";
    let drawerOpen = false;
    let drawerTab = "events";
    let showGrid = true;
    let showVision = false;
    let eventFilter = "all";
    let tickOnly = false;
    let selectedOnly = false;
    let playTimer = null;
    let queued = false;
    let lastReplayCheck = null;

    // Camera state in tile coordinates
    let zoom = 1;
    let panX = 0;
    let panZ = 0;
    let tilePx = 48;
    let originX = 0;
    let originY = 0;
    let hoverHit = null;

    function buildTerrainCanvas(world) {
      const tile = 24;
      const surface = document.createElement("canvas");
      surface.width = world.width * tile;
      surface.height = world.height * tile;
      const c = surface.getContext("2d");
      c.imageSmoothingEnabled = false;
      let seed = 1337;
      const roll = (n) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor((seed * n) / 4294967296);
      };
      const turf = ["#88bb76", "#93c379", "#9ecb7e", "#a9d184"];
      const river = ["#3f99af", "#48afc0", "#55bfc6", "#74d2c9"];
      for (let z = 0; z < world.height; z++) {
        for (let x = 0; x < world.width; x++) {
          const ch = world.map[z][x];
          const px = x * tile;
          const py = z * tile;
          if (ch === "w") {
            c.fillStyle = river[(x + z) % 2];
            c.fillRect(px, py, tile, tile);
            for (let i = 0; i < 6; i++) {
              c.fillStyle = i < 2 ? "#c8f2e4b0" : "#24728e48";
              c.fillRect(px + roll(tile - 5), py + roll(tile - 2), 3 + roll(4), 1);
            }
            if (x > 0 && world.map[z][x - 1] !== "w") {
              c.fillStyle = "#cfa978";
              c.fillRect(px, py, 3, tile);
            }
            if (x + 1 < world.width && world.map[z][x + 1] !== "w") {
              c.fillStyle = "#cfa978";
              c.fillRect(px + tile - 3, py, 3, tile);
            }
          } else if (ch === "b") {
            c.fillStyle = "#48afc0";
            c.fillRect(px, py, tile, tile);
            c.fillStyle = "#5c4234";
            c.fillRect(px, py + 2, tile, tile - 4);
            for (let u = 1; u < tile - 1; u += 4) {
              c.fillStyle = roll(2) ? "#c8955c" : "#d9ab72";
              c.fillRect(px + u, py + 4, 3, tile - 8);
              c.fillStyle = "#edc48e";
              c.fillRect(px + u, py + 4, 1, tile - 8);
            }
            c.fillStyle = "#6e4b35";
            c.fillRect(px, py + 1, tile, 3);
            c.fillRect(px, py + tile - 4, tile, 3);
            c.fillStyle = "#f2cf91";
            c.fillRect(px, py + 1, tile, 1);
          } else {
            c.fillStyle = turf[(x * 3 + z * 5) % turf.length];
            c.fillRect(px, py, tile, tile);
            for (let i = 0; i < 8; i++) {
              const gx = px + roll(tile - 2);
              const gy = py + roll(tile - 2);
              c.fillStyle = i < 3 ? "#75a660" : i < 6 ? "#badc89" : "#d9e99b88";
              c.fillRect(gx, gy, 2, 1);
            }
            if (x > 0 && world.map[z][x - 1] === "w") {
              c.fillStyle = "#dfc08b";
              c.fillRect(px, py, 2, tile);
            }
            if (x + 1 < world.width && world.map[z][x + 1] === "w") {
              c.fillStyle = "#dfc08b";
              c.fillRect(px + tile - 2, py, 2, tile);
            }
          }
        }
      }
      return surface;
    }

    let terrainSurface = null;

    function actorDef(id) {
      return witness?.actors.find((a) => a.id === id) || null;
    }

    function pawnSpriteKey(body) {
      if (!body.alive) return "pawn-dead";
      const def = actorDef(body.id);
      return PALETTE_ICON[def?.palette] || "pawn";
    }

    function currentFrame() {
      if (!witness?.frames?.length) return null;
      return witness.frames[clamp(frameIdx, 0, witness.frames.length - 1)];
    }

    function prevFrame() {
      if (!witness?.frames?.length || frameIdx <= 0) return null;
      return witness.frames[frameIdx - 1];
    }

    function isLiveSteppable() {
      if (serverMode && serverConnected) return serverLiveSteppable;
      return Boolean(liveSession && !liveSession.finished);
    }

    function scheduleDraw() {
      if (active && !queued) {
        queued = true;
        requestAnimationFrame(draw);
      }
    }

    function resetView() {
      zoom = 1;
      panX = 0;
      panZ = 0;
      scheduleDraw();
    }

    function screenToTile(sx, sy) {
      const tx = Math.floor((sx - originX) / tilePx);
      const tz = Math.floor((sy - originY) / tilePx);
      if (!witness || tx < 0 || tz < 0 || tx >= witness.world.width || tz >= witness.world.height) {
        return null;
      }
      return { x: tx, z: tz };
    }

    function pickAt(sx, sy) {
      const tile = screenToTile(sx, sy);
      const frame = currentFrame();
      if (!tile || !frame) return null;
      const body = frame.bodies.find((b) => b.x === tile.x && b.z === tile.z);
      if (body) return { kind: "body", id: body.id, x: tile.x, z: tile.z };
      const bush = frame.bushes.find((b) => b.x === tile.x && b.z === tile.z);
      if (bush) return { kind: "bush", id: bush.id, x: tile.x, z: tile.z };
      const item = frame.groundItems.find((it) => it.x === tile.x && it.z === tile.z);
      if (item) return { kind: "item", id: item.id, x: tile.x, z: tile.z };
      return { kind: "tile", id: null, x: tile.x, z: tile.z };
    }

    function draw() {
      queued = false;
      if (!active || !witness || !terrainSurface) return;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1, 2400 / Math.max(w, h));
      const bw = Math.round(w * dpr);
      const bh = Math.round(h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = "#769c77";
      ctx.fillRect(0, 0, w, h);

      const cols = witness.world.width;
      const rows = witness.world.height;
      const fit = Math.min((w - 28) / cols, (h - 28) / rows);
      tilePx = Math.max(20, Math.floor(fit * zoom));
      const mapW = cols * tilePx;
      const mapH = rows * tilePx;
      originX = Math.round((w - mapW) / 2 - panX * tilePx);
      originY = Math.round((h - mapH) / 2 - panZ * tilePx);

      // Outer border frame
      ctx.fillStyle = "#2b423c";
      ctx.fillRect(originX - 2, originY - 2, mapW + 4, mapH + 4);
      ctx.drawImage(terrainSurface, originX, originY, mapW, mapH);

      // Grid overlay
      if (showGrid) {
        ctx.fillStyle = "#1f3a4430";
        for (let x = 0; x <= cols; x++) ctx.fillRect(originX + x * tilePx, originY, 1, mapH);
        for (let z = 0; z <= rows; z++) ctx.fillRect(originX, originY + z * tilePx, mapW, 1);
      }

      const frame = currentFrame();
      const prev = prevFrame();
      const berryImg = Art.portrait("berry").image;
      const stickImg = Art.portrait("stick").image;

      // Optional Manhattan visibility diamond for selected Creature
      if (showVision && selectedId) {
        const body = frame.bodies.find((b) => b.id === selectedId);
        if (body) {
          const r = body.localObs?.visibility ?? witness.world.visibility ?? 0;
          ctx.fillStyle = "#ffe6805c";
          ctx.strokeStyle = "#b87f1477";
          ctx.lineWidth = 1;
          for (let z = Math.max(0, body.z - r); z <= Math.min(rows - 1, body.z + r); z++) {
            for (let x = Math.max(0, body.x - r); x <= Math.min(cols - 1, body.x + r); x++) {
              if (Math.abs(x - body.x) + Math.abs(z - body.z) <= r) {
                const tx = originX + x * tilePx;
                const ty = originY + z * tilePx;
                ctx.fillRect(tx + 1, ty + 1, tilePx - 2, tilePx - 2);
                ctx.strokeRect(tx + 1.5, ty + 1.5, tilePx - 3, tilePx - 3);
              }
            }
          }
        }
      }

      // Draw previous-tick discrete step trails ONLY when not crossing a passive time-skip
      if (prev && frame.phase !== "passive") {
        for (const body of frame.bodies) {
          const old = prev.bodies.find((b) => b.id === body.id);
          if (old && (old.x !== body.x || old.z !== body.z)) {
            const fx = originX + (old.x + 0.5) * tilePx;
            const fy = originY + (old.z + 0.5) * tilePx;
            const tx = originX + (body.x + 0.5) * tilePx;
            const ty = originY + (body.z + 0.5) * tilePx;
            ctx.save();
            ctx.strokeStyle = "#fff8dc";
            ctx.lineWidth = 3;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(fx, fy);
            ctx.lineTo(tx, ty);
            ctx.stroke();
            ctx.strokeStyle = "#1f4b4a";
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      // Draw action-target arrows on model replay rounds (makes 3-way contention readable at a glance)
      if (frame.phase === "model") {
        const arrowHead = (x1, y1, x2, y2, color) => {
          const ang = Math.atan2(y2 - y1, x2 - x1);
          const len = Math.max(7, Math.round(tilePx * 0.16));
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - len * Math.cos(ang - 0.5), y2 - len * Math.sin(ang - 0.5));
          ctx.lineTo(x2 - len * Math.cos(ang + 0.5), y2 - len * Math.sin(ang + 0.5));
          ctx.closePath();
          ctx.fill();
        };
        for (const ev of frame.events) {
          if (ev.kind === "harvested" || (ev.kind === "refused" && (ev.bush || ev.target))) {
            const actor = frame.bodies.find((b) => b.id === ev.actor);
            const bush = frame.bushes.find((b) => b.id === (ev.bush || ev.target));
            if (!actor || !bush) continue;
            const ax = originX + (actor.x + 0.5) * tilePx;
            const ay = originY + (actor.z + 0.5) * tilePx;
            const bx = originX + (bush.x + 0.5) * tilePx;
            const by = originY + (bush.z + 0.5) * tilePx;
            const dx = bx - ax;
            const dy = by - ay;
            const dist = Math.hypot(dx, dy) || 1;
            const ux = dx / dist;
            const uy = dy / dist;
            const sx = ax + ux * tilePx * 0.3;
            const sy = ay + uy * tilePx * 0.3;
            const ex = bx - ux * tilePx * 0.28;
            const ey = by - uy * tilePx * 0.28;
            const ok = ev.kind === "harvested";
            ctx.save();
            ctx.strokeStyle = "#fffef5";
            ctx.lineWidth = 5;
            if (!ok) ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(ex, ey);
            ctx.stroke();
            ctx.strokeStyle = ok ? "#187a52" : "#b53624";
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(ex, ey);
            ctx.stroke();
            ctx.setLineDash([]);
            arrowHead(sx, sy, ex, ey, ok ? "#187a52" : "#b53624");
            ctx.restore();
          } else if (ev.kind === "ate") {
            const actor = frame.bodies.find((b) => b.id === ev.actor);
            if (!actor) continue;
            const ax = originX + actor.x * tilePx;
            const ay = originY + actor.z * tilePx;
            ctx.save();
            ctx.strokeStyle = "#d98c1f";
            ctx.lineWidth = 3;
            ctx.strokeRect(ax + 3, ay + 3, tilePx - 6, tilePx - 6);
            ctx.restore();
          }
        }
      }

      // Bushes with berry sprites and count pill
      for (const bush of frame.bushes) {
        const bx = originX + bush.x * tilePx;
        const by = originY + bush.z * tilePx;
        const cx = bx + tilePx / 2;
        const cy = by + tilePx / 2;
        if (selectedId === bush.id) {
          ctx.strokeStyle = "#223934";
          ctx.lineWidth = 5;
          ctx.strokeRect(bx + 1, by + 1, tilePx - 2, tilePx - 2);
          ctx.strokeStyle = "#ffdc75";
          ctx.lineWidth = 2.5;
          ctx.strokeRect(bx + 1, by + 1, tilePx - 2, tilePx - 2);
        }
        // Pixel shrub silhouette
        const sr = Math.round(tilePx * 0.34);
        ctx.fillStyle = "#264e3e66";
        ctx.fillRect(cx - sr + 2, cy + sr * 0.55, sr * 2, Math.max(4, sr * 0.45));
        ctx.fillStyle = "#2d634c";
        ctx.fillRect(cx - sr, cy - sr * 0.55, sr * 2, sr * 1.25);
        ctx.fillStyle = "#488b59";
        ctx.fillRect(cx - sr + 2, cy - sr * 0.72, sr * 2 - 4, sr * 1.15);
        ctx.fillStyle = "#76b863";
        ctx.fillRect(cx - sr + 4, cy - sr * 0.85, sr * 2 - 10, sr * 0.55);

        const bs = Math.max(10, Math.round(tilePx * 0.34));
        if (bush.berries === 1) {
          ctx.drawImage(berryImg, Math.round(cx - bs / 2), Math.round(cy - bs / 2), bs, bs);
        } else if (bush.berries >= 2) {
          ctx.drawImage(berryImg, Math.round(cx - bs * 0.78), Math.round(cy - bs * 0.55), bs, bs);
          ctx.drawImage(berryImg, Math.round(cx - bs * 0.15), Math.round(cy - bs * 0.3), bs, bs);
        }
        ctx.font = `bold ${Math.max(10, Math.round(tilePx * 0.21))}px Tahoma, sans-serif`;
        const label = `${bush.berries}/${bush.max}`;
        const lw = Math.ceil(ctx.measureText(label).width) + 6;
        const py = by + 3;
        ctx.fillStyle = bush.berries > 0 ? "#fff8dc" : "#eee7da";
        ctx.fillRect(cx - lw / 2, py, lw, 13);
        ctx.strokeStyle = "#31433d";
        ctx.lineWidth = 1;
        ctx.strokeRect(cx - lw / 2, py, lw, 13);
        ctx.fillStyle = bush.berries > 0 ? "#7a2c1c" : "#5e5750";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, cx, py + 6.5);
      }

      // Ground items (sticks / dropped berries)
      for (const item of frame.groundItems) {
        const ix = originX + item.x * tilePx;
        const iy = originY + item.z * tilePx;
        const size = Math.round(tilePx * 0.46);
        const img = item.type === "berry" ? berryImg : stickImg;
        const offsetX = Math.round(ix + tilePx * 0.5 - size / 2);
        const offsetY = Math.round(iy + tilePx * 0.62 - size / 2);
        ctx.drawImage(img, offsetX, offsetY, size, size);
      }

      // Hover tile outline
      if (hoverHit && hoverHit.kind === "tile") {
        ctx.strokeStyle = "#ffffff99";
        ctx.lineWidth = 2;
        ctx.strokeRect(originX + hoverHit.x * tilePx + 1, originY + hoverHit.z * tilePx + 1, tilePx - 2, tilePx - 2);
      }

      // Creatures snapped strictly to tile centers
      const sortedBodies = [...frame.bodies].sort((a, b) => a.z - b.z || a.x - b.x);
      for (const body of sortedBodies) {
        const bx = originX + body.x * tilePx;
        const by = originY + body.z * tilePx;
        const cx = bx + tilePx / 2;
        const cy = by + tilePx / 2;
        if (selectedId === body.id) {
          ctx.strokeStyle = "#223934";
          ctx.lineWidth = 5;
          ctx.strokeRect(bx + 1, by + 1, tilePx - 2, tilePx - 2);
          ctx.strokeStyle = "#ffdc75";
          ctx.lineWidth = 2.5;
          ctx.strokeRect(bx + 1, by + 1, tilePx - 2, tilePx - 2);
        }

        const size = Math.round(tilePx * 0.8);
        const img = Art.portrait(pawnSpriteKey(body)).image;
        ctx.fillStyle = "#1f37324d";
        ctx.fillRect(Math.round(cx - size * 0.34), Math.round(cy + size * 0.28), Math.round(size * 0.68), Math.max(3, Math.round(size * 0.14)));
        ctx.drawImage(img, Math.round(cx - size / 2), Math.round(cy - size / 2), size, size);

        // Held item badge on pawn shoulder
        if (body.alive && body.inventory?.length) {
          const hasBerry = body.inventory.some((it) => it.type === "berry");
          const hSize = Math.max(11, Math.round(size * 0.42));
          const hx = Math.round(cx + size * 0.18), hy = Math.round(cy - size * 0.12);
          if (body.inventory.some(it => it.type === "harvest_hook")) {
            const p = Math.max(2, Math.round(hSize / 7));
            ctx.fillStyle = "#543410";
            ctx.fillRect(hx + p, hy + 2*p, 2*p, 5*p);
            ctx.fillStyle = "#254954";
            ctx.fillRect(hx, hy, 6*p, 2*p);
            ctx.fillRect(hx + 4*p, hy + p, 2*p, 3*p);
          } else {
            ctx.drawImage(hasBerry ? berryImg : stickImg, hx, hy, hSize, hSize);
          }
        }

        // Contention refusal / blocked badge
        const refusedEv = frame.events.find(
          (e) => e.actor === body.id && (e.kind === "refused" || e.kind === "blocked")
        );
        if (refusedEv) {
          ctx.fillStyle = "#b53624";
          ctx.fillRect(bx + tilePx - 14, by + 2, 12, 12);
          ctx.strokeStyle = "#fff8dc";
          ctx.lineWidth = 1;
          ctx.strokeRect(bx + tilePx - 14, by + 2, 12, 12);
          ctx.fillStyle = "#fff";
          ctx.font = "bold 10px Tahoma, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("×", bx + tilePx - 8, by + 8.5);
        }

        // Crisp pawn tag above tile
        const cue = shortCueForBody(body, frame.events, frame);
        const tagText = cue ? `${body.id} · ${cue}` : body.id;
        ctx.font = `bold ${Math.max(10, Math.min(12, Math.round(tilePx * 0.22)))}px Tahoma, sans-serif`;
        const tw = Math.ceil(ctx.measureText(tagText).width) + 8;
        const th = 16;
        const tagX = Math.round(clamp(cx - tw / 2, 2, w - tw - 2));
        const tagY = Math.round(clamp(by - th + 1, 2, h - th - 2));
        ctx.fillStyle = !body.alive ? "#eceae4" : refusedEv ? "#ffe5da" : "#f6fff2";
        ctx.fillRect(tagX, tagY, tw, th);
        ctx.strokeStyle = !body.alive ? "#696e6b" : refusedEv ? "#9e3b2c" : "#213e44";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(tagX, tagY, tw, th);
        ctx.fillStyle = !body.alive ? "#555a57" : refusedEv ? "#7a2318" : "#153a36";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(tagText, tagX + tw / 2, tagY + th / 2 + 0.5);
      }

      // Tiny tile coord axis hints on outer border
      ctx.font = "10px monospace";
      ctx.fillStyle = "#f2f8ea";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      for (let x = 0; x < cols; x++) {
        if (tilePx >= 32 || x % 2 === 0) {
          ctx.fillText(String(x), originX + (x + 0.5) * tilePx, originY - 3);
        }
      }
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (let z = 0; z < rows; z++) {
        ctx.fillText(String(z), originX - 4, originY + (z + 0.5) * tilePx);
      }

      if (frame.timeSkip) {
        const skipRange =
          frame.timeSkip.skippedTicks > 0
            ? `无 T${frame.timeSkip.from + 1}–T${frame.timeSkip.to - 1} 中间帧`
            : "无中间帧";
        const banner = `⏭ 时间跳跃 T${frame.timeSkip.from}→T${frame.timeSkip.to} · 无模型衰减 · ${skipRange}`;
        ctx.font = `bold ${w < 500 ? 11 : 12}px Tahoma, sans-serif`;
        const bw2 = Math.min(w - 16, Math.ceil(ctx.measureText(banner).width) + 18);
        const bh2 = 24;
        const bx2 = Math.round((w - bw2) / 2);
        const by2 = Math.round(clamp(originY + 6, 44, h - bh2 - 12));
        ctx.fillStyle = "#fff6de";
        ctx.fillRect(bx2, by2, bw2, bh2);
        ctx.strokeStyle = "#8a5a19";
        ctx.lineWidth = 2;
        ctx.strokeRect(bx2, by2, bw2, bh2);
        ctx.fillStyle = "#4f2900";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(banner, bx2 + bw2 / 2, by2 + bh2 / 2 + 0.5, bw2 - 8);
      }

      el("creatureZoomReset").textContent = `${zoom.toFixed(2).replace(/\.00$/, "")}×`;
      el("creatureZoomIn").disabled = zoom >= 2.25;
      el("creatureZoomOut").disabled = zoom <= 0.75;
    }

    function isCompactViewport() {
      return window.matchMedia("(max-width: 720px), (max-height: 600px)").matches;
    }

    function selectEntity(id, { openInspector = true, center = false } = {}) {
      if (!id) return;
      selectedId = id;
      if (openInspector) {
        inspectorOpen = true;
        if (isCompactViewport()) drawerOpen = false;
      }
      if (center && witness) {
        const frame = currentFrame();
        const target =
          frame?.bodies.find((b) => b.id === id) ||
          frame?.bushes.find((b) => b.id === id) ||
          frame?.groundItems.find((it) => it.id === id);
        if (target) {
          if (zoom <= 1) {
            panX = 0;
            panZ = 0;
          } else {
            panX = target.x + 0.5 - witness.world.width / 2;
            panZ = target.z + 0.5 - witness.world.height / 2;
          }
        }
      }
      syncLayout();
      renderCastBar();
      renderInspector();
      renderDrawer();
      scheduleDraw();
    }

    function renderCastBar() {
      const frame = currentFrame();
      const box = el("creatureCast");
      if (!witness || !frame) {
        box.innerHTML = "";
        return;
      }
      box.innerHTML = witness.actors
        .map((actor) => {
          const body = frame.bodies.find((b) => b.id === actor.id);
          const key = body ? pawnSpriteKey(body) : PALETTE_ICON[actor.palette] || "pawn";
          const deadCls = body && !body.alive ? " is-dead" : "";
          return `<button data-cactor="${esc(actor.id)}" class="${deadCls}" aria-pressed="${selectedId === actor.id}" title="查看 ${esc(actor.label || actor.id)}">${sprite(key)}<span>${esc(actor.id)}</span></button>`;
        })
        .join("");
      box.querySelectorAll("button").forEach((btn) => {
        btn.onclick = () => selectEntity(btn.dataset.cactor, { openInspector: true, center: true });
      });
    }

    function renderBadge() {
      if (!witness) return;
      const badge = C.provenanceBadge(witness.provenance);
      const node = el("creatureSourceBadge");
      node.className = badge.tone === "live" ? "badge-live" : badge.tone === "replay" ? "badge-replay" : "badge-offline";
      node.textContent = badge.detailLabel;
      node.title = badge.detailLabel;

      const modeEl = el("creatureStepMode");
      if (witness.provenance?.sourceKind === C.SOURCE_KINDS.FROZEN_MODEL_REPLAY) {
        modeEl.textContent = `冻结脱敏回放（非 live · 仅 ${witness.frames.length} 帧）`;
      } else if (liveSession?.verify) {
        modeEl.textContent = "离线脚本 · CreatureWorld + LOGOS · 无模型";
      } else if (serverWatchActive) {
        modeEl.textContent = `监听脱敏快照: ${serverWatchFile || "file"}`;
      } else if (isLiveSteppable()) {
        modeEl.textContent = serverMode && serverConnected ? "本机内核步进（无模型）" : "离线内核步进（无模型）";
      } else {
        modeEl.textContent = "离线见证回放（无模型）";
      }
    }

    function renderTransport() {
      const frame = currentFrame();
      const total = witness ? witness.frames.length - 1 : 0;
      const isFrozenReplay = witness?.provenance?.sourceKind === C.SOURCE_KINDS.FROZEN_MODEL_REPLAY;
      const hasTimeSkip = Boolean(witness?.frames?.some((f) => f.timeSkip));
      el("creatureClock").textContent = `T ${String(frame?.tick ?? 0).padStart(2, "0")} / ${String(witness?.frames[total]?.tick ?? 0).padStart(2, "0")}`;
      el("creatureFrom").textContent = `T${witness?.frames[0]?.tick ?? 0}`;
      el("creatureTo").textContent = `T${witness?.frames[total]?.tick ?? 0}`;

      const track = el("creatureTimeline").querySelector(".c-track");
      const stepsBox = el("creatureSteps");
      if (hasTimeSkip) {
        track.hidden = true;
        el("creatureFrom").hidden = true;
        el("creatureTo").hidden = true;
        stepsBox.hidden = false;
        stepsBox.innerHTML = witness.frames
          .map((f, idx) => {
            const label = f.stepLabel || (f.timeSkip ? `⏭ T${f.tick}` : `T${f.tick}`);
            const cls = f.timeSkip ? ' class="c-step-skip"' : "";
            return `<button type="button" data-cstep="${idx}"${cls} aria-pressed="${idx === frameIdx}">${esc(label)}</button>`;
          })
          .join("");
        stepsBox.querySelectorAll("button").forEach((btn) => {
          btn.onclick = () => {
            pause();
            seekIndex(Number(btn.dataset.cstep));
          };
        });
      } else {
        track.hidden = false;
        el("creatureFrom").hidden = false;
        el("creatureTo").hidden = false;
        stepsBox.hidden = true;
        const slider = el("creatureTime");
        slider.max = String(Math.max(0, total));
        slider.value = String(clamp(frameIdx, 0, Math.max(0, total)));
      }

      el("creatureOrigin").disabled = frameIdx <= 0;
      el("creatureBack").disabled = frameIdx <= 0;
      el("creatureNext").disabled = frameIdx >= total && !isLiveSteppable();
      el("creatureLiveStep").hidden = !isLiveSteppable();
      el("creatureLiveStep").disabled = !isLiveSteppable() || (witness?.summary?.totalTicks ?? 0) >= MAX_LIVE_TICK;

      const playing = Boolean(playTimer);
      el("creaturePlay").innerHTML = `${icon(playing ? "pause" : "play")}${playing ? "暂停" : frameIdx >= total ? "重播" : "播放"}`;
      el("creatureRunStatus").className = playing ? "on" : "";
      el("creatureRunStatus").innerHTML = `<i></i>${playing ? "播放中" : "已暂停"}`;

      // Latest bar summary
      const interesting = (frame?.events || []).filter((e) => e.kind !== "wait");
      if (isFrozenReplay) {
        const prev = prevFrame();
        const remBerries = (frame.bushes || []).reduce((sum, b) => sum + (b.berries || 0), 0);
        const prevBerries = prev ? (prev.bushes || []).reduce((sum, b) => sum + (b.berries || 0), 0) : remBerries;
        const bushCount = (frame.bushes || []).length;
        if (frame.phase === "start") {
          el("creatureScope").textContent = "冻结回放";
          el("creatureLatest").textContent = "开局 T0 · 三体均紧邻 plant0（1/1），另有 plant1、plant2 各 1 颗";
        } else if (frame.phase === "model") {
          const prevLostTarget = new Map();
          for (const ev of prev?.events || []) {
            if (ev.kind === "refused" && ev.reason === "depleted") prevLostTarget.set(ev.actor, ev.bush || ev.target);
          }
          const harvestedByBush = new Map();
          const depletedByBush = new Map();
          for (const ev of frame.events) {
            if (ev.kind === "harvested") harvestedByBush.set(ev.bush || ev.target, ev.actor);
            if (ev.kind === "refused" && ev.reason === "depleted") {
              const key = ev.bush || ev.target;
              if (!depletedByBush.has(key)) depletedByBush.set(key, []);
              depletedByBush.get(key).push(ev.actor);
            }
          }
          const contentionBushes = [...depletedByBush.keys()].filter((k) => harvestedByBush.has(k));
          const exhaustedNow = prevBerries > 0 && remBerries === 0 && bushCount > 0;
          el("creatureScope").textContent = contentionBushes.length
            ? "争用结算"
            : exhaustedNow
              ? "资源耗尽"
              : "模型结算";
          const parts = [];
          const consumedActors = new Set();
          for (const bushId of contentionBushes) {
            const winner = harvestedByBush.get(bushId);
            const losers = depletedByBush.get(bushId) || [];
            consumedActors.add(winner);
            losers.forEach((a) => consumedActors.add(a));
            parts.push(`争抢 ${bushId}：${winner} 采摘成功，${losers.join("/")} 失败（已空）`);
          }
          const eaters = [];
          for (const ev of frame.events) {
            if (consumedActors.has(ev.actor)) continue;
            if (ev.kind === "ate") {
              eaters.push(ev.actor);
            } else if (ev.kind === "harvested") {
              const bushId = ev.bush || ev.target;
              const prevLoss = prevLostTarget.get(ev.actor);
              const verb = prevLoss && prevLoss !== bushId ? `转向 ${bushId} 采摘成功` : `采摘 ${bushId}`;
              parts.push(`${ev.actor} ${verb}`);
            } else if (ev.kind === "moved") {
              const dirText = DIR_CUE[ev.dir] || "移动";
              parts.push(`${ev.actor} ${dirText}至 (${ev.to?.[0]},${ev.to?.[1]})`);
            } else if (ev.kind === "wait") {
              parts.push(`${ev.actor} 等待`);
            } else if (ev.kind === "refused") {
              parts.push(`${ev.actor} 失败（${REASON_LABELS[ev.reason] || ev.reason || "拒收"}）`);
            }
          }
          if (eaters.length) parts.unshift(`${eaters.join("/")} 进食`);
          const suffix = exhaustedNow
            ? `（三丛耗尽 0/${bushCount}）`
            : frame.events.some((e) => e.kind === "harvested") && bushCount > 0
              ? ` · 余 ${remBerries}/${bushCount}`
              : "";
          const fromT = Number.isInteger(frame.fromTick) ? frame.fromTick : frame.tick - 1;
          el("creatureLatest").textContent = `模型 T${fromT}→${frame.tick} · ${parts.join("，")}${suffix}`;
        } else if (frame.timeSkip) {
          const skip = frame.timeSkip;
          const missingText = skip.skippedTicks > 0 ? `无 T${skip.from + 1}–T${skip.to - 1} 中间帧` : "无中间帧";
          const aliveIds = frame.bodies.filter((b) => b.alive).map((b) => b.id);
          const deadIds = frame.bodies.filter((b) => !b.alive).map((b) => b.id);
          const bushNote = remBerries > 0 ? `仍余 ${remBerries} 颗未采` : "三丛已耗尽";
          el("creatureScope").textContent = "时间跳跃";
          el("creatureLatest").textContent = `⏭ T${skip.from}→${skip.to} 无模型衰减（${missingText}）· ${aliveIds.join("/") || "无"} 存活，${deadIds.join("/") || "无"} 已死亡，${bushNote}`;
        } else {
          el("creatureScope").textContent = "冻结回放";
          el("creatureLatest").textContent = `T${frame.tick} · 公开帧`;
        }
      } else {
        const priority = interesting.find((e) => e.kind === "craft_completed")
          || interesting.find((e) => e.kind === "starved")
          || interesting.find((e) => e.kind === "refused" || e.kind === "blocked")
          || interesting[0];
        el("creatureScope").textContent = priority && (priority.kind === "refused" || priority.kind === "blocked")
          ? "争用回执"
          : "Kernel 结算";
        el("creatureLatest").textContent = priority
          ? `T${frame.tick} · ${formatEventText(priority)}${interesting.length > 1 ? `（同拍共 ${interesting.length} 项）` : ""}`
          : `T${frame?.tick ?? 0} · 无新事件（可点播放或 → 查看）`;
      }

      if (isFrozenReplay) {
        el("creatureFp").textContent = `非 live · 仅公开 ${witness.frames.length} 帧`;
      } else {
        const fp = frame?.fingerprint || "—";
        const okTag = lastReplayCheck?.match ? " ✓回放" : "";
        el("creatureFp").textContent = `FP ${fp}${okTag}`;
      }

      // Timeline markers (linear slider only)
      const marks = el("creatureMarks");
      marks.innerHTML = "";
      if (!hasTimeSkip && total > 0) {
        witness.frames.forEach((f, idx) => {
          const hasStarved = f.events.some((e) => e.kind === "starved");
          const hasContention = f.events.some((e) => e.kind === "refused" || e.kind === "blocked");
          if (hasStarved || hasContention) {
            const dot = document.createElement("i");
            if (hasStarved) dot.className = "starved";
            dot.style.left = `${(idx / total) * 100}%`;
            dot.title = `T${f.tick} ${hasStarved ? "死亡/掉落" : "争用/受阻"}`;
            marks.append(dot);
          }
        });
      }
    }

    function renderInspector() {
      const panel = el("creatureInspector");
      panel.hidden = !inspectorOpen;
      el("creatureShowInspector").setAttribute("aria-pressed", String(inspectorOpen));
      el("creatureVisionToggle").setAttribute("aria-pressed", String(showVision));
      if (!inspectorOpen || !witness) return;
      const frame = currentFrame();
      if (!frame) return;

      const body = frame.bodies.find((b) => b.id === selectedId);
      const bush = !body ? frame.bushes.find((b) => b.id === selectedId) : null;
      const item = !body && !bush ? frame.groundItems.find((it) => it.id === selectedId) : null;

      el("creatureTabs").hidden = !body;
      el("creatureVisionToggle").hidden = !body;
      el("creatureTabs").querySelectorAll("button").forEach((btn) => {
        btn.setAttribute("aria-pressed", String(btn.dataset.ctab === inspectorTab));
      });

      if (bush) {
        el("creatureIdentity").innerHTML = `<div class="avatar">${sprite("berry")}</div><div><h2>${esc(bush.id)}</h2><div class="meta">果丛 · (${bush.x}, ${bush.z})</div></div>`;
        el("creatureDetail").innerHTML =
          `<div class="c-section">资源节点状态</div>` +
          `<div class="c-row"><span>枝上浆果</span><strong>${bush.berries} / ${bush.max}</strong></div>` +
          `<div class="c-row"><span>再生周期</span><strong>每 ${bush.regenEvery || "—"} 拍 +${bush.regenAmount || 1}（phase ${bush.phase ?? 0}）</strong></div>` +
          `<div class="c-row"><span>累计再生</span><strong>${bush.regenerated ?? 0} 颗</strong></div>` +
          `<p class="c-note">世界结算顺序：观察 → 收集意图 → 按 S_T 结算 → 拍末再生。</p>`;
        return;
      }

      if (item) {
        el("creatureIdentity").innerHTML = `<div class="avatar">${sprite(item.type === "berry" ? "berry" : "stick")}</div><div><h2>${esc(item.id)}</h2><div class="meta">地面物品 · (${item.x}, ${item.z})</div></div>`;
        el("creatureDetail").innerHTML =
          `<div class="c-section">物品状态</div>` +
          `<div class="c-row"><span>类型</span><strong>${esc(item.type)}</strong></div>` +
          `<div class="c-row"><span>位置</span><strong>ground (${item.x}, ${item.z})</strong></div>`;
        return;
      }

      const targetBody = body || frame.bodies[0];
      if (!targetBody) return;
      if (!body) selectedId = targetBody.id;
      const actor = actorDef(targetBody.id) || {};
      const badge = C.provenanceBadge(witness.provenance);
      const isFrozenReplay = witness.provenance.sourceKind === C.SOURCE_KINDS.FROZEN_MODEL_REPLAY;
      const eKnown = Number.isFinite(targetBody.E);
      const cKnown = Number.isFinite(targetBody.C);
      const sKnown = Number.isFinite(targetBody.S);
      const ePct = eKnown && cKnown && targetBody.C > 0 ? clamp((targetBody.E / targetBody.C) * 100, 0, 100) : 0;
      const sPct = sKnown ? clamp(targetBody.S, 0, 100) : 0;
      const statusPill = targetBody.alive
        ? `<span class="c-pill ok">存活</span>`
        : `<span class="c-pill bad">${isFrozenReplay ? "已死亡" : "已死亡 (S≤10)"}</span>`;

      el("creatureIdentity").innerHTML =
        `<div class="avatar">${sprite(pawnSpriteKey(targetBody))}</div>` +
        `<div><h2>${esc(actor.label || targetBody.id)} ${statusPill}</h2>` +
        `<div class="meta">(${targetBody.x}, ${targetBody.z}) · T${frame.tick}</div></div>`;

      if (inspectorTab === "creature") {
        const lg = targetBody.logos || {};
        const isOffline = witness.provenance.sourceKind === "scripted_offline";
        const sourceTag = isOffline ? "离线/非自主" : isFrozenReplay ? "冻结回放·非live" : "脱敏实测";
        const invHtml = Array.isArray(targetBody.inventory)
          ? targetBody.inventory.length
            ? targetBody.inventory
                .map((it) => `<span class="c-pill">${esc(it.ref || "?")} · ${esc(it.type)}</span>`)
                .join(" ")
            : `<span class="c-note">空</span>`
          : `<span class="c-note">未公开（脱敏回放不补造）</span>`;
        const grantsHtml = targetBody.grants
          ? Object.entries(targetBody.grants)
              .map(([k, v]) => `<span class="c-pill ${v ? "ok" : "bad"}">${esc(k)}:${v ? "开" : "关"}</span>`)
              .join(" ")
          : `<span class="c-note">未公开</span>`;
        const deathNote = !targetBody.alive && isFrozenReplay && frame.timeSkip
          ? `<p class="c-note">死亡发生于 <b>T${frame.timeSkip.from}→T${frame.timeSkip.to} 无模型衰减区间</b>，具体死亡时刻、中间状态与背包未公开。</p>`
          : "";
        const ao = targetBody.actorOutcome;
        const outcomeRow = targetBody.score
          ? `<div class="c-row"><span>终态评分</span><strong>goal=${targetBody.score.goal ? "达标" : "未达标"} · depleted=${targetBody.score.depleted ? "是" : "否"}</strong></div>`
          : ao
            ? `<div class="c-row"><span>回合汇总</span><strong>争抢失败=${ao.collisions?.length ?? 0} · 进食=${ao.meals?.length ?? 0}${ao.recoveryLag !== null && ao.recoveryLag !== undefined ? ` · 恢复延迟 ${ao.recoveryLag}` : ""}</strong></div>`
            : "";
        el("creatureDetail").innerHTML =
          `<div class="c-section">行为来源（当前拍）</div>` +
          `<div class="c-row"><span>行为来源</span><strong>${esc(actor.driverLabel || "—")}（${sourceTag}）</strong></div>` +
          `<div class="c-row"><span>本拍动作意图</span><strong>${esc(lg.intentOp || (frame.phase === "passive" ? "无（被动衰减）" : "—"))}</strong></div>` +
          `<div class="c-inline-actions">` +
          `<button type="button" id="cFilterActorEvents">筛选此对象事件</button>` +
          `<button type="button" id="cOpenSoulTab">查看 Soul · LOGOS</button>` +
          `</div>` +
          deathNote +
          `<div class="c-section">身体指标（${isFrozenReplay ? "公开快照" : "Kernel 结算"}）</div>` +
          `<div class="c-row"><span>能量 E / 上限 C</span><strong>${eKnown ? targetBody.E.toFixed(2) : "未公开"} / ${cKnown ? targetBody.C.toFixed(2) : "未公开"}</strong></div>` +
          (cKnown ? `<div class="c-meter ${targetBody.alive ? "" : "dead"}"><i style="width:${ePct}%"></i></div>` : "") +
          `<div class="c-row"><span>饱腹 S</span><strong>${sKnown ? targetBody.S.toFixed(2) : "未公开（脱敏回放不补造）"}</strong></div>` +
          (sKnown ? `<div class="c-meter satiety ${targetBody.alive ? "" : "dead"}"><i style="width:${sPct}%"></i></div>` : "") +
          `<div class="c-row"><span>生命上限 L</span><strong>${Number.isFinite(targetBody.L) ? targetBody.L : "未公开"}</strong></div>` +
          `<div class="c-row"><span>背包负载</span><strong>${Number.isFinite(targetBody.load) && Number.isFinite(targetBody.capacity) ? `${targetBody.load} / ${targetBody.capacity}` : "未公开"}</strong></div>` +
          outcomeRow +
          `<div class="c-section">携带物品</div><div>${invHtml}</div>` +
          `<div class="c-section">授权 grants</div><div style="display:flex;gap:4px;flex-wrap:wrap">${grantsHtml}</div>` +
          `<div class="c-section">${isFrozenReplay ? "当拍脱敏结算回执" : "上一拍结算回执 lastResult"}</div>` +
          `<pre class="c-receipt-pre">${esc(JSON.stringify(targetBody.lastResult || null, null, 2))}</pre>`;
        el("cFilterActorEvents").onclick = () => {
          drawerTab = "events";
          tickOnly = false;
          selectedOnly = true;
          el("creatureTickOnly").setAttribute("aria-pressed", "false");
          el("creatureSelectedOnly").setAttribute("aria-pressed", "true");
          toggleDrawer(true);
        };
        el("cOpenSoulTab").onclick = () => {
          inspectorTab = "soul";
          renderInspector();
        };
      } else if (inspectorTab === "soul") {
        const lg = targetBody.logos || {};
        const usageRow = Number.isFinite(lg.P)
          ? `<div class="c-row"><span>Token P/H/O/R/T</span><strong>${lg.P}/${lg.H}/${lg.O}/${lg.R}/${lg.T}</strong></div>` +
            `<div class="c-row"><span>费用 CNY（估算）</span><strong>${esc(lg.CNY || "—")}</strong></div>` +
            `<div class="c-row"><span>Slot / HTTP / finish</span><strong>#${lg.slot} / ${lg.http} / ${esc(lg.finish || "—")}</strong></div>`
          : `<div class="c-row"><span>累计 Wakes / Actions</span><strong>${lg.wakes ?? 0} / ${lg.actions ?? 0}</strong></div>` +
            `<div class="c-row"><span>程序 SHA-256</span><strong>${esc(lg.programSha256 ? lg.programSha256.slice(0, 16) + "…" : "—")}</strong></div>`;
        el("creatureDetail").innerHTML =
          `<div class="c-section">来源证明（反冒充边界）</div>` +
          `<div class="c-row"><span>sourceKind</span><strong>${esc(witness.provenance.sourceKind)}</strong></div>` +
          `<div class="c-row"><span>状态</span><strong>${witness.provenance.sourceKind === "scripted_offline" ? "false（离线非自主）" : isFrozenReplay ? "永久封存真实回放（非 live）" : "redacted_live"}</strong></div>` +
          `<div class="c-row"><span>soulKind</span><strong>${esc(actor.soulKind || "—")}</strong></div>` +
          `<div class="c-row"><span>driverLabel</span><strong>${esc(actor.driverLabel || "—")}</strong></div>` +
          `<div class="c-row"><span>model</span><strong>${esc(witness.provenance.model || "none (offline)")}</strong></div>` +
          (witness.provenance.frozenCommit ? `<div class="c-row"><span>frozenCommit</span><strong>${esc(witness.provenance.frozenCommit.slice(0, 12))}</strong></div>` : "") +
          (witness.provenance.replaySha256 ? `<div class="c-row"><span>replaySha256</span><strong>${esc(witness.provenance.replaySha256.slice(0, 16))}…</strong></div>` : "") +
          `<div class="c-section">Soul / LOGOS 运行状态</div>` +
          `<div class="c-row"><span>执行器/阶段</span><strong>${esc(lg.lang || "—")}${lg.phase ? ` (${esc(lg.phase)})` : ""}</strong></div>` +
          `<div class="c-row"><span>本拍提交意图</span><strong>${esc(lg.intentOp || "—")}</strong></div>` +
          usageRow +
          `<div class="c-section">脱敏回执</div>` +
          `<pre class="c-receipt-pre">${esc(JSON.stringify(lg.receipt || null, null, 2))}</pre>` +
          `<p class="c-note">${esc(badge.detailLabel)}。不包含原始模型输出或私密思考内容。</p>`;
      } else {
        const obs = targetBody.localObs;
        if (obs?.self && Array.isArray(obs.tiles) && Array.isArray(obs.nearby)) {
          const last = obs.self.last;
          const status = obs.self.busy ? "忙碌至 T" + obs.self.busyUntil : "空闲";
          const rows = obs.nearby.map(n =>
            `<tr><td>${esc(n.ref)}</td><td>${esc(n.kind)}</td><td>${esc(n.dx)},${esc(n.dz)}</td><td>${esc(n.count ?? "—")}</td></tr>`
          ).join("");
          el("creatureDetail").innerHTML =
            '<div class="c-section">Creature 局部感知 · self.sense()</div>' +
            '<p class="c-note">地图是观察者全景。此处为当前拍可感知的投影，坐标相对出生点，邻居相对自身。忙碌时程序暂停。</p>' +
            `<div class="c-row"><span>${esc(status)}</span><strong>${esc(last?.op || "—")} · ${esc(last?.reason || last?.type || last?.status || (last?.ok ? "成功" : "—"))}</strong></div>` +
            '<table class="c-table"><thead><tr><th>引用</th><th>类型</th><th>Δ</th><th>果</th></tr></thead><tbody>' + rows + '</tbody></table>' +
            '<details><summary>完整感知投影</summary><pre class="c-receipt-pre">' + esc(JSON.stringify(obs, null, 2)) + '</pre></details>';
          return;
        }
        if (!obs) {
          el("creatureDetail").innerHTML = `<p class="c-note">此快照未提供局部观测明细。</p>`;
          return;
        }
        const rows = (obs.nearby || [])
          .map(
            (n) =>
              `<tr><td>${esc(n.ref)}</td><td>${esc(n.kind)}</td><td>(${n.dx},${n.dz})</td><td>${n.dist}</td><td>${n.berries ?? "—"}</td></tr>`
          )
          .join("");
        el("creatureDetail").innerHTML =
          `<div class="c-section">自我中心局部视角（visibility=${obs.visibility}）</div>` +
          `<div class="c-row"><span>相对出生点 (dx, dz)</span><strong>(${obs.egocentricSelf?.dx ?? 0}, ${obs.egocentricSelf?.dz ?? 0})</strong></div>` +
          `<div class="c-row"><span>可见地格 / 果丛 / 物品 / 他体</span><strong>${obs.visibleTiles} / ${obs.visibleBushes} / ${obs.visibleItems} / ${obs.visibleOthers}</strong></div>` +
          `<div class="c-row"><span>触觉传感 tactileSense</span><strong>${obs.tactileSense ? "已启用" : "关闭 (null)"}</strong></div>` +
          `<div class="c-section">可见邻近对象（局部不透明引用）</div>` +
          (rows
            ? `<table class="c-table"><thead><tr><th>ref</th><th>kind</th><th>Δ</th><th>距离</th><th>果</th></tr></thead><tbody>${rows}</tbody></table>`
            : `<p class="c-note">视野内无其他对象。</p>`) +
          `<p class="c-note">点右上“视野”按钮可在地图上叠加该 Creature 的曼哈顿视距菱形。</p>`;
      }
    }

    function renderDrawer() {
      const drawer = el("creatureDrawer");
      drawer.hidden = !drawerOpen;
      el("creatureDrawerBtn").setAttribute("aria-expanded", String(drawerOpen));
      el("creatureShowDrawer").setAttribute("aria-pressed", String(drawerOpen));
      if (!drawerOpen || !witness) return;

      el("creatureDrawerTabs").querySelectorAll("button[data-cdtab]").forEach((btn) => {
        btn.setAttribute("aria-pressed", String(btn.dataset.cdtab === drawerTab));
      });
      el("creatureEventFilter").hidden = drawerTab !== "events";
      const bodyEl = el("creatureDrawerBody");

      if (drawerTab === "events") {
        const allEvents = [];
        for (const f of witness.frames) {
          if (tickOnly && f.tick !== currentFrame().tick) continue;
          for (const ev of f.events) {
            if (selectedOnly && selectedId && ev.actor !== selectedId) continue;
            if (eventFilter === "contention" && !["refused", "blocked"].includes(ev.kind)) continue;
            if (eventFilter === "forage" && !["harvested", "ate", "picked_up", "regenerated"].includes(ev.kind)) continue;
            if (eventFilter === "move" && !["moved", "blocked"].includes(ev.kind)) continue;
            if (eventFilter === "life" && ev.kind !== "starved") continue;
            if (eventFilter === "all" && ev.kind === "wait" && !tickOnly && f.phase !== "model") continue;
            allEvents.push({ frameTick: f.tick, frame: f, ev });
          }
        }
        el("creatureEventCount").textContent = `${allEvents.length} 条记录`;
        if (!allEvents.length) {
          bodyEl.innerHTML = `<p class="c-note">当前筛选条件下无事件。</p>`;
          return;
        }
        bodyEl.innerHTML = allEvents
          .slice()
          .reverse()
          .map(({ frameTick, frame, ev }) => {
            const cls =
              ev.kind === "starved" || ev.kind === "refused" || ev.kind === "blocked"
                ? "bad"
                : ev.kind === "regenerated"
                  ? "warn"
                  : "good";
            const locatable =
              ev.actor &&
              (frame.bodies.some((b) => b.id === ev.actor) || frame.bushes.some((b) => b.id === ev.actor));
            const actorHtml = locatable
              ? `<button class="ev-actor-btn" data-ctick="${frameTick}" data-cactor-jump="${esc(ev.actor)}" title="定位 ${esc(ev.actor)}（T${frameTick}）">${esc(ev.actor)}</button>`
              : `<span class="ev-actor">${esc(ev.actor || "—")}</span>`;
            const tickActorAttr = locatable ? ` data-cactor-jump="${esc(ev.actor)}"` : "";
            return `<div class="c-ev"><button data-ctick="${frameTick}"${tickActorAttr}>T${frameTick}</button><span class="ev-kind ${cls}">${esc(KIND_LABELS[ev.kind] || ev.kind)}</span>${actorHtml}<span class="ev-msg">${esc(formatEventText(ev))}</span></div>`;
          })
          .join("");
        bodyEl.querySelectorAll("[data-ctick]").forEach((btn) => {
          btn.onclick = () => {
            seekTick(Number(btn.dataset.ctick));
            if (btn.dataset.cactorJump) {
              selectEntity(btn.dataset.cactorJump, { openInspector: true, center: true });
            }
          };
        });
      } else if (drawerTab === "audit") {
        const frame = currentFrame();
        const ld = frame.ledger;
        const rp = lastReplayCheck || (Sim ? C.verifyWitnessReplay(Sim, witness) : null);
        const replayText = !rp
          ? "未知"
          : !rp.verifiable
            ? `仅快照（${rp.reason}）`
            : rp.match
              ? `✓ 通过 (${rp.actualFp})`
              : `× 不一致 (${rp.actualFp} ≠ ${rp.expectedFp})`;
        bodyEl.innerHTML =
          `<div class="c-audit-grid">` +
          `<div class="c-audit-card"><h4>指纹与回放校验</h4>` +
          `<div class="c-row"><span>当前拍指纹</span><strong>${esc(frame.fingerprint || "—")}</strong></div>` +
          `<div class="c-row"><span>标签无关指纹</span><strong>${esc(frame.fingerprintLabelInv || "—")}</strong></div>` +
          `<div class="c-row"><span>重放校验</span><strong>${esc(replayText)}</strong></div>` +
          `<div class="c-row"><span>不变量核验</span><strong>${frame.invariantsOk ? "✓ ok" : "—"}</strong></div></div>` +
          `<div class="c-audit-card"><h4>能量守恒账本</h4>` +
          (ld
            ? `<div class="c-row"><span>初始 + 摄入</span><strong>${ld.initialTotalE} + ${ld.totalIntakeE}</strong></div>` +
              `<div class="c-row"><span>现有 + 消耗 + 截断/损失</span><strong>${ld.totalCurrentE} + ${ld.totalSpentE} + ${ld.totalClippedOrLostE}</strong></div>` +
              `<div class="c-row"><span>误差 ΔE</span><strong>${ld.energyDelta}</strong></div>`
            : `<p class="c-note">外部快照未附带能量账本。</p>`) +
          `</div>` +
          `<div class="c-audit-card"><h4>浆果与非浆果守恒</h4>` +
          (ld
            ? `<div class="c-row"><span>供应（初+再生）</span><strong>${ld.berriesInitial} + ${ld.berriesRegenerated} = ${ld.berrySupply}</strong></div>` +
              `<div class="c-row"><span>去向（丛/携/地/食）</span><strong>${ld.berriesOnBushes}/${ld.berriesHeld}/${ld.berriesGround}/${ld.berriesConsumed} (${ld.berryAccounted})</strong></div>` +
              `<div class="c-row"><span>误差 ΔBerry · 非浆果</span><strong>${ld.berryDelta} · ${ld.nonBerryTotal}</strong></div>`
            : `<p class="c-note">外部快照未附带物品账本。</p>`) +
          `</div></div>`;
      } else {
        const prov = witness.provenance;
        bodyEl.innerHTML =
          `<div class="c-audit-grid">` +
          `<div class="c-audit-card"><h4>见证来源与边界</h4>` +
          `<div class="c-row"><span>schemaVersion</span><strong>${esc(witness.schemaVersion)}</strong></div>` +
          `<div class="c-row"><span>sourceKind</span><strong>${esc(prov.sourceKind)}</strong></div>` +
          `<div class="c-row"><span>autonomousCreature</span><strong>${esc(String(prov.autonomousCreature ?? "n/a"))}</strong></div>` +
          `<div class="c-row"><span>kernel</span><strong>${esc(prov.kernel || "—")}</strong></div>` +
          `<div class="c-row"><span>adapter / vm</span><strong>${esc(prov.adapter || "—")} / ${esc(prov.vm || "—")}</strong></div>` +
          `<div class="c-row"><span>programSha256</span><strong>${esc(prov.programSha256 ? prov.programSha256.slice(0, 20) + "…" : "—")}</strong></div></div>` +
          `<div class="c-audit-card"><h4>真实回放与脱敏快照说明</h4>` +
          `<p class="c-note"><b>当前视图：</b>${esc(witness.description || witness.title)}</p>` +
          (prov.frozenCommit ? `<p class="c-note">frozenCommit: <code>${esc(prov.frozenCommit.slice(0, 12))}</code> · SHA-256: <code>${esc(prov.replaySha256 ? prov.replaySha256.slice(0, 16) + "…" : "—")}</code>（含真实六拍 <code>3b9780f</code> 与真实两拍 <code>d2483ef</code> 冻结回放，均为 <b>非 live</b>）。</p>` : "") +
          `<p class="c-note">支持切换查看离线探针（<code>scripted/offline</code>）、导入脱敏 JSON 或使用 <code>node genesis/server.cjs --witness path.json</code> 监听。包含 <code>rawCode</code> / <code>apiKey</code> / <code>promptText</code> 等敏感键会被拒绝。</p>` +
          `<pre class="c-receipt-pre">${esc(JSON.stringify({ schemaVersion: "genesis.creature.live_snapshot.v1", provenance: { sourceKind: "live_model_redacted", redacted: true, model: "qwen3.7-flash" }, world: { map: ["..."] }, actors: [{ id: "A" }], frames: [{ tick: 0, bodies: [], bushes: [], groundItems: [], events: [] }] }, null, 2))}</pre>` +
          `</div></div>`;
      }
    }

    function syncLayout() {
      el("creatures").classList.toggle("inspect", inspectorOpen);
      scheduleDraw();
    }

    function renderAll() {
      renderBadge();
      renderCastBar();
      renderTransport();
      renderInspector();
      renderDrawer();
      scheduleDraw();
    }

    function pause() {
      if (playTimer) {
        clearInterval(playTimer);
        playTimer = null;
        renderTransport();
      }
    }

    function setWitness(next, { resetFrame = false, keepTick = false } = {}) {
      const prevTick = currentFrame()?.tick ?? 0;
      witness = next;
      terrainSurface = buildTerrainCanvas(witness.world);
      if (resetFrame) frameIdx = Number.isInteger(next.defaultFrameIndex) ? clamp(next.defaultFrameIndex, 0, Math.max(0, next.frames.length - 1)) : 0;
      else if (keepTick) {
        const idx = witness.frames.findIndex((f) => f.tick === prevTick);
        frameIdx = idx >= 0 ? idx : witness.frames.length - 1;
      } else {
        frameIdx = clamp(frameIdx, 0, Math.max(0, witness.frames.length - 1));
      }
      if (selectedId) {
        const f = currentFrame();
        const stillExists =
          f.bodies.some((b) => b.id === selectedId) ||
          f.bushes.some((b) => b.id === selectedId) ||
          f.groundItems.some((it) => it.id === selectedId);
        if (!stillExists) selectedId = f.bodies[0]?.id || "";
      }
      lastReplayCheck = liveSession?.verify?.() ?? (Sim ? C.verifyWitnessReplay(Sim, witness) : null);
      renderAll();
    }

    function seekIndex(i) {
      if (!witness) return;
      frameIdx = clamp(i, 0, witness.frames.length - 1);
      renderAll();
    }

    function seekTick(tick) {
      if (!witness) return;
      const idx = witness.frames.findIndex((f) => f.tick === tick);
      if (idx >= 0) seekIndex(idx);
    }

    async function serverRequest(path, body) {
      const res = await fetch(path, body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : { method: "GET" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    }

    function applyServerState(data, opts = {}) {
      serverConnected = true;
      serverLiveSteppable = Boolean(data.liveSteppable);
      serverWatchActive = Boolean(data.watchActive);
      serverWatchFile = data.watchFile || null;
      serverRevision = data.revision;
      lastReplayCheck = data.replayCheck || null;
      const jsOpt = el("creaturePreset").querySelector('option[value="exp4_logos_js"]');
      if (jsOpt) jsOpt.hidden = false;
      if (data.preset && [...el("creaturePreset").options].some((o) => o.value === data.preset)) {
        el("creaturePreset").value = data.preset;
      }
      liveSession = null;
      setWitness(data.witness, opts);
      syncWatchPolling();
    }

    function syncWatchPolling() {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (active && serverMode && serverConnected && serverWatchActive) {
        pollTimer = setInterval(async () => {
          try {
            const data = await serverRequest("/creatures/command", { type: "poll" });
            if (serverWatchActive && data.revision !== serverRevision) {
              applyServerState(data, { keepTick: false });
              frameIdx = witness.frames.length - 1;
              renderAll();
            }
          } catch {
            // Keep last valid state on transient poll error
          }
        }, 2000);
      }
    }

    async function selectPreset(presetId) {
      pause();
      if (presetId === "promoted") {
        serverConnected = serverWatchActive = false;
        syncWatchPolling();
        liveSession = G.Promoted.create();
        selectedId = "A";
        setWitness(liveSession.toWitness(), { resetFrame: true });
        resetView();
        return;
      }
      if (serverMode) {
        try {
          const data = await serverRequest("/creatures/command", {
            type: "select",
            preset: presetId,
            initialTicks: presetId === "exp4_policy_live" ? 0 : undefined,
          });
          applyServerState(data, { resetFrame: true });
          resetView();
          return;
        } catch (err) {
          toast(`切换失败 · ${err.message}`, true);
          return;
        }
      }
      if (Object.hasOwn(FROZEN_REPLAY_SOURCES, presetId)) {
        const replay = getFrozenReplay(presetId);
        if (!replay) {
          toast("内置真实回放不可用", true);
          return;
        }
        liveSession = null;
        setWitness(replay, { resetFrame: true });
        resetView();
        return;
      }
      if (presetId === "exp4_policy_live") {
        liveSession = makePolicySession("exp4_policy_live", makeExp4Config(), {
          eatThreshold: 45,
          wantMaterials: false,
          title: "Exp 4 · 离线实时策略步进（greedyForager）",
          desc: "由确定性本地策略探针实时驱动 repair/sim.cjs（非自主模型）。",
        });
        setWitness(liveSession.toWitness(), { resetFrame: true });
        resetView();
        return;
      }
      const embedded = BUILTIN_WITNESSES[presetId];
      if (!embedded) {
        toast("该预设需通过本机服务运行 LOGOS VM", true);
        return;
      }
      liveSession = makeLivePolicyFromWitness(embedded);
      setWitness(clone(embedded), { resetFrame: true });
      resetView();
    }

    async function liveStep(count = 1) {
      if (serverMode && serverConnected && serverLiveSteppable) {
        try {
          const data = await serverRequest("/creatures/command", { type: "step", count });
          applyServerState(data, { keepTick: false });
          frameIdx = witness.frames.length - 1;
          renderAll();
          return true;
        } catch (err) {
          toast(`步进失败 · ${err.message}`, true);
          return false;
        }
      }
      if (liveSession) {
        let next;
        try {
          next = liveSession.step(count);
        } catch (err) {
          liveSession = null;
          renderTransport();
          toast(`实算失败 · ${err.message} · 请重新选择预设`, true);
          return false;
        }
        setWitness(next, { keepTick: false });
        frameIdx = witness.frames.length - 1;
        renderAll();
        return true;
      }
      return false;
    }

    function play() {
      if (playTimer) {
        pause();
        return;
      }
      if (frameIdx >= witness.frames.length - 1) frameIdx = 0;
      const ms = Math.round(900 / Number(el("creatureSpeed").value || 1));
      playTimer = setInterval(() => {
        if (frameIdx < witness.frames.length - 1) {
          frameIdx += 1;
          renderAll();
        } else {
          pause();
        }
      }, ms);
      renderTransport();
    }

    function verifyReplayNow() {
      if (!witness || !Sim) return;
      if (witness.provenance?.sourceKind === C.SOURCE_KINDS.FROZEN_MODEL_REPLAY) {
        const shortHash = witness.provenance.replaySha256 ? witness.provenance.replaySha256.slice(0, 12) : "—";
        toast(`冻结脱敏回放（仅公开 ${witness.frames.length} 帧，SHA-256 ${shortHash}，不重算私密执行；可运行 check-replay.cjs 核对公开一致性）`);
        return;
      }
      const res = liveSession?.verify?.() ?? C.verifyWitnessReplay(Sim, witness);
      lastReplayCheck = res;
      if (!res.verifiable) {
        toast(`仅快照模式，无法重放校验（${res.reason}）`);
      } else if (res.match) {
        toast(`回放校验通过 · T${res.tick} · FP ${res.actualFp}（标签无关 ${res.actualFpLabelInv}）`);
      } else {
        toast(`回放不一致 · ${res.actualFp} ≠ ${res.expectedFp}`, true);
      }
      renderAll();
    }

    function exportWitness() {
      if (!witness) return;
      const frame = currentFrame();
      const exported = liveSession?.verify
        ? { ...witness, summary: { ...witness.summary, replayVerified: false } }
        : witness;
      const blob = new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `genesis-creature-witness-${witness.witnessId}-T${frame?.tick ?? 0}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast("已导出当前多 Creature 见证 JSON");
    }

    async function importFile(file) {
      if (!file) return;
      try {
        if (file.size > 4_000_000) throw new Error("文件超过 4 MB");
        const parsed = JSON.parse(await file.text());
        const normalized = C.normalizeRedactedLiveBundle(parsed);
        pause();
        if (serverMode && serverConnected) {
          const data = await serverRequest("/creatures/command", { type: "import", witness: parsed });
          applyServerState(data, { resetFrame: true });
        } else {
          liveSession = null;
          setWitness(normalized, { resetFrame: true });
        }
        resetView();
        const badge = C.provenanceBadge(witness.provenance);
        toast(`已导入 · ${badge.shortLabel}`);
      } catch (err) {
        toast(`导入被拒绝 · ${err.message}`, true);
      }
    }

    // Wire UI controls
    el("creaturePreset").onchange = (e) => void selectPreset(e.target.value);
    el("creatureImport").onclick = () => el("creatureFile").click();
    el("creatureFile").onchange = (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      void importFile(f);
    };
    el("creatureExport").onclick = exportWitness;
    el("creatureToRiver").onclick = () => { location.hash = "river"; };
    el("creatureHelp").onclick = () => {
      pause();
      showModal(
        "Creature 模拟观察台 · 说明",
        `<h3>真实 Kernel 结算与反冒充边界</h3>` +
          `<p>本页面支持 <b>真实模型冻结脱敏回放（非 live）</b>、<b>离线探针回放/步进（scripted/offline）</b> 与 <b>脱敏快照导入</b>。</p>` +
          `<p>蓝色徽章表示封存的真实 <code>qwen3.7-flash</code> 单步回放（可选 <b>真实六拍 <code>3b9780f</code></b>：[0–6,13] 含 E/S、无 T7–T12，或 <b>真实两拍 <code>d2483ef</code></b>：[0,1,2,13] 仅公开 E、无 T3–T12）；橙色徽章 <b>scripted/offline</b> 表示确定性离线探针（<code>autonomousCreature: false</code>），绝不冒充自主模型。</p>` +
          `<h3>快捷键</h3><p><code>← / →</code> 上/下一拍 · <code>空格</code> 播放/暂停 · <code>G</code> 网格 · <code>R</code> 归位 · <code>I</code> 对象窗 · <code>D</code> 科研数据抽屉 · <code>+ / −</code> 缩放 · <code>Esc</code> 关闭浮层。</p>`,
        "知道了",
        null
      );
    };
    el("creatureGrid").onclick = () => {
      showGrid = !showGrid;
      el("creatureGrid").setAttribute("aria-pressed", String(showGrid));
      scheduleDraw();
    };
    el("creatureHome").onclick = resetView;
    el("creatureShowInspector").onclick = () => {
      inspectorOpen = !inspectorOpen;
      if (inspectorOpen) {
        if (!selectedId && witness) selectedId = currentFrame().bodies[0]?.id || "";
        if (isCompactViewport()) drawerOpen = false;
      }
      syncLayout();
      renderCastBar();
      renderInspector();
      renderDrawer();
    };
    el("creatureInspectorClose").onclick = () => {
      inspectorOpen = false;
      syncLayout();
      renderInspector();
    };
    el("creatureVisionToggle").onclick = () => {
      showVision = !showVision;
      el("creatureVisionToggle").setAttribute("aria-pressed", String(showVision));
      scheduleDraw();
    };
    el("creatureTabs").querySelectorAll("button").forEach((btn) => {
      btn.onclick = () => {
        inspectorTab = btn.dataset.ctab;
        renderInspector();
      };
    });
    const toggleDrawer = (force) => {
      drawerOpen = typeof force === "boolean" ? force : !drawerOpen;
      if (drawerOpen && isCompactViewport()) inspectorOpen = false;
      syncLayout();
      renderInspector();
      renderDrawer();
      scheduleDraw();
    };
    el("creatureShowDrawer").onclick = () => toggleDrawer();
    el("creatureDrawerBtn").onclick = () => toggleDrawer();
    el("creatureDrawerClose").onclick = () => toggleDrawer(false);
    el("creatureLatest").onclick = () => {
      const frame = currentFrame();
      const interesting = (frame?.events || []).filter((e) => e.kind !== "wait");
      const priority = interesting.find((e) => e.kind === "starved")
        || interesting.find((e) => e.kind === "refused" || e.kind === "blocked")
        || interesting[0];
      if (priority?.actor && (frame.bodies.some((b) => b.id === priority.actor) || frame.bushes.some((b) => b.id === priority.actor))) {
        selectedId = priority.actor;
        renderCastBar();
      }
      drawerTab = "events";
      tickOnly = true;
      el("creatureTickOnly").setAttribute("aria-pressed", "true");
      toggleDrawer(true);
    };
    el("creatureDrawerTabs").querySelectorAll("button[data-cdtab]").forEach((btn) => {
      btn.onclick = () => {
        drawerTab = btn.dataset.cdtab;
        renderDrawer();
      };
    });
    el("creatureEventFilterSelect").onchange = (e) => {
      eventFilter = e.target.value;
      renderDrawer();
    };
    el("creatureTickOnly").onclick = () => {
      tickOnly = !tickOnly;
      el("creatureTickOnly").setAttribute("aria-pressed", String(tickOnly));
      renderDrawer();
    };
    el("creatureSelectedOnly").onclick = () => {
      selectedOnly = !selectedOnly;
      el("creatureSelectedOnly").setAttribute("aria-pressed", String(selectedOnly));
      renderDrawer();
    };
    el("creatureOrigin").onclick = () => { pause(); seekIndex(0); };
    el("creatureBack").onclick = () => { pause(); seekIndex(frameIdx - 1); };
    el("creaturePlay").onclick = play;
    el("creatureNext").onclick = () => {
      pause();
      if (frameIdx < witness.frames.length - 1) seekIndex(frameIdx + 1);
      else if (isLiveSteppable()) void liveStep(1);
    };
    el("creatureLiveStep").onclick = () => { pause(); void liveStep(1); };
    el("creatureSpeed").onchange = () => {
      if (playTimer) {
        pause();
        play();
      }
    };
    el("creatureTime").oninput = (e) => { pause(); seekIndex(Number(e.target.value)); };
    el("creatureVerify").onclick = verifyReplayNow;

    const setZoom = (val) => {
      zoom = clamp(Math.round(val * 4) / 4, 0.75, 2.25);
      scheduleDraw();
    };
    el("creatureZoomIn").onclick = () => setZoom(zoom + 0.25);
    el("creatureZoomOut").onclick = () => setZoom(zoom - 0.25);
    el("creatureZoomReset").onclick = resetView;
    canvas.onwheel = (e) => {
      e.preventDefault();
      setZoom(zoom - 0.25 * Math.sign(e.deltaY));
    };

    // Pointer drag & click selection
    const ptrs = new Map();
    let dragged = false;
    canvas.onpointerdown = (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      dragged = ptrs.size > 1;
    };
    canvas.onpointermove = (e) => {
      const prev = ptrs.get(e.pointerId);
      const rect = canvas.getBoundingClientRect();
      if (!prev) {
        const hit = pickAt(e.clientX - rect.left, e.clientY - rect.top);
        hoverHit = hit;
        const hint = el("creatureHint");
        if (hit) {
          hint.hidden = false;
          const desc = hit.id
            ? `${hit.id} · (${hit.x},${hit.z})`
            : `(${hit.x},${hit.z}) ${witness?.world.map[hit.z][hit.x] === "w" ? "水" : witness?.world.map[hit.z][hit.x] === "b" ? "木桥" : "草地"}`;
          hint.textContent = desc;
          hint.style.left = `${clamp(e.clientX - rect.left + 12, 4, rect.width - 140)}px`;
          hint.style.top = `${clamp(e.clientY - rect.top - 30, 4, rect.height - 26)}px`;
        } else {
          hint.hidden = true;
        }
        scheduleDraw();
        return;
      }
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (!dragged && Math.hypot(dx, dy) < 5) return;
      dragged = true;
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      panX -= dx / tilePx;
      panZ -= dy / tilePx;
      scheduleDraw();
    };
    canvas.onpointerup = (e) => {
      if (!ptrs.delete(e.pointerId) || dragged) return;
      const rect = canvas.getBoundingClientRect();
      const hit = pickAt(e.clientX - rect.left, e.clientY - rect.top);
      if (hit?.id) {
        selectEntity(hit.id, { openInspector: true, center: false });
      }
    };
    canvas.onpointerleave = () => {
      hoverHit = null;
      el("creatureHint").hidden = true;
      scheduleDraw();
    };
    canvas.onpointercancel = canvas.onlostpointercapture = (e) => ptrs.delete(e.pointerId);

    new ResizeObserver(scheduleDraw).observe(canvas);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) pause();
    });
    document.addEventListener("keydown", (e) => {
      if (!active || el("modal").open || e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return;
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      const key = e.key.toLowerCase();
      if (key === "escape") {
        if (inspectorOpen) {
          inspectorOpen = false;
          syncLayout();
          renderInspector();
        } else if (drawerOpen) {
          toggleDrawer(false);
        } else pause();
        return;
      }
      if (key === " " && e.target.closest("button")) return;
      const map = {
        arrowright: "creatureNext",
        arrowleft: "creatureBack",
        " ": "creaturePlay",
        g: "creatureGrid",
        r: "creatureHome",
        i: "creatureShowInspector",
        d: "creatureShowDrawer",
        "+": "creatureZoomIn",
        "=": "creatureZoomIn",
        "-": "creatureZoomOut",
      };
      if (Object.hasOwn(map, key)) {
        e.preventDefault();
        if (!e.repeat || key === "arrowright" || key === "arrowleft") el(map[key]).click();
      }
    });

    let initialized = false;
    async function init() {
      if (initialized) return;
      initialized = true;
      if (serverMode) {
        try {
          const data = await serverRequest("/creatures/state");
          applyServerState(data, { resetFrame: true });
          return;
        } catch {
          // Graceful fallback to embedded offline witnesses
          serverConnected = false;
        }
      }
      // Show server-only JS preset option only if connected to local server
      const jsOpt = el("creaturePreset").querySelector('option[value="exp4_logos_js"]');
      if (jsOpt) jsOpt.hidden = !(serverMode && serverConnected);
      void selectPreset(
        REAL_CONTINUOUS_REPLAY
          ? "real_continuous_replay"
          : REAL_ONE_ACTION_REPLAY
            ? "real_one_action_replay"
            : "exp4_logos_py"
      );
    }

    return {
      pause,
      display(visible) {
        active = visible;
        if (!visible) {
          pause();
          ptrs.clear();
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
        } else {
          void init();
          syncWatchPolling();
          scheduleDraw();
        }
      },
    };
  }

  G.Creatures = Object.freeze({ mount });
})(globalThis.Logos);
