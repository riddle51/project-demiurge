// Original offline protocol study. Provenance and limitations in SLEEP-STUDY.md.
"use strict";

const FORMAT = "genesis.creature.sleep-study.v2";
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
function request(turns, canonical, hash, wake) {
  const context = turns.flatMap(t => t.messages);
  const encoded = canonical(context);
  return { ticket: { wake, bytes: Buffer.byteLength(encoded), digest: hash(encoded) }, context };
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
  const started = new Set();
  for (const [id, intent] of Object.entries(state.journal.at(-1).intents)) {
    const body = state.bodies.get(id);
    if (body?.alive && intent.op === "invoke" && intent.carrier === "self:rest" &&
        intent.method === "sleep" && body.lastResult?.op === "sleep" && body.lastResult.ok) started.add(id);
  }
  check(starts.length === started.size);
  for (const ticket of starts) {
    const key = ticket?.wake;
    check(started.delete(key?.actorId) && Object.keys(ticket).length === 3 && Object.keys(key).length === 7 &&
      key.kind === "wake_intent" && Number.isSafeInteger(key.epoch) && key.epoch > 0 &&
      Number.isSafeInteger(key.runGeneration) && key.runGeneration > 0 &&
      [key.actorId, key.incarnationId, key.jobId, key.idempotencyKey].every(k => typeof k === "string" && k) &&
      key.idempotencyKey === key.incarnationId + "/" + key.actorId + "/wake/" + key.epoch &&
      Number.isSafeInteger(ticket.bytes) && ticket.bytes >= 2 && /^[a-f0-9]{64}$/.test(ticket.digest));
  }
  const seen = new Set();
  for (const r of replies) {
    const id = r?.ticket?.wake?.actorId;
    const s = state.sleep[id];
    check(state.bodies.get(id)?.alive && s?.job === "pending" && !seen.has(id) && canonical(s.ticket) === canonical(r.ticket) &&
      Object.keys(r).length === 2 && ["ok", "failed", "unknown"].includes(r.outcome));
    seen.add(id);
  }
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
        s.job = r.outcome;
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
  // Only keep above-threshold samples that actually caused an awakening.
  const audible = hearing.filter(h => h.strength > p.threshold &&
    state.sleep[h.actorId]?.wake?.tick === state.tick && state.sleep[h.actorId].wake.reason === "hearing");
  state.journal.at(-1).sleep = structuredClone({ starts, hearing: audible, replies });
  return accepted;
}

function wake(s, tick, reason) {
  s.phase = "awake";
  s.wake = { tick, reason };
}

module.exports = { FORMAT, CHECKPOINT, validate, waiting, request, mockCompact, settle };
