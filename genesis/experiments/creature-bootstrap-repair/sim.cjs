// Hardened isolated minimal multi-creature foraging & material contention simulator.
// Provenance (per AGENTS.md):
// - Adapted from genesis/world.js (single-occupancy grid, 4-neighbor movement, simultaneous snapshot, E/C slice+action cost, FNV fingerprint)
// - Adapted from demiurge/kernel.py & scenarios/valley.json (finite resource nodes with depletion/regeneration, Manhattan visibility/contact, inventory capacity, drop-on-death)
// - Adapted from demiurge/semantic.py & genesis/experiments/port-audit/PROJECTION.md (observer-local opaque references, deep-frozen local observation, separation of perception vs operability)
// - Adapted from genesis/experiments/port-audit/{INTAKE.md,HUNGER.md} (anchor-based RC satiety S, strict S <= 10 lethal boundary, atomic consume-and-apply)
// - Adapted from genesis/experiments/g20/basin.py & g21/materials.py (unique physical item IDs with single-parent loc conservation)
// - Compared against genesis/experiments/creature-bootstrap/sim.cjs (8b0615f) and genesis/experiments/creature-bootstrap-audit/test_audit.cjs (1ae4797).
// Original research repair; zero external dependencies, zero formal Kernel/VM/LOGOS/Sleep/Dream/frontend edits, zero model API calls.
"use strict";

const DIRS = Object.freeze({
  north: [0, -1],
  south: [0, 1],
  east: [1, 0],
  west: [-1, 0],
});

