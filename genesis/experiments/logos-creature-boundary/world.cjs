// Isolated audit-hardened multi-Creature world for LOGOS boundary research.
// Provenance:
// - Adapted from genesis/world.js (single-occupancy grid, 4-neighbor movement, simultaneous snapshot, E/C slice+move cost)
// - Adapted from demiurge/kernel.py & genesis/experiments/port-audit/PROJECTION.md (pre-observation regeneration, strict local perception, opaque observer-local refs)
// - Adapted from genesis/experiments/port-audit/INTAKE.md & HUNGER.md (anchor-based RC satiety decay, strict S<=10 lethal boundary, immediate e/s intake, E ledger)
// - Adapted from genesis/experiments/port-audit/ACTIONS.md & LOGOS-BLOCKS.md (identity-bound target resolution, single-parent item conservation, container tools)
// - Compared against genesis/experiments/creature-bootstrap/sim.cjs (8b0615f) and genesis/experiments/creature-bootstrap-audit/test_audit.cjs (1ae4797c)
// Original offline research prototype; zero external dependencies, zero formal Kernel/VM/LOGOS edits, zero model API calls.
"use strict";

const crypto = require("crypto");

const DIRS = Object.freeze({
  north: Object.freeze([0, -1]),
  south: Object.freeze([0, 1]),
  east: Object.freeze([1, 0]),
  west: Object.freeze([-1, 0]),
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const manhattan = (ax, az, bx, bz) => Math.abs(ax - bx) + Math.abs(az - bz);
const posKey = (x, z) => `${x},${z}`;

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) deepFreeze(value[i]);
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) deepFreeze(value[keys[i]]);
  }
  return value;
}

function computeCapacity(L, S) {
  if (L <= 0 || S <= 10) return 0;
  const loss = clamp((50 - S) / 40, 0, 1);
  return Math.max(0.001, Math.round(L * (1 - loss) * 1000) / 1000);
}

function createWorld(config) {
  const map = config.map.map((row) => String(row));
  const height = map.length;
  const width = map[0].length;
  const seed = config.seed ?? 42;
  const startTick = config.startTick ?? 0;
  const visibility = config.visibility ?? 3;
  const contact = config.contact ?? 1;
  const halfLife = config.halfLife ?? 4;
  const sliceCost = config.sliceCost ?? 1;
  const moveCost = config.moveCost ?? 1;
  const baseBagLimit = config.baseBagLimit ?? 4;
  const defaultNutrition = config.berryNutrition ?? { e: 20, s: 45 };

  const bodies = new Map();
  let initialE = 0;
  for (const spec of config.bodies || []) {
    const L = spec.L ?? 100;
    const S = spec.S ?? 80;
    const C = computeCapacity(L, S);
    const alive = C > 0;
    const E = alive ? Math.min(C, spec.E ?? C) : 0;
    initialE += E;
    bodies.set(spec.id, {
      id: spec.id,
      x: spec.x,
      z: spec.z,
      spawnX: spec.x,
      spawnZ: spec.z,
      L,
      S_anchor: S,
      t_anchor: startTick,
      S,
      C,
      E,
      alive,
      bagLimit: spec.bagLimit ?? baseBagLimit,
      obsKeyToRef: new Map(),
      obsRefToEntry: new Map(),
      nextObsSeq: 1,
      lastReceipt: null,
    });
  }

  const sources = new Map();
  const initialSourceCounts = new Map();
  for (const src of config.sources || config.bushes || []) {
    const resource = src.resource ?? "berry";
    const count = src.count ?? src.berries ?? 0;
    const max = src.max ?? count;
    const nutrition = src.edible === false
      ? null
      : (src.nutrition ?? { e: defaultNutrition.e, s: defaultNutrition.s });
    sources.set(src.id, {
      id: src.id,
      kind: src.kind ?? "bush",
      x: src.x,
      z: src.z,
      resource,
      edible: src.edible !== false,
      nutrition: nutrition ? { e: nutrition.e, s: nutrition.s } : null,
      count,
      max,
      regenEvery: src.regenEvery ?? 0,
      regenAmount: src.regenAmount ?? 1,
      phase: src.phase ?? 0,
      initial: count,
      regenerated: 0,
      harvested: 0,
    });
    initialSourceCounts.set(resource, (initialSourceCounts.get(resource) || 0) + count);
  }

  const items = new Map();
  const initialNonSourceItems = new Map();
  let nextInternalId = 1;
  for (const it of config.items || []) {
    const id = it.id || `obj-${String(nextInternalId++).padStart(4, "0")}`;
    const kind = it.kind ?? it.type ?? "item";
    const edible = Boolean(it.edible ?? (kind === "berry"));
    const nutrition = edible
      ? (it.nutrition ?? { e: defaultNutrition.e, s: defaultNutrition.s })
      : null;
    const toolSpec = it.toolSpec
      ? {
          kind: it.toolSpec.kind,
          capacity: it.toolSpec.capacity ?? 2,
          methods: Array.isArray(it.toolSpec.methods) ? it.toolSpec.methods.slice() : [],
        }
      : null;
    let loc;
    if (it.container) loc = { kind: "container", id: it.container };
    else if (it.holder) loc = { kind: "body", id: it.holder };
    else loc = { kind: "ground", x: it.x, z: it.z };
    items.set(id, {
      id,
      gen: 1,
      kind,
      edible,
      nutrition: nutrition ? { e: nutrition.e, s: nutrition.s } : null,
      toolSpec,
      loc,
      fromSource: Boolean(it.fromSource),
    });
    if (!it.fromSource) {
      initialNonSourceItems.set(kind, (initialNonSourceItems.get(kind) || 0) + 1);
    }
  }

  const state = {
    seed,
    tick: startTick,
    tickPrepared: false,
    width,
    height,
    map,
    visibility,
    contact,
    halfLife,
    sliceCost,
    moveCost,
    bodies,
    sources,
    items,
    nextInternalId,
    initialSourceCounts,
    initialNonSourceItems,
    events: [],
    stats: {
      initialE,
      spentE: 0,
      gainedE: 0,
      dissipatedE: 0,
      deadLostE: 0,
      harvested: 0,
      consumed: 0,
      regenerated: 0,
      moveConflicts: 0,
      acquireConflicts: 0,
      invokeConflicts: 0,
    },
  };

  verifyInvariants(state);
  return state;
}

