// Opt-in durable mock dispatcher/scheduler backed by built-in node:sqlite, directly driving
// promoted genesis/creature-world.cjs and genesis/creature-logos.cjs.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Directly consumes genesis/creature-world.cjs and genesis/creature-logos.cjs at
//   a5b184f3ffd5c6b198d9b3709e1bb040d876b0c5 and unmodified
//   genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs.
// - Adapted from isolated internal studies at FETCH_HEAD fd3fcc3021fd5ffe8218ebec11cf1e8f2f5cff61:
//   * multicreature-durable-wake (41aa73d): single SQLite head + separate mock_service table,
//     commit-before-send reservation, 7-field ticket binding, crash quarantine of uncertain
//     sent -> unknown without auto-retry, atomic settlement commit, and rollback on hard kill.
//   * passive-wake (ff21d2f): consecutive actor-local projectView bush-count edge detection and
//     two-threshold in-flight Wake supersession (strictly in-flight Wakes only; never interrupts
//     executing LOGOS VMs, compiling proposals, or physical craft jobs).
//   * interrupt-replacement (fd3fcc3): separate symbolic mock budget holds (distinct from
//     Creature energy E), deliberate-supersession-only replacement with suppressed implicit wait
//     (view.self.last from actual VM/settlement results only), and non-overwriting quarantine map
//     keyed by idempotencyKey.
// - Compared against SWM_HANDOFF (deferred semantic contract), PZ_PARALLEL (atomic step
//   settlement), and SWARM_STEP (bounded resumable VM execution).
// - Original project integration; built-in node:sqlite and node:crypto only, zero third-party
//   packages, zero edits to frozen experiments, zero model/provider API calls, zero research
//   citations in request payloads.
// - Single-active-owner scope: SQLite BEGIN IMMEDIATE serializes individual DB transactions,
//   NOT multi-step external dispatch across concurrent owners. Run recover() only after any
//   prior owner process has exited or been killed; a concurrent recover() can quarantine a
//   live owner's in-flight "sent" Wake or compiler ticket into "unknown" mid-dispatch.
"use strict";

const native = require("./creature-native.cjs");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const world = require("./creature-world.cjs");
const logos = require("./creature-logos.cjs");

const DISPATCHER_FORMAT = "genesis.creature.dispatcher.v1";
// Original offline control experiment. Distinct format fences older dispatcher writers.
const CONTROL_FORMAT = "genesis.creature.dispatcher.manual.v1";
const WAKE_STATUSES = new Set(["sent", "ready", "settled", "failed", "unknown", "dead"]);
const COMPILER_STATUSES = new Set(["staged", "sent", "ready", "settled", "unknown", "dead"]);
const WAKE_KEY_FIELDS = Object.freeze([
  "incarnationId",
  "runGeneration",
  "actorId",
  "jobId",
  "epoch",
  "kind",
  "idempotencyKey",
]);
const COMPILER_KEY_FIELDS = Object.freeze([...WAKE_KEY_FIELDS, "startedAt"]);
const MAX_ENVELOPE_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_TICKS_PER_WAKE = 24;
const DEFAULT_FUEL = 512;

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function deepClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function canonicalEqual(a, b) {
  return world.canonicalJson(a) === world.canonicalJson(b);
}

function requireCondition(cond, msg) {
  if (!cond) throw new Error(msg);
}

function hasExactKeys(obj, expectedKeys) {
  if (!isPlainObject(obj)) return false;
  const keys = Object.keys(obj);
  if (keys.length !== expectedKeys.length) return false;
  for (const k of expectedKeys) {
    if (!Object.hasOwn(obj, k)) return false;
  }
  return true;
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.length > 0;
}

function validateWakeKey(key) {
  requireCondition(hasExactKeys(key, WAKE_KEY_FIELDS), "Invalid wake key shape");
  requireCondition(isNonEmptyString(key.incarnationId), "Invalid wake incarnationId");
  requireCondition(Number.isSafeInteger(key.runGeneration) && key.runGeneration >= 1, "Invalid wake runGeneration");
  requireCondition(isNonEmptyString(key.actorId), "Invalid wake actorId");
  requireCondition(isNonEmptyString(key.jobId), "Invalid wake jobId");
  requireCondition(Number.isSafeInteger(key.epoch) && key.epoch >= 1, "Invalid wake epoch");
  requireCondition(key.kind === "wake_intent", "Invalid wake kind");
  requireCondition(isNonEmptyString(key.idempotencyKey), "Invalid wake idempotencyKey");
  return {
    incarnationId: key.incarnationId,
    runGeneration: key.runGeneration,
    actorId: key.actorId,
    jobId: key.jobId,
    epoch: key.epoch,
    kind: key.kind,
    idempotencyKey: key.idempotencyKey,
  };
}

function validateCompilerKey(key) {
  requireCondition(hasExactKeys(key, COMPILER_KEY_FIELDS), "Invalid compiler key shape");
  requireCondition(isNonEmptyString(key.incarnationId), "Invalid compiler incarnationId");
  requireCondition(Number.isSafeInteger(key.runGeneration) && key.runGeneration >= 1, "Invalid compiler runGeneration");
  requireCondition(isNonEmptyString(key.actorId), "Invalid compiler actorId");
  requireCondition(isNonEmptyString(key.jobId), "Invalid compiler jobId");
  requireCondition(Number.isSafeInteger(key.epoch) && key.epoch >= 1, "Invalid compiler epoch");
  requireCondition(key.kind === "compiler_proposal", "Invalid compiler kind");
  requireCondition(isNonEmptyString(key.idempotencyKey), "Invalid compiler idempotencyKey");
  requireCondition(Number.isSafeInteger(key.startedAt) && key.startedAt >= 0, "Invalid compiler startedAt");
  return {
    incarnationId: key.incarnationId,
    runGeneration: key.runGeneration,
    actorId: key.actorId,
    jobId: key.jobId,
    epoch: key.epoch,
    kind: key.kind,
    idempotencyKey: key.idempotencyKey,
    startedAt: key.startedAt,
  };
}

function validateWakeReceipt(receipt) {
  requireCondition(hasExactKeys(receipt, ["key", "program"]), "Invalid wake receipt shape");
  const key = validateWakeKey(receipt.key);
  const prog = receipt.program;
  requireCondition(isPlainObject(prog), "Invalid wake program");
  const pKeys = Object.keys(prog);
  requireCondition(
    pKeys.every((k) => k === "source" || k === "lang") && Object.hasOwn(prog, "source"),
    "Invalid wake program fields"
  );
  requireCondition(isNonEmptyString(prog.source), "Wake program source must be non-empty string");
  const lang = Object.hasOwn(prog, "lang") && prog.lang !== undefined ? prog.lang : "py";
  requireCondition(lang === "py" || lang === "js", "Wake program lang must be py or js");
  return { key, program: { source: prog.source, lang } };
}

