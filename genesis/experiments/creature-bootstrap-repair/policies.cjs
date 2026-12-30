// Deterministic test policy probes (NOT autonomous Creatures).
// Policies receive ONLY the deep-frozen local observation `obs` from sim.observe().
"use strict";

function tilePassableInObs(obs, dx, dz) {
  const tile = obs.tiles.find((t) => t.dx === dx && t.dz === dz);
  if (!tile || tile.terrain === "w") return false;
  if (obs.bushes.some((b) => b.dx === dx && b.dz === dz)) return false;
  if (obs.others.some((o) => o.dx === dx && o.dz === dz)) return false;
  return true;
}

function stepToward(dx, dz, obs) {
  const candidates = [];
  if (dx > 0) candidates.push(["east", 1, 0]);
  if (dx < 0) candidates.push(["west", -1, 0]);
  if (dz > 0) candidates.push(["south", 0, 1]);
  if (dz < 0) candidates.push(["north", 0, -1]);
  for (const [dir, sx, sz] of candidates) {
    const ok = obs.sense ? obs.sense[dir] : tilePassableInObs(obs, sx, sz);
    if (ok) return { op: "move", dir };
  }
  return { op: "wait" };
}

// Greedy local forager probe using observer-local refs.
function greedyForager({ eatThreshold = 55, wantMaterials = false, fallbackDir = null } = {}) {
  return function policy(obs) {
    const heldBerry = obs.inventory.find((it) => it.type === "berry");
    if (heldBerry && obs.self.S < eatThreshold) {
      return { op: "eat", itemRef: heldBerry.ref };
    }

    // 1. Harvest adjacent bush with berries
    const adjBush = obs.bushes.find((b) => Math.abs(b.dx) + Math.abs(b.dz) <= 1 && b.berries > 0);
    if (adjBush && obs.self.load < obs.self.capacity) {
      return { op: "harvest", bushRef: adjBush.ref };
    }

    // 2. Pick up adjacent material if configured
    if (wantMaterials && obs.self.load < obs.self.capacity) {
      const adjItem = obs.items.find((it) => Math.abs(it.dx) + Math.abs(it.dz) <= 1);
      if (adjItem) return { op: "pickup", itemRef: adjItem.ref };
    }

    // 3. Move toward nearest visible bush with berries
    const liveBushes = obs.bushes
      .filter((b) => b.berries > 0)
      .sort((a, b) => Math.abs(a.dx) + Math.abs(a.dz) - (Math.abs(b.dx) + Math.abs(b.dz)));
    if (liveBushes.length > 0 && obs.self.load < obs.self.capacity) {
      return stepToward(liveBushes[0].dx, liveBushes[0].dz, obs);
    }

    // 4. Move toward nearest visible ground item if configured
    if (wantMaterials && obs.self.load < obs.self.capacity && obs.items.length > 0) {
      const sorted = [...obs.items].sort(
        (a, b) => Math.abs(a.dx) + Math.abs(a.dz) - (Math.abs(b.dx) + Math.abs(b.dz))
      );
      return stepToward(sorted[0].dx, sorted[0].dz, obs);
    }

    // 5. Fallback fixed direction
    if (fallbackDir) {
      const d = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[fallbackDir];
      if (d && (obs.sense ? obs.sense[fallbackDir] : tilePassableInObs(obs, d[0], d[1]))) {
        return { op: "move", dir: fallbackDir };
      }
    }
    return { op: "wait" };
  };
}

// Fixed sequence probe for controlled counterfactuals / blind-operation tests.
function fixedSequence(actions) {
  let i = 0;
  return function policy() {
    return actions[i++] || { op: "wait" };
  };
}

module.exports = { greedyForager, fixedSequence, stepToward };