function terrainAt(state, x, z) {
  if (x < 0 || z < 0 || x >= state.width || z >= state.height) return null;
  return state.map[z][x];
}

function sourceAt(state, x, z) {
  for (const s of state.sources.values()) {
    if (s.x === x && s.z === z) return s;
  }
  return null;
}

function bodyAt(state, x, z) {
  for (const b of state.bodies.values()) {
    if (b.alive && b.x === x && b.z === z) return b;
  }
  return null;
}

function passable(state, x, z) {
  const t = terrainAt(state, x, z);
  if (!t || t === "w") return false;
  if (sourceAt(state, x, z)) return false;
  return true;
}

function inventoryOf(state, bodyId) {
  const out = [];
  for (const it of state.items.values()) {
    if (it.loc.kind === "body" && it.loc.id === bodyId) out.push(it);
  }
  return out;
}

function storedIn(state, containerId) {
  const out = [];
  for (const it of state.items.values()) {
    if (it.loc.kind === "container" && it.loc.id === containerId) out.push(it);
  }
  return out;
}

function isDescendantContainer(state, candidateId, rootContainerId) {
  let cur = state.items.get(candidateId);
  const seen = new Set();
  while (cur && cur.loc.kind === "container") {
    if (cur.loc.id === rootContainerId) return true;
    if (seen.has(cur.loc.id)) return true;
    seen.add(cur.loc.id);
    cur = state.items.get(cur.loc.id);
  }
  return false;
}

// Per-observer lazy opaque local ref (never leaks global IDs or out-of-sight creations).
function localRef(body, entryKind, internalId, gen = 1) {
  const key = `${entryKind}:${internalId}:${gen}`;
  let ref = body.obsKeyToRef.get(key);
  if (!ref) {
    ref = `r${body.nextObsSeq++}`;
    body.obsKeyToRef.set(key, ref);
    body.obsRefToEntry.set(ref, { entryKind, internalId, gen });
  }
  return ref;
}

function resolveRef(state, body, ref) {
  if (typeof ref !== "string") return null;
  const entry = body.obsRefToEntry.get(ref);
  if (!entry) return null;
  if (entry.entryKind === "source") {
    const src = state.sources.get(entry.internalId);
    return src ? { entryKind: "source", obj: src } : null;
  }
  if (entry.entryKind === "item") {
    const it = state.items.get(entry.internalId);
    if (!it || it.gen !== entry.gen) return null;
    return { entryKind: "item", obj: it };
  }
  return null;
}

function pushEvent(state, kind, actorPos, detail) {
  state.events.push({
    tick: state.tick,
    kind,
    at: actorPos ? [actorPos[0], actorPos[1]] : null,
    detail,
  });
}