function validateCompilerReceipt(receipt) {
  requireCondition(isPlainObject(receipt), "Invalid compiler receipt");
  const key = validateCompilerKey(receipt.key);
  const keys = Object.keys(receipt);
  requireCondition(keys.length === 2, "Invalid compiler receipt shape");
  if (Object.hasOwn(receipt, "error")) {
    requireCondition(receipt.error === true, "Compiler error flag must be strictly true");
    return { key, error: true };
  }
  requireCondition(Object.hasOwn(receipt, "raw") && typeof receipt.raw === "string", "Invalid compiler raw reply");
  return { key, raw: receipt.raw };
}

function isVmActive(runtime, actorId) {
  const proc = runtime.procs.get(actorId);
  return Boolean(proc && !["done", "return", "horizon", "fault"].includes(proc.status));
}

function detectLocalBushEdges(beforeView, afterView) {
  requireCondition(
    isPlainObject(beforeView) && isPlainObject(afterView) && afterView.tick === beforeView.tick + 1,
    "Local bush edge detection requires consecutive views"
  );
  const prior = new Map();
  for (const o of beforeView.nearby) {
    if (o.kind === "bush") prior.set(o.ref, o.count);
  }
  const edges = [];
  for (const o of afterView.nearby) {
    if (o.kind !== "bush") continue;
    if (prior.has(o.ref) && prior.get(o.ref) !== o.count) {
      edges.push({ tick: afterView.tick, ref: o.ref, count: o.count });
    }
  }
  edges.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  return edges;
}

function openStore(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;");
  return db;
}

function encodeEnvelope(head) {
  return JSON.stringify({
    payload: head,
    digest: world.sha256Hex(world.canonicalJson(head)),
  });
}

// Older v1 heads have no native turns. Once present, check the actor-local chain
// against the durable holds and the exact program waiting for or running in the VM.
function verifyNativeBindings(head, runtime) {
  if (head.nativeHistory === undefined) return;
  requireCondition(Array.isArray(head.nativeHistory), "Invalid native history");
  const lastEpoch = new Map();
  const ids = new Set();
  for (const turn of head.nativeHistory) {
    const key = validateWakeKey(turn.key);
    const hold = head.holds[key.idempotencyKey];
    requireCondition(hold && hold.source !== "human" && canonicalEqual(hold.key, key) &&
      key.epoch > (lastEpoch.get(key.actorId) ?? 0) && key.epoch <= head.wakeEpochs[key.actorId],
      "Invalid native turn identity");
    lastEpoch.set(key.actorId, key.epoch);
    const [user, assistant, tool] = turn.messages;
    const id = assistant.tool_calls[0].id;
    const identity = JSON.stringify([key.actorId, id]);
    requireCondition(turn.messages.length === 3 && user.role === "user" && assistant.role === "assistant" &&
      assistant.tool_calls.length === 1 && isNonEmptyString(id) && !ids.has(identity) &&
      tool.role === "tool" && tool.tool_call_id === id, "Invalid native message pairing");
    ids.add(identity);
  }
  for (const [actor, slot] of Object.entries(head.wakes)) {
    if (!slot?.native) continue;
    const run = slot.native;
    requireCondition(slot.key.epoch > (lastEpoch.get(actor) ?? 0), "Native turn already closed");
    if (slot.status !== "ready" && slot.status !== "settled") continue;
    const call = run.assistant.tool_calls[0];
    const spec = slot.status === "ready" ? slot.receipt.program : runtime.programSpecs.get(actor);
    requireCondition(!ids.has(JSON.stringify([actor, call.id])) && spec.lang === run.lang &&
      spec.source === JSON.parse(call.function.arguments).code, "Native program mismatch");
    if (slot.status === "settled") {
      requireCondition(isVmActive(runtime, actor) && runtime.wakes.get(actor) === run.installation,
        "Native VM mismatch");
    }
  }
}

