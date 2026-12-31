// Canonical witness & redacted snapshot data contract for the Genesis multi-Creature console.
// Usable in both Node.js (require) and browser (globalThis.Logos.CreatureContract), zero dependencies.
//
// Provenance (per AGENTS.md):
// - Compared against genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Compared against genesis/experiments/creature-logos-integration-audit/adapter.cjs (f63fd713e8e7454d7b9c19773f81bf3fd04b5253)
// - Compared against genesis/experiments/logos-behavior-validation/RESULTS_REDACTED.json (9eff8c16b1aca2648c0797d38346db5962b24d5e)
//   for redacted receipt metadata fields (programSha256/sha256, model, wakes, actions, outcome).
// - Original contract and anti-impersonation validation layer; zero new world physics rules.
(function (root) {
  "use strict";

  const SCHEMA_VERSION = "genesis.creature.witness.v1";
  const LIVE_SNAPSHOT_SCHEMA_VERSION = "genesis.creature.live_snapshot.v1";

  const SOURCE_KINDS = Object.freeze({
    SCRIPTED_OFFLINE: "scripted_offline",
    LIVE_MODEL_REDACTED: "live_model_redacted",
  });

  const FORBIDDEN_KEYS_LIST = Object.freeze([
    "rawCode",
    "generatedSource",
    "generatedCode",
    "rawReply",
    "rawResponse",
    "promptText",
    "systemPrompt",
    "apiKey",
    "authorization",
    "cookie",
    "secret",
    "privateLog",
    "email",
    "phone",
  ]);
  const FORBIDDEN_KEYS = new Set(FORBIDDEN_KEYS_LIST.map((k) => k.toLowerCase()));

  const VALID_TILE_CHARS = new Set(["g", ".", "w", "b"]);
  const OFFLINE_SOUL_KINDS = new Set([
    "logos_offline_probe",
    "policy_probe",
    "scripted_offline",
    "deterministic_policy",
  ]);
  const LIVE_SOUL_KINDS = new Set([
    "live_model_redacted",
    "live_model",
    "model_redacted",
  ]);
  const DEFAULT_PALETTES = Object.freeze(["ceramic", "ochre", "plum"]);

  function round6(n) {
    return typeof n === "number" && Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : 0;
  }

  function cloneJson(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }

  function isPlainObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  function scanForbiddenKeys(value, path = "$") {
    if (value === null || typeof value !== "object") return true;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        scanForbiddenKeys(value[i], `${path}[${i}]`);
      }
      return true;
    }
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key.toLowerCase())) {
        throw new Error(`Forbidden unredacted/private key "${key}" at ${path}.${key}`);
      }
      scanForbiddenKeys(value[key], `${path}.${key}`);
    }
    return true;
  }

  function validateWitness(doc) {
    const warnings = [];
    if (!isPlainObject(doc)) throw new Error("Witness document must be a JSON object");

    // Reject unredacted source/credentials/PII before inspecting further.
    scanForbiddenKeys(doc, "$");

    if (doc.schemaVersion !== SCHEMA_VERSION) {
      throw new Error(`Unsupported schemaVersion: expected "${SCHEMA_VERSION}", got "${doc.schemaVersion}"`);
    }
    if (typeof doc.witnessId !== "string" || !doc.witnessId.trim()) {
      throw new Error("witnessId must be a non-empty string");
    }
    if (typeof doc.title !== "string" || !doc.title.trim()) {
      throw new Error("title must be a non-empty string");
    }

    // Provenance & anti-impersonation invariants
    const prov = doc.provenance;
    if (!isPlainObject(prov)) throw new Error("provenance must be an object");
    if (prov.sourceKind !== SOURCE_KINDS.SCRIPTED_OFFLINE && prov.sourceKind !== SOURCE_KINDS.LIVE_MODEL_REDACTED) {
      throw new Error(`Invalid provenance.sourceKind: "${prov.sourceKind}"`);
    }
    if (prov.sourceKind === SOURCE_KINDS.SCRIPTED_OFFLINE) {
      if (prov.autonomousCreature !== false) {
        throw new Error("Anti-impersonation violation: scripted_offline witness must have provenance.autonomousCreature === false");
      }
    } else {
      if (prov.redacted !== true) {
        throw new Error("Redaction violation: live_model_redacted witness must have provenance.redacted === true");
      }
      if (typeof prov.model !== "string" || !prov.model.trim()) {
        throw new Error("live_model_redacted witness must declare non-empty provenance.model");
      }
    }

    // World geometry validation
    const world = doc.world;
    if (!isPlainObject(world)) throw new Error("world must be an object");
    if (!Number.isInteger(world.width) || world.width <= 0 || !Number.isInteger(world.height) || world.height <= 0) {
      throw new Error("world.width and world.height must be positive integers");
    }
    if (!Array.isArray(world.map) || world.map.length !== world.height) {
      throw new Error(`world.map must have exactly ${world.height} rows`);
    }
    for (let z = 0; z < world.height; z++) {
      const row = world.map[z];
      if (typeof row !== "string" || row.length !== world.width) {
        throw new Error(`world.map[${z}] must be a string of length ${world.width}`);
      }
      for (let x = 0; x < world.width; x++) {
        const ch = row[x];
        if (!VALID_TILE_CHARS.has(ch)) {
          throw new Error(`Invalid terrain char "${ch}" at (${x},${z}); allowed: g . w b`);
        }
      }
    }

    // Actors validation
    if (!Array.isArray(doc.actors) || doc.actors.length === 0) {
      throw new Error("actors must be a non-empty array");
    }
    const actorIds = new Set();
    const expectedSoulKinds =
      prov.sourceKind === SOURCE_KINDS.SCRIPTED_OFFLINE ? OFFLINE_SOUL_KINDS : LIVE_SOUL_KINDS;
    for (let i = 0; i < doc.actors.length; i++) {
      const actor = doc.actors[i];
      if (!isPlainObject(actor) || typeof actor.id !== "string" || !actor.id.trim()) {
        throw new Error(`actors[${i}].id must be a non-empty string`);
      }
      if (actorIds.has(actor.id)) {
        throw new Error(`Duplicate actor id "${actor.id}"`);
      }
      actorIds.add(actor.id);
      if (typeof actor.soulKind !== "string" || !expectedSoulKinds.has(actor.soulKind)) {
        throw new Error(
          `Actor "${actor.id}" soulKind "${actor.soulKind}" is incompatible with sourceKind "${prov.sourceKind}"`
        );
      }
    }

    // Frames validation
    if (!Array.isArray(doc.frames) || doc.frames.length === 0) {
      throw new Error("frames must be a non-empty array");
    }
    let prevTick = -Infinity;
    for (let f = 0; f < doc.frames.length; f++) {
      const frame = doc.frames[f];
      if (!isPlainObject(frame)) throw new Error(`frames[${f}] must be an object`);
      if (!Number.isInteger(frame.tick) || frame.tick < 0) {
        throw new Error(`frames[${f}].tick must be a non-negative integer`);
      }
      if (frame.tick <= prevTick) {
        throw new Error(`frames[${f}].tick (${frame.tick}) must be strictly greater than previous tick (${prevTick})`);
      }
      prevTick = frame.tick;

      if (!Array.isArray(frame.bodies)) throw new Error(`frames[${f}].bodies must be an array`);
      if (!Array.isArray(frame.bushes)) throw new Error(`frames[${f}].bushes must be an array`);
      if (!Array.isArray(frame.groundItems)) throw new Error(`frames[${f}].groundItems must be an array`);
      if (!Array.isArray(frame.events)) throw new Error(`frames[${f}].events must be an array`);
      if (!isPlainObject(frame.stats)) throw new Error(`frames[${f}].stats must be an object`);

      const bushTiles = new Set();
      for (const bush of frame.bushes) {
        if (!isPlainObject(bush) || !Number.isInteger(bush.x) || !Number.isInteger(bush.z)) {
          throw new Error(`frames[${f}] has invalid bush entry`);
        }
        if (bush.x < 0 || bush.z < 0 || bush.x >= world.width || bush.z >= world.height) {
          throw new Error(`frames[${f}] bush "${bush.id}" out of bounds (${bush.x},${bush.z})`);
        }
        if (world.map[bush.z][bush.x] === "w") {
          throw new Error(`frames[${f}] bush "${bush.id}" cannot sit on water (${bush.x},${bush.z})`);
        }
        bushTiles.add(`${bush.x},${bush.z}`);
      }

      const aliveOccupied = new Set();
      for (const body of frame.bodies) {
        if (!isPlainObject(body) || typeof body.id !== "string" || !body.id.trim()) {
          throw new Error(`frames[${f}] has invalid body entry`);
        }
        if (!actorIds.has(body.id)) {
          throw new Error(`frames[${f}] body "${body.id}" is not listed in actors`);
        }
        if (!Number.isInteger(body.x) || !Number.isInteger(body.z)) {
          throw new Error(`frames[${f}] body "${body.id}" has non-integer coordinates`);
        }
        if (body.x < 0 || body.z < 0 || body.x >= world.width || body.z >= world.height) {
          throw new Error(`frames[${f}] body "${body.id}" out of bounds (${body.x},${body.z})`);
        }
        const key = `${body.x},${body.z}`;
        if (body.alive !== false) {
          if (world.map[body.z][body.x] === "w") {
            throw new Error(`frames[${f}] alive body "${body.id}" on water tile (${key})`);
          }
          if (bushTiles.has(key)) {
            throw new Error(`frames[${f}] alive body "${body.id}" overlapping bush tile (${key})`);
          }
          if (aliveOccupied.has(key)) {
            throw new Error(`frames[${f}] tile collision between alive bodies at (${key})`);
          }
          aliveOccupied.add(key);
        }
      }

      for (const item of frame.groundItems) {
        if (!isPlainObject(item) || !Number.isInteger(item.x) || !Number.isInteger(item.z)) {
          throw new Error(`frames[${f}] has invalid groundItem entry`);
        }
        if (item.x < 0 || item.z < 0 || item.x >= world.width || item.z >= world.height) {
          throw new Error(`frames[${f}] groundItem out of bounds (${item.x},${item.z})`);
        }
        const key = `${item.x},${item.z}`;
        if (world.map[item.z][item.x] === "w" || bushTiles.has(key)) {
          throw new Error(`frames[${f}] groundItem on impassable tile (${key})`);
        }
      }
    }

    if (!world.replayConfig || !Array.isArray(doc.journal)) {
      warnings.push("snapshot_only_no_kernel_journal");
    }

    return { ok: true, warnings };
  }

  function normalizeRedactedLiveBundle(raw) {
    if (!isPlainObject(raw)) throw new Error("Imported bundle must be a JSON object");
    scanForbiddenKeys(raw, "$");

    const schema = raw.schemaVersion;
    if (schema !== SCHEMA_VERSION && schema !== LIVE_SNAPSHOT_SCHEMA_VERSION) {
      throw new Error(
        `Unsupported schemaVersion "${schema}". Expected "${SCHEMA_VERSION}" or "${LIVE_SNAPSHOT_SCHEMA_VERSION}".`
      );
    }

    const doc = cloneJson(raw);
    if (schema === LIVE_SNAPSHOT_SCHEMA_VERSION) {
      doc.schemaVersion = SCHEMA_VERSION;
    }

    if (!isPlainObject(doc.provenance)) throw new Error("provenance must be an object");
    const prov = doc.provenance;
    if (!doc.witnessId) {
      doc.witnessId = prov.runId || prov.sourceId || "live-snapshot";
    }
    if (!doc.title) {
      doc.title =
        prov.sourceKind === SOURCE_KINDS.LIVE_MODEL_REDACTED
          ? `真实脱敏快照 · ${prov.model || "unknown"}`
          : "离线见证快照";
    }

    if (isPlainObject(doc.world) && Array.isArray(doc.world.map)) {
      if (!Number.isInteger(doc.world.height)) doc.world.height = doc.world.map.length;
      if (!Number.isInteger(doc.world.width) && typeof doc.world.map[0] === "string") {
        doc.world.width = doc.world.map[0].length;
      }
    }

    if (Array.isArray(doc.actors)) {
      doc.actors = doc.actors.map((a, idx) => {
        if (!isPlainObject(a)) return a;
        const defaultSoulKind =
          prov.sourceKind === SOURCE_KINDS.LIVE_MODEL_REDACTED
            ? "live_model_redacted"
            : "policy_probe";
        return {
          ...a,
          label: a.label || a.id,
          palette: a.palette || DEFAULT_PALETTES[idx % DEFAULT_PALETTES.length],
          soulKind: a.soulKind || defaultSoulKind,
          driverLabel:
            a.driverLabel ||
            (prov.sourceKind === SOURCE_KINDS.LIVE_MODEL_REDACTED
              ? `model:${prov.model || "redacted"}`
              : "offline_probe"),
        };
      });
    }

    if (Array.isArray(doc.frames)) {
      doc.frames = doc.frames.map((frame) => {
        if (!isPlainObject(frame)) return frame;
        const bushes = Array.isArray(frame.bushes) ? frame.bushes : [];
        const groundItems = Array.isArray(frame.groundItems) ? frame.groundItems : [];
        const events = Array.isArray(frame.events) ? frame.events : [];
        const bodies = Array.isArray(frame.bodies)
          ? frame.bodies.map((b) => ({
              ...b,
              alive: b.alive !== false,
              inventory: Array.isArray(b.inventory) ? b.inventory : [],
              load: Number.isFinite(b.load) ? b.load : (Array.isArray(b.inventory) ? b.inventory.length : 0),
              capacity: Number.isFinite(b.capacity) ? b.capacity : 4,
              E: Number.isFinite(b.E) ? round6(b.E) : 0,
              C: Number.isFinite(b.C) ? round6(b.C) : 0,
              S: Number.isFinite(b.S) ? round6(b.S) : 0,
              L: Number.isFinite(b.L) ? round6(b.L) : 100,
              logos: isPlainObject(b.logos)
                ? b.logos
                : isPlainObject(b.receipt)
                  ? { receipt: b.receipt }
                  : null,
            }))
          : [];
        const stats = isPlainObject(frame.stats)
          ? frame.stats
          : {
              berriesHarvested: 0,
              berriesConsumed: 0,
              berriesRegenerated: 0,
              moveConflicts: 0,
              harvestConflicts: 0,
              pickupConflicts: 0,
            };
        return {
          ...frame,
          bodies,
          bushes,
          groundItems,
          events,
          stats,
          ledger: isPlainObject(frame.ledger) ? frame.ledger : null,
          fingerprint: typeof frame.fingerprint === "string" ? frame.fingerprint : null,
          fingerprintLabelInv:
            typeof frame.fingerprintLabelInv === "string" ? frame.fingerprintLabelInv : null,
          invariantsOk: typeof frame.invariantsOk === "boolean" ? frame.invariantsOk : null,
        };
      });
    }

    if (!isPlainObject(doc.summary)) {
      const last = Array.isArray(doc.frames) && doc.frames.length ? doc.frames[doc.frames.length - 1] : null;
      doc.summary = {
        totalTicks: last ? last.tick : 0,
        finalAlive: last ? last.bodies.filter((b) => b.alive !== false).length : 0,
        finalFingerprint: last ? last.fingerprint : null,
        finalFingerprintLabelInv: last ? last.fingerprintLabelInv : null,
        stats: last ? cloneJson(last.stats) : {},
        replayVerified: false,
      };
    }

    validateWitness(doc);
    return doc;
  }

  function provenanceBadge(provenance) {
    if (provenance && provenance.sourceKind === SOURCE_KINDS.LIVE_MODEL_REDACTED) {
      const model = provenance.model || "unknown";
      return {
        tone: "live",
        shortLabel: `live_model_redacted · ${model}`,
        detailLabel: `真实模型脱敏回执 · live_model_redacted（${model}）`,
      };
    }
    return {
      tone: "offline",
      shortLabel: "scripted/offline · 非自主 Creature",
      detailLabel: "离线见证 · scripted/offline（非自主 Creature）",
    };
  }

  function buildLocalObs(simObs, spawn, visibility) {
    const nearby = [];
    for (const b of simObs.bushes) {
      nearby.push({
        ref: b.ref,
        kind: "bush",
        dx: b.dx,
        dz: b.dz,
        dist: Math.abs(b.dx) + Math.abs(b.dz),
        berries: b.berries,
      });
    }
    for (const it of simObs.items) {
      nearby.push({
        ref: it.ref,
        kind: it.type,
        dx: it.dx,
        dz: it.dz,
        dist: Math.abs(it.dx) + Math.abs(it.dz),
      });
    }
    for (const o of simObs.others) {
      nearby.push({
        ref: o.ref,
        kind: "creature",
        dx: o.dx,
        dz: o.dz,
        dist: Math.abs(o.dx) + Math.abs(o.dz),
      });
    }
    nearby.sort(
      (a, b) =>
        a.dist - b.dist ||
        a.dz - b.dz ||
        a.dx - b.dx ||
        (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0)
    );

    const sx = spawn ? spawn.x : 0;
    const sz = spawn ? spawn.z : 0;
    return {
      tick: simObs.tick,
      visibility,
      egocentricSelf: {
        dx: simObs.self.x - sx,
        dz: simObs.self.z - sz,
        E: round6(simObs.self.E),
        C: round6(simObs.self.C),
        S: round6(simObs.self.S),
        alive: simObs.self.alive,
        load: simObs.self.load,
        capacity: simObs.self.capacity,
      },
      visibleBushes: simObs.bushes.length,
      visibleItems: simObs.items.length,
      visibleOthers: simObs.others.length,
      visibleTiles: simObs.tiles.length,
      nearby,
      tactileSense: simObs.sense ? cloneJson(simObs.sense) : null,
    };
  }

  function computeLedger(state) {
    let totalCurrentE = 0;
    for (const b of state.bodies.values()) totalCurrentE += b.E;
    let berriesOnBushes = 0;
    let berriesRegenerated = 0;
    for (const bush of state.bushes.values()) {
      berriesOnBushes += bush.berries;
      berriesRegenerated += bush.regenerated;
    }
    let berriesHeld = 0;
    let berriesGround = 0;
    let berriesConsumed = 0;
    let nonBerryTotal = 0;
    for (const it of state.items.values()) {
      if (it.type === "berry") {
        if (it.loc.kind === "body") berriesHeld += 1;
        else if (it.loc.kind === "ground") berriesGround += 1;
        else if (it.loc.kind === "consumed") berriesConsumed += 1;
      } else {
        nonBerryTotal += 1;
      }
    }
    const initItemBerries = state.ledger.initialItemsByType.get("berry")?.size || 0;
    const berrySupply = state.ledger.initialBushBerries + initItemBerries + berriesRegenerated;
    const berryAccounted = berriesOnBushes + berriesHeld + berriesGround + berriesConsumed;
    const energySupply = state.ledger.initialTotalE + state.ledger.totalIntakeE;
    const energyAccounted =
      totalCurrentE + state.ledger.totalSpentE + state.ledger.totalClippedOrLostE;
    return {
      initialTotalE: round6(state.ledger.initialTotalE),
      totalIntakeE: round6(state.ledger.totalIntakeE),
      totalCurrentE: round6(totalCurrentE),
      totalSpentE: round6(state.ledger.totalSpentE),
      totalClippedOrLostE: round6(state.ledger.totalClippedOrLostE),
      energyDelta: round6(Math.abs(energySupply - energyAccounted)),
      berriesInitial: state.ledger.initialBushBerries + initItemBerries,
      berriesRegenerated,
      berriesOnBushes,
      berriesHeld,
      berriesGround,
      berriesConsumed,
      berrySupply,
      berryAccounted,
      berryDelta: berrySupply - berryAccounted,
      nonBerryTotal,
    };
  }

  function captureFrame(sim, state, opts = {}) {
    const prevEventCount = opts.prevEventCount ?? 0;
    const actorMeta = opts.actorMeta || {};
    const spawns = opts.spawns || {};

    sim.verifyInvariants(state);

    const bodies = [];
    for (const body of [...state.bodies.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      const simObs = sim.observe(state, body.id);
      const inventory = simObs.inventory.map((it) => ({
        ref: it.ref,
        type: it.type,
      }));

      const meta = actorMeta[body.id] ? cloneJson(actorMeta[body.id]) : null;
      bodies.push({
        id: body.id,
        x: body.x,
        z: body.z,
        alive: body.alive,
        E: round6(body.E),
        C: round6(body.C),
        S: round6(body.S),
        L: round6(body.L),
        load: inventory.length,
        capacity: body.capacity,
        visibility: body.visibility,
        tactileSense: Boolean(body.tactileSense),
        grants: cloneJson(body.grants),
        inventory,
        lastResult: body.lastResult ? cloneJson(body.lastResult) : null,
        localObs: buildLocalObs(simObs, spawns[body.id] || { x: body.x, z: body.z }, body.visibility),
        logos: meta,
      });
    }

    const bushes = [...state.bushes.values()]
      .sort((a, b) => a.z - b.z || a.x - b.x)
      .map((b) => ({
        id: b.id,
        x: b.x,
        z: b.z,
        berries: b.berries,
        max: b.max,
        regenEvery: b.regenEvery,
        regenAmount: b.regenAmount,
        phase: b.phase,
        regenerated: b.regenerated,
      }));

    const groundItems = [...state.items.values()]
      .filter((it) => it.loc.kind === "ground")
      .map((it) => ({
        id: it.id,
        type: it.type,
        x: it.loc.x,
        z: it.loc.z,
      }))
      .sort((a, b) => a.z - b.z || a.x - b.x || a.type.localeCompare(b.type) || a.id.localeCompare(b.id));

    const events = state.events.slice(prevEventCount).map((e) => cloneJson(e));

    return {
      tick: state.tick,
      bodies,
      bushes,
      groundItems,
      events,
      stats: cloneJson(state.stats),
      ledger: computeLedger(state),
      fingerprint: sim.fingerprint(state),
      fingerprintLabelInv: sim.fingerprint(state, { labelInvariant: true }),
      invariantsOk: true,
    };
  }

  function verifyWitnessReplay(sim, witness) {
    if (!witness || !witness.world || !witness.world.replayConfig || !Array.isArray(witness.journal)) {
      return { verifiable: false, reason: "snapshot_only_no_kernel_journal" };
    }
    const replayed = sim.replay(witness.world.replayConfig, witness.journal);
    const actualFp = sim.fingerprint(replayed);
    const actualFpLabelInv = sim.fingerprint(replayed, { labelInvariant: true });
    const lastFrame = witness.frames[witness.frames.length - 1];
    const expectedFp = witness.summary?.finalFingerprint || lastFrame?.fingerprint || null;
    const expectedFpLabelInv =
      witness.summary?.finalFingerprintLabelInv || lastFrame?.fingerprintLabelInv || null;
    const match =
      expectedFp !== null &&
      actualFp === expectedFp &&
      (expectedFpLabelInv === null || actualFpLabelInv === expectedFpLabelInv);
    return {
      verifiable: true,
      match,
      tick: replayed.tick,
      expectedFp,
      actualFp,
      expectedFpLabelInv,
      actualFpLabelInv,
    };
  }

  const api = Object.freeze({
    SCHEMA_VERSION,
    LIVE_SNAPSHOT_SCHEMA_VERSION,
    SOURCE_KINDS,
    FORBIDDEN_KEYS: FORBIDDEN_KEYS_LIST,
    scanForbiddenKeys,
    validateWitness,
    normalizeRedactedLiveBundle,
    provenanceBadge,
    captureFrame,
    verifyWitnessReplay,
  });

  if (typeof module === "object" && module && module.exports) {
    module.exports = api;
  }
  if (root && root.Logos) {
    root.Logos.CreatureContract = api;
  } else if (root) {
    root.Logos = { CreatureContract: api };
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