// Strict deep-frozen local observation. No global IDs, no sense.* leak at visibility=0.
function observe(state, bodyId) {
  const body = state.bodies.get(bodyId);
  if (!body) throw new Error(`Unknown body: ${bodyId}`);
  const r = state.visibility;

  const tiles = [];
  for (let dz = -r; dz <= r; dz++) {
    for (let dx = -r; dx <= r; dx++) {
      if (Math.abs(dx) + Math.abs(dz) > r) continue;
      const t = terrainAt(state, body.x + dx, body.z + dz);
      if (t !== null) {
        tiles.push({ dx, dz, terrain: t, walkable: passable(state, body.x + dx, body.z + dz) && !bodyAt(state, body.x + dx, body.z + dz) });
      }
    }
  }
  // Keep tiles deterministic relative to observer.
  tiles.sort((a, b) => a.dz - b.dz || a.dx - b.dx);

  const nearbyRaw = [];
  for (const src of state.sources.values()) {
    const d = manhattan(body.x, body.z, src.x, src.z);
    if (d <= r) {
      const ref = localRef(body, "source", src.id, 1);
      nearbyRaw.push({
        ref,
        kind: src.kind,
        dx: src.x - body.x,
        dz: src.z - body.z,
        dist: d,
        resource: src.resource,
        edible: src.edible,
        count: src.count,
        takeable: src.count > 0,
      });
    }
  }
  for (const it of state.items.values()) {
    if (it.loc.kind !== "ground") continue;
    const d = manhattan(body.x, body.z, it.loc.x, it.loc.z);
    if (d <= r) {
      const ref = localRef(body, "item", it.id, it.gen);
      const entry = {
        ref,
        kind: it.kind,
        dx: it.loc.x - body.x,
        dz: it.loc.z - body.z,
        dist: d,
        edible: it.edible,
        takeable: true,
      };
      if (it.toolSpec) {
        entry.methods = it.toolSpec.methods.slice();
        entry.capacity = it.toolSpec.capacity;
      }
      nearbyRaw.push(entry);
    }
  }
  for (const other of state.bodies.values()) {
    if (!other.alive || other.id === body.id) continue;
    const d = manhattan(body.x, body.z, other.x, other.z);
    if (d <= r) {
      const ref = localRef(body, "body", other.id, 1);
      nearbyRaw.push({
        ref,
        kind: "creature",
        dx: other.x - body.x,
        dz: other.z - body.z,
        dist: d,
      });
    }
  }
  // Never sort by global ID or actor label; sort strictly by spatial geometry + local ref.
  nearbyRaw.sort((a, b) => a.dist - b.dist || a.dz - b.dz || a.dx - b.dx || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));

  const held = inventoryOf(state, body.id);
  const heldViews = held.map((it) => {
    const ref = localRef(body, "item", it.id, it.gen);
    const view = { ref, kind: it.kind, edible: it.edible };
    if (it.toolSpec) {
      view.methods = it.toolSpec.methods.slice();
      view.capacity = it.toolSpec.capacity;
      view.stored = storedIn(state, it.id).map((child) => ({
        ref: localRef(body, "item", child.id, child.gen),
        kind: child.kind,
        edible: child.edible,
      })).sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
    }
    return view;
  }).sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));

  return deepFreeze({
    tick: state.tick,
    self: {
      x: body.x - body.spawnX,
      z: body.z - body.spawnZ,
      E: body.E,
      C: body.C,
      S: body.S,
      L: body.L,
      alive: body.alive,
      bagUsed: held.length,
      bagLimit: body.bagLimit,
      items: heldViews,
      last: body.lastReceipt ? JSON.parse(JSON.stringify(body.lastReceipt)) : null,
    },
    tiles,
    nearby: nearbyRaw,
  });
}

// Phase 1: Advance tick and regenerate finite sources BEFORE any observation.
function prepareTick(state) {
  if (state.tickPrepared) return state;
  state.tick += 1;
  state.tickPrepared = true;
  const srcs = Array.from(state.sources.values()).sort((a, b) => a.z - b.z || a.x - b.x);
  for (const src of srcs) {
    if (src.regenEvery > 0 && src.count < src.max && ((state.tick - src.phase) % src.regenEvery === 0)) {
      const add = Math.min(src.regenAmount, src.max - src.count);
      src.count += add;
      src.regenerated += add;
      state.stats.regenerated += add;
      pushEvent(state, "regen", [src.x, src.z], { resource: src.resource, add, count: src.count });
    }
  }
  return state;
}

function normalizeDir(dir) {
  if (typeof dir === "string" && Object.hasOwn(DIRS, dir)) return DIRS[dir];
  if (Array.isArray(dir) && dir.length === 2 && Number.isInteger(dir[0]) && Number.isInteger(dir[1])) {
    if (Math.abs(dir[0]) + Math.abs(dir[1]) === 1) return dir;
  }
  return null;
}

function conflictScore(seed, tick, conflictKey, body) {
  return fnv1a32(`${seed}:${tick}:${conflictKey}:${body.x},${body.z}`);
}

function compareByScore(seed, tick, conflictKey, a, b) {
  const sa = conflictScore(seed, tick, conflictKey, a);
  const sb = conflictScore(seed, tick, conflictKey, b);
  return sa - sb || a.z - b.z || a.x - b.x;
}