const DEFAULT_GRANTS = Object.freeze({
  move: true,
  harvest: true,
  pickup: true,
  eat: true,
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const manhattan = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const posKey = (x, z) => `${x},${z}`;

function deepFreeze(obj) {
  if (obj === null || typeof obj !== "object") return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val !== null && typeof val === "object" && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

function deepClone(obj) {
  return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
}

// Strict lethal boundary: alive iff L > 0 && S > 10.
// Never rounds a positive capacity down to 0 when S > 10.
function computeCapacity(L, S) {
  if (L <= 0 || S <= 10) return 0;
  const loss = clamp((50 - S) / 40, 0, 1);
  return L * (1 - loss);
}

function currentSatiety(body, tick, halfLife) {
  const dt = tick - body.sAnchorTick;
  if (dt <= 0) return body.sAnchor;
  return body.sAnchor * Math.pow(2, -dt / halfLife);
}

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function createRefTable() {
  return {
    toLocal: new Map(),
    toWorld: new Map(),
    seq: { item: 0, bush: 0, body: 0 },
  };
}

function getOrAssignLocalRef(table, kind, worldId) {
  const key = `${kind}:${worldId}`;
  let local = table.toLocal.get(key);
  if (!local) {
    const prefix = kind === "item" ? "it" : kind === "bush" ? "b" : "c";
    table.seq[kind] += 1;
    local = `${prefix}-${table.seq[kind]}`;
    table.toLocal.set(key, local);
    table.toWorld.set(local, { kind, worldId });
  }
  return local;
}

function resolveLocalRef(table, expectedKind, localRef) {
  if (typeof localRef !== "string") return null;
  const entry = table.toWorld.get(localRef);
  if (!entry || entry.kind !== expectedKind) return null;
  return entry.worldId;
}

function createWorld(config) {
  const map = config.map.map((row) => String(row));
  const height = map.length;
  const width = map[0].length;
  const startTick = config.startTick ?? 0;
  const visibility = config.visibility ?? 2;
  const tactileSense = config.tactileSense ?? false; // Explicit perception capability, separate from visibility
  const contact = config.contact ?? 1;
  const halfLife = config.halfLife ?? 4;
  const sliceCost = config.sliceCost ?? 1;
  const moveCost = config.moveCost ?? 1;
  const baseCapacity = config.baseCapacity ?? 4;
  const berryNutrition = Object.freeze({
    e: config.berryNutrition?.e ?? 20,
    s: config.berryNutrition?.s ?? 45,
  });
  const initialConflictOffset = config.initialConflictOffset ?? 0;

  const bushes = new Map();
  let initialBushBerries = 0;
  for (const b of config.bushes || []) {
    if (b.x < 0 || b.z < 0 || b.x >= width || b.z >= height || map[b.z][b.x] === "w") {
      throw new Error(`Invalid bush placement at (${b.x},${b.z})`);
    }
    if (bushes.has(b.id)) throw new Error(`Duplicate bush id: ${b.id}`);
    bushes.set(b.id, {
      id: b.id,
      x: b.x,
      z: b.z,
      berries: b.berries,
      max: b.max ?? b.berries,
      regenEvery: b.regenEvery ?? 0,
      regenAmount: b.regenAmount ?? 1,
      phase: b.phase ?? 0,
      initial: b.berries,
      regenerated: 0,
    });
    initialBushBerries += b.berries;
  }

  const bodies = new Map();
  const refs = new Map();
  let initialTotalE = 0;
  for (const spec of config.bodies) {
    if (bodies.has(spec.id)) throw new Error(`Duplicate body id: ${spec.id}`);
    const L = spec.L ?? 100;
    const S = spec.S ?? 80;
    const C = computeCapacity(L, S);
    const alive = L > 0 && S > 10;
    const E = alive ? Math.min(C, Math.max(0, spec.E ?? C)) : 0;
    const bodyGrants = { ...DEFAULT_GRANTS, ...(spec.grants || {}) };
    const bodyVisibility = spec.visibility ?? visibility;
    const bodyTactile = spec.tactileSense ?? tactileSense;
    bodies.set(spec.id, {
      id: spec.id,
      x: spec.x,
      z: spec.z,
      L,
      sAnchor: S,
      sAnchorTick: startTick,
      S,
      C,
      E,
      alive,
      capacity: spec.capacity ?? baseCapacity,
      visibility: bodyVisibility,
      tactileSense: bodyTactile,
      grants: bodyGrants,
      lastResult: null,
      energyLedger: {
        initial: E,
        intake: 0,
        spent: 0,
        clippedOrLost: 0,
      },
    });
    refs.set(spec.id, createRefTable());
    initialTotalE += E;
  }

  // Unique physical items ledger (canonical internal IDs never leaked to actors)
  const items = new Map();
  const initialItemsByType = new Map();
  let nextWorldItemSeq = 1;
  for (const it of config.items || []) {
    const worldId = it.id || `witem-${String(nextWorldItemSeq++).padStart(4, "0")}`;
    if (items.has(worldId)) throw new Error(`Duplicate item id: ${worldId}`);
    const loc = it.holder
      ? { kind: "body", id: it.holder }
      : { kind: "ground", x: it.x, z: it.z };
    items.set(worldId, { id: worldId, type: it.type, loc });
    if (!initialItemsByType.has(it.type)) initialItemsByType.set(it.type, new Set());
    initialItemsByType.get(it.type).add(worldId);
  }

  const state = {
    config: deepClone(config),
    tick: startTick,
    width,
    height,
    map,
    visibility,
    tactileSense,
    contact,
    halfLife,
    sliceCost,
    moveCost,
    berryNutrition,
    initialConflictOffset,
    bodies,
    bushes,
    items,
    refs,
    nextWorldItemSeq,
    conflictCounts: new Map(), // per-target contention counter (local fairness candidate)
    ledger: {
      initialBushBerries,
      initialItemsByType,
      initialTotalE,
      totalIntakeE: 0,
      totalSpentE: 0,
      totalClippedOrLostE: 0,
    },
    events: [],
    journal: [], // deterministic replay journal of per-tick intents
    stats: {
      berriesHarvested: 0,
      berriesConsumed: 0,
      berriesRegenerated: 0,
      moveConflicts: 0,
      harvestConflicts: 0,
      pickupConflicts: 0,
    },
  };

  verifyInvariants(state);
  return state;
}

function terrainAt(state, x, z) {
  if (x < 0 || z < 0 || x >= state.width || z >= state.height) return null;
  return state.map[z][x];
}

function bodyAt(state, x, z) {
  for (const b of state.bodies.values()) {
    if (b.alive && b.x === x && b.z === z) return b;
  }
  return null;
}

function bushAt(state, x, z) {
  for (const b of state.bushes.values()) {
    if (b.x === x && b.z === z) return b;
  }
  return null;
}

function groundItemsAt(state, x, z) {
  const out = [];
  for (const it of state.items.values()) {
    if (it.loc.kind === "ground" && it.loc.x === x && it.loc.z === z) out.push(it);
  }
  return out;
}

function inventoryOf(state, bodyId) {
  const out = [];
  for (const it of state.items.values()) {
    if (it.loc.kind === "body" && it.loc.id === bodyId) out.push(it);
  }
  return out;
}

function passable(state, x, z) {
  const t = terrainAt(state, x, z);
  if (!t || t === "w") return false;
  if (bushAt(state, x, z)) return false;
  return true;
}

function canStep(state, body, dx, dz) {
  const nx = body.x + dx;
  const nz = body.z + dz;
  return passable(state, nx, nz) && !bodyAt(state, nx, nz);
}

// Strict, deep-frozen local observation with observer-local opaque refs.
// Perception capabilities:
// - `body.visibility`: Manhattan radius for tiles, bushes, ground items, other bodies.
// - `body.tactileSense`: explicit 4-neighbor passability sensor (null if disabled).
function observe(state, bodyId) {
  const me = state.bodies.get(bodyId);
  if (!me) throw new Error(`Unknown body: ${bodyId}`);
  const refTable = state.refs.get(bodyId);
  const r = me.visibility;

  const tiles = [];
  for (let z = me.z - r; z <= me.z + r; z++) {
    for (let x = me.x - r; x <= me.x + r; x++) {
      const t = terrainAt(state, x, z);
      if (t && manhattan([me.x, me.z], [x, z]) <= r) {
        tiles.push({ dx: x - me.x, dz: z - me.z, terrain: t });
      }
    }
  }

  // Sort spatially (dz, dx) before assigning local refs so assignment order is ID-label-invariant!
  const visibleBushes = [];
  const bushesInView = [...state.bushes.values()]
    .filter((b) => manhattan([me.x, me.z], [b.x, b.z]) <= r)
    .sort((a, b) => a.z - b.z || a.x - b.x);
  for (const b of bushesInView) {
    visibleBushes.push({
      ref: getOrAssignLocalRef(refTable, "bush", b.id),
      dx: b.x - me.x,
      dz: b.z - me.z,
      berries: b.berries,
    });
  }

  const visibleItems = [];
  const itemsInView = [...state.items.values()]
    .filter((it) => it.loc.kind === "ground" && manhattan([me.x, me.z], [it.loc.x, it.loc.z]) <= r)
    .sort((a, b) => a.loc.z - b.loc.z || a.loc.x - b.loc.x || a.type.localeCompare(b.type));
  for (const it of itemsInView) {
    visibleItems.push({
      ref: getOrAssignLocalRef(refTable, "item", it.id),
      type: it.type,
      dx: it.loc.x - me.x,
      dz: it.loc.z - me.z,
    });
  }

  const visibleBodies = [];
  const othersInView = [...state.bodies.values()]
    .filter((o) => o.id !== me.id && o.alive && manhattan([me.x, me.z], [o.x, o.z]) <= r)
    .sort((a, b) => a.z - b.z || a.x - b.x);
  for (const o of othersInView) {
    visibleBodies.push({
      ref: getOrAssignLocalRef(refTable, "body", o.id),
      dx: o.x - me.x,
      dz: o.z - me.z,
    });
  }

  const inv = inventoryOf(state, me.id).map((it) => ({
    ref: getOrAssignLocalRef(refTable, "item", it.id),
    type: it.type,
  }));

  const sense = me.tactileSense
    ? {
        north: canStep(state, me, 0, -1),
        south: canStep(state, me, 0, 1),
        east: canStep(state, me, 1, 0),
        west: canStep(state, me, -1, 0),
      }
    : null;

  return deepFreeze({
    tick: state.tick,
    self: {
      x: me.x,
      z: me.z,
      E: me.E,
      C: me.C,
      S: me.S,
      alive: me.alive,
      load: inv.length,
      capacity: me.capacity,
      lastResult: deepClone(me.lastResult),
    },
    sense,
    inventory: inv,
    tiles,
    bushes: visibleBushes,
    items: visibleItems,
    others: visibleBodies,
  });
}

function recordEvent(state, kind, actor, detail = {}) {
  state.events.push({ tick: state.tick, kind, actor, ...detail });
}

function spendEnergy(state, body, amount) {
  body.E -= amount;
  body.energyLedger.spent += amount;
  state.ledger.totalSpentE += amount;
}

// Local contender-only spatial rotation (isolated research candidate; NOT a frozen formal law).
// Orders contenders strictly by start-of-tick (z, x) coordinates — completely independent of ID labels,
// dead bodies, and non-contending actors. Increments conflictCounts[targetKey] only when k >= 2.
function orderContenders(state, targetKey, contenders) {
  const sorted = [...contenders].sort((a, b) => a.startZ - b.startZ || a.startX - b.startX);
  if (sorted.length <= 1) return sorted;
  const count = state.conflictCounts.get(targetKey) ?? state.initialConflictOffset;
  state.conflictCounts.set(targetKey, count + 1);
  const offset = ((count % sorted.length) + sorted.length) % sorted.length;
  return sorted.slice(offset).concat(sorted.slice(0, offset));
}

// Explicit deterministic tick phases:
// Phase 1 (Snapshot): All alive bodies observe the exact same start-of-tick state S_T.
// Phase 2 (Collect): Policies submit intents based strictly on deep-frozen obs.
// Phase 3 (Settle): Resolve all intents against S_T (no environment regen sneaks in!).
//   - Operability is checked against body.grants & live physical contact/state, NOT visibility.
//   - Contending intents on the same target (tile/bush/item) use local contender-only spatial rotation.
// Phase 4 (End-of-tick Environment & Life):
//   - Advance tick T -> T+1.
//   - Bush regeneration for T+1.
//   - Anchor-based RC satiety decay, capacity recomputation, E clipping, strict S <= 10 death & drop.
// Phase 5 (Invariant Verification): Assert full conservation, placement, energy, and occupancy invariants.
function stepTick(state, policies) {
  const aliveBodies = [...state.bodies.values()]
    .filter((b) => b.alive)
    .sort((a, b) => a.z - b.z || a.x - b.x);

  // Phase 1 & 2: Snapshot & collect intents
  const intents = new Map();
  const journalEntry = { tick: state.tick, intents: {} };
  for (const body of aliveBodies) {
    const obs = observe(state, body.id);
    const policy = policies[body.id];
    const rawIntent = policy ? policy(obs) : { op: "wait" };
    const intent = rawIntent && typeof rawIntent === "object" ? deepClone(rawIntent) : { op: "wait" };
    intents.set(body.id, intent);
    journalEntry.intents[body.id] = intent;
  }
  state.journal.push(journalEntry);

  // Phase 3: Settle against S_T
  const startOccupied = new Set(aliveBodies.map((b) => posKey(b.x, b.z)));
  const startPos = new Map(aliveBodies.map((b) => [b.id, { x: b.x, z: b.z }]));
  const eatenThisTick = new Map();

  // Pre-validate & charge slice cost for active ops, then group by contested target
  const moveGroups = new Map(); // targetPosKey -> [entry]
  const harvestGroups = new Map(); // bush.id -> [entry]
  const pickupGroups = new Map(); // item.id -> [entry]
  const eatList = [];

  for (const body of aliveBodies) {
    const id = body.id;
    const intent = intents.get(id);
    const refTable = state.refs.get(id);
    const { x: startX, z: startZ } = startPos.get(id);

    if (intent.op === "wait") {
      body.lastResult = { ok: true, op: "wait" };
      recordEvent(state, "wait", id);
      continue;
    }

    if (!["move", "harvest", "pickup", "eat"].includes(intent.op)) {
      if (body.E < state.sliceCost) {
        body.lastResult = { ok: false, op: intent.op, reason: "no_energy" };
        recordEvent(state, "refused", id, { op: intent.op, reason: "no_energy" });
      } else {
        spendEnergy(state, body, state.sliceCost);
        body.lastResult = { ok: false, op: intent.op, reason: "invalid_op" };
        recordEvent(state, "refused", id, { op: intent.op, reason: "invalid_op" });
      }
      continue;
    }

    // Operation authorization check (independent of visibility!)
    if (!body.grants[intent.op]) {
      body.lastResult = { ok: false, op: intent.op, reason: "unauthorized" };
      recordEvent(state, "refused", id, { op: intent.op, reason: "unauthorized" });
      continue;
    }

    // Slice cost check
    if (body.E < state.sliceCost) {
      body.lastResult = { ok: false, op: intent.op, reason: "no_energy" };
      recordEvent(state, "refused", id, { op: intent.op, reason: "no_energy" });
      continue;
    }
    spendEnergy(state, body, state.sliceCost);

    if (intent.op === "move") {
      const d = DIRS[intent.dir];
      if (!d) {
        body.lastResult = { ok: false, op: "move", reason: "invalid_dir" };
        recordEvent(state, "refused", id, { op: "move", reason: "invalid_dir" });
        continue;
      }
      const nx = startX + d[0];
      const nz = startZ + d[1];
      const tKey = posKey(nx, nz);
      if (!passable(state, nx, nz) || startOccupied.has(tKey)) {
        state.stats.moveConflicts += 1;
        body.lastResult = { ok: false, op: "move", dir: intent.dir, reason: "blocked" };
        recordEvent(state, "blocked", id, { dir: intent.dir, to: [nx, nz], reason: "blocked" });
        continue;
      }
      if (body.E < state.moveCost) {
        body.lastResult = { ok: false, op: "move", dir: intent.dir, reason: "no_energy" };
        recordEvent(state, "blocked", id, { dir: intent.dir, to: [nx, nz], reason: "no_energy" });
        continue;
      }
      if (!moveGroups.has(tKey)) moveGroups.set(tKey, []);
      moveGroups.get(tKey).push({ body, intent, nx, nz, startX, startZ });
    } else if (intent.op === "harvest") {
      // Operable via EITHER observer-local bush ref OR blind adjacent direction `dir` (no visibility required!)
      let bush = null;
      if (typeof intent.dir === "string") {
        const d = DIRS[intent.dir];
        if (d) bush = bushAt(state, startX + d[0], startZ + d[1]);
      } else if (typeof intent.bushRef === "string") {
        const worldBushId = resolveLocalRef(refTable, "bush", intent.bushRef);
        if (worldBushId) bush = state.bushes.get(worldBushId) || null;
      }
      if (!bush) {
        body.lastResult = { ok: false, op: "harvest", reason: "no_target" };
        recordEvent(state, "refused", id, { op: "harvest", reason: "no_target" });
        continue;
      }
      if (manhattan([startX, startZ], [bush.x, bush.z]) > state.contact) {
        body.lastResult = { ok: false, op: "harvest", reason: "inaccessible" };
        recordEvent(state, "refused", id, { op: "harvest", reason: "inaccessible" });
        continue;
      }
      if (!harvestGroups.has(bush.id)) harvestGroups.set(bush.id, []);
      harvestGroups.get(bush.id).push({ body, intent, bush, startX, startZ });
    } else if (intent.op === "pickup") {
      // Operable via EITHER observer-local item ref OR blind adjacent/current direction `dir` (unambiguous single item)
      let item = null;
      let ambiguous = false;
      if (typeof intent.dir === "string") {
        const d = intent.dir === "here" ? [0, 0] : DIRS[intent.dir];
        if (d) {
          const candidates = groundItemsAt(state, startX + d[0], startZ + d[1]);
          if (candidates.length === 1) item = candidates[0];
          else if (candidates.length > 1) ambiguous = true;
        }
      } else if (typeof intent.itemRef === "string") {
        const worldItemId = resolveLocalRef(refTable, "item", intent.itemRef);
        if (worldItemId) item = state.items.get(worldItemId) || null;
      }
      if (ambiguous) {
        body.lastResult = { ok: false, op: "pickup", reason: "ambiguous" };
        recordEvent(state, "refused", id, { op: "pickup", reason: "ambiguous" });
        continue;
      }
      if (!item) {
        body.lastResult = { ok: false, op: "pickup", reason: "no_target" };
        recordEvent(state, "refused", id, { op: "pickup", reason: "no_target" });
        continue;
      }
      if (item.loc.kind !== "ground") {
        body.lastResult = { ok: false, op: "pickup", reason: "unavailable" };
        recordEvent(state, "refused", id, { op: "pickup", reason: "unavailable" });
        continue;
      }
      if (manhattan([startX, startZ], [item.loc.x, item.loc.z]) > state.contact) {
        body.lastResult = { ok: false, op: "pickup", reason: "inaccessible" };
        recordEvent(state, "refused", id, { op: "pickup", reason: "inaccessible" });
        continue;
      }
      if (!pickupGroups.has(item.id)) pickupGroups.set(item.id, []);
      pickupGroups.get(item.id).push({ body, intent, item, startX, startZ });
    } else if (intent.op === "eat") {
      eatList.push({ body, intent });
    }
  }

  // 3a. Settle move contention groups
  for (const [tKey, contenders] of moveGroups.entries()) {
    const ordered = orderContenders(state, `tile:${tKey}`, contenders);
    let claimed = false;
    for (const entry of ordered) {
      const { body, intent, nx, nz } = entry;
      if (claimed) {
        state.stats.moveConflicts += 1;
        body.lastResult = { ok: false, op: "move", dir: intent.dir, reason: "blocked" };
        recordEvent(state, "blocked", body.id, { dir: intent.dir, to: [nx, nz], reason: "blocked" });
      } else {
        claimed = true;
        spendEnergy(state, body, state.moveCost);
        const from = [body.x, body.z];
        body.x = nx;
        body.z = nz;
        body.lastResult = { ok: true, op: "move", from, to: [nx, nz] };
        recordEvent(state, "moved", body.id, { from, to: [nx, nz] });
      }
    }
  }

  // 3b. Settle harvest contention groups
  for (const [bushId, contenders] of harvestGroups.entries()) {
    const ordered = orderContenders(state, `bush:${bushId}`, contenders);
    for (const entry of ordered) {
      const { body, bush } = entry;
      if (bush.berries <= 0) {
        state.stats.harvestConflicts += 1;
        body.lastResult = { ok: false, op: "harvest", reason: "depleted" };
        recordEvent(state, "refused", body.id, { op: "harvest", bush: bush.id, reason: "depleted" });
        continue;
      }
      if (inventoryOf(state, body.id).length >= body.capacity) {
        body.lastResult = { ok: false, op: "harvest", reason: "capacity" };
        recordEvent(state, "refused", body.id, { op: "harvest", bush: bush.id, reason: "capacity" });
        continue;
      }
      bush.berries -= 1;
      const worldItemId = `wberry-${String(state.nextWorldItemSeq++).padStart(4, "0")}`;
      state.items.set(worldItemId, { id: worldItemId, type: "berry", loc: { kind: "body", id: body.id } });
      const localItemRef = getOrAssignLocalRef(state.refs.get(body.id), "item", worldItemId);
      state.stats.berriesHarvested += 1;
      body.lastResult = { ok: true, op: "harvest", itemRef: localItemRef };
      recordEvent(state, "harvested", body.id, { bush: bush.id, item: worldItemId, remaining: bush.berries });
    }
  }

  // 3c. Settle pickup contention groups
  for (const [worldItemId, contenders] of pickupGroups.entries()) {
    const ordered = orderContenders(state, `item:${worldItemId}`, contenders);
    for (const entry of ordered) {
      const { body, item } = entry;
      if (item.loc.kind !== "ground") {
        state.stats.pickupConflicts += 1;
        body.lastResult = { ok: false, op: "pickup", reason: "unavailable" };
        recordEvent(state, "refused", body.id, { op: "pickup", item: item.id, reason: "unavailable" });
        continue;
      }
      if (inventoryOf(state, body.id).length >= body.capacity) {
        body.lastResult = { ok: false, op: "pickup", reason: "capacity" };
        recordEvent(state, "refused", body.id, { op: "pickup", item: item.id, reason: "capacity" });
        continue;
      }
      item.loc = { kind: "body", id: body.id };
      const localItemRef = getOrAssignLocalRef(state.refs.get(body.id), "item", item.id);
      body.lastResult = { ok: true, op: "pickup", itemRef: localItemRef, type: item.type };
      recordEvent(state, "picked_up", body.id, { item: item.id, type: item.type });
    }
  }

  // 3d. Settle eat actions (independent per body; atomic consume-and-record)
  for (const { body, intent } of eatList) {
    const refTable = state.refs.get(body.id);
    let item = null;
    if (typeof intent.itemRef === "string") {
      const worldItemId = resolveLocalRef(refTable, "item", intent.itemRef);
      if (worldItemId) item = state.items.get(worldItemId) || null;
    } else if (intent.anyHeldBerry === true) {
      item = inventoryOf(state, body.id).find((it) => it.type === "berry") || null;
    }
    if (!item || item.type !== "berry" || item.loc.kind !== "body" || item.loc.id !== body.id) {
      body.lastResult = { ok: false, op: "eat", reason: "unavailable" };
      recordEvent(state, "refused", body.id, { op: "eat", reason: "unavailable" });
      continue;
    }
    item.loc = { kind: "consumed", by: body.id, tick: state.tick };
    state.stats.berriesConsumed += 1;
    eatenThisTick.set(body.id, state.berryNutrition);
    body.lastResult = { ok: true, op: "eat" };
    recordEvent(state, "ate", body.id, { item: item.id });
  }

  // Phase 4: Advance clock -> end-of-tick environment regen -> anchor RC satiety & death check
  state.tick += 1;

  for (const bush of state.bushes.values()) {
    if (bush.regenEvery > 0 && (state.tick + bush.phase) % bush.regenEvery === 0) {
      const add = Math.min(bush.regenAmount, bush.max - bush.berries);
      if (add > 0) {
        bush.berries += add;
        bush.regenerated += add;
        state.stats.berriesRegenerated += add;
        recordEvent(state, "regenerated", bush.id, { amount: add, berries: bush.berries });
      }
    }
  }

  for (const body of aliveBodies) {
    const sDecayed = currentSatiety(body, state.tick, state.halfLife);
    const intake = eatenThisTick.get(body.id) || { e: 0, s: 0 };
    if (intake.s > 0) {
      body.sAnchor = Math.min(100, sDecayed + intake.s);
      body.sAnchorTick = state.tick;
      body.S = body.sAnchor;
    } else {
      body.S = sDecayed;
    }

    body.C = computeCapacity(body.L, body.S);
    if (intake.e > 0) {
      body.energyLedger.intake += intake.e;
      state.ledger.totalIntakeE += intake.e;
    }
    const rawE = body.E + intake.e;

    if (body.L <= 0 || body.S <= 10) {
      body.alive = false;
      body.C = 0;
      body.energyLedger.clippedOrLost += rawE;
      state.ledger.totalClippedOrLostE += rawE;
      body.E = 0;
      const dropped = [];
      for (const it of inventoryOf(state, body.id)) {
        it.loc = { kind: "ground", x: body.x, z: body.z };
        dropped.push(it.id);
      }
      recordEvent(state, "starved", body.id, { at: [body.x, body.z], dropped });
    } else {
      const clipped = Math.max(0, rawE - body.C);
      if (clipped > 0) {
        body.energyLedger.clippedOrLost += clipped;
        state.ledger.totalClippedOrLostE += clipped;
      }
      body.E = Math.min(body.C, Math.max(0, rawE));
    }
  }

  // Phase 5: Verify all invariants
  verifyInvariants(state);
  return state;
}

function verifyInvariants(state) {
  // 1. Occupancy, bounds, and life-boundary invariants
  const occupied = new Set();
  let sumCurrentE = 0;
  for (const b of state.bodies.values()) {
    // Per-body energy conservation
    const bodyDelta = Math.abs(
      b.energyLedger.initial +
        b.energyLedger.intake -
        (b.E + b.energyLedger.spent + b.energyLedger.clippedOrLost)
    );
    if (bodyDelta > 1e-9) {
      throw new Error(`Body ${b.id} energy conservation violated: delta=${bodyDelta}`);
    }
    sumCurrentE += b.E;

    if (!b.alive) {
      if (b.E !== 0 || b.C !== 0) throw new Error(`Dead body ${b.id} has non-zero E/C`);
      continue;
    }
    if (b.S <= 10 || b.L <= 0) throw new Error(`Alive body ${b.id} violates lethal boundary S=${b.S}`);
    if (b.C <= 0) throw new Error(`Alive body ${b.id} has non-positive C=${b.C} at S=${b.S}`);
    const k = posKey(b.x, b.z);
    if (occupied.has(k)) throw new Error(`Tile collision at ${k}`);
    occupied.add(k);
    if (!passable(state, b.x, b.z)) throw new Error(`Body ${b.id} on impassable tile ${k}`);
    if (b.E < -1e-9 || b.E > b.C + 1e-9) throw new Error(`Body ${b.id} energy out of bounds: ${b.E}/${b.C}`);
  }

  // World energy conservation
  const worldEDelta = Math.abs(
    state.ledger.initialTotalE +
      state.ledger.totalIntakeE -
      (sumCurrentE + state.ledger.totalSpentE + state.ledger.totalClippedOrLostE)
  );
  if (worldEDelta > 1e-9) {
    throw new Error(`World energy conservation violated: delta=${worldEDelta}`);
  }

  // 2. Single-parent loc, valid ground placement, and capacity invariants for ALL items
  const load = new Map();
  const currentNonBerryByType = new Map();
  let currentBerryItems = 0;
  for (const it of state.items.values()) {
    if (it.loc.kind === "body") {
      const holder = state.bodies.get(it.loc.id);
      if (!holder || !holder.alive) throw new Error(`Item ${it.id} held by dead/missing ${it.loc.id}`);
      load.set(holder.id, (load.get(holder.id) || 0) + 1);
    } else if (it.loc.kind === "ground") {
      if (!passable(state, it.loc.x, it.loc.z)) {
        throw new Error(`Ground item ${it.id} on impassable/bush tile (${it.loc.x},${it.loc.z})`);
      }
    } else if (it.loc.kind === "consumed") {
      if (it.type !== "berry") throw new Error(`Non-edible item ${it.id} marked consumed`);
    } else {
      throw new Error(`Invalid loc for ${it.id}`);
    }

    if (it.type === "berry") {
      currentBerryItems += 1;
    } else {
      if (!currentNonBerryByType.has(it.type)) currentNonBerryByType.set(it.type, new Set());
      currentNonBerryByType.get(it.type).add(it.id);
    }
  }
  for (const [id, count] of load.entries()) {
    const body = state.bodies.get(id);
    if (count > body.capacity) throw new Error(`Body ${id} exceeds capacity ${count}/${body.capacity}`);
  }

  // 3. Full berry conservation (bush initial + initial berry items + regenerated === current bush + berry items)
  let onBushes = 0;
  let totalRegen = 0;
  for (const bush of state.bushes.values()) {
    if (bush.berries < 0 || bush.berries > bush.max) {
      throw new Error(`Bush ${bush.id} berries out of bounds: ${bush.berries}/${bush.max}`);
    }
    onBushes += bush.berries;
    totalRegen += bush.regenerated;
  }
  const initialItemBerries = state.ledger.initialItemsByType.get("berry")?.size || 0;
  const totalBerrySupply = state.ledger.initialBushBerries + initialItemBerries + totalRegen;
  if (totalBerrySupply !== onBushes + currentBerryItems) {
    throw new Error(
      `Berry conservation violated: supply=${totalBerrySupply}, onBushes=${onBushes}, items=${currentBerryItems}`
    );
  }

  // 4. Full non-berry unique item conservation (exact ID set equality per type)
  for (const [type, initSet] of state.ledger.initialItemsByType.entries()) {
    if (type === "berry") continue;
    const curSet = currentNonBerryByType.get(type) || new Set();
    if (curSet.size !== initSet.size || [...initSet].some((id) => !curSet.has(id))) {
      throw new Error(`Non-berry conservation violated for type=${type}`);
    }
  }
  for (const type of currentNonBerryByType.keys()) {
    if (!state.ledger.initialItemsByType.has(type)) {
      throw new Error(`Conjured unexpected item type=${type}`);
    }
  }

  return true;
}

// Physical state fingerprint (ID-label-invariant when called with labelInvariant=true)
function fingerprint(state, { labelInvariant = false } = {}) {
  const bodies = [...state.bodies.values()]
    .sort((a, b) => a.z - b.z || a.x - b.x || (labelInvariant ? 0 : a.id.localeCompare(b.id)))
    .map((b) => ({
      ...(labelInvariant ? {} : { id: b.id }),
      x: b.x,
      z: b.z,
      alive: b.alive,
      E: Math.round(b.E * 1e6) / 1e6,
      C: Math.round(b.C * 1e6) / 1e6,
      S: Math.round(b.S * 1e6) / 1e6,
      load: inventoryOf(state, b.id).length,
    }));
  const bushes = [...state.bushes.values()]
    .sort((a, b) => a.z - b.z || a.x - b.x)
    .map((b) => ({ x: b.x, z: b.z, berries: b.berries, regenerated: b.regenerated }));
  const groundItems = [...state.items.values()]
    .filter((it) => it.loc.kind === "ground")
    .map((it) => ({ type: it.type, x: it.loc.x, z: it.loc.z }))
    .sort((a, b) => a.z - b.z || a.x - b.x || a.type.localeCompare(b.type));
  return fnv1a32(
    JSON.stringify({
      tick: state.tick,
      bodies,
      bushes,
      groundItems,
      stats: state.stats,
    })
  );
}

// Replay a recorded journal from config and verify exact final fingerprint match.
function replay(config, journal) {
  const w = createWorld(config);
  for (const entry of journal) {
    if (w.tick !== entry.tick) throw new Error(`Replay tick mismatch: ${w.tick} !== ${entry.tick}`);
    const policies = {};
    for (const [id, intent] of Object.entries(entry.intents)) {
      policies[id] = () => intent;
    }
    stepTick(w, policies);
  }
  return w;
}

module.exports = {
  DIRS,
  createWorld,
  observe,
  stepTick,
  verifyInvariants,
  computeCapacity,
  currentSatiety,
  inventoryOf,
  manhattan,
  fingerprint,
  replay,
};
