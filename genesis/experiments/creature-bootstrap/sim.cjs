// Isolated minimal multi-creature foraging & material contention simulator.
// Provenance:
// - Adapted from genesis/world.js (single-occupancy grid, 4-neighbor movement, simultaneous snapshot, rotating tie-break, E/C slice+action cost)
// - Adapted from demiurge/kernel.py & scenarios/valley.json (finite resource nodes with depletion/regeneration, Manhattan visibility/contact, inventory load/capacity, drop-on-death)
// - Adapted from genesis/experiments/port-audit/INTAKE.md (RC satiety decay S, hunger capacity reduction C, atomic consume-and-apply, death at C=0)
// - Adapted from genesis/experiments/g20/basin.py & g21/materials.py (unique physical item IDs with single-parent loc conservation)
// - Adapted from genesis/experiments/port-audit/PROJECTION.md (strict local observation without global state leak)
// Original research bootstrap integration; zero external dependencies, zero formal Kernel/VM/LOGOS edits, zero model API calls.
"use strict";

const DIRS = Object.freeze({
  north: [0, -1],
  south: [0, 1],
  east: [1, 0],
  west: [-1, 0],
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const manhattan = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const posKey = (x, z) => `${x},${z}`;

function createWorld(config) {
  const map = config.map;
  const height = map.length;
  const width = map[0].length;
  const visibility = config.visibility ?? 2;
  const contact = config.contact ?? 1;
  const halfLife = config.halfLife ?? 4;
  const sliceCost = config.sliceCost ?? 1;
  const moveCost = config.moveCost ?? 1;
  const baseCapacity = config.baseCapacity ?? 4;
  const berryNutrition = config.berryNutrition ?? { e: 20, s: 45 };

  const bodies = new Map();
  for (const spec of config.bodies) {
    const L = spec.L ?? 100;
    const S = spec.S ?? 80;
    const C = computeCapacity(L, S);
    const E = Math.min(C, spec.E ?? C);
    bodies.set(spec.id, {
      id: spec.id,
      x: spec.x,
      z: spec.z,
      L,
      S,
      C,
      E,
      alive: C > 0,
      capacity: spec.capacity ?? baseCapacity,
      lastResult: null,
    });
  }

  const bushes = new Map();
  for (const b of config.bushes || []) {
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
  }

  // Unique physical items ledger: each item has exactly one loc:
  // { kind: "ground", x, z } | { kind: "body", id } | { kind: "consumed", by, tick }
  const items = new Map();
  let nextItemSeq = 1;
  for (const it of config.items || []) {
    const id = it.id || `${it.type}-${String(nextItemSeq++).padStart(3, "0")}`;
    items.set(id, {
      id,
      type: it.type,
      loc: it.holder
        ? { kind: "body", id: it.holder }
        : { kind: "ground", x: it.x, z: it.z },
    });
  }

  const state = {
    tick: config.startTick ?? 0,
    width,
    height,
    map,
    visibility,
    contact,
    halfLife,
    sliceCost,
    moveCost,
    berryNutrition,
    bodies,
    bushes,
    items,
    nextItemSeq,
    events: [],
    stats: {
      totalSpentE: 0,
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

function computeCapacity(L, S) {
  if (S <= 10) return 0;
  const loss = clamp((50 - S) / 40, 0, 1);
  return Math.max(0, Math.round(L * (1 - loss) * 1000) / 1000);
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

// Strict local observation (no global entity list, no hidden items/bushes beyond visibility radius)
function observe(state, bodyId) {
  const me = state.bodies.get(bodyId);
  if (!me) throw new Error(`Unknown body: ${bodyId}`);
  const r = state.visibility;
  const tiles = [];
  for (let z = me.z - r; z <= me.z + r; z++) {
    for (let x = me.x - r; x <= me.x + r; x++) {
      const t = terrainAt(state, x, z);
      if (t && manhattan([me.x, me.z], [x, z]) <= r) {
        tiles.push({ dx: x - me.x, dz: z - me.z, terrain: t });
      }
    }
  }
  const visibleBushes = [];
  for (const b of state.bushes.values()) {
    if (manhattan([me.x, me.z], [b.x, b.z]) <= r) {
      visibleBushes.push({
        id: b.id,
        dx: b.x - me.x,
        dz: b.z - me.z,
        berries: b.berries,
      });
    }
  }
  const visibleItems = [];
  for (const it of state.items.values()) {
    if (it.loc.kind === "ground" && manhattan([me.x, me.z], [it.loc.x, it.loc.z]) <= r) {
      visibleItems.push({
        id: it.id,
        type: it.type,
        dx: it.loc.x - me.x,
        dz: it.loc.z - me.z,
      });
    }
  }
  const visibleBodies = [];
  for (const other of state.bodies.values()) {
    if (other.id !== me.id && other.alive && manhattan([me.x, me.z], [other.x, other.z]) <= r) {
      visibleBodies.push({
        id: other.id,
        dx: other.x - me.x,
        dz: other.z - me.z,
      });
    }
  }
  const inv = inventoryOf(state, me.id).map((it) => ({ id: it.id, type: it.type }));

  return Object.freeze({
    tick: state.tick,
    self: Object.freeze({
      id: me.id,
      x: me.x,
      z: me.z,
      E: me.E,
      C: me.C,
      S: Math.round(me.S * 1000) / 1000,
      alive: me.alive,
      load: inv.length,
      capacity: me.capacity,
      lastResult: me.lastResult,
    }),
    sense: Object.freeze({
      north: canStep(state, me, 0, -1),
      south: canStep(state, me, 0, 1),
      east: canStep(state, me, 1, 0),
      west: canStep(state, me, -1, 0),
    }),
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

// Simultaneous snapshot -> collect intents -> rotating settlement -> RC satiety decay & death check
function stepTick(state, policies) {
  const actorIds = Array.from(state.bodies.keys()).sort();

  // 1. Snapshot phase: all alive bodies observe the exact same start-of-tick state
  const observations = {};
  const intents = {};
  for (const id of actorIds) {
    const body = state.bodies.get(id);
    if (!body.alive) continue;
    const obs = observe(state, id);
    observations[id] = obs;
    const policy = policies[id];
    intents[id] = policy ? policy(obs) : { op: "wait" };
  }

  // Advance clock & regenerate bushes deterministically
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

  // 2. Rotating settlement order (Genesis world.js / Valley kernel.py)
  const offset = actorIds.length ? (state.tick - 1) % actorIds.length : 0;
  const order = actorIds.slice(offset).concat(actorIds.slice(0, offset));

  // Track start-of-tick occupancy to forbid swap-through (Genesis world.js invariant)
  const startOccupied = new Set();
  for (const b of state.bodies.values()) {
    if (b.alive) startOccupied.add(posKey(b.x, b.z));
  }

  // Track per-body intake this tick
  const eatenThisTick = new Map();

  for (const id of order) {
    const body = state.bodies.get(id);
    if (!body.alive) continue;
    const intent = intents[id] || { op: "wait" };
    const obs = observations[id];

    if (intent.op === "wait") {
      body.lastResult = { ok: true, op: "wait" };
      recordEvent(state, "wait", id);
      continue;
    }

    // Active ops require at least sliceCost E
    if (body.E < state.sliceCost) {
      body.lastResult = { ok: false, op: intent.op, reason: "no_energy" };
      recordEvent(state, "refused", id, { op: intent.op, reason: "no_energy" });
      continue;
    }
    body.E -= state.sliceCost;
    state.stats.totalSpentE += state.sliceCost;

    if (intent.op === "move") {
      const d = DIRS[intent.dir];
      if (!d) {
        body.lastResult = { ok: false, op: "move", reason: "invalid_dir" };
        recordEvent(state, "refused", id, { op: "move", reason: "invalid_dir" });
        continue;
      }
      const nx = body.x + d[0];
      const nz = body.z + d[1];
      const targetKey = posKey(nx, nz);
      const blocked =
        !passable(state, nx, nz) ||
        startOccupied.has(targetKey) ||
        !!bodyAt(state, nx, nz) ||
        body.E < state.moveCost;
      if (blocked) {
        const reason = body.E < state.moveCost ? "no_energy" : "blocked";
        if (reason === "blocked") state.stats.moveConflicts += 1;
        body.lastResult = { ok: false, op: "move", dir: intent.dir, reason };
        recordEvent(state, "blocked", id, { dir: intent.dir, to: [nx, nz], reason });
      } else {
        body.E -= state.moveCost;
        state.stats.totalSpentE += state.moveCost;
        const from = [body.x, body.z];
        body.x = nx;
        body.z = nz;
        body.lastResult = { ok: true, op: "move", from, to: [nx, nz] };
        recordEvent(state, "moved", id, { from, to: [nx, nz] });
      }
    } else if (intent.op === "harvest") {
      const bush = state.bushes.get(intent.bush);
      const seenBush = obs.bushes.some((b) => b.id === intent.bush);
      if (!bush || !seenBush || manhattan([body.x, body.z], [bush.x, bush.z]) > state.contact) {
        body.lastResult = { ok: false, op: "harvest", bush: intent.bush, reason: "inaccessible" };
        recordEvent(state, "refused", id, { op: "harvest", bush: intent.bush, reason: "inaccessible" });
        continue;
      }
      if (bush.berries <= 0) {
        state.stats.harvestConflicts += 1;
        body.lastResult = { ok: false, op: "harvest", bush: bush.id, reason: "depleted" };
        recordEvent(state, "refused", id, { op: "harvest", bush: bush.id, reason: "depleted" });
        continue;
      }
      if (inventoryOf(state, id).length >= body.capacity) {
        body.lastResult = { ok: false, op: "harvest", bush: bush.id, reason: "capacity" };
        recordEvent(state, "refused", id, { op: "harvest", bush: bush.id, reason: "capacity" });
        continue;
      }
      bush.berries -= 1;
      const itemId = `berry-${String(state.nextItemSeq++).padStart(3, "0")}`;
      state.items.set(itemId, { id: itemId, type: "berry", loc: { kind: "body", id } });
      state.stats.berriesHarvested += 1;
      body.lastResult = { ok: true, op: "harvest", bush: bush.id, item: itemId };
      recordEvent(state, "harvested", id, { bush: bush.id, item: itemId, remaining: bush.berries });
    } else if (intent.op === "pickup") {
      const it = state.items.get(intent.item);
      const seenItem = obs.items.some((x) => x.id === intent.item);
      if (!it || !seenItem) {
        body.lastResult = { ok: false, op: "pickup", item: intent.item, reason: "inaccessible" };
        recordEvent(state, "refused", id, { op: "pickup", item: intent.item, reason: "inaccessible" });
        continue;
      }
      if (it.loc.kind !== "ground") {
        state.stats.pickupConflicts += 1;
        body.lastResult = { ok: false, op: "pickup", item: it.id, reason: "unavailable" };
        recordEvent(state, "refused", id, { op: "pickup", item: it.id, reason: "unavailable" });
        continue;
      }
      if (manhattan([body.x, body.z], [it.loc.x, it.loc.z]) > state.contact) {
        body.lastResult = { ok: false, op: "pickup", item: it.id, reason: "inaccessible" };
        recordEvent(state, "refused", id, { op: "pickup", item: it.id, reason: "inaccessible" });
        continue;
      }
      if (inventoryOf(state, id).length >= body.capacity) {
        body.lastResult = { ok: false, op: "pickup", item: it.id, reason: "capacity" };
        recordEvent(state, "refused", id, { op: "pickup", item: it.id, reason: "capacity" });
        continue;
      }
      it.loc = { kind: "body", id };
      body.lastResult = { ok: true, op: "pickup", item: it.id, type: it.type };
      recordEvent(state, "picked_up", id, { item: it.id, type: it.type });
    } else if (intent.op === "eat") {
      const it = state.items.get(intent.item);
      if (!it || it.type !== "berry" || it.loc.kind !== "body" || it.loc.id !== id) {
        body.lastResult = { ok: false, op: "eat", item: intent.item, reason: "unavailable" };
        recordEvent(state, "refused", id, { op: "eat", item: intent.item, reason: "unavailable" });
        continue;
      }
      // Atomic consume-and-record (INTAKE.md)
      it.loc = { kind: "consumed", by: id, tick: state.tick };
      state.stats.berriesConsumed += 1;
      eatenThisTick.set(id, state.berryNutrition);
      body.lastResult = { ok: true, op: "eat", item: it.id };
      recordEvent(state, "ate", id, { item: it.id });
    } else {
      body.lastResult = { ok: false, op: intent.op, reason: "invalid_op" };
      recordEvent(state, "refused", id, { op: intent.op, reason: "invalid_op" });
    }
  }

  // 3. End-of-tick RC satiety decay, capacity recomputation, clipping, and death check (INTAKE.md)
  const decay = Math.pow(2, -1 / state.halfLife);
  for (const id of actorIds) {
    const body = state.bodies.get(id);
    if (!body.alive) continue;
    const intake = eatenThisTick.get(id) || { e: 0, s: 0 };
    body.S = Math.min(100, body.S * decay + intake.s);
    body.C = computeCapacity(body.L, body.S);
    body.E = Math.min(body.C, Math.max(0, body.E + intake.e));
    if (body.C <= 0) {
      body.alive = false;
      body.E = 0;
      // Drop held items onto current tile (Valley kernel.py invariant)
      const dropped = [];
      for (const it of inventoryOf(state, id)) {
        it.loc = { kind: "ground", x: body.x, z: body.z };
        dropped.push(it.id);
      }
      recordEvent(state, "starved", id, { at: [body.x, body.z], dropped });
    }
  }

  verifyInvariants(state);
  return state;
}

function verifyInvariants(state) {
  // 1. No two alive bodies share a tile; all alive bodies stand on passable non-bush tiles
  const occupied = new Set();
  for (const b of state.bodies.values()) {
    if (!b.alive) {
      if (b.E !== 0 || b.C !== 0) throw new Error(`Dead body ${b.id} has non-zero E/C`);
      continue;
    }
    const k = posKey(b.x, b.z);
    if (occupied.has(k)) throw new Error(`Tile collision at ${k}`);
    occupied.add(k);
    if (!passable(state, b.x, b.z)) throw new Error(`Body ${b.id} on impassable tile ${k}`);
    if (b.E < 0 || b.E > b.C + 1e-9) throw new Error(`Body ${b.id} energy out of bounds: ${b.E}/${b.C}`);
  }
  // 2. Every item has a valid single parent; no dead body holds items; capacity respected
  const load = new Map();
  for (const it of state.items.values()) {
    if (it.loc.kind === "body") {
      const holder = state.bodies.get(it.loc.id);
      if (!holder || !holder.alive) throw new Error(`Item ${it.id} held by dead/missing ${it.loc.id}`);
      load.set(holder.id, (load.get(holder.id) || 0) + 1);
    } else if (it.loc.kind === "ground") {
      if (!terrainAt(state, it.loc.x, it.loc.z)) throw new Error(`Item ${it.id} out of bounds`);
    } else if (it.loc.kind !== "consumed") {
      throw new Error(`Invalid loc for ${it.id}`);
    }
  }
  for (const [id, count] of load.entries()) {
    const body = state.bodies.get(id);
    if (count > body.capacity) throw new Error(`Body ${id} exceeds capacity ${count}/${body.capacity}`);
  }
  // 3. Berry conservation: sum(initial + regenerated) === sum(on bushes) + held berries + ground berries + consumed berries
  let totalSupply = 0;
  let onBushes = 0;
  for (const bush of state.bushes.values()) {
    totalSupply += bush.initial + bush.regenerated;
    onBushes += bush.berries;
  }
  let berryItems = 0;
  for (const it of state.items.values()) {
    if (it.type === "berry") berryItems += 1;
  }
  if (totalSupply !== onBushes + berryItems) {
    throw new Error(`Berry conservation violated: supply=${totalSupply}, onBushes=${onBushes}, items=${berryItems}`);
  }
  return true;
}

module.exports = {
  DIRS,
  createWorld,
  observe,
  stepTick,
  verifyInvariants,
  computeCapacity,
  inventoryOf,
  manhattan,
};