// Phase 2: Settle all submitted atomic intents simultaneously against the prepared tick snapshot.
function settleTick(state, intentMap) {
  if (!state.tickPrepared) prepareTick(state);
  const receipts = new Map();
  const aliveBodies = Array.from(state.bodies.values())
    .filter((b) => b.alive)
    .sort((a, b) => a.z - b.z || a.x - b.x);

  const startOccupied = new Map();
  for (const b of aliveBodies) startOccupied.set(posKey(b.x, b.z), b);

  // Pay slice cost and collect validated proposals without mutating world positions/items yet.
  const moves = [];
  const acquires = [];
  const consumes = [];
  const invokes = [];
  const eatenThisTick = new Map();

  for (const body of aliveBodies) {
    const raw = intentMap instanceof Map ? intentMap.get(body.id) : intentMap?.[body.id];
    const intent = raw || { op: "wait" };
    if (body.E < state.sliceCost) {
      const r = { ok: false, op: intent.op || "wait", reason: "no_energy", tick: state.tick };
      receipts.set(body.id, r);
      body.lastReceipt = r;
      pushEvent(state, "refused", [body.x, body.z], { op: intent.op || "wait", reason: "no_energy" });
      continue;
    }
    body.E -= state.sliceCost;
    state.stats.spentE += state.sliceCost;

    if (intent.op === "wait") {
      const r = { ok: true, op: "wait", tick: state.tick };
      receipts.set(body.id, r);
      body.lastReceipt = r;
    } else if (intent.op === "move") {
      const delta = normalizeDir(intent.dir);
      if (!delta) {
        const r = { ok: false, op: "move", reason: "invalid_dir", tick: state.tick };
        receipts.set(body.id, r);
        body.lastReceipt = r;
        pushEvent(state, "refused", [body.x, body.z], { op: "move", reason: "invalid_dir" });
      } else {
        moves.push({ body, dx: delta[0], dz: delta[1], nx: body.x + delta[0], nz: body.z + delta[1] });
      }
    } else if (intent.op === "acquire") {
      acquires.push({ body, target: intent.target });
    } else if (intent.op === "consume") {
      consumes.push({ body, target: intent.target });
    } else if (intent.op === "invoke") {
      invokes.push({ body, carrier: intent.carrier, method: intent.method, args: intent.args || [] });
    } else {
      const r = { ok: false, op: String(intent.op || "unknown"), reason: "invalid_op", tick: state.tick };
      receipts.set(body.id, r);
      body.lastReceipt = r;
      pushEvent(state, "refused", [body.x, body.z], { op: r.op, reason: "invalid_op" });
    }
  }

  // 2a. Moves (single-occupancy, no swap-through, label-invariant contender tie-breaking)
  const moveByDest = new Map();
  for (const m of moves) {
    const destKey = posKey(m.nx, m.nz);
    const swapTarget = startOccupied.get(destKey);
    if (!passable(state, m.nx, m.nz) || swapTarget) {
      const r = { ok: false, op: "move", reason: "blocked", tick: state.tick };
      receipts.set(m.body.id, r);
      m.body.lastReceipt = r;
      pushEvent(state, "blocked", [m.body.x, m.body.z], { to: [m.nx, m.nz] });
      continue;
    }
    if (!moveByDest.has(destKey)) moveByDest.set(destKey, []);
    moveByDest.get(destKey).push(m);
  }
  const destKeys = Array.from(moveByDest.keys()).sort();
  for (const destKey of destKeys) {
    const group = moveByDest.get(destKey);
    if (group.length > 1) {
      group.sort((a, b) => compareByScore(state.seed, state.tick, `move:${destKey}`, a.body, b.body));
    }
    let taken = false;
    for (const m of group) {
      if (taken) {
        state.stats.moveConflicts += 1;
        const r = { ok: false, op: "move", reason: "conflict", tick: state.tick };
        receipts.set(m.body.id, r);
        m.body.lastReceipt = r;
        pushEvent(state, "refused", [m.body.x, m.body.z], { op: "move", reason: "conflict" });
        continue;
      }
      if (m.body.E < state.moveCost) {
        const r = { ok: false, op: "move", reason: "no_energy", tick: state.tick };
        receipts.set(m.body.id, r);
        m.body.lastReceipt = r;
        pushEvent(state, "refused", [m.body.x, m.body.z], { op: "move", reason: "no_energy" });
        continue;
      }
      m.body.E -= state.moveCost;
      state.stats.spentE += state.moveCost;
      const from = [m.body.x, m.body.z];
      m.body.x = m.nx;
      m.body.z = m.nz;
      taken = true;
      const r = { ok: true, op: "move", dx: m.dx, dz: m.dz, tick: state.tick };
      receipts.set(m.body.id, r);
      m.body.lastReceipt = r;
      pushEvent(state, "move", [m.body.x, m.body.z], { from, to: [m.body.x, m.body.z] });
    }
  }

  // 2b. Acquires (unified source harvest & ground item pickup, resolved against pre-move snapshot positions!)
  const acqByTargetKey = new Map();
  for (const a of acquires) {
    const resolved = resolveRef(state, a.body, a.target);
    if (!resolved) {
      const r = { ok: false, op: "take", reason: "unavailable", tick: state.tick };
      receipts.set(a.body.id, r);
      a.body.lastReceipt = r;
      pushEvent(state, "refused", [a.body.x, a.body.z], { op: "take", reason: "unavailable" });
      continue;
    }
    const { entryKind, obj } = resolved;
    // Check contact using body's current position (moves already committed; wait — keep consistent with same-tick snapshot: use start pos?
    // Checking pre-settle pos avoids move+take race ambiguity; bodies that moved are NOT in acquires anyway since 1 action/tick.)
    if (entryKind === "source") {
      if (manhattan(a.body.x, a.body.z, obj.x, obj.z) > state.contact) {
        const r = { ok: false, op: "take", reason: "inaccessible", tick: state.tick };
        receipts.set(a.body.id, r);
        a.body.lastReceipt = r;
        pushEvent(state, "refused", [a.body.x, a.body.z], { op: "take", reason: "inaccessible" });
        continue;
      }
      const key = `src:${obj.x},${obj.z}`;
      if (!acqByTargetKey.has(key)) acqByTargetKey.set(key, { entryKind, obj, list: [] });
      acqByTargetKey.get(key).list.push(a);
    } else if (entryKind === "item") {
      if (obj.loc.kind !== "ground") {
        const r = { ok: false, op: "take", reason: "unavailable", tick: state.tick };
        receipts.set(a.body.id, r);
        a.body.lastReceipt = r;
        pushEvent(state, "refused", [a.body.x, a.body.z], { op: "take", reason: "unavailable" });
        continue;
      }
      if (manhattan(a.body.x, a.body.z, obj.loc.x, obj.loc.z) > state.contact) {
        const r = { ok: false, op: "take", reason: "inaccessible", tick: state.tick };
        receipts.set(a.body.id, r);
        a.body.lastReceipt = r;
        pushEvent(state, "refused", [a.body.x, a.body.z], { op: "take", reason: "inaccessible" });
        continue;
      }
      const key = `item:${obj.loc.x},${obj.loc.z}:${obj.id}`;
      if (!acqByTargetKey.has(key)) acqByTargetKey.set(key, { entryKind, obj, list: [] });
      acqByTargetKey.get(key).list.push(a);
    }
  }
  const acqKeys = Array.from(acqByTargetKey.keys()).sort();
  for (const key of acqKeys) {
    const { entryKind, obj, list } = acqByTargetKey.get(key);
    const conflictKey = entryKind === "source" ? `src:${obj.x},${obj.z}` : `item:${obj.loc.x},${obj.loc.z}`;
    list.sort((a, b) => compareByScore(state.seed, state.tick, conflictKey, a.body, b.body));
    for (const a of list) {
      if (inventoryOf(state, a.body.id).length >= a.body.bagLimit) {
        const r = { ok: false, op: "take", reason: "capacity", tick: state.tick };
        receipts.set(a.body.id, r);
        a.body.lastReceipt = r;
        pushEvent(state, "refused", [a.body.x, a.body.z], { op: "take", reason: "capacity" });
        continue;
      }
      if (entryKind === "source") {
        if (obj.count <= 0) {
          if (list.length > 1) state.stats.acquireConflicts += 1;
          const r = { ok: false, op: "take", reason: "depleted", tick: state.tick };
          receipts.set(a.body.id, r);
          a.body.lastReceipt = r;
          pushEvent(state, "refused", [a.body.x, a.body.z], { op: "take", reason: "depleted" });
          continue;
        }
        obj.count -= 1;
        obj.harvested += 1;
        state.stats.harvested += 1;
        const newId = `obj-${String(state.nextInternalId++).padStart(4, "0")}`;
        const item = {
          id: newId,
          gen: 1,
          kind: obj.resource,
          edible: obj.edible,
          nutrition: obj.nutrition ? { e: obj.nutrition.e, s: obj.nutrition.s } : null,
          toolSpec: null,
          loc: { kind: "body", id: a.body.id },
          fromSource: true,
        };
        state.items.set(newId, item);
        const ref = localRef(a.body, "item", item.id, item.gen);
        const r = { ok: true, op: "take", ref, kind: item.kind, edible: item.edible, tick: state.tick };
        receipts.set(a.body.id, r);
        a.body.lastReceipt = r;
        pushEvent(state, "harvest", [a.body.x, a.body.z], { resource: item.kind, from: [obj.x, obj.z] });
      } else {
        if (obj.loc.kind !== "ground") {
          state.stats.acquireConflicts += 1;
          const r = { ok: false, op: "take", reason: "unavailable", tick: state.tick };
          receipts.set(a.body.id, r);
          a.body.lastReceipt = r;
          pushEvent(state, "refused", [a.body.x, a.body.z], { op: "take", reason: "unavailable" });
          continue;
        }
        obj.loc = { kind: "body", id: a.body.id };
        const ref = localRef(a.body, "item", obj.id, obj.gen);
        const r = { ok: true, op: "take", ref, kind: obj.kind, edible: obj.edible, tick: state.tick };
        receipts.set(a.body.id, r);
        a.body.lastReceipt = r;
        pushEvent(state, "pickup", [a.body.x, a.body.z], { kind: obj.kind });
      }
    }
  }

  // 2c. Consumes (held edible items only)
  for (const c of consumes) {
    const resolved = resolveRef(state, c.body, c.target);
    if (!resolved || resolved.entryKind !== "item" || !resolved.obj.edible ||
        resolved.obj.loc.kind !== "body" || resolved.obj.loc.id !== c.body.id) {
      const r = { ok: false, op: "eat", reason: "unavailable", tick: state.tick };
      receipts.set(c.body.id, r);
      c.body.lastReceipt = r;
      pushEvent(state, "refused", [c.body.x, c.body.z], { op: "eat", reason: "unavailable" });
      continue;
    }
    const item = resolved.obj;
    item.loc = { kind: "consumed", by: c.body.id, tick: state.tick };
    state.stats.consumed += 1;
    eatenThisTick.set(c.body.id, item.nutrition || { e: 0, s: 0 });
    const r = { ok: true, op: "eat", kind: item.kind, e: item.nutrition?.e ?? 0, s: item.nutrition?.s ?? 0, tick: state.tick };
    receipts.set(c.body.id, r);
    c.body.lastReceipt = r;
    pushEvent(state, "eat", [c.body.x, c.body.z], { kind: item.kind });
  }

  // 2d. Tool capability invokes (e.g. pouch.put(item) / pouch.take(item))
  const invokeByCarrier = new Map();
  for (const inv of invokes) {
    const resolved = resolveRef(state, inv.body, inv.carrier);
    if (!resolved || resolved.entryKind !== "item" || !resolved.obj.toolSpec ||
        !resolved.obj.toolSpec.methods.includes(inv.method)) {
      const r = { ok: false, op: inv.method || "invoke", reason: "unavailable", tick: state.tick };
      receipts.set(inv.body.id, r);
      inv.body.lastReceipt = r;
      pushEvent(state, "refused", [inv.body.x, inv.body.z], { op: r.op, reason: "unavailable" });
      continue;
    }
    const carrier = resolved.obj;
    const accessible = (carrier.loc.kind === "body" && carrier.loc.id === inv.body.id) ||
      (carrier.loc.kind === "ground" && manhattan(inv.body.x, inv.body.z, carrier.loc.x, carrier.loc.z) <= state.contact);
    if (!accessible) {
      const r = { ok: false, op: inv.method, reason: "inaccessible", tick: state.tick };
      receipts.set(inv.body.id, r);
      inv.body.lastReceipt = r;
      pushEvent(state, "refused", [inv.body.x, inv.body.z], { op: inv.method, reason: "inaccessible" });
      continue;
    }
    if (!invokeByCarrier.has(carrier.id)) invokeByCarrier.set(carrier.id, { carrier, list: [] });
    invokeByCarrier.get(carrier.id).list.push(inv);
  }
  const carrierIds = Array.from(invokeByCarrier.keys()).sort();
  for (const cid of carrierIds) {
    const { carrier, list } = invokeByCarrier.get(cid);
    const conflictKey = carrier.loc.kind === "ground" ? `inv:${carrier.loc.x},${carrier.loc.z}` : `inv:held`;
    list.sort((a, b) => compareByScore(state.seed, state.tick, conflictKey, a.body, b.body));
    for (const inv of list) {
      if (carrier.toolSpec.kind === "container" && inv.method === "put") {
        const targetRes = resolveRef(state, inv.body, inv.args[0]);
        if (!targetRes || targetRes.entryKind !== "item" ||
            targetRes.obj.loc.kind !== "body" || targetRes.obj.loc.id !== inv.body.id) {
          const r = { ok: false, op: "put", reason: "unavailable", tick: state.tick };
          receipts.set(inv.body.id, r);
          inv.body.lastReceipt = r;
          pushEvent(state, "refused", [inv.body.x, inv.body.z], { op: "put", reason: "unavailable" });
          continue;
        }
        const item = targetRes.obj;
        if (item.id === carrier.id || isDescendantContainer(state, carrier.id, item.id)) {
          const r = { ok: false, op: "put", reason: "cycle", tick: state.tick };
          receipts.set(inv.body.id, r);
          inv.body.lastReceipt = r;
          pushEvent(state, "refused", [inv.body.x, inv.body.z], { op: "put", reason: "cycle" });
          continue;
        }
        if (storedIn(state, carrier.id).length >= carrier.toolSpec.capacity) {
          if (list.length > 1) state.stats.invokeConflicts += 1;
          const r = { ok: false, op: "put", reason: "capacity", tick: state.tick };
          receipts.set(inv.body.id, r);
          inv.body.lastReceipt = r;
          pushEvent(state, "refused", [inv.body.x, inv.body.z], { op: "put", reason: "capacity" });
          continue;
        }
        item.loc = { kind: "container", id: carrier.id };
        const r = { ok: true, op: "put", ref: localRef(inv.body, "item", item.id, item.gen), kind: item.kind, tick: state.tick };
        receipts.set(inv.body.id, r);
        inv.body.lastReceipt = r;
        pushEvent(state, "store", [inv.body.x, inv.body.z], { kind: item.kind });
      } else if (carrier.toolSpec.kind === "container" && inv.method === "take") {
        const targetRes = resolveRef(state, inv.body, inv.args[0]);
        if (!targetRes || targetRes.entryKind !== "item" ||
            targetRes.obj.loc.kind !== "container" || targetRes.obj.loc.id !== carrier.id) {
          const r = { ok: false, op: "take", reason: "unavailable", tick: state.tick };
          receipts.set(inv.body.id, r);
          inv.body.lastReceipt = r;
          pushEvent(state, "refused", [inv.body.x, inv.body.z], { op: "take", reason: "unavailable" });
          continue;
        }
        if (inventoryOf(state, inv.body.id).length >= inv.body.bagLimit) {
          const r = { ok: false, op: "take", reason: "capacity", tick: state.tick };
          receipts.set(inv.body.id, r);
          inv.body.lastReceipt = r;
          pushEvent(state, "refused", [inv.body.x, inv.body.z], { op: "take", reason: "capacity" });
          continue;
        }
        const item = targetRes.obj;
        item.loc = { kind: "body", id: inv.body.id };
        const r = { ok: true, op: "take", ref: localRef(inv.body, "item", item.id, item.gen), kind: item.kind, tick: state.tick };
        receipts.set(inv.body.id, r);
        inv.body.lastReceipt = r;
        pushEvent(state, "retrieve", [inv.body.x, inv.body.z], { kind: item.kind });
      } else {
        const r = { ok: false, op: inv.method, reason: "unsupported", tick: state.tick };
        receipts.set(inv.body.id, r);
        inv.body.lastReceipt = r;
        pushEvent(state, "refused", [inv.body.x, inv.body.z], { op: inv.method, reason: "unsupported" });
      }
    }
  }

  // 3. End-of-tick anchor-based RC satiety decay, capacity recomputation, E ledger, and strict S<=10 death
  for (const body of aliveBodies) {
    const dt = state.tick - body.t_anchor;
    const sDecayed = body.S_anchor * Math.pow(2, -dt / state.halfLife);
    const intake = eatenThisTick.get(body.id);
    if (intake) {
      body.S = Math.min(100, sDecayed + intake.s);
      body.S_anchor = body.S;
      body.t_anchor = state.tick;
      body.E += intake.e;
      state.stats.gainedE += intake.e;
    } else {
      body.S = sDecayed;
    }
    body.C = computeCapacity(body.L, body.S);
    if (body.S <= 10 || body.C <= 0) {
      state.stats.deadLostE += body.E;
      body.alive = false;
      body.E = 0;
      body.C = 0;
      const dropped = [];
      for (const it of inventoryOf(state, body.id)) {
        it.loc = { kind: "ground", x: body.x, z: body.z };
        dropped.push(it.kind);
      }
      pushEvent(state, "starved", [body.x, body.z], { dropped: dropped.sort() });
    } else if (body.E > body.C) {
      state.stats.dissipatedE += body.E - body.C;
      body.E = body.C;
    }
  }

  state.tickPrepared = false;
  verifyInvariants(state);
  return receipts;
}