function verifyHeadInvariants(head, runtime) {
  requireCondition(isPlainObject(head), "Head payload must be an object");
  requireCondition([DISPATCHER_FORMAT, CONTROL_FORMAT].includes(head.format), "Invalid dispatcher head format");
  requireCondition(isNonEmptyString(head.incarnationId), "Invalid head incarnationId");
  requireCondition(Number.isSafeInteger(head.runGeneration) && head.runGeneration >= 1, "Invalid head runGeneration");
  requireCondition(isPlainObject(head.wakeEpochs), "Invalid wakeEpochs");
  requireCondition(isPlainObject(head.compilerEpochs), "Invalid compilerEpochs");
  requireCondition(isPlainObject(head.wakes), "Invalid wakes");
  requireCondition(isPlainObject(head.compilers), "Invalid compilers");
  requireCondition(isPlainObject(head.holds), "Invalid holds");
  requireCondition(isPlainObject(head.quarantine), "Invalid quarantine");
  requireCondition(isPlainObject(head.sensedEdges), "Invalid sensedEdges");
  requireCondition(Array.isArray(head.settledLog), "Invalid settledLog");

  verifyNativeBindings(head, runtime);
  const bodyIds = new Set(runtime.state.bodies.keys());

  if (head.format === CONTROL_FORMAT) {
    requireCondition(hasExactKeys(head.control, [...bodyIds]) &&
      Object.values(head.control).every(value => value === null || isNonEmptyString(value)), "Invalid control");
  } else requireCondition(head.control === undefined, "Unexpected control");

  for (const [token, hold] of Object.entries(head.holds)) {
    const fields = ["key", "kind", "mockUnits", "reservedAtTick"];
    if (head.format === CONTROL_FORMAT && hold?.kind === "wake_intent") {
      fields.push("source");
      requireCondition(["human", "mock_model"].includes(hold.source), "Invalid Wake source");
    }
    requireCondition(hasExactKeys(hold, fields), `Invalid hold ${token}`);
    const key = hold.kind === "wake_intent" ? validateWakeKey(hold.key) : validateCompilerKey(hold.key);
    requireCondition(key.kind === hold.kind, `Hold kind mismatch ${token}`);
    requireCondition(key.idempotencyKey === token, `Hold token mismatch ${token}`);
    requireCondition(key.incarnationId === head.incarnationId, `Hold incarnation mismatch ${token}`);
    requireCondition(key.runGeneration === head.runGeneration, `Hold generation mismatch ${token}`);
    requireCondition(bodyIds.has(key.actorId), `Hold unknown actor ${key.actorId}`);
    requireCondition(hold.mockUnits === (hold.source === "human" ? 0 : 1), `Invalid mockUnits for ${token}`);
    requireCondition(Number.isSafeInteger(hold.reservedAtTick) && hold.reservedAtTick >= 0, `Invalid reservedAtTick ${token}`);
  }

  for (const [token, entry] of Object.entries(head.quarantine)) {
    requireCondition(isPlainObject(entry) && Object.hasOwn(entry, "key"), `Invalid quarantine ${token}`);
    const key = entry.key.kind === "wake_intent" ? validateWakeKey(entry.key) : validateCompilerKey(entry.key);
    requireCondition(key.idempotencyKey === token, `Quarantine token mismatch ${token}`);
    requireCondition(Object.hasOwn(head.holds, token) && canonicalEqual(head.holds[token].key, key),
      `Quarantine missing matching hold ${token}`);
  }

  for (const actorId of bodyIds) {
    requireCondition(Number.isSafeInteger(head.wakeEpochs[actorId]) && head.wakeEpochs[actorId] >= 0,
      `Invalid wakeEpoch for ${actorId}`);
    requireCondition(Number.isSafeInteger(head.compilerEpochs[actorId]) && head.compilerEpochs[actorId] >= 0,
      `Invalid compilerEpoch for ${actorId}`);
    requireCondition(Array.isArray(head.sensedEdges[actorId]), `Invalid sensedEdges for ${actorId}`);

    const wakeSlot = head.wakes[actorId];
    if (wakeSlot !== null) {
      requireCondition(isPlainObject(wakeSlot) && WAKE_STATUSES.has(wakeSlot.status),
        `Invalid wake slot for ${actorId}`);
      const key = validateWakeKey(wakeSlot.key);
      requireCondition(key.actorId === actorId, `Wake slot actor mismatch ${actorId}`);
      requireCondition(key.incarnationId === head.incarnationId && key.runGeneration === head.runGeneration,
        `Wake slot identity mismatch ${actorId}`);
      requireCondition(Object.hasOwn(head.holds, key.idempotencyKey) &&
        canonicalEqual(head.holds[key.idempotencyKey].key, key),
        `Wake slot missing matching hold ${actorId}`);
      if (head.format === CONTROL_FORMAT) {
        const human = head.holds[key.idempotencyKey].source === "human";
        requireCondition(human
          ? !wakeSlot.native && ["ready", "settled", "dead"].includes(wakeSlot.status)
          : !["sent", "ready"].includes(wakeSlot.status) || wakeSlot.native, "Invalid Wake origin");
      }
      if (wakeSlot.status === "ready") {
        requireCondition(wakeSlot.receipt !== null && canonicalEqual(wakeSlot.receipt.key, key),
          `Ready wake slot missing matching receipt ${actorId}`);
      }
      if (wakeSlot.status === "failed") {
        requireCondition(wakeSlot.receipt === null,
          `Failed wake slot must not retain receipt ${actorId}`);
      }
      if (wakeSlot.status === "unknown") {
        requireCondition(Object.hasOwn(head.quarantine, key.idempotencyKey),
          `Unknown wake slot missing quarantine entry ${actorId}`);
      }
    }

    const body = runtime.state.bodies.get(actorId);
    const compSlot = head.compilers[actorId];
    if (compSlot !== null) {
      requireCondition(isPlainObject(compSlot) && COMPILER_STATUSES.has(compSlot.status),
        `Invalid compiler slot for ${actorId}`);
      const key = validateCompilerKey(compSlot.key);
      requireCondition(key.actorId === actorId, `Compiler slot actor mismatch ${actorId}`);
      requireCondition(key.incarnationId === head.incarnationId && key.runGeneration === head.runGeneration,
        `Compiler slot identity mismatch ${actorId}`);
      requireCondition(Object.hasOwn(head.holds, key.idempotencyKey) &&
        canonicalEqual(head.holds[key.idempotencyKey].key, key),
        `Compiler slot missing matching hold ${actorId}`);
      if (compSlot.status === "ready") {
        requireCondition(compSlot.receipt !== null && canonicalEqual(compSlot.receipt.key, key),
          `Ready compiler slot missing matching receipt ${actorId}`);
      }
      if (compSlot.status === "unknown") {
        requireCondition(Object.hasOwn(head.quarantine, key.idempotencyKey),
          `Unknown compiler slot missing quarantine entry ${actorId}`);
      }
    }

    if (body.alive && body.job?.kind === "compiling") {
      requireCondition(compSlot !== null, `Compiling body ${actorId} missing compiler slot`);
      requireCondition(compSlot.key.startedAt === body.job.startedAt,
        `Compiler slot startedAt mismatch for ${actorId}`);
      requireCondition(["staged", "sent", "ready", "unknown"].includes(compSlot.status),
        `Invalid compiler slot status ${compSlot.status} for compiling body ${actorId}`);
    }
    if (compSlot !== null && ["staged", "sent", "ready"].includes(compSlot.status)) {
      requireCondition(body.alive && body.job?.kind === "compiling" && body.job.startedAt === compSlot.key.startedAt,
        `Active compiler slot ${compSlot.status} does not match compiling job for ${actorId}`);
    }
  }
}

function readHeadInTx(db) {
  const row = db.prepare("SELECT envelope FROM head WHERE id = 1").get();
  requireCondition(Boolean(row && typeof row.envelope === "string"), "Missing dispatcher head row");
  return decodeEnvelope(row.envelope);
}

function checkedEnvelope(head) {
  const encoded = encodeEnvelope(head);
  decodeEnvelope(encoded);
  return encoded;
}

function decodeEnvelope(encoded) {
  const env = world.parseStrictJson(encoded, MAX_ENVELOPE_BYTES);
  requireCondition(hasExactKeys(env, ["payload", "digest"]), "Invalid dispatcher envelope");
  requireCondition([DISPATCHER_FORMAT, CONTROL_FORMAT].includes(env.payload?.format), "Invalid dispatcher format");
  requireCondition(world.sha256Hex(world.canonicalJson(env.payload)) === env.digest,
    "Dispatcher head digest mismatch");
  const head = deepClone(env.payload);
  const runtime = logos.loadRuntimeCheckpoint(head.runtimeCheckpoint);
  verifyHeadInvariants(head, runtime);
  return { head, runtime };
}

function changeHead(db, updater, { onBeforeCommit = null } = {}) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const { head, runtime } = readHeadInTx(db);
    const previous = head.runtimeCheckpoint;
    const result = updater(head, runtime);
    // tick stages its checked size projection alongside the terminal turns.
    if (head.runtimeCheckpoint === previous) head.runtimeCheckpoint = logos.saveRuntimeCheckpoint(runtime);
    db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(checkedEnvelope(head));
    if (typeof onBeforeCommit === "function") onBeforeCommit();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    throw err;
  }
}

