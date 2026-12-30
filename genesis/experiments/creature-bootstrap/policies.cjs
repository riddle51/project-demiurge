// Deterministic test policy probes (NOT autonomous Creatures).
// Policies only receive the frozen local observation `obs` from sim.observe().
"use strict";

function stepToward(dx, dz, sense) {
  const candidates = [];
  if (dx > 0) candidates.push("east");
  if (dx < 0) candidates.push("west");
  if (dz > 0) candidates.push("south");
  if (dz < 0) candidates.push("north");
  for (const dir of candidates) {
    if (sense[dir]) return { op: "move", dir };
  }
  return { op: "wait" };
}

// Greedy local forager probe: eats held berry when S < eatThreshold, harvests adjacent non-empty bush,
// picks up adjacent material if wantMaterials, or steps toward nearest visible target.
function greedyForager({ eatThreshold = 55, wantMaterials = false, fallbackDir = null } = {}) {
  return function policy(obs) {
    const heldBerry = obs.inventory.find((it) => it.type === "berry");
    if (heldBerry && obs.self.S < eatThreshold) {
      return { op: "eat", item: heldBerry.id };
    }

    // 1. Harvest adjacent bush with berries
    const adjBush = obs.bushes.find((b) => Math.abs(b.dx) + Math.abs(b.dz) <= 1 && b.berries > 0);
    if (adjBush && obs.self.load < obs.self.capacity) {
      return { op: "harvest", bush: adjBush.id };
    }

    // 2. Pick up adjacent material if configured
    if (wantMaterials && obs.self.load < obs.self.capacity) {
      const adjItem = obs.items.find((it) => Math.abs(it.dx) + Math.abs(it.dz) <= 1);
      if (adjItem) return { op: "pickup", item: adjItem.id };
    }

    // 3. Move toward nearest visible bush with berries
    const liveBushes = obs.bushes
      .filter((b) => b.berries > 0)
      .sort((a, b) => Math.abs(a.dx) + Math.abs(a.dz) - (Math.abs(b.dx) + Math.abs(b.dz)));
    if (liveBushes.length > 0 && obs.self.load < obs.self.capacity) {
      return stepToward(liveBushes[0].dx, liveBushes[0].dz, obs.sense);
    }

    // 4. Move toward nearest visible ground item if configured
    if (wantMaterials && obs.self.load < obs.self.capacity && obs.items.length > 0) {
      const sorted = [...obs.items].sort(
        (a, b) => Math.abs(a.dx) + Math.abs(a.dz) - (Math.abs(b.dx) + Math.abs(b.dz))
      );
      return stepToward(sorted[0].dx, sorted[0].dz, obs.sense);
    }

    // 5. Fallback fixed direction if passable
    if (fallbackDir && obs.sense[fallbackDir]) {
      return { op: "move", dir: fallbackDir };
    }
    return { op: "wait" };
  };
}

// Fixed sequence probe: executes scripted intents tick-by-tick for controlled counterfactuals.
function fixedSequence(actions) {
  let i = 0;
  return function policy() {
    return actions[i++] || { op: "wait" };
  };
}

module.exports = { greedyForager, fixedSequence, stepToward };