function stepTick(state, policyOrIntents) {
  prepareTick(state);
  let intents;
  if (typeof policyOrIntents === "function") {
    intents = new Map();
    for (const body of state.bodies.values()) {
      if (!body.alive) continue;
      intents.set(body.id, policyOrIntents(body.id, observe(state, body.id)));
    }
  } else {
    intents = policyOrIntents;
  }
  return settleTick(state, intents);
}

function verifyInvariants(state) {
  const occupied = new Set();
  let aliveE = 0;
  for (const b of state.bodies.values()) {
    if (!b.alive) {
      if (b.E !== 0 || b.C !== 0) throw new Error(`Dead body ${b.id} has non-zero E/C`);
      continue;
    }
    const k = posKey(b.x, b.z);
    if (occupied.has(k)) throw new Error(`Tile collision at ${k}`);
    occupied.add(k);
    if (!passable(state, b.x, b.z)) throw new Error(`Body ${b.id} on impassable tile ${k}`);
    if (b.E < -1e-9 || b.E > b.C + 1e-9) throw new Error(`Body ${b.id} E out of bounds: ${b.E}/${b.C}`);
    aliveE += b.E;
  }

  // E conservation ledger
  const expectedE = state.stats.initialE + state.stats.gainedE;
  const accountedE = aliveE + state.stats.spentE + state.stats.dissipatedE + state.stats.deadLostE;
  if (Math.abs(expectedE - accountedE) > 1e-6) {
    throw new Error(`E conservation violated: expected=${expectedE}, accounted=${accountedE}`);
  }

  // Item single-parent location, valid placement, cycle-freedom, and capacities
  const bodyLoad = new Map();
  const containerLoad = new Map();
  for (const it of state.items.values()) {
    if (it.loc.kind === "body") {
      const holder = state.bodies.get(it.loc.id);
      if (!holder || !holder.alive) throw new Error(`Item ${it.id} held by dead/missing ${it.loc.id}`);
      bodyLoad.set(holder.id, (bodyLoad.get(holder.id) || 0) + 1);
    } else if (it.loc.kind === "container") {
      const container = state.items.get(it.loc.id);
      if (!container || !container.toolSpec || container.toolSpec.kind !== "container") {
        throw new Error(`Item ${it.id} inside invalid container ${it.loc.id}`);
      }
      if (container.id === it.id || isDescendantContainer(state, container.id, it.id)) {
        throw new Error(`Containment cycle involving ${it.id}`);
      }
      containerLoad.set(container.id, (containerLoad.get(container.id) || 0) + 1);
    } else if (it.loc.kind === "ground") {
      if (!passable(state, it.loc.x, it.loc.z)) {
        throw new Error(`Ground item ${it.id} on impassable/invalid tile ${it.loc.x},${it.loc.z}`);
      }
    } else if (it.loc.kind !== "consumed") {
      throw new Error(`Invalid loc for ${it.id}`);
    }
  }
  for (const [id, count] of bodyLoad.entries()) {
    const b = state.bodies.get(id);
    if (count > b.bagLimit) throw new Error(`Body ${id} exceeds bagLimit ${count}/${b.bagLimit}`);
  }
  for (const [id, count] of containerLoad.entries()) {
    const c = state.items.get(id);
    if (count > c.toolSpec.capacity) throw new Error(`Container ${id} exceeds capacity ${count}/${c.toolSpec.capacity}`);
  }

  // Exact resource & non-source item conservation for EVERY kind
  const sourceSupply = new Map(state.initialSourceCounts);
  const onSources = new Map();
  for (const src of state.sources.values()) {
    sourceSupply.set(src.resource, (sourceSupply.get(src.resource) || 0) + src.regenerated);
    onSources.set(src.resource, (onSources.get(src.resource) || 0) + src.count);
  }
  const sourceItemsByKind = new Map();
  const nonSourceItemsByKind = new Map();
  for (const it of state.items.values()) {
    const targetMap = it.fromSource ? sourceItemsByKind : nonSourceItemsByKind;
    targetMap.set(it.kind, (targetMap.get(it.kind) || 0) + 1);
  }
  const allKinds = new Set([
    ...sourceSupply.keys(),
    ...onSources.keys(),
    ...sourceItemsByKind.keys(),
  ]);
  for (const kind of allKinds) {
    const expected = sourceSupply.get(kind) || 0;
    const actual = (onSources.get(kind) || 0) + (sourceItemsByKind.get(kind) || 0);
    if (expected !== actual) {
      throw new Error(`Resource conservation violated for ${kind}: supply=${expected}, actual=${actual}`);
    }
  }
  const allNonSrc = new Set([
    ...state.initialNonSourceItems.keys(),
    ...nonSourceItemsByKind.keys(),
  ]);
  for (const kind of allNonSrc) {
    const expected = state.initialNonSourceItems.get(kind) || 0;
    const actual = nonSourceItemsByKind.get(kind) || 0;
    if (expected !== actual) {
      throw new Error(`Item conservation violated for ${kind}: expected=${expected}, actual=${actual}`);
    }
  }
  return true;
}