function recordMockAcceptance(db, key, request, receipt) {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "INSERT INTO mock_service(idempotency_key, kind, binding, request, receipt) VALUES (?, ?, ?, ?, ?)"
    ).run(
      key.idempotencyKey,
      key.kind,
      world.canonicalJson(key),
      world.canonicalJson(request),
      world.canonicalJson(receipt)
    );
    db.exec("COMMIT");
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    throw err;
  }
}

function verifyAgainstMockService(db, key, normalizedReceipt, requestDigest = null) {
  const row = db.prepare(
    "SELECT idempotency_key, kind, binding, request, receipt FROM mock_service WHERE idempotency_key = ?"
  ).get(key.idempotencyKey);
  requireCondition(Boolean(row), "mock mismatch");
  requireCondition(row.kind === key.kind, "mock mismatch");
  requireCondition(row.binding === world.canonicalJson(key), "mock mismatch");
  if (requestDigest !== null) requireCondition(world.sha256Hex(row.request) === requestDigest, "mock mismatch");
  const stored = world.parseStrictJson(row.receipt, MAX_ENVELOPE_BYTES);
  requireCondition(canonicalEqual(stored, normalizedReceipt), "mock mismatch");
  return stored;
}

function archiveQuarantine(head, slot, { superseded = false, reason = "unknown" } = {}) {
  const token = slot.key.idempotencyKey;
  if (!Object.hasOwn(head.quarantine, token)) {
    head.quarantine[token] = {
      status: "unknown",
      key: deepClone(slot.key),
      superseded: Boolean(superseded),
      reason,
      quarantinedAtTick: slot.supersededAtTick ?? slot.originTick ?? slot.key.startedAt ?? 0,
    };
  }
}

function initStore(dbPath, config, { maxTicksPerWake = DEFAULT_MAX_TICKS_PER_WAKE, fuel = DEFAULT_FUEL, manualControl = false } = {}) {
  const db = openStore(dbPath);
  try {
    db.exec(`
      CREATE TABLE head (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        envelope TEXT NOT NULL
      );
      CREATE TABLE mock_service (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        idempotency_key TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        binding TEXT NOT NULL,
        request TEXT NOT NULL,
        receipt TEXT NOT NULL
      );
    `);
    const runtime = logos.createCreatureRuntime(config, { maxTicksPerWake, fuel });
    const actorIds = [...runtime.state.bodies.keys()].sort();
    const incarnationId = crypto.randomUUID();
    const runGeneration = 1;
    const head = {
      format: manualControl === true ? CONTROL_FORMAT : DISPATCHER_FORMAT,
      ...(manualControl === true ? { control: Object.fromEntries(actorIds.map(id => [id, null])) } : {}),
      incarnationId,
      runGeneration,
      runtimeCheckpoint: logos.saveRuntimeCheckpoint(runtime),
      wakeEpochs: Object.fromEntries(actorIds.map((id) => [id, 0])),
      compilerEpochs: Object.fromEntries(actorIds.map((id) => [id, 0])),
      wakes: Object.fromEntries(actorIds.map((id) => [id, null])),
      compilers: Object.fromEntries(actorIds.map((id) => [id, null])),
      holds: {},
      quarantine: {},
      sensedEdges: Object.fromEntries(actorIds.map((id) => [id, []])),
      settledLog: [],
    };
    verifyHeadInvariants(head, runtime);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT INTO head(id, envelope) VALUES (1, ?)").run(checkedEnvelope(head));
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
    return { incarnationId, runGeneration };
  } finally {
    db.close();
  }
}

function allocateWake(head, runtime, actorId, source) {
  const epoch = head.wakeEpochs[actorId] + 1;
  head.wakeEpochs[actorId] = epoch;
  const key = {
    incarnationId: head.incarnationId,
    runGeneration: head.runGeneration,
    actorId,
    jobId: crypto.randomUUID(),
    epoch,
    kind: "wake_intent",
    idempotencyKey: `${head.incarnationId}/${actorId}/wake/${epoch}`,
  };
  requireCondition(!Object.hasOwn(head.holds, key.idempotencyKey), "already reserved");
  head.holds[key.idempotencyKey] = {
    key: deepClone(key),
    kind: "wake_intent",
    ...(head.format === CONTROL_FORMAT ? { source } : {}),
    mockUnits: source === "human" ? 0 : 1,
    reservedAtTick: runtime.state.tick,
  };
  return key;
}

// Intent to control is the only additional per-body state. Always derive
// readiness from the same persisted Wake, VM and job that the scheduler sees.
function controlState(head, runtime, actorId) {
  requireCondition(head.format === CONTROL_FORMAT, "manual control disabled");
  const body = runtime.state.bodies.get(actorId);
  requireCondition(body, "unknown actor");
  const slot = head.wakes[actorId];
  const token = head.control[actorId];
  let waiting = null;
  if (!body.alive) waiting = "dead";
  else if (!world.isReady(runtime.state, actorId)) {
    waiting = body.job?.kind === "compiling" ? "compiler_" + head.compilers[actorId].status
      : body.job?.kind ?? "cooldown";
  } else if (isVmActive(runtime, actorId)) waiting = "vm_active";
  else if (slot && !["settled", "failed"].includes(slot.status)) {
    waiting = slot.superseded ? "wake_superseded" : "wake_" + slot.status;
  }
  return { actorId, tick: runtime.state.tick, token, requested: token ? "human" : "soul", waiting,
    ...(token && !waiting ? { view: projectLocalReadOnly(runtime.state, runtime.spawns, actorId) } : {}) };
}

function inspectControl(db, actorId) {
  const { head, runtime } = inspectStore(db);
  return controlState(head, runtime, actorId);
}

// Historical projection has no ticket or control token and never runs a Wake.
function replayControl(db) {
  const { head, runtime } = inspectStore(db);
  requireCondition(head.format === CONTROL_FORMAT, "manual control disabled");
  return { source: "history_replay", state: world.replay(runtime.state.config, runtime.state.journal),
    settlements: head.settledLog };
}

function requestControl(db, actorId) {
  return changeHead(db, (head, runtime) => {
    const state = controlState(head, runtime, actorId);
    requireCondition(state.waiting !== "dead", "inactive actor");
    head.control[actorId] ??= crypto.randomUUID();
    return controlState(head, runtime, actorId);
  });
}

