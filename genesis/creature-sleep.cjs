// Original offline protocol study. Provenance and limitations in SLEEP-STUDY.md.
"use strict";

const FORMAT = "genesis.creature.sleep-study.v1";
const CHECKPOINT = FORMAT + ".world";
const fields = ["ratio", "recovery", "threshold", "hungerStrength"];

function check(ok) {
  if (!ok) throw new Error("Invalid sleep study");
}

function validate(config) {
  const p = config.sleepStudy;
  check(config.hungerProjection === true && config.manufacturing && config.manufacturing.enabled !== false &&
    p && Object.keys(p).length === fields.length &&
    fields.every(k => Number.isFinite(p[k]) && p[k] > 0) && p.ratio <= 1);
}

// Blocking a new native turn is distinct from physically sleeping.
function waiting(state, id) {
  const s = state.sleep?.[id];
  if (!s) return null;
  if (s.phase !== "awake") return s.phase;
  return s.job === "ok" ? null : "compact_" + s.job;
}

// Bind to the complete closed actor-local prefix. No truncation or synthetic memory.
function request(turns, canonical, hash) {
  const last = turns.at(-1);
  const context = turns.flatMap(t => t.messages);
  const encoded = canonical(context);
  return { ticket: { wake: last.key, bytes: Buffer.byteLength(encoded), digest: hash(encoded) }, context };
}

function mockCompact(req, outcome, canonical, hash) {
  check(["ok", "failed", "unknown"].includes(outcome));
  const { ticket, context } = req;
  const encoded = canonical(context);
  check(ticket.digest === hash(encoded) && ticket.bytes === Buffer.byteLength(encoded));
  return { ticket, outcome };
}

// Trusted offline host supplies hearing samples at committed boundaries only.
// The exact same transition runs during journal replay.
function settle(state, { starts, hearing, replies }, hungry, canonical) {
  const p = state.config.sleepStudy;
  check(Array.isArray(hearing) && Array.isArray(replies) && Array.isArray(starts));
  const pulses = new Map();
  for (const { actorId, strength } of hearing) {
    check(state.bodies.has(actorId) && Number.isFinite(strength) && strength >= 0);
    if (strength > p.threshold) pulses.set(actorId, "hearing");
  }
  const accepted = [];
  for (const body of state.bodies.values()) {
    const id = body.id;
    const s = state.sleep[id];
    if (!s || s.phase === "dead") continue;
    if (!body.alive) {
      s.phase = "dead";
      s.job = "dead";
      continue;
    }
    if (s.phase === "deep") {
      const gain = Math.max(0, Math.min(p.recovery, body.C - body.E, s.target - body.E));
      body.E += gain;
      body.energyLedger.restored = (body.energyLedger.restored ?? 0) + gain;
      state.ledger.totalRestoredE += gain;
    }
    if (s.phase !== "awake") {
      const signal = hungry(body.S) && p.hungerStrength > p.threshold ? "hunger" : pulses.get(id);
      if (signal) wake(s, state.tick, signal);
    }
    if (s.job === "pending") {
      const matches = replies.filter(r => r && canonical(r.ticket) === canonical(s.ticket));
      if (matches.length) {
        const r = matches[0];
        s.job = matches.length === 1 && Object.keys(r).length === 2 &&
          ["ok", "failed", "unknown"].includes(r.outcome) ? r.outcome : "failed";
        accepted.push({ actorId: id, outcome: s.job });
        if (s.phase === "light" && s.job === "ok") s.phase = "deep";
      }
    }
    if (s.phase === "deep" && body.E >= s.target) wake(s, state.tick, "normal");
  }
  for (const ticket of starts) {
    const id = ticket.wake.actorId;
    const body = state.bodies.get(id);
    check(body?.alive && !waiting(state, id));
    const s = state.sleep[id] = { ticket, started: state.tick, target: body.C * p.ratio,
      phase: "light", job: "pending", wake: null };
    if (hungry(body.S) && p.hungerStrength > p.threshold) wake(s, state.tick, "hunger");
    else if (pulses.has(id)) wake(s, state.tick, "hearing");
  }
  state.journal.at(-1).sleep = structuredClone({ starts, hearing, replies });
  return accepted;
}

function wake(s, tick, reason) {
  s.phase = "awake";
  s.wake = { tick, reason };
}

module.exports = { FORMAT, CHECKPOINT, validate, waiting, request, mockCompact, settle };
