// Complete-state SHA-256 digest (closing held-item-type blind spots) and independent
// conservation / invariant verifier derived directly from initial scenario config.
// Provenance (per AGENTS.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Adapted from genesis/experiments/logos-language-stage1-prep/eval_world.cjs (9eff8c16b1aca2648c0797d38346db5962b24d5e)
// - Compared against genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs (f63fd713e8e7454d7b9c19773f81bf3fd04b5253)
// Original independent audit module; zero edits to frozen files, zero external dependencies, zero API calls.
"use strict";

const crypto = require("node:crypto");
const repairSim = require("../creature-bootstrap-repair/sim.cjs");

const EPS = 1e-9;

function round6(value) {
  return Math.round(value * 1e6) / 1e6;
}

function canonicalize(value) {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const out = {};
  for (const key of Object.keys(value).sort()) {
    out[key] = canonicalize(value[key]);
  }
  return out;
}

function buildSpawnLabelMap(config) {
  const bodies = [...(config.bodies || [])].sort(
    (a, b) => a.z - b.z || a.x - b.x || String(a.id).localeCompare(String(b.id))
  );
  const map = new Map();
  const seenPos = new Map();
  for (const b of bodies) {
    const base = `S(${b.x},${b.z})`;
    const count = seenPos.get(base) || 0;
    seenPos.set(base, count + 1);
    map.set(b.id, count === 0 ? base : `${base}#${count}`);
  }
  return map;
}

function normalizeEventForSnapshot(event, labelInvariant, spawnMap) {
  const out = {
    tick: event.tick,
    kind: event.kind,
  };
  if (event.actor !== undefined) {
    out.actor =
      labelInvariant && spawnMap && spawnMap.has(event.actor)
        ? spawnMap.get(event.actor)
        : event.actor;
  }
  if (event.op !== undefined) out.op = event.op;
  if (event.dir !== undefined) out.dir = event.dir;
  if (event.reason !== undefined) out.reason = event.reason;
  if (event.from !== undefined) out.from = [...event.from];
  if (event.to !== undefined) out.to = [...event.to];
  if (event.at !== undefined) out.at = [...event.at];
  if (event.bush !== undefined) out.bush = event.bush;
  if (event.type !== undefined) out.type = event.type;
  if (event.remaining !== undefined) out.remaining = event.remaining;
  if (event.amount !== undefined) out.amount = event.amount;
  if (event.berries !== undefined) out.berries = event.berries;
  if (Array.isArray(event.dropped)) {
    out.droppedCount = event.dropped.length;
    if (!labelInvariant) out.dropped = [...event.dropped].sort();
  }
  if (!labelInvariant && event.item !== undefined) {
    out.item = event.item;
  }
  return canonicalize(out);
}

function normalizeJournalForSnapshot(journal, labelInvariant, spawnMap) {
  return (journal || []).map((entry) => {
    const intents = {};
    const keys = Object.keys(entry.intents || {});
    const mapped = keys.map((id) => {
      const k =
        labelInvariant && spawnMap && spawnMap.has(id) ? spawnMap.get(id) : id;
      return [k, canonicalize(entry.intents[id])];
    });
    mapped.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (const [k, v] of mapped) intents[k] = v;
    return { tick: entry.tick, intents };
  });
}

function completeStateSnapshot(state, { labelInvariant = false, spawnMap = null } = {}) {
  const effectiveSpawnMap =
    labelInvariant && !spawnMap && state.config
      ? buildSpawnLabelMap(state.config)
      : spawnMap;

  const bodies = [...state.bodies.values()]
    .sort((a, b) =>
      labelInvariant
        ? a.z - b.z || a.x - b.x || String(a.id).localeCompare(String(b.id))
        : String(a.id).localeCompare(String(b.id))
    )
    .map((b) => {
      const heldTypes = repairSim
        .inventoryOf(state, b.id)
        .map((it) => it.type)
        .sort();
      const rec = {
        ...(labelInvariant
          ? { slot: effectiveSpawnMap && effectiveSpawnMap.has(b.id) ? effectiveSpawnMap.get(b.id) : `(${b.x},${b.z})` }
          : { id: b.id }),
        x: b.x,
        z: b.z,
        alive: b.alive,
        L: b.L,
        E: round6(b.E),
        C: round6(b.C),
        S: round6(b.S),
        sAnchor: round6(b.sAnchor),
        sAnchorTick: b.sAnchorTick,
        capacity: b.capacity,
        heldTypes,
        grants: canonicalize(b.grants),
        energyLedger: canonicalize({
          initial: round6(b.energyLedger.initial),
          intake: round6(b.energyLedger.intake),
          spent: round6(b.energyLedger.spent),
          clippedOrLost: round6(b.energyLedger.clippedOrLost),
        }),
        lastResult: canonicalize(b.lastResult),
      };
      return rec;
    });

  const bushes = [...state.bushes.values()]
    .sort((a, b) => a.z - b.z || a.x - b.x || String(a.id).localeCompare(String(b.id)))
    .map((b) => ({
      x: b.x,
      z: b.z,
      berries: b.berries,
      max: b.max,
      regenerated: b.regenerated,
    }));

  const groundItems = [...state.items.values()]
    .filter((it) => it.loc.kind === "ground")
    .map((it) => ({
      ...(labelInvariant ? {} : { id: it.id }),
      type: it.type,
      x: it.loc.x,
      z: it.loc.z,
    }))
    .sort((a, b) => {
      const cmp = a.z - b.z || a.x - b.x || a.type.localeCompare(b.type);
      if (cmp !== 0) return cmp;
      if (!labelInvariant) return String(a.id).localeCompare(String(b.id));
      return 0;
    });

  const consumedCountsByType = {};
  for (const it of state.items.values()) {
    if (it.loc.kind === "consumed") {
      consumedCountsByType[it.type] = (consumedCountsByType[it.type] || 0) + 1;
    }
  }

  const conflictCounts = [...state.conflictCounts.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0
  );

  const events = (state.events || []).map((ev) =>
    normalizeEventForSnapshot(ev, labelInvariant, effectiveSpawnMap)
  );
  const journal = normalizeJournalForSnapshot(
    state.journal,
    labelInvariant,
    effectiveSpawnMap
  );

  return {
    tick: state.tick,
    bodies,
    bushes,
    groundItems,
    consumedCountsByType: canonicalize(consumedCountsByType),
    conflictCounts,
    stats: canonicalize(state.stats),
    events,
    journal,
  };
}