function releaseControl(db, actorId, token) {
  return changeHead(db, (head, runtime) => {
    const state = controlState(head, runtime, actorId);
    requireCondition(token && token === state.token, "stale control");
    head.control[actorId] = null;
    return controlState(head, runtime, actorId);
  });
}

// A local program needs no transport, model message, budget or compiler privilege.
// Admission and reservation are atomic. Installation still belongs to tick().
function submitHumanRun(db, { actorId, token, tick }, program) {
  return changeHead(db, (head, runtime) => {
    const state = controlState(head, runtime, actorId);
    requireCondition(token && token === state.token && tick === state.tick, "stale control");
    requireCondition(!state.waiting, state.waiting);
    const key = allocateWake(head, runtime, actorId, "human");
    const receipt = validateWakeReceipt({ key, program });
    requireCondition(Buffer.byteLength(JSON.stringify({ code: receipt.program.source })) <= 64 * 1024, "program too large");
    logos.compileSource(receipt.program);
    head.wakes[actorId] = { status: "ready", key, originTick: tick, receipt };
    return key;
  });
}

function reserveWake(db, actorId, options = {}) {
  return reserve(db, actorId, options, null);
}

function reserve(db, actorId, { replace = false, onBeforeCommit = null }, lang) {
  return changeHead(
    db,
    (head, runtime) => {
      const body = runtime.state.bodies.get(actorId);
      requireCondition(Boolean(body && body.alive), "inactive actor");
      requireCondition(world.isReady(runtime.state, actorId), "actor busy");
      requireCondition(!isVmActive(runtime, actorId), "vm active");

      if (head.format === CONTROL_FORMAT) {
        requireCondition(lang, "native Wake required");
        requireCondition(!head.control[actorId], "manual control requested");
      }
      const prev = head.wakes[actorId];
      if (replace) {
        requireCondition(
          Boolean(prev && prev.status === "unknown" && prev.superseded === true &&
            head.sensedEdges[actorId].length > 0),
          "no deliberate interruption"
        );
        const priorToken = prev.key.idempotencyKey;
        requireCondition(
          Object.hasOwn(head.holds, priorToken) && canonicalEqual(head.holds[priorToken].key, prev.key),
          "missing prior hold"
        );
        archiveQuarantine(head, prev, { superseded: true, reason: "superseded" });
      } else {
        requireCondition(!prev || prev.status === "settled" || prev.status === "failed", "occupied");
      }

      const view = deepClone(projectLocalReadOnly(runtime.state, runtime.spawns, actorId));
      const sensed = head.sensedEdges[actorId].splice(0);
      let request = { actorId, tick: runtime.state.tick, view, sensed };
      let user;
      if (lang) {
        head.nativeHistory ??= [];
        user = { role: "user", content: world.canonicalJson({ lang, view, sensed }) };
        request = { tools: [native.tool], messages: [...nativeMessages(head, actorId), user] };
      }

      const key = allocateWake(head, runtime, actorId, "mock_model");
      head.wakes[actorId] = {
        status: "sent",
        key: deepClone(key),
        originTick: runtime.state.tick,
        ...(lang ? { native: { lang, user } } : {}),
        requestDigest: world.sha256Hex(world.canonicalJson(request)),
        superseded: false,
        receipt: null,
      };
      return { key, request };
    },
    { onBeforeCommit }
  );
}

function nativeMessages(head, actorId) {
  return (head.nativeHistory ?? []).filter(turn => turn.key.actorId === actorId)
    .flatMap(turn => turn.messages);
}

function dispatchNativeWake(db, actorId, responder, { lang = "py", replace, onBeforeCommit, afterReserve } = {}) {
  requireCondition(lang === "py" || lang === "js", "Invalid native frontend");
  const { key, request } = reserve(db, actorId, { replace, onBeforeCommit }, lang);
  if (afterReserve) afterReserve(deepClone(key));
  let reply;
  try {
    reply = native.projectChoice(responder(world.deepFreeze(deepClone(request)), world.deepFreeze(deepClone(key))));
  } catch {
    reply = { status: "external_unknown" };
  }
  const receipt = { key, reply };
  recordMockAcceptance(db, key, request, receipt);
  return receipt;
}

// Called only inside the admission or terminal tick transaction. No recovery-time append.
function closeNative(head, slot, result) {
  const { user, assistant } = slot.native;
  const tool = {
    role: "tool",
    tool_call_id: assistant.tool_calls[0].id,
    content: JSON.stringify({ wake: slot.key.epoch, observedTick: slot.originTick, ...result }),
  };
  head.nativeHistory.push({ key: slot.key, messages: [user, assistant, tool] });
  delete slot.native;
}

function deliverNativeWakeReply(db, receipt, { onBeforeCommit = null } = {}) {
  requireCondition(hasExactKeys(receipt, ["key", "reply"]), "Invalid native receipt");
  const key = validateWakeKey(receipt.key);
  return changeHead(db, (head, runtime) => {
    const slot = head.wakes[key.actorId];
    requireCondition(runtime.state.bodies.get(key.actorId)?.alive && slot?.native &&
      slot.status === "sent" && canonicalEqual(slot.key, key), "inactive");
    const { reply } = verifyAgainstMockService(db, key, receipt, slot.requestDigest);
    const reject = reason => {
      slot.status = "failed";
      slot.failureReason = reason;
      delete slot.native;
      return { ...key, accepted: false, reason };
    };
    if (reply.status === "external_unknown") {
      slot.status = "unknown";
      archiveQuarantine(head, slot, { reason: reply.status });
      return { ...key, accepted: false, reason: reply.status };
    }
    if (reply.status !== "call") return reject(reply.status);
    const id = reply.assistant.tool_calls[0].id;
    if (head.nativeHistory.some(turn => turn.key.actorId === key.actorId &&
        turn.messages[2].tool_call_id === id)) return reject("duplicate_call_id");

    slot.native.assistant = deepClone(reply.assistant);
    const { program, error } = native.preflight(slot.native.assistant, slot.native.lang);
    if (error) {
      closeNative(head, slot, { status: "compile_error", error });
      return reject("compile_error");
    }
    slot.receipt = { key, program };
    slot.status = "ready";
    return { ...key, accepted: true };
  }, { onBeforeCommit });
}

function dispatchWake(db, actorId, mockWakeResponder, options = {}) {
  const { key, request } = reserveWake(db, actorId, {
    replace: Boolean(options.replace),
    onBeforeCommit: options.onBeforeCommit || null,
  });
  if (typeof options.afterReserve === "function") options.afterReserve(deepClone(key));
  const program = mockWakeResponder(
    world.deepFreeze(deepClone(request)),
    world.deepFreeze(deepClone(key))
  );
  const receipt = validateWakeReceipt({ key, program });
  recordMockAcceptance(db, key, request, receipt);
  return receipt;
}