// Position-canonical outcome (independent of body string labels) for permutation-invariance proofs.
function canonicalOutcome(state) {
  const bodies = Array.from(state.bodies.values())
    .sort((a, b) => a.spawnZ - b.spawnZ || a.spawnX - b.spawnX)
    .map((b) => ({
      spawn: [b.spawnX, b.spawnZ],
      pos: [b.x, b.z],
      alive: b.alive,
      E: Math.round(b.E * 1000) / 1000,
      C: Math.round(b.C * 1000) / 1000,
      S: Math.round(b.S * 1000) / 1000,
      bag: inventoryOf(state, b.id).map((i) => i.kind).sort(),
    }));
  const sources = Array.from(state.sources.values())
    .sort((a, b) => a.z - b.z || a.x - b.x)
    .map((s) => ({ pos: [s.x, s.z], resource: s.resource, count: s.count, harvested: s.harvested }));
  return {
    tick: state.tick,
    stats: { ...state.stats },
    bodies,
    sources,
    events: state.events,
  };
}

function fingerprint(state) {
  const payload = JSON.stringify(canonicalOutcome(state));
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

module.exports = {
  DIRS,
  deepFreeze,
  createWorld,
  observe,
  prepareTick,
  settleTick,
  stepTick,
  verifyInvariants,
  computeCapacity,
  inventoryOf,
  storedIn,
  canonicalOutcome,
  fingerprint,
  manhattan,
};