function completeStateDigest(state, opts = {}) {
  const raw = JSON.stringify(completeStateSnapshot(state, opts));
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function isTilePassableWithoutBush(state, x, z) {
  if (x < 0 || z < 0 || x >= state.width || z >= state.height) return false;
  if (state.map[z][x] === "w") return false;
  for (const b of state.bushes.values()) {
    if (b.x === x && b.z === z) return false;
  }
  return true;
}

// Re-derives initial conservation totals strictly from initialConfig (independent of state.ledger)
// and cross-checks energy, berries, unique non-berry items, placement, capacity, and lethal boundaries.
function verifyIndependentConservation(state, initialConfig) {
  const violations = [];
  const sliceCost = initialConfig.sliceCost ?? 1;
  const moveCost = initialConfig.moveCost ?? 1;
  const berryE = initialConfig.berryNutrition?.e ?? 20;

  let initBushBerries = 0;
  for (const b of initialConfig.bushes || []) {
    initBushBerries += b.berries;
  }

  const initItemsByType = new Map();
  let initBerryItems = 0;
  let seq = 1;
  for (const it of initialConfig.items || []) {
    const id = it.id || `witem-${String(seq++).padStart(4, "0")}`;
    if (!initItemsByType.has(it.type)) initItemsByType.set(it.type, new Set());
    initItemsByType.get(it.type).add(id);
    if (it.type === "berry") initBerryItems += 1;
  }

  let initTotalE = 0;
  const initBodyE = new Map();
  for (const spec of initialConfig.bodies || []) {
    const L = spec.L ?? 100;
    const S = spec.S ?? 85;
    const alive = L > 0 && S > 10;
    const C = repairSim.computeCapacity(L, S);
    const E = alive ? Math.min(C, Math.max(0, spec.E ?? C)) : 0;
    initBodyE.set(spec.id, E);
    initTotalE += E;
  }

  // 1. Occupancy, bounds, lethal boundary, and per-body energy conservation
  const occupied = new Set();
  let sumCurrentE = 0;
  let sumIntakeE = 0;
  let sumSpentE = 0;
  let sumClippedE = 0;

  for (const b of state.bodies.values()) {
    const expectedInit = initBodyE.has(b.id) ? initBodyE.get(b.id) : null;
    if (expectedInit === null) {
      violations.push(`unexpected_body:${b.id}`);
      continue;
    }
    if (Math.abs(b.energyLedger.initial - expectedInit) > EPS) {
      violations.push(`body_initial_e_mismatch:${b.id}`);
    }
    const delta = Math.abs(
      expectedInit +
        b.energyLedger.intake -
        (b.E + b.energyLedger.spent + b.energyLedger.clippedOrLost)
    );
    if (delta > EPS) {
      violations.push(`body_energy_conservation:${b.id}`);
    }
    sumCurrentE += b.E;
    sumIntakeE += b.energyLedger.intake;
    sumSpentE += b.energyLedger.spent;
    sumClippedE += b.energyLedger.clippedOrLost;

    const load = repairSim.inventoryOf(state, b.id).length;
    if (!b.alive) {
      if (b.E !== 0 || b.C !== 0) violations.push(`dead_body_nonzero_ec:${b.id}`);
      if (load !== 0) violations.push(`dead_body_holding_items:${b.id}`);
      continue;
    }
    if (!(b.L > 0 && b.S > 10 && b.C > 0)) {
      violations.push(`alive_body_lethal_boundary:${b.id}`);
    }
    const k = `${b.x},${b.z}`;
    if (occupied.has(k)) violations.push(`tile_collision:${k}`);
    occupied.add(k);
    if (!isTilePassableWithoutBush(state, b.x, b.z)) {
      violations.push(`body_on_impassable:${b.id}`);
    }
    if (b.E < -EPS || b.E > b.C + EPS) {
      violations.push(`body_energy_out_of_bounds:${b.id}`);
    }
    if (load > b.capacity) {
      violations.push(`body_over_capacity:${b.id}`);
    }
  }

  for (const bodyId of initBodyE.keys()) {
    if (!state.bodies.has(bodyId)) violations.push(`missing_body:${bodyId}`);
  }

  const worldEDelta = Math.abs(
    initTotalE + sumIntakeE - (sumCurrentE + sumSpentE + sumClippedE)
  );
  if (worldEDelta > EPS) violations.push("world_energy_conservation");
  if (Math.abs(state.ledger.initialTotalE - initTotalE) > EPS) {
    violations.push("ledger_initial_e_mismatch");
  }

  // Cross-check energy totals directly against state.events
  let eventIntakeE = 0;
  let eventSpentE = 0;
  for (const ev of state.events || []) {
    if (ev.kind === "ate") {
      eventIntakeE += berryE;
      eventSpentE += sliceCost;
    } else if (ev.kind === "moved") {
      eventSpentE += sliceCost + moveCost;
    } else if (ev.kind === "harvested" || ev.kind === "picked_up") {
      eventSpentE += sliceCost;
    } else if (ev.kind === "blocked") {
      eventSpentE += sliceCost;
    } else if (ev.kind === "refused") {
      if (ev.reason !== "unauthorized" && ev.reason !== "no_energy") {
        eventSpentE += sliceCost;
      }
    }
  }
  if (Math.abs(eventIntakeE - sumIntakeE) > EPS) {
    violations.push("event_intake_e_mismatch");
  }
  if (Math.abs(eventSpentE - sumSpentE) > EPS) {
    violations.push("event_spent_e_mismatch");
  }

  // 2. Single-parent loc, valid ground placement, berry & non-berry conservation
  let onBushes = 0;
  let totalRegen = 0;
  for (const bush of state.bushes.values()) {
    if (bush.berries < 0 || bush.berries > bush.max) {
      violations.push(`bush_bounds:${bush.id}`);
    }
    onBushes += bush.berries;
    totalRegen += bush.regenerated;
  }

  let heldBerries = 0;
  let groundBerries = 0;
  let consumedBerries = 0;
  const currentNonBerryByType = new Map();

  for (const it of state.items.values()) {
    const loc = it.loc;
    if (!loc || !["body", "ground", "consumed"].includes(loc.kind)) {
      violations.push(`invalid_item_loc:${it.id}`);
      continue;
    }
    if (loc.kind === "body") {
      const holder = state.bodies.get(loc.id);
      if (!holder || !holder.alive) violations.push(`item_held_by_dead_or_missing:${it.id}`);
    } else if (loc.kind === "ground") {
      if (!isTilePassableWithoutBush(state, loc.x, loc.z)) {
        violations.push(`ground_item_impassable:${it.id}`);
      }
    } else if (loc.kind === "consumed" && it.type !== "berry") {
      violations.push(`non_edible_consumed:${it.id}`);
    }

    if (it.type === "berry") {
      if (loc.kind === "body") heldBerries += 1;
      else if (loc.kind === "ground") groundBerries += 1;
      else if (loc.kind === "consumed") consumedBerries += 1;
    } else {
      if (!currentNonBerryByType.has(it.type)) currentNonBerryByType.set(it.type, new Set());
      currentNonBerryByType.get(it.type).add(it.id);
    }
  }

  const berrySupply = initBushBerries + initBerryItems + totalRegen;
  const berryAccounted = onBushes + heldBerries + groundBerries + consumedBerries;
  if (berrySupply !== berryAccounted) {
    violations.push("berry_conservation_mismatch");
  }

  for (const [type, initSet] of initItemsByType.entries()) {
    if (type === "berry") continue;
    const curSet = currentNonBerryByType.get(type) || new Set();
    if (curSet.size !== initSet.size || [...initSet].some((id) => !curSet.has(id))) {
      violations.push(`non_berry_conservation:${type}`);
    }
  }
  for (const type of currentNonBerryByType.keys()) {
    if (!initItemsByType.has(type)) {
      violations.push(`conjured_item_type:${type}`);
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      initTotalE: round6(initTotalE),
      sumCurrentE: round6(sumCurrentE),
      sumIntakeE: round6(sumIntakeE),
      sumSpentE: round6(sumSpentE),
      sumClippedE: round6(sumClippedE),
      berrySupply,
      berryAccounted,
      onBushes,
      heldBerries,
      groundBerries,
      consumedBerries,
      totalRegen,
      nonBerryTypes: [...currentNonBerryByType.keys()].sort(),
    },
  };
}

module.exports = {
  canonicalize,
  buildSpawnLabelMap,
  completeStateSnapshot,
  completeStateDigest,
  verifyIndependentConservation,
};