function deliverWakeReply(db, receipt, { verifyMockService = false, onBeforeCommit = null } = {}) {
  const normalized = validateWakeReceipt(receipt);
  return changeHead(
    db,
    (head, runtime) => {
      const { key } = normalized;
      const actorId = key.actorId;
      const body = runtime.state.bodies.get(actorId);
      requireCondition(Boolean(body && body.alive), "inactive");
      const slot = head.wakes[actorId];
      requireCondition(Boolean(slot && !slot.native && slot.status === "sent"), "inactive");
      requireCondition(canonicalEqual(slot.key, key), "inactive");
      requireCondition(
        Object.hasOwn(head.holds, key.idempotencyKey) &&
          canonicalEqual(head.holds[key.idempotencyKey].key, key),
        "inactive"
      );
      if (verifyMockService) verifyAgainstMockService(db, key, normalized);
      try {
        logos.compileSource(normalized.program);
      } catch {
        slot.status = "failed";
        slot.failureReason = "invalid_program";
        slot.receipt = null;
        return { ...deepClone(key), accepted: false, reason: "invalid_program" };
      }
      slot.status = "ready";
      slot.receipt = deepClone(normalized);
      return { ...deepClone(key), accepted: true };
    },
    { onBeforeCommit }
  );
}

function dispatchCompiler(db, actorId, mockCompilerFn, { onBeforeCommit = null, afterMarkSent = null } = {}) {
  const { key, request } = changeHead(
    db,
    (head, runtime) => {
      const body = runtime.state.bodies.get(actorId);
      const slot = head.compilers[actorId];
      requireCondition(Boolean(body && body.alive && body.job?.kind === "compiling"), "not compiling");
      requireCondition(Boolean(slot && slot.status === "staged"), "not staged");
      requireCondition(slot.key.startedAt === body.job.startedAt, "ticket startedAt mismatch");
      requireCondition(
        Object.hasOwn(head.holds, slot.key.idempotencyKey) &&
          canonicalEqual(head.holds[slot.key.idempotencyKey].key, slot.key),
        "missing compiler hold"
      );
      slot.status = "sent";
      return { key: deepClone(slot.key), request: deepClone(slot.request) };
    },
    { onBeforeCommit }
  );
  if (typeof afterMarkSent === "function") afterMarkSent(deepClone(key));
  const res = mockCompilerFn(
    world.deepFreeze(deepClone(request)),
    world.deepFreeze(deepClone(key))
  );
  const rawReceipt = isPlainObject(res) && res.error === true
    ? { key, error: true }
    : { key, raw: res };
  const receipt = validateCompilerReceipt(rawReceipt);
  recordMockAcceptance(db, key, request, receipt);
  return receipt;
}

function deliverCompilerReply(db, receipt, { verifyMockService = false, onBeforeCommit = null } = {}) {
  const normalized = validateCompilerReceipt(receipt);
  return changeHead(
    db,
    (head, runtime) => {
      const { key } = normalized;
      const actorId = key.actorId;
      const body = runtime.state.bodies.get(actorId);
      requireCondition(Boolean(body && body.alive && body.job?.kind === "compiling"), "inactive");
      const slot = head.compilers[actorId];
      requireCondition(Boolean(slot && slot.status === "sent"), "inactive");
      requireCondition(canonicalEqual(slot.key, key), "inactive");
      requireCondition(body.job.startedAt === key.startedAt, "inactive");
      requireCondition(
        Object.hasOwn(head.holds, key.idempotencyKey) &&
          canonicalEqual(head.holds[key.idempotencyKey].key, key),
        "inactive"
      );
      if (verifyMockService || head.format === CONTROL_FORMAT) verifyAgainstMockService(db, key, normalized);
      slot.status = "ready";
      slot.receipt = deepClone(normalized);
      return deepClone(key);
    },
    { onBeforeCommit }
  );
}

function projectLocalReadOnly(state, spawns, bodyId) {
  return logos.projectLocalView({ state, spawns }, bodyId);
}

// World settlement is complete. Only project pending VM outcomes here. A failed
// size check may rebuild this projection, never re-run a policy or a world step.
function projectOutcomes(head, runtime) {
  const projected = { ...head, wakes: { ...head.wakes } };
  if (head.nativeHistory) projected.nativeHistory = head.nativeHistory.slice();
  for (const [actorId, current] of Object.entries(head.wakes)) {
    if (current?.status !== "settled" || current.vmError) continue;
    const slot = { ...current };
    projected.wakes[actorId] = slot;
    const proc = runtime.procs.get(actorId);
    if (slot.native) {
      const run = slot.native;
      requireCondition(proc && runtime.wakes.get(actorId) === run.installation, "lost native installation");
      const result = native.terminal(proc, run.startedTick, runtime.state.tick);
      if (result) closeNative(projected, slot, result);
    }
    if (proc?.status === "fault" && proc.error) slot.vmError = proc.error;
  }
  return projected;
}

function finishTick(head, runtime, changed, priorReturns) {
  function fault(id) {
    logos.confineProcFault(runtime.procs.get(id), "runtime_checkpoint_capacity");
    if (priorReturns.has(id)) runtime.returns.set(id, priorReturns.get(id));
    else runtime.returns.delete(id);
  }

  // A single string can already exceed the entire reader budget. Avoid
  // constructing multiple escaped copies in the checkpoint and tool history.
  for (const id of changed) {
    const proc = runtime.procs.get(id);
    if (proc && exceedsStringBudget(proc)) fault(id);
  }

  let candidates;
  for (;;) {
    const checkpoint = logos.saveRuntimeCheckpoint(runtime);
    if (Buffer.byteLength(checkpoint) <= logos.MAX_RUNTIME_BYTES) {
      const projected = projectOutcomes(head, runtime);
      projected.runtimeCheckpoint = checkpoint;
      if (Buffer.byteLength(encodeEnvelope(projected)) <= MAX_ENVELOPE_BYTES) {
        Object.assign(head, projected);
        return;
      }
    }

    // For aggregate overflow consider only growing VM state from this tick.
    // Never reclaim history, the journal, idle actors or prior return values.
    if (!candidates) {
      const before = vmSizes(head.runtimeCheckpoint);
      const after = vmSizes(checkpoint);
      candidates = [...changed].map(id => ({
        id, growth: (after.get(id) ?? 0) - (before.get(id) ?? 0),
      })).filter(({ id, growth }) => growth > 0 && runtime.procs.get(id)?.status !== "fault")
        .sort((a, b) => b.growth - a.growth);
    }
    requireCondition(candidates.length, "Dispatcher storage capacity exhausted");
    fault(candidates.shift().id);
  }
}

function vmSizes(checkpoint) {
  const { procs, returns } = JSON.parse(checkpoint).payload;
  const sizes = new Map(procs.map(row => [row.id, Buffer.byteLength(JSON.stringify(row))]));
  for (const [id, value] of returns) sizes.set(id, (sizes.get(id) ?? 0) + Buffer.byteLength(JSON.stringify(value)));
  return sizes;
}

function exceedsStringBudget(proc) {
  let remaining = logos.MAX_RUNTIME_BYTES;
  function visit(value) {
    if (typeof value === "string") remaining -= Buffer.byteLength(value);
    else if (value && typeof value === "object") return Object.values(value).some(visit);
    return remaining <= 0;
  }
  return visit([proc.frames, proc.stack, proc.returnValue, proc.pendingIntent, proc.error]);
}

function tick(db, { interventions = null, stimulus = null, onBeforeCommit = null } = {}) {
  let stimulusActors = null;
  if (stimulus !== null) {
    requireCondition(isPlainObject(stimulus), "Invalid stimulus config");
    requireCondition(typeof stimulus.strength === "number" && Number.isFinite(stimulus.strength),
      "Invalid stimulus strength");
    requireCondition(typeof stimulus.senseThreshold === "number" && Number.isFinite(stimulus.senseThreshold),
      "Invalid senseThreshold");
    requireCondition(typeof stimulus.interruptThreshold === "number" && Number.isFinite(stimulus.interruptThreshold),
      "Invalid interruptThreshold");
    requireCondition(stimulus.senseThreshold < stimulus.interruptThreshold, "threshold order");
    if (stimulus.actors !== undefined) {
      requireCondition(
        Array.isArray(stimulus.actors) && stimulus.actors.every((id) => isNonEmptyString(id)),
        "Invalid stimulus actors"
      );
      stimulusActors = new Set(stimulus.actors);
    }
  }

  return changeHead(
    db,
    (head, runtime) => {
      const openingTick = runtime.state.tick;
      const beforeViews = new Map();
      const actionsBefore = new Map();
      const readyBefore = new Map();

      for (const body of runtime.state.bodies.values()) {
        actionsBefore.set(body.id, runtime.actions.get(body.id));
        readyBefore.set(body.id, world.isReady(runtime.state, body.id));
        if (stimulus !== null && body.alive && (!stimulusActors || stimulusActors.has(body.id))) {
          beforeViews.set(body.id, projectLocalReadOnly(runtime.state, runtime.spawns, body.id));
        }
      }

      const compilerReplies = [];
      const admittedCompilerIds = new Set();
      for (const [actorId, slot] of Object.entries(head.compilers)) {
        if (!slot || slot.status !== "ready") continue;
        const body = runtime.state.bodies.get(actorId);
        requireCondition(Boolean(body && body.alive && body.job?.kind === "compiling"),
          `Ready compiler slot mismatch for ${actorId}`);
        requireCondition(body.job.startedAt === slot.key.startedAt,
          `Ready compiler startedAt mismatch for ${actorId}`);
        requireCondition(
          Object.hasOwn(head.holds, slot.key.idempotencyKey) &&
            canonicalEqual(head.holds[slot.key.idempotencyKey].key, slot.key),
          `Ready compiler hold mismatch for ${actorId}`
        );
        const rec = validateCompilerReceipt(slot.receipt);
        requireCondition(canonicalEqual(rec.key, slot.key), `Ready compiler receipt mismatch for ${actorId}`);
        compilerReplies.push(
          rec.error === true
            ? { id: actorId, startedAt: rec.key.startedAt, error: true }
            : { id: actorId, startedAt: rec.key.startedAt, raw: rec.raw }
        );
        admittedCompilerIds.add(actorId);
      }

      const consumedWakeIds = new Set();
      let stagingError = null;

      function actorPrograms(actorId) {
        const slot = head.wakes[actorId];
        if (!slot || slot.status !== "ready") return null;
        requireCondition(
          Object.hasOwn(head.holds, slot.key.idempotencyKey) &&
            canonicalEqual(head.holds[slot.key.idempotencyKey].key, slot.key),
          `Ready wake hold mismatch for ${actorId}`
        );
        const rec = validateWakeReceipt(slot.receipt);
        requireCondition(canonicalEqual(rec.key, slot.key), `Ready wake receipt mismatch for ${actorId}`);
        if (slot.native) {
          slot.native.installation = runtime.wakes.get(actorId) + 1;
          slot.native.startedTick = openingTick;
        }
        consumedWakeIds.add(actorId);
        return { source: rec.program.source, lang: rec.program.lang };
      }

      function submitCompiler(request, worldTicket) {
        try {
          const actorId = worldTicket.id;
          const startedAt = worldTicket.startedAt;
          requireCondition(startedAt === openingTick, "Compiler ticket tick mismatch");
          const prev = head.compilers[actorId];
          requireCondition(!prev || prev.status === "settled", "Compiler slot occupied");
          const epoch = head.compilerEpochs[actorId] + 1;
          head.compilerEpochs[actorId] = epoch;
          const key = {
            incarnationId: head.incarnationId,
            runGeneration: head.runGeneration,
            actorId,
            jobId: crypto.randomUUID(),
            epoch,
            kind: "compiler_proposal",
            idempotencyKey: `${head.incarnationId}/${actorId}/compiler/${epoch}`,
            startedAt,
          };
          requireCondition(!Object.hasOwn(head.holds, key.idempotencyKey), "already reserved");
          head.holds[key.idempotencyKey] = {
            key: deepClone(key),
            kind: "compiler_proposal",
            mockUnits: 1,
            reservedAtTick: startedAt,
          };
          head.compilers[actorId] = {
            status: "staged",
            key: deepClone(key),
            request: deepClone(request),
            receipt: null,
          };
        } catch (err) {
          stagingError = err;
          throw err;
        }
        return undefined;
      }

      const changed = new Set([...runtime.procs.keys()].filter(id => isVmActive(runtime, id)));
      const priorReturns = new Map(runtime.returns);
      logos.stepRuntime(runtime, actorPrograms, {
        interventions,
        submitCompiler,
        compilerReplies,
        preserveIdle: true,
      });
      if (stagingError) throw stagingError;

      for (const actorId of consumedWakeIds) {
        changed.add(actorId);
        const slot = head.wakes[actorId];
        slot.status = "settled";
        slot.settledAtTick = runtime.state.tick;
        slot.receipt = null;
      }

      for (const actorId of admittedCompilerIds) {
        const body = runtime.state.bodies.get(actorId);
        const slot = head.compilers[actorId];
        if (!body.alive) {
          slot.status = "dead";
          slot.deadReason = "starvation";
          slot.receipt = null;
        } else {
          slot.status = "settled";
          slot.settledAtTick = runtime.state.tick;
          slot.receipt = null;
        }
      }

      for (const body of runtime.state.bodies.values()) {
        if (!body.alive) {
          const wakeSlot = head.wakes[body.id];
          if (wakeSlot && ["sent", "ready", "unknown"].includes(wakeSlot.status)) {
            if (wakeSlot.status === "sent" || wakeSlot.status === "unknown") {
              archiveQuarantine(head, wakeSlot, {
                superseded: Boolean(wakeSlot.superseded),
                reason: wakeSlot.superseded ? "superseded" : "starvation",
              });
            }
            wakeSlot.status = "dead";
            wakeSlot.deadReason = "starvation";
            wakeSlot.receipt = null;
          }
          const compSlot = head.compilers[body.id];
          if (compSlot && ["staged", "sent", "ready", "unknown"].includes(compSlot.status)) {
            if (compSlot.status === "sent" || compSlot.status === "unknown") {
              archiveQuarantine(head, compSlot, { superseded: false, reason: "starvation" });
            }
            compSlot.status = "dead";
            compSlot.deadReason = "starvation";
            compSlot.receipt = null;
          }
          continue;
        }

        const acted = runtime.actions.get(body.id) > actionsBefore.get(body.id);
        const jobSettled = !readyBefore.get(body.id) && world.isReady(runtime.state, body.id);
        if (acted || jobSettled) {
          head.settledLog.push({
            actor: body.id,
            tick: runtime.state.tick,
            wakeEpoch: head.wakeEpochs[body.id],
            ...(head.format === CONTROL_FORMAT ? {
              source: head.holds[head.wakes[body.id].key.idempotencyKey].source,
            } : {}),
            result: deepClone(body.lastResult),
          });
        }
      }

      // Passive local sensing after world settlement in the same atomic commit.
      // Two thresholds apply strictly to in-flight Wakes; never to executing VMs or physical craft.
      const sensedNow = [];
      if (stimulus !== null) {
        for (const body of runtime.state.bodies.values()) {
          if (!body.alive || !beforeViews.has(body.id)) continue;
          const afterView = projectLocalReadOnly(runtime.state, runtime.spawns, body.id);
          const edges = detectLocalBushEdges(beforeViews.get(body.id), afterView);
          if (edges.length === 0 || stimulus.strength < stimulus.senseThreshold) continue;
          const queue = head.sensedEdges[body.id];
          for (const edge of edges) {
            if (!queue.some((e) => canonicalEqual(e, edge))) {
              queue.push(edge);
              sensedNow.push({ actor: body.id, ...edge });
            }
          }
          const wakeSlot = head.wakes[body.id];
          if (
            stimulus.strength >= stimulus.interruptThreshold &&
            wakeSlot &&
            wakeSlot.status === "sent" &&
            world.isReady(runtime.state, body.id) &&
            !isVmActive(runtime, body.id)
          ) {
            wakeSlot.status = "unknown";
            wakeSlot.superseded = true;
            wakeSlot.supersededAtTick = runtime.state.tick;
            archiveQuarantine(head, wakeSlot, { superseded: true, reason: "superseded" });
          }
        }
      }

      finishTick(head, runtime, changed, priorReturns);
      return {
        tick: runtime.state.tick,
        consumedWakes: [...consumedWakeIds].sort(),
        admittedCompilers: [...admittedCompilerIds].sort(),
        sensedNow,
      };
    },
    { onBeforeCommit }
  );
}

// Single-active-owner contract: call recover() ONLY after the previous owner process has exited
// or been killed. Concurrent recover() against a live owner can quarantine that owner's in-flight
// "sent" Wake or compiler ticket into "unknown" mid-dispatch.
function recover(db, { onBeforeCommit = null } = {}) {
  return changeHead(
    db,
    (head) => {
      const quarantined = [];
      for (const [actorId, slot] of Object.entries(head.wakes)) {
        if (slot && slot.status === "sent") {
          slot.status = "unknown";
          slot.superseded = false;
          archiveQuarantine(head, slot, { superseded: false, reason: "crash_uncertain" });
          quarantined.push({ kind: "wake_intent", actorId, idempotencyKey: slot.key.idempotencyKey });
        }
      }
      for (const [actorId, slot] of Object.entries(head.compilers)) {
        if (slot && slot.status === "sent") {
          slot.status = "unknown";
          archiveQuarantine(head, slot, { superseded: false, reason: "crash_uncertain" });
          quarantined.push({ kind: "compiler_proposal", actorId, idempotencyKey: slot.key.idempotencyKey });
        }
      }
      return { quarantined };
    },
    { onBeforeCommit }
  );
}

function inspectStore(db) {
  const { head, runtime } = readHeadInTx(db);
  return { head, runtime };
}

function inspectCreatureView(db, actorId) {
  const { head, runtime } = readHeadInTx(db);
  requireCondition(runtime.state.bodies.has(actorId), `Unknown actor: ${actorId}`);
  return world.deepFreeze({
    view: projectLocalReadOnly(runtime.state, runtime.spawns, actorId),
    sensed: deepClone(head.sensedEdges[actorId]),
  });
}

function listMockAcceptances(db) {
  return db
    .prepare("SELECT seq, idempotency_key, kind, binding, request, receipt FROM mock_service ORDER BY seq ASC")
    .all()
    .map((row) => ({
      seq: row.seq,
      idempotencyKey: row.idempotency_key,
      kind: row.kind,
      binding: world.parseStrictJson(row.binding, MAX_ENVELOPE_BYTES),
      request: world.parseStrictJson(row.request, MAX_ENVELOPE_BYTES),
      receipt: world.parseStrictJson(row.receipt, MAX_ENVELOPE_BYTES),
    }));
}

module.exports = {
  DISPATCHER_FORMAT,
  replayControl,
  inspectControl,
  requestControl,
  releaseControl,
  submitHumanRun,
  openStore,
  initStore,
  isVmActive,
  detectLocalBushEdges,
  reserveWake,
  dispatchWake,
  dispatchNativeWake,
  deliverNativeWakeReply,
  deliverWakeReply,
  dispatchCompiler,
  deliverCompilerReply,
  tick,
  recover,
  inspectStore,
  inspectCreatureView,
  listMockAcceptances,
  validateWakeKey,
  validateCompilerKey,
  validateWakeReceipt,
  validateCompilerReceipt,
};
