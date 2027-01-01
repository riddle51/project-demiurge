// Opt-in durable mock dispatcher/scheduler backed by built-in node:sqlite, directly driving
// promoted genesis/creature-world.cjs and genesis/creature-logos.cjs.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Directly consumes genesis/creature-world.cjs, genesis/creature-logos.cjs,
//   genesis/creature-native.cjs, and unmodified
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
// - Opt-in manual control (manualControl: true, format genesis.creature.dispatcher.manual.v1):
//   integrated from 9e9e8f96fad532d1acc0a03cea31068e6a69554f / d6d9d8aa742b86304ec452f801dc30b282bf98d1.
//   Persists only a per-actor request token and derives readiness from existing Wake/VM/job state;
//   records source ("human" | "mock_model") and mockUnits (0 for human, 1 for mock_model) on holds.
// - Opt-in ledger history storage (historyStorage: "ledger", format genesis.creature.dispatcher.v2):
//   integrated from audited commit 880b3cf3337118553655bb33ad7715d4dff521e9 (based on bdbbccc).
//   Stores completed immutable native turns once in SQLite native_history inside the settlement or
//   compile-error transaction with SHA-256 per-actor and global chain digests verified against head,
//   and stores mock_service native request_ref prefix references reconstructed and verified against
//   the existing request digest and immutable per-hold requestDigest/requestMode anchors in head
//   (active native slots are also verified against canonical payload lang/originTick and streaming
//   prefix request digests at readStateInTx).
// - Opt-in combined manual control + ledger history storage
//   ({ manualControl: true, historyStorage: "ledger" }, format genesis.creature.dispatcher.manual.v2):
//   original project integration uniting both orthogonal axes via shared capability predicates
//   (hasManualControl, hasLedgerStorage) without duplicating scheduler or ledger logic. Human Wakes
//   carry source="human", mockUnits=0, zero mock_service rows, zero native_history turns, and no
//   ledger anchors; native mock Wakes carry source="mock_model", requestMode="ref", immutable
//   requestDigest anchors, and full ledger/request_ref parity; compiler proposals carry inline
//   requestDigest anchors verified against mock_service. Default v1, manual.v1, and v2 remain
//   mutually fenced, readable, and unchanged with no silent migration.
// - Opt-in combined manual control + ledger history storage + live-state world partitioning
//   ({ manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" }, format
//   genesis.creature.dispatcher.manual.v3): original project integration uniting manual.v2
//   (83da2f2d575f65860ade324be10d2f9d1592ef08) with live-state partitioning
//   (d8c5858e8f925d4eea7683318be9a1cedb1e4df3) via shared genesis/creature-live-store.cjs helpers.
//   Stores liveRuntimeCheckpoint (no runtimeCheckpoint, no live_head table) inside the single
//   authoritative head row alongside control, holds, wakes, compilers, quarantine, sensedEdges,
//   settledLog, and historyLedger. Every commit updates head, native_history, and all five world
//   archive tables (world_journal, world_events, archived_items, archived_refs, archived_conflicts)
//   in one SQLite BEGIN IMMEDIATE transaction. Default v1, manual.v1, v2, and manual.v2 remain
//   unchanged, readable/writable, and mutually fenced with no silent migration and unchanged
//   4 MiB runtime / 8 MiB envelope caps. Remaining growth in holds, settledLog, quarantine, active
//   VM state, and in-flight native.user payloads still counts toward the 8 MiB head ceiling.
// - Post-audit boundary hardening on manual.v3:
//   * Lossless canonical SQLite TEXT key encoding (liveStore.encodeSqliteTextKey/decodeSqliteTextKey)
//     for native_history.{actor_id,idempotency_key,tool_call_id}, mock_service.idempotency_key, and
//     all world archive TEXT keys (zero byte overhead on normal strings; preserves unpaired UTF-16
//     surrogates and literal "\x1bjson:" prefixes without touching v1/manual.v1/v2/manual.v2).
//   * Fail-closed full archive verification before advancing: recover() unconditionally runs
//     liveStore.verifyWorldArchiveInTx, and mutating entry points (changeHead, stepOfflineBatch)
//     run it once per opened handle (cached via WeakMap against archiveCursor, PRAGMA data_version,
//     total_changes(), and PRAGMA schema_version). Stamps are sampled strictly while holding the
//     active transaction lock before COMMIT and published only after COMMIT succeeds (zero
//     post-COMMIT SQL queries). External callbacks (onBeforeCommit, stepOfflineBatch) and any
//     rollback or lock conflict conservatively invalidate the cache so the next mutating call
//     re-verifies before advancing; callbacks running inside an active write transaction remain
//     trusted not to corrupt archive tables for the already-in-progress step itself. Fast read-only
//     inspect* helpers remain tail/bounds boundary checks only.
// - Trusted-host consistency scope: unkeyed SHA-256 digests enforce fail-closed internal
//   consistency under a trusted single-owner host; they are NOT a cryptographic guarantee against
//   a hostile writer with full SQLite write access who coherently rewrites and re-signs the whole
//   database.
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
const liveStore = require("./creature-live-store.cjs");

const DISPATCHER_FORMAT = "genesis.creature.dispatcher.v1";
// Original offline control experiment. Distinct formats fence older dispatcher writers.
const CONTROL_FORMAT = "genesis.creature.dispatcher.manual.v1";
const DISPATCHER_LEDGER_FORMAT = "genesis.creature.dispatcher.v2";
const CONTROL_LEDGER_FORMAT = "genesis.creature.dispatcher.manual.v2";
const CONTROL_PARTITIONED_FORMAT = "genesis.creature.dispatcher.manual.v3";
const SUPPORTED_FORMATS = new Set([
  DISPATCHER_FORMAT,
  CONTROL_FORMAT,
  DISPATCHER_LEDGER_FORMAT,
  CONTROL_LEDGER_FORMAT,
  CONTROL_PARTITIONED_FORMAT,
]);

function hasLedgerStorage(format) {
  return (
    format === DISPATCHER_LEDGER_FORMAT ||
    format === CONTROL_LEDGER_FORMAT ||
    format === CONTROL_PARTITIONED_FORMAT
  );
}

function hasManualControl(format) {
  return (
    format === CONTROL_FORMAT ||
    format === CONTROL_LEDGER_FORMAT ||
    format === CONTROL_PARTITIONED_FORMAT
  );
}

function hasPartitionedWorld(format) {
  return format === CONTROL_PARTITIONED_FORMAT;
}

const WORLD_STORAGE_MODES = new Set(["snapshot", "partitioned"]);
const WORLD_ARCHIVE_TABLES = Object.freeze({
  world_journal: Object.freeze(["tick", "entry", "chain_digest"]),
  world_events: Object.freeze(["seq", "tick", "entry", "chain_digest"]),
  archived_items: Object.freeze(["seq", "item_id", "retired_at_tick", "kind", "entry", "chain_digest"]),
  archived_refs: Object.freeze(["seq", "body_id", "local_ref", "world_id", "retired_at_tick", "chain_digest"]),
  archived_conflicts: Object.freeze(["seq", "target_key", "count", "retired_at_tick", "chain_digest"]),
});

const MOCK_REQUEST_REF_FORMAT = "genesis.creature.mock_request_ref.v1";
const NATIVE_TOOLS_VERSION = "genesis.native.run_tool.v1";
const NATIVE_TOOLS_CANONICAL = world.canonicalJson([native.tool]);
const NATIVE_TOOLS_DIGEST = world.sha256Hex(NATIVE_TOOLS_CANONICAL);
const NATIVE_REQ_PREFIX = '{"messages":[';
const NATIVE_REQ_SUFFIX = `],"tools":${NATIVE_TOOLS_CANONICAL}}`;
const EMPTY_CHAIN_DIGEST = world.sha256Hex("genesis.native_history.empty.v1");
const HISTORY_STORAGE_MODES = new Set(["inline", "ledger"]);
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const V1_MOCK_SERVICE_COLS = Object.freeze(["seq", "idempotency_key", "kind", "binding", "request", "receipt"]);
const V2_MOCK_SERVICE_COLS = Object.freeze(["seq", "idempotency_key", "kind", "binding", "request", "request_ref", "receipt"]);
const V2_NATIVE_HISTORY_COLS = Object.freeze([
  "seq",
  "actor_id",
  "actor_seq",
  "epoch",
  "idempotency_key",
  "tool_call_id",
  "turn_json",
  "turn_digest",
  "actor_chain_digest",
  "global_chain_digest",
]);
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

function isSha256Hex(v) {
  return typeof v === "string" && SHA256_HEX_RE.test(v);
}

function isValidUserMessage(msg) {
  return hasExactKeys(msg, ["role", "content"]) && msg.role === "user" && typeof msg.content === "string";
}

function createNativePrefixHash() {
  return crypto.createHash("sha256").update(NATIVE_REQ_PREFIX, "utf8");
}

function finalizeNativeRequestDigest(prefixHash, userMsg) {
  return prefixHash
    .copy()
    .update(world.canonicalJson(userMsg), "utf8")
    .update(NATIVE_REQ_SUFFIX, "utf8")
    .digest("hex");
}

function parseNativeUserPayload(user, errMsg = "Invalid native user payload") {
  requireCondition(isValidUserMessage(user), errMsg);
  const payload = world.parseStrictJson(user.content, MAX_ENVELOPE_BYTES);
  requireCondition(hasExactKeys(payload, ["lang", "sensed", "view"]), errMsg);
  requireCondition(
    (payload.lang === "py" || payload.lang === "js") &&
      Array.isArray(payload.sensed) &&
      isPlainObject(payload.view),
    errMsg
  );
  requireCondition(world.canonicalJson(payload) === user.content, errMsg);
  return payload;
}

function validateNativeAssistant(assistant, errMsg = "Invalid native assistant") {
  requireCondition(
    hasExactKeys(assistant, ["role", "content", "tool_calls"]) &&
      assistant.role === "assistant" &&
      assistant.content === null &&
      Array.isArray(assistant.tool_calls) &&
      assistant.tool_calls.length === 1,
    errMsg
  );
  const call = assistant.tool_calls[0];
  requireCondition(
    hasExactKeys(call, ["id", "type", "function"]) &&
      call.type === "function" &&
      isNonEmptyString(call.id) &&
      call.id.trim().length > 0 &&
      [...call.id].length <= 256,
    errMsg
  );
  const fn = call.function;
  requireCondition(
    hasExactKeys(fn, ["name", "arguments"]) &&
      fn.name === "run" &&
      typeof fn.arguments === "string",
    errMsg
  );
  const args = world.parseStrictJson(fn.arguments, 64 * 1024);
  requireCondition(hasExactKeys(args, ["code"]) && isNonEmptyString(args.code) && args.code.trim().length > 0, errMsg);
  return { callId: call.id, code: args.code };
}

function createEmptyHistoryLedger(actorIds) {
  return {
    count: 0,
    digest: EMPTY_CHAIN_DIGEST,
    actors: Object.fromEntries(
      actorIds.map((id) => [id, { count: 0, lastEpoch: 0, digest: EMPTY_CHAIN_DIGEST }])
    ),
  };
}

function computeActorChainDigest(prevDigest, actorId, actorSeq, key, toolCallId, turnDigest) {
  return world.sha256Hex(
    world.canonicalJson({
      prev: prevDigest,
      actorId,
      actorSeq,
      epoch: key.epoch,
      idempotencyKey: key.idempotencyKey,
      toolCallId,
      turnDigest,
    })
  );
}

function computeGlobalChainDigest(prevDigest, seq, actorId, actorSeq, key, toolCallId, turnDigest) {
  return world.sha256Hex(
    world.canonicalJson({
      prev: prevDigest,
      seq,
      actorId,
      actorSeq,
      epoch: key.epoch,
      idempotencyKey: key.idempotencyKey,
      toolCallId,
      turnDigest,
    })
  );
}

function exactColumnNames(actual, expected) {
  return actual.length === expected.length && expected.every((name, idx) => actual[idx] === name);
}

function verifySchemaForFormat(db, format) {
  requireCondition(SUPPORTED_FORMATS.has(format), "Invalid dispatcher format");
  const hasTable = (name) => Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
  requireCondition(!hasTable("live_head"), "Unexpected live_head table in dispatcher store");
  const hasNativeHistory = hasTable("native_history");
  const mockCols = db.prepare("PRAGMA table_info(mock_service)").all().map((row) => row.name);
  if (!hasLedgerStorage(format)) {
    requireCondition(!hasNativeHistory, "Unexpected native_history table for inline dispatcher store");
    requireCondition(exactColumnNames(mockCols, V1_MOCK_SERVICE_COLS), "Invalid v1 mock_service schema");
  } else {
    requireCondition(hasNativeHistory, "Missing native_history table for ledger dispatcher store");
    const ledgerCols = db.prepare("PRAGMA table_info(native_history)").all().map((row) => row.name);
    requireCondition(exactColumnNames(ledgerCols, V2_NATIVE_HISTORY_COLS), "Invalid v2 native_history schema");
    requireCondition(exactColumnNames(mockCols, V2_MOCK_SERVICE_COLS), "Invalid v2 mock_service schema");
  }
  const partitioned = hasPartitionedWorld(format);
  for (const [table, expectedCols] of Object.entries(WORLD_ARCHIVE_TABLES)) {
    const exists = hasTable(table);
    if (!partitioned) {
      requireCondition(!exists, `Unexpected world archive table ${table}`);
    } else {
      requireCondition(exists, `Missing world archive table ${table}`);
      const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
      requireCondition(exactColumnNames(cols, expectedCols), `Invalid ${table} schema`);
    }
  }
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

function verifyNativeSlots(head, runtime, lastEpochForActor, isCallIdUsed) {
  for (const [actor, slot] of Object.entries(head.wakes)) {
    if (!slot?.native) continue;
    const run = slot.native;
    requireCondition(slot.key.epoch > lastEpochForActor(actor), "Native turn already closed");
    if (slot.status !== "ready" && slot.status !== "settled") continue;
    requireCondition(
      isPlainObject(run.assistant) && Array.isArray(run.assistant.tool_calls) && run.assistant.tool_calls.length === 1,
      "Native program mismatch"
    );
    const call = run.assistant.tool_calls[0];
    const spec = slot.status === "ready" ? slot.receipt.program : runtime.programSpecs.get(actor);
    requireCondition(
      isNonEmptyString(call?.id) && !isCallIdUsed(actor, call.id) &&
        Boolean(spec) && spec.lang === run.lang &&
        spec.source === JSON.parse(call.function.arguments).code,
      "Native program mismatch"
    );
    if (slot.status === "settled") {
      requireCondition(
        isVmActive(runtime, actor) && runtime.wakes.get(actor) === run.installation,
        "Native VM mismatch"
      );
    }
  }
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
  verifyNativeSlots(head, runtime, (actor) => lastEpoch.get(actor) ?? 0, (actor, id) => ids.has(JSON.stringify([actor, id])));
}

function validateHistoryLedgerMeta(head, runtime) {
  requireCondition(head.nativeHistory === undefined, "v2 ledger head must not embed nativeHistory");
  const ledger = head.historyLedger;
  requireCondition(hasExactKeys(ledger, ["actors", "count", "digest"]), "Invalid historyLedger metadata");
  requireCondition(Number.isSafeInteger(ledger.count) && ledger.count >= 0, "Invalid historyLedger count");
  requireCondition(isSha256Hex(ledger.digest), "Invalid historyLedger digest");
  if (ledger.count === 0) {
    requireCondition(ledger.digest === EMPTY_CHAIN_DIGEST, "Invalid empty historyLedger digest");
  }
  const actorIds = [...runtime.state.bodies.keys()].sort();
  requireCondition(hasExactKeys(ledger.actors, actorIds), "Invalid historyLedger actors");
  let totalCount = 0;
  for (const actorId of actorIds) {
    const meta = ledger.actors[actorId];
    requireCondition(hasExactKeys(meta, ["count", "digest", "lastEpoch"]), `Invalid historyLedger actor ${actorId}`);
    requireCondition(Number.isSafeInteger(meta.count) && meta.count >= 0, `Invalid historyLedger count ${actorId}`);
    requireCondition(
      Number.isSafeInteger(meta.lastEpoch) && meta.lastEpoch >= 0 && meta.lastEpoch <= head.wakeEpochs[actorId],
      `Invalid historyLedger lastEpoch ${actorId}`
    );
    requireCondition(isSha256Hex(meta.digest), `Invalid historyLedger digest ${actorId}`);
    if (meta.count === 0) {
      requireCondition(
        meta.lastEpoch === 0 && meta.digest === EMPTY_CHAIN_DIGEST,
        `Invalid empty historyLedger actor ${actorId}`
      );
    } else {
      requireCondition(meta.lastEpoch >= 1, `Invalid non-empty historyLedger lastEpoch ${actorId}`);
    }
    totalCount += meta.count;
  }
  requireCondition(totalCount === ledger.count, "historyLedger count mismatch");
}

function verifyActiveLedgerNativeSlotMeta(head, runtime, actorId, wakeSlot, wakeHold) {
  if (wakeHold.requestMode === "inline") {
    requireCondition(wakeSlot.native === undefined, `Inline wake slot must not carry native payload ${actorId}`);
    return;
  }
  if (wakeSlot.status === "sent" || wakeSlot.status === "ready") {
    requireCondition(isPlainObject(wakeSlot.native), `Native wake slot missing payload ${actorId}`);
  } else if (wakeSlot.status === "failed") {
    requireCondition(wakeSlot.native === undefined, `Failed native wake slot must clear payload ${actorId}`);
  } else if (wakeSlot.status === "settled") {
    requireCondition(
      Boolean(wakeSlot.native) === isVmActive(runtime, actorId),
      `Settled native wake slot payload mismatch ${actorId}`
    );
  }
  if (wakeSlot.native === undefined) return;
  const run = wakeSlot.native;
  requireCondition(isPlainObject(run), `Invalid native slot payload ${actorId}`);
  requireCondition(
    wakeSlot.key.epoch > head.historyLedger.actors[actorId].lastEpoch,
    "Native turn already closed"
  );
  const validShape =
    wakeSlot.status === "sent"
      ? hasExactKeys(run, ["lang", "user"])
      : wakeSlot.status === "ready"
        ? hasExactKeys(run, ["assistant", "lang", "user"])
        : wakeSlot.status === "settled"
          ? hasExactKeys(run, ["assistant", "installation", "lang", "startedTick", "user"])
          : hasExactKeys(run, ["lang", "user"]) ||
            hasExactKeys(run, ["assistant", "lang", "user"]) ||
            hasExactKeys(run, ["assistant", "installation", "lang", "startedTick", "user"]);
  requireCondition(validShape, `Invalid native slot shape ${actorId}`);
  requireCondition(run.lang === "py" || run.lang === "js", `Invalid native slot lang ${actorId}`);
  const userPayload = parseNativeUserPayload(run.user, "Invalid native slot user payload");
  requireCondition(userPayload.lang === run.lang, "Native slot lang mismatch");
  requireCondition(userPayload.view.tick === wakeSlot.originTick, "Native slot originTick mismatch");
  if (Object.hasOwn(run, "assistant")) {
    const { code } = validateNativeAssistant(run.assistant, "Native program mismatch");
    if (wakeSlot.status === "ready") {
      const rec = validateWakeReceipt(wakeSlot.receipt);
      requireCondition(rec.program.lang === run.lang && rec.program.source === code, "Native program mismatch");
    } else if (wakeSlot.status === "settled") {
      requireCondition(wakeSlot.receipt === null, `Settled native wake must not retain receipt ${actorId}`);
      requireCondition(
        Number.isSafeInteger(run.installation) && run.installation >= 1,
        `Invalid native slot installation ${actorId}`
      );
      requireCondition(
        Number.isSafeInteger(run.startedTick) &&
          run.startedTick >= wakeSlot.originTick &&
          run.startedTick <= runtime.state.tick,
        `Invalid native slot startedTick ${actorId}`
      );
      const spec = runtime.programSpecs.get(actorId);
      requireCondition(Boolean(spec) && spec.lang === run.lang && spec.source === code, "Native program mismatch");
      requireCondition(
        isVmActive(runtime, actorId) && runtime.wakes.get(actorId) === run.installation,
        "Native VM mismatch"
      );
    }
  }
}

function loadAndVerifyLedger(db, head, runtime) {
  const rows = db.prepare(
    "SELECT seq, actor_id, actor_seq, epoch, idempotency_key, tool_call_id, turn_json, turn_digest, actor_chain_digest, global_chain_digest FROM native_history ORDER BY seq ASC"
  ).all();
  requireCondition(rows.length === head.historyLedger.count, "native_history row count mismatch");

  const actorIds = [...runtime.state.bodies.keys()].sort();
  const seenCount = new Map(actorIds.map((id) => [id, 0]));
  const seenEpoch = new Map(actorIds.map((id) => [id, 0]));
  const prevActorDigest = new Map(actorIds.map((id) => [id, EMPTY_CHAIN_DIGEST]));
  const byActor = new Map(actorIds.map((id) => [id, []]));
  const actorChainDigests = new Map(actorIds.map((id) => [id, [EMPTY_CHAIN_DIGEST]]));
  const actorReqHash = new Map(actorIds.map((id) => [id, createNativePrefixHash()]));
  const actorPrefixHashes = new Map(actorIds.map((id) => [id, [actorReqHash.get(id).copy()]]));
  const callIds = new Set();
  const byIdempotencyKey = new Map();
  const turns = [];
  let prevGlobalDigest = EMPTY_CHAIN_DIGEST;

  const partitioned = hasPartitionedWorld(head.format);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowActorId = partitioned ? liveStore.decodeSqliteTextKey(row.actor_id, MAX_ENVELOPE_BYTES) : row.actor_id;
    const rowIdempotencyKey = partitioned ? liveStore.decodeSqliteTextKey(row.idempotency_key, MAX_ENVELOPE_BYTES) : row.idempotency_key;
    const rowToolCallId = partitioned ? liveStore.decodeSqliteTextKey(row.tool_call_id, MAX_ENVELOPE_BYTES) : row.tool_call_id;
    requireCondition(row.seq === i + 1, "native_history sequence mismatch");
    requireCondition(byActor.has(rowActorId), "native_history unknown actor");
    const expectedActorSeq = seenCount.get(rowActorId) + 1;
    requireCondition(row.actor_seq === expectedActorSeq, "native_history actor_seq mismatch");
    requireCondition(typeof row.turn_json === "string", "native_history turn_json must be string");

    const turn = world.parseStrictJson(row.turn_json, MAX_ENVELOPE_BYTES);
    requireCondition(hasExactKeys(turn, ["key", "messages"]), "native_history invalid turn shape");
    requireCondition(Array.isArray(turn.messages) && turn.messages.length === 3, "native_history invalid messages");
    const [user, assistant, tool] = turn.messages;
    const keyCanon = world.canonicalJson(turn.key);
    const userCanon = world.canonicalJson(user);
    const assistantCanon = world.canonicalJson(assistant);
    const toolCanon = world.canonicalJson(tool);
    const turnMessagesInner = `${userCanon},${assistantCanon},${toolCanon}`;
    requireCondition(
      `{"key":${keyCanon},"messages":[${turnMessagesInner}]}` === row.turn_json,
      "native_history non-canonical turn_json"
    );
    const turnDigest = world.sha256Hex(row.turn_json);
    requireCondition(row.turn_digest === turnDigest, "native_history turn_digest mismatch");

    const key = validateWakeKey(turn.key);
    requireCondition(
      key.actorId === rowActorId &&
        key.epoch === row.epoch &&
        key.idempotencyKey === rowIdempotencyKey &&
        key.incarnationId === head.incarnationId &&
        key.runGeneration === head.runGeneration,
      "native_history turn identity mismatch"
    );
    const hold = head.holds[key.idempotencyKey];
    requireCondition(
      hold && hold.kind === "wake_intent" && hold.source !== "human" &&
        hold.requestMode === "ref" && canonicalEqual(hold.key, key),
      "native_history missing matching hold"
    );
    requireCondition(
      key.epoch > seenEpoch.get(key.actorId) && key.epoch <= head.wakeEpochs[key.actorId],
      "native_history turn epoch out of order"
    );

    requireCondition(isValidUserMessage(user), "native_history invalid user message");
    const { callId: id } = validateNativeAssistant(assistant, "native_history invalid assistant message");
    requireCondition(id === rowToolCallId, "native_history tool_call_id mismatch");
    requireCondition(
      hasExactKeys(tool, ["role", "tool_call_id", "content"]) &&
        tool.role === "tool" &&
        tool.tool_call_id === id &&
        typeof tool.content === "string",
      "native_history invalid tool message"
    );
    const callIdentity = JSON.stringify([key.actorId, id]);
    requireCondition(!callIds.has(callIdentity), "native_history duplicate tool_call_id");
    callIds.add(callIdentity);

    const runningHash = actorReqHash.get(rowActorId);
    const closedReqDigest = runningHash
      .copy()
      .update(userCanon, "utf8")
      .update(NATIVE_REQ_SUFFIX, "utf8")
      .digest("hex");
    requireCondition(closedReqDigest === hold.requestDigest, "native_history request digest mismatch");

    const expectedActorChain = computeActorChainDigest(
      prevActorDigest.get(rowActorId),
      rowActorId,
      expectedActorSeq,
      key,
      id,
      turnDigest
    );
    requireCondition(row.actor_chain_digest === expectedActorChain, "native_history actor_chain_digest mismatch");

    const expectedGlobalChain = computeGlobalChainDigest(
      prevGlobalDigest,
      row.seq,
      rowActorId,
      expectedActorSeq,
      key,
      id,
      turnDigest
    );
    requireCondition(row.global_chain_digest === expectedGlobalChain, "native_history global_chain_digest mismatch");

    runningHash.update(turnMessagesInner, "utf8").update(",", "utf8");
    seenCount.set(rowActorId, expectedActorSeq);
    seenEpoch.set(rowActorId, key.epoch);
    prevActorDigest.set(rowActorId, expectedActorChain);
    prevGlobalDigest = expectedGlobalChain;
    actorChainDigests.get(rowActorId).push(expectedActorChain);
    actorPrefixHashes.get(rowActorId).push(runningHash.copy());
    byActor.get(rowActorId).push({
      seq: row.seq,
      actorSeq: expectedActorSeq,
      turn,
      turnDigest,
      actorChainDigest: expectedActorChain,
    });
    byIdempotencyKey.set(key.idempotencyKey, {
      seq: row.seq,
      actorSeq: expectedActorSeq,
      actorId: rowActorId,
      turn,
    });
    turns.push(turn);
  }

  requireCondition(prevGlobalDigest === head.historyLedger.digest, "native_history global digest mismatch");
  for (const actorId of actorIds) {
    const meta = head.historyLedger.actors[actorId];
    requireCondition(
      seenCount.get(actorId) === meta.count &&
        seenEpoch.get(actorId) === meta.lastEpoch &&
        prevActorDigest.get(actorId) === meta.digest,
      `native_history actor ledger mismatch ${actorId}`
    );
  }

  for (const [actor, slot] of Object.entries(head.wakes)) {
    if (!slot) continue;
    const hold = head.holds[slot.key.idempotencyKey];
    if (hold.source === "human") {
      requireCondition(
        !slot.native && !byIdempotencyKey.has(slot.key.idempotencyKey),
        "Human wake must not have ledger turn"
      );
    } else if (slot.native) {
      requireCondition(slot.key.epoch > seenEpoch.get(actor), "Native turn already closed");
      if (slot.status === "ready" || slot.status === "settled") {
        requireCondition(
          !callIds.has(JSON.stringify([actor, slot.native.assistant.tool_calls[0].id])),
          "Native program mismatch"
        );
      }
      const activeReqDigest = finalizeNativeRequestDigest(
        actorPrefixHashes.get(actor)[seenCount.get(actor)],
        slot.native.user
      );
      requireCondition(
        activeReqDigest === hold.requestDigest && activeReqDigest === slot.requestDigest,
        "Active native slot request digest mismatch"
      );
    } else if (hold.requestMode === "ref" && slot.status === "settled") {
      requireCondition(
        byIdempotencyKey.has(slot.key.idempotencyKey),
        "Settled native wake missing ledger turn"
      );
    }
  }
  return { turns, byActor, actorChainDigests, actorPrefixHashes, byIdempotencyKey, callIds };
}

function verifyHeadInvariants(head, runtime) {
  requireCondition(isPlainObject(head), "Head payload must be an object");
  requireCondition(SUPPORTED_FORMATS.has(head.format), "Invalid dispatcher head format");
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

  const isLedger = hasLedgerStorage(head.format);
  const isManual = hasManualControl(head.format);

  if (!isLedger) {
    requireCondition(head.historyLedger === undefined, "inline head must not contain historyLedger");
    verifyNativeBindings(head, runtime);
  } else {
    validateHistoryLedgerMeta(head, runtime);
  }
  const bodyIds = new Set(runtime.state.bodies.keys());

  if (isManual) {
    requireCondition(hasExactKeys(head.control, [...bodyIds]) &&
      Object.values(head.control).every(value => value === null || isNonEmptyString(value)), "Invalid control");
  } else requireCondition(head.control === undefined, "Unexpected control");

  for (const [token, hold] of Object.entries(head.holds)) {
    const fields = ["key", "kind", "mockUnits", "reservedAtTick"];
    if (isManual && hold?.kind === "wake_intent") {
      fields.push("source");
      requireCondition(["human", "mock_model"].includes(hold.source), "Invalid Wake source");
    }
    const isHuman = isManual && hold?.kind === "wake_intent" && hold.source === "human";
    if (isLedger && !isHuman) {
      fields.push("requestDigest", "requestMode");
    }
    requireCondition(hasExactKeys(hold, fields), `Invalid hold ${token}`);
    const key = hold.kind === "wake_intent" ? validateWakeKey(hold.key) : validateCompilerKey(hold.key);
    requireCondition(key.kind === hold.kind, `Hold kind mismatch ${token}`);
    requireCondition(key.idempotencyKey === token, `Hold token mismatch ${token}`);
    requireCondition(key.incarnationId === head.incarnationId, `Hold incarnation mismatch ${token}`);
    requireCondition(key.runGeneration === head.runGeneration, `Hold generation mismatch ${token}`);
    requireCondition(bodyIds.has(key.actorId), `Hold unknown actor ${key.actorId}`);
    requireCondition(hold.mockUnits === (isHuman ? 0 : 1), `Invalid mockUnits for ${token}`);
    requireCondition(Number.isSafeInteger(hold.reservedAtTick) && hold.reservedAtTick >= 0, `Invalid reservedAtTick ${token}`);
    if (isLedger) {
      if (hold.kind === "wake_intent") {
        requireCondition(token === `${head.incarnationId}/${key.actorId}/wake/${key.epoch}`, `Hold wake token format mismatch ${token}`);
        requireCondition(key.epoch <= head.wakeEpochs[key.actorId], `Hold wake epoch exceeds head ${token}`);
        if (!isHuman) {
          requireCondition(isSha256Hex(hold.requestDigest), `Invalid hold requestDigest ${token}`);
          requireCondition(
            isManual ? hold.requestMode === "ref" : (hold.requestMode === "ref" || hold.requestMode === "inline"),
            `Invalid hold requestMode ${token}`
          );
        }
      } else {
        requireCondition(isSha256Hex(hold.requestDigest), `Invalid hold requestDigest ${token}`);
        requireCondition(hold.requestMode === "inline", `Invalid compiler hold requestMode ${token}`);
        requireCondition(token === `${head.incarnationId}/${key.actorId}/compiler/${key.epoch}`, `Hold compiler token format mismatch ${token}`);
        requireCondition(key.epoch <= head.compilerEpochs[key.actorId], `Hold compiler epoch exceeds head ${token}`);
      }
    }
  }

  for (const [token, entry] of Object.entries(head.quarantine)) {
    requireCondition(isPlainObject(entry) && Object.hasOwn(entry, "key"), `Invalid quarantine ${token}`);
    const key = entry.key.kind === "wake_intent" ? validateWakeKey(entry.key) : validateCompilerKey(entry.key);
    requireCondition(key.idempotencyKey === token, `Quarantine token mismatch ${token}`);
    requireCondition(Object.hasOwn(head.holds, token) && canonicalEqual(head.holds[token].key, key),
      `Quarantine missing matching hold ${token}`);
    if (isManual) {
      requireCondition(head.holds[token].source !== "human", `Human wake must not be quarantined ${token}`);
    }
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
      const wakeHold = head.holds[key.idempotencyKey];
      const human = isManual && wakeHold.source === "human";
      if (isManual) {
        requireCondition(human
          ? !wakeSlot.native && wakeSlot.requestDigest === undefined && ["ready", "settled", "dead"].includes(wakeSlot.status)
          : !["sent", "ready"].includes(wakeSlot.status) || Boolean(wakeSlot.native), "Invalid Wake origin");
        if (human && (wakeSlot.status === "settled" || wakeSlot.status === "dead")) {
          requireCondition(wakeSlot.receipt === null, `Human wake slot must not retain receipt ${actorId}`);
        }
      }
      if (isLedger) {
        if (human) {
          requireCondition(
            wakeSlot.native === undefined && wakeSlot.requestDigest === undefined,
            `Human wake slot must not carry ledger fields ${actorId}`
          );
        } else {
          requireCondition(wakeSlot.requestDigest === wakeHold.requestDigest, `Wake slot requestDigest mismatch ${actorId}`);
          verifyActiveLedgerNativeSlotMeta(head, runtime, actorId, wakeSlot, wakeHold);
        }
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
      if (isLedger) {
        const compHold = head.holds[key.idempotencyKey];
        requireCondition(compHold.requestMode === "inline", `Compiler slot hold requestMode mismatch ${actorId}`);
        requireCondition(
          world.sha256Hex(world.canonicalJson(compSlot.request)) === compHold.requestDigest,
          `Compiler slot requestDigest mismatch ${actorId}`
        );
      }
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

function withReadTx(db, fn) {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    throw err;
  }
}

function readStateInTx(db) {
  const row = db.prepare("SELECT envelope FROM head WHERE id = 1").get();
  requireCondition(Boolean(row && typeof row.envelope === "string"), "Missing dispatcher head row");
  const env = world.parseStrictJson(row.envelope, MAX_ENVELOPE_BYTES);
  requireCondition(hasExactKeys(env, ["payload", "digest"]), "Invalid dispatcher envelope");
  requireCondition(SUPPORTED_FORMATS.has(env.payload?.format), "Invalid dispatcher format");
  verifySchemaForFormat(db, env.payload.format);
  const hasRetiredItemId = hasPartitionedWorld(env.payload.format)
    ? liveStore.makeRetiredItemOracle(db)
    : null;
  const { head, runtime, archiveCursor } = decodeEnvelopeObject(env, { hasRetiredItemId });
  if (hasPartitionedWorld(head.format)) {
    liveStore.verifyFastBoundaries(db, archiveCursor, runtime.state.config.startTick ?? 0);
  }
  const ledger = hasLedgerStorage(head.format) ? loadAndVerifyLedger(db, head, runtime) : null;
  return { head, runtime, archiveCursor, ledger };
}

function checkedEnvelope(head) {
  const encoded = encodeEnvelope(head);
  decodeEnvelope(encoded);
  return encoded;
}

function decodeEnvelopeObject(env, { hasRetiredItemId = null } = {}) {
  requireCondition(hasExactKeys(env, ["payload", "digest"]), "Invalid dispatcher envelope");
  requireCondition(SUPPORTED_FORMATS.has(env.payload?.format), "Invalid dispatcher format");
  requireCondition(world.sha256Hex(world.canonicalJson(env.payload)) === env.digest,
    "Dispatcher head digest mismatch");
  const head = deepClone(env.payload);
  let runtime;
  let archiveCursor = null;
  if (hasPartitionedWorld(head.format)) {
    requireCondition(head.runtimeCheckpoint === undefined, "Partitioned head must not embed runtimeCheckpoint");
    requireCondition(typeof head.liveRuntimeCheckpoint === "string", "Missing liveRuntimeCheckpoint");
    ({ runtime, archiveCursor } = logos.loadLiveRuntimeCheckpoint(head.liveRuntimeCheckpoint, { hasRetiredItemId }));
  } else {
    requireCondition(head.liveRuntimeCheckpoint === undefined, "Snapshot head must not embed liveRuntimeCheckpoint");
    requireCondition(typeof head.runtimeCheckpoint === "string", "Missing runtimeCheckpoint");
    runtime = logos.loadRuntimeCheckpoint(head.runtimeCheckpoint);
  }
  verifyHeadInvariants(head, runtime);
  return { head, runtime, archiveCursor };
}

function decodeEnvelope(encoded, options = {}) {
  const env = world.parseStrictJson(encoded, MAX_ENVELOPE_BYTES);
  return decodeEnvelopeObject(env, options);
}

function appendLedgerTurnInMemory(ledger, row, head) {
  const turn = world.parseStrictJson(row.turnJson, MAX_ENVELOPE_BYTES);
  const [user, assistant, tool] = turn.messages;
  const actorEntries = ledger.byActor.get(row.actorId);
  const actorDigests = ledger.actorChainDigests.get(row.actorId);
  const actorPrefixHashes = ledger.actorPrefixHashes.get(row.actorId);
  const runningHash = actorPrefixHashes[actorPrefixHashes.length - 1].copy();
  const turnMessagesInner = `${world.canonicalJson(user)},${world.canonicalJson(assistant)},${world.canonicalJson(tool)}`;
  runningHash.update(turnMessagesInner, "utf8").update(",", "utf8");
  actorEntries.push({
    seq: row.seq,
    actorSeq: row.actorSeq,
    turn,
    turnDigest: row.turnDigest,
    actorChainDigest: row.actorChainDigest,
  });
  actorDigests.push(row.actorChainDigest);
  actorPrefixHashes.push(runningHash);
  ledger.byIdempotencyKey.set(row.idempotencyKey, {
    seq: row.seq,
    actorSeq: row.actorSeq,
    actorId: row.actorId,
    turn,
  });
  ledger.callIds.add(JSON.stringify([row.actorId, row.toolCallId]));
  ledger.turns.push(turn);
}

function prepareLedgerInsert(db) {
  return db.prepare(
    "INSERT INTO native_history(seq, actor_id, actor_seq, epoch, idempotency_key, tool_call_id, turn_json, turn_digest, actor_chain_digest, global_chain_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
}

const verifiedPartitionedDb = new WeakMap();

function cursorCacheKey(cursor) {
  return world.canonicalJson(cursor);
}

function dbMutationStamp(db) {
  requireCondition(db.isTransaction, "dbMutationStamp requires an active transaction");
  return {
    dataVersion: db.prepare("PRAGMA data_version").get().data_version,
    totalChanges: db.prepare("SELECT total_changes() AS n").get().n,
    schemaVersion: db.prepare("PRAGMA schema_version").get().schema_version,
  };
}

function isArchiveVerifiedForDb(db, cursorKey) {
  const cached = verifiedPartitionedDb.get(db);
  if (!cached || cached.cursorKey !== cursorKey) return false;
  const stamp = dbMutationStamp(db);
  return (
    cached.dataVersion === stamp.dataVersion &&
    cached.totalChanges === stamp.totalChanges &&
    cached.schemaVersion === stamp.schemaVersion
  );
}

function publishVerifiedArchiveForDb(db, cursorKey, stamp) {
  verifiedPartitionedDb.set(db, {
    cursorKey,
    dataVersion: stamp.dataVersion,
    totalChanges: stamp.totalChanges,
    schemaVersion: stamp.schemaVersion,
  });
}

function insertPendingTurns(insertTurn, pendingTurns, { encodeKeys = false } = {}) {
  for (const row of pendingTurns) {
    world.parseStrictJson(row.turnJson, MAX_ENVELOPE_BYTES);
    insertTurn.run(
      row.seq,
      encodeKeys ? liveStore.encodeSqliteTextKey(row.actorId) : row.actorId,
      row.actorSeq,
      row.epoch,
      encodeKeys ? liveStore.encodeSqliteTextKey(row.idempotencyKey) : row.idempotencyKey,
      encodeKeys ? liveStore.encodeSqliteTextKey(row.toolCallId) : row.toolCallId,
      row.turnJson,
      row.turnDigest,
      row.actorChainDigest,
      row.globalChainDigest
    );
  }
}

function changeHead(db, updater, { onBeforeCommit = null, forceVerifyWorldArchive = false } = {}) {
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch (err) {
    verifiedPartitionedDb.delete(db);
    throw err;
  }
  try {
    const { head, runtime, archiveCursor, ledger } = readStateInTx(db);
    const partitioned = hasPartitionedWorld(head.format);
    const beforeCursorKey = partitioned ? cursorCacheKey(archiveCursor) : null;
    if (partitioned && (forceVerifyWorldArchive || !isArchiveVerifiedForDb(db, beforeCursorKey))) {
      liveStore.verifyWorldArchiveInTx(db, runtime, archiveCursor);
    }
    const pendingTurns = [];
    const worldDeltas = [];
    const previous = partitioned ? head.liveRuntimeCheckpoint : head.runtimeCheckpoint;
    const result = updater(head, runtime, ledger, pendingTurns, worldDeltas, archiveCursor);
    // tick stages its checked size projection alongside terminal turns and world deltas.
    if (partitioned) {
      if (head.liveRuntimeCheckpoint === previous) {
        const nextCk = logos.saveLiveRuntimeCheckpoint(runtime, archiveCursor);
        requireCondition(Buffer.byteLength(nextCk, "utf8") <= logos.MAX_RUNTIME_BYTES, "Live runtime checkpoint exceeds limit");
        head.liveRuntimeCheckpoint = nextCk;
      }
    } else if (head.runtimeCheckpoint === previous) {
      head.runtimeCheckpoint = logos.saveRuntimeCheckpoint(runtime);
    }
    const encoded = checkedEnvelope(head);
    if (worldDeltas.length > 0) {
      requireCondition(partitioned, "Pending world deltas require partitioned store");
      const archiveStmts = liveStore.prepareArchiveInserts(db);
      for (const delta of worldDeltas) {
        liveStore.applyDeltaInserts(archiveStmts, delta);
      }
    }
    if (pendingTurns.length > 0) {
      requireCondition(hasLedgerStorage(head.format), "Pending ledger turns require ledger store");
      insertPendingTurns(prepareLedgerInsert(db), pendingTurns, { encodeKeys: partitioned });
    }
    db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(encoded);
    const hasHook = typeof onBeforeCommit === "function";
    if (hasHook) onBeforeCommit();
    let afterCursorKey = null;
    let postStamp = null;
    if (partitioned && !hasHook) {
      afterCursorKey = worldDeltas.length > 0
        ? cursorCacheKey(worldDeltas[worldDeltas.length - 1].nextCursor)
        : beforeCursorKey;
      postStamp = dbMutationStamp(db);
    }
    db.exec("COMMIT");
    if (partitioned) {
      if (postStamp !== null) publishVerifiedArchiveForDb(db, afterCursorKey, postStamp);
      else verifiedPartitionedDb.delete(db);
    }
    return result;
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    verifiedPartitionedDb.delete(db);
    throw err;
  }
}

function prepareMockInsert(db, isLedger) {
  if (isLedger) {
    return {
      ref: db.prepare(
        "INSERT INTO mock_service(idempotency_key, kind, binding, request_ref, receipt) VALUES (?, ?, ?, ?, ?)"
      ),
      inline: db.prepare(
        "INSERT INTO mock_service(idempotency_key, kind, binding, request, receipt) VALUES (?, ?, ?, ?, ?)"
      ),
    };
  }
  return {
    ref: null,
    inline: db.prepare(
      "INSERT INTO mock_service(idempotency_key, kind, binding, request, receipt) VALUES (?, ?, ?, ?, ?)"
    ),
  };
}

function insertMockAcceptanceInTx(stmts, key, request, receipt, requestRef = null, { encodeKeys = false } = {}) {
  const storedKey = encodeKeys ? liveStore.encodeSqliteTextKey(key.idempotencyKey) : key.idempotencyKey;
  if (requestRef !== null) {
    const refJson = world.canonicalJson(requestRef);
    world.parseStrictJson(refJson, MAX_ENVELOPE_BYTES);
    stmts.ref.run(
      storedKey,
      key.kind,
      world.canonicalJson(key),
      refJson,
      world.canonicalJson(receipt)
    );
  } else {
    stmts.inline.run(
      storedKey,
      key.kind,
      world.canonicalJson(key),
      world.canonicalJson(request),
      world.canonicalJson(receipt)
    );
  }
}

function recordMockAcceptance(db, key, request, receipt, requestRef = null, { encodeKeys = false } = {}) {
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch (err) {
    verifiedPartitionedDb.delete(db);
    throw err;
  }
  try {
    const prev = verifiedPartitionedDb.get(db);
    const preStamp = prev ? dbMutationStamp(db) : null;
    const wasValid = Boolean(
      prev &&
        prev.dataVersion === preStamp.dataVersion &&
        prev.totalChanges === preStamp.totalChanges &&
        prev.schemaVersion === preStamp.schemaVersion
    );
    const stmts = prepareMockInsert(db, requestRef !== null);
    insertMockAcceptanceInTx(stmts, key, request, receipt, requestRef, { encodeKeys });
    const postStamp = wasValid ? dbMutationStamp(db) : null;
    db.exec("COMMIT");
    if (postStamp !== null) publishVerifiedArchiveForDb(db, prev.cursorKey, postStamp);
    else verifiedPartitionedDb.delete(db);
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    verifiedPartitionedDb.delete(db);
    throw err;
  }
}

function resolveMockRequestRef(
  rawRef,
  bindingKey,
  head,
  ledger,
  errMsg = "mock mismatch",
  { buildRequest = true } = {}
) {
  requireCondition(typeof rawRef === "string", errMsg);
  const hold = head.holds[bindingKey.idempotencyKey];
  requireCondition(
    Boolean(hold && hold.kind === "wake_intent" && hold.source !== "human" &&
      hold.requestMode === "ref" && canonicalEqual(hold.key, bindingKey)),
    errMsg
  );
  const ref = world.parseStrictJson(rawRef, MAX_ENVELOPE_BYTES);
  requireCondition(
    hasExactKeys(ref, [
      "actorId",
      "format",
      "prefixCount",
      "prefixDigest",
      "requestDigest",
      "toolsDigest",
      "toolsVersion",
      "user",
    ]),
    errMsg
  );
  requireCondition(
    ref.format === MOCK_REQUEST_REF_FORMAT &&
      ref.actorId === bindingKey.actorId &&
      ref.toolsVersion === NATIVE_TOOLS_VERSION &&
      ref.toolsDigest === NATIVE_TOOLS_DIGEST &&
      isSha256Hex(ref.prefixDigest) &&
      isSha256Hex(ref.requestDigest) &&
      ref.requestDigest === hold.requestDigest &&
      isValidUserMessage(ref.user),
    errMsg
  );
  const actorEntries = ledger.byActor.get(ref.actorId);
  const actorDigests = ledger.actorChainDigests.get(ref.actorId);
  const actorPrefixHashes = ledger.actorPrefixHashes.get(ref.actorId);
  requireCondition(Boolean(actorEntries && actorDigests && actorPrefixHashes), errMsg);
  requireCondition(
    Number.isSafeInteger(ref.prefixCount) &&
      ref.prefixCount >= 0 &&
      ref.prefixCount <= actorEntries.length &&
      ref.prefixDigest === actorDigests[ref.prefixCount],
    errMsg
  );
  const closed = ledger.byIdempotencyKey.get(bindingKey.idempotencyKey);
  if (closed) {
    requireCondition(
      ref.prefixCount === closed.actorSeq - 1 && canonicalEqual(ref.user, closed.turn.messages[0]),
      errMsg
    );
  }
  const activeSlot = head.wakes[bindingKey.actorId];
  if (activeSlot?.key?.idempotencyKey === bindingKey.idempotencyKey) {
    if (activeSlot.requestDigest) {
      requireCondition(ref.requestDigest === activeSlot.requestDigest, errMsg);
    }
    if (activeSlot.native) {
      requireCondition(canonicalEqual(ref.user, activeSlot.native.user), errMsg);
    }
  }
  const actualDigest = finalizeNativeRequestDigest(actorPrefixHashes[ref.prefixCount], ref.user);
  requireCondition(actualDigest === ref.requestDigest && actualDigest === hold.requestDigest, errMsg);
  if (!buildRequest) return { request: null, requestDigest: actualDigest };
  const fullRequest = {
    tools: [deepClone(native.tool)],
    messages: [
      ...actorEntries.slice(0, ref.prefixCount).flatMap((entry) => deepClone(entry.turn.messages)),
      deepClone(ref.user),
    ],
  };
  return { request: fullRequest, requestDigest: actualDigest };
}

function verifyAgainstMockService(db, key, normalizedReceipt, requestDigest = null, head = null, ledger = null) {
  if (!head || !hasLedgerStorage(head.format)) {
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
  const lookupKey = head && hasPartitionedWorld(head.format)
    ? liveStore.encodeSqliteTextKey(key.idempotencyKey)
    : key.idempotencyKey;
  const row = db.prepare(
    "SELECT idempotency_key, kind, binding, request, request_ref, receipt FROM mock_service WHERE idempotency_key = ?"
  ).get(lookupKey);
  const hold = head.holds[key.idempotencyKey];
  requireCondition(
    Boolean(row && hold && hold.kind === key.kind && hold.source !== "human" && canonicalEqual(hold.key, key)),
    "mock mismatch"
  );
  requireCondition(row.kind === key.kind, "mock mismatch");
  requireCondition(row.binding === world.canonicalJson(hold.key), "mock mismatch");
  requireCondition((row.request !== null) !== (row.request_ref !== null), "mock mismatch");
  if (requestDigest !== null) {
    requireCondition(
      hold.requestMode === "ref" && row.request_ref !== null && row.request === null && row.kind === "wake_intent",
      "mock mismatch"
    );
    const resolved = resolveMockRequestRef(row.request_ref, key, head, ledger, "mock mismatch", { buildRequest: false });
    requireCondition(resolved.requestDigest === requestDigest && resolved.requestDigest === hold.requestDigest, "mock mismatch");
  } else {
    requireCondition(hold.requestMode === "inline" && row.request !== null && row.request_ref === null, "mock mismatch");
    const storedReq = world.parseStrictJson(row.request, MAX_ENVELOPE_BYTES);
    requireCondition(
      row.request === world.canonicalJson(storedReq) && world.sha256Hex(row.request) === hold.requestDigest,
      "mock mismatch"
    );
  }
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

function initStore(
  dbPath,
  config,
  {
    maxTicksPerWake = DEFAULT_MAX_TICKS_PER_WAKE,
    fuel = DEFAULT_FUEL,
    historyStorage = "inline",
    manualControl = false,
    worldStorage = "snapshot",
  } = {}
) {
  requireCondition(HISTORY_STORAGE_MODES.has(historyStorage), "Invalid historyStorage mode");
  requireCondition(typeof manualControl === "boolean", "Invalid manualControl option");
  requireCondition(WORLD_STORAGE_MODES.has(worldStorage), "Invalid worldStorage mode");
  if (worldStorage === "partitioned") {
    requireCondition(
      manualControl === true && historyStorage === "ledger",
      "partitioned worldStorage requires manualControl: true and historyStorage: \"ledger\""
    );
  }
  const partitioned = worldStorage === "partitioned";
  const db = openStore(dbPath);
  try {
    if (historyStorage === "inline") {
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
    } else {
      db.exec(`
        CREATE TABLE head (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          envelope TEXT NOT NULL
        );
        CREATE TABLE native_history (
          seq INTEGER PRIMARY KEY,
          actor_id TEXT NOT NULL,
          actor_seq INTEGER NOT NULL,
          epoch INTEGER NOT NULL,
          idempotency_key TEXT NOT NULL UNIQUE,
          tool_call_id TEXT NOT NULL,
          turn_json TEXT NOT NULL,
          turn_digest TEXT NOT NULL,
          actor_chain_digest TEXT NOT NULL,
          global_chain_digest TEXT NOT NULL,
          UNIQUE(actor_id, actor_seq),
          UNIQUE(actor_id, epoch),
          UNIQUE(actor_id, tool_call_id)
        );
        CREATE TABLE mock_service (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          idempotency_key TEXT NOT NULL UNIQUE,
          kind TEXT NOT NULL,
          binding TEXT NOT NULL,
          request TEXT,
          request_ref TEXT,
          receipt TEXT NOT NULL,
          CHECK ((request IS NULL) != (request_ref IS NULL))
        );
      `);
      if (partitioned) {
        db.exec(liveStore.ARCHIVE_TABLES_SQL);
      }
    }
    const runtime = logos.createCreatureRuntime(config, { maxTicksPerWake, fuel });
    const actorIds = [...runtime.state.bodies.keys()].sort();
    const incarnationId = crypto.randomUUID();
    const runGeneration = 1;
    const format = partitioned
      ? CONTROL_PARTITIONED_FORMAT
      : historyStorage === "ledger"
        ? (manualControl ? CONTROL_LEDGER_FORMAT : DISPATCHER_LEDGER_FORMAT)
        : (manualControl ? CONTROL_FORMAT : DISPATCHER_FORMAT);
    let checkpointFields;
    if (partitioned) {
      runtime.state.partition = liveStore.createEmptyPartition(null);
      const archiveCursor = liveStore.createEmptyCursor();
      const liveRuntimeCheckpoint = logos.saveLiveRuntimeCheckpoint(runtime, archiveCursor);
      requireCondition(
        Buffer.byteLength(liveRuntimeCheckpoint, "utf8") <= logos.MAX_RUNTIME_BYTES,
        `Live runtime checkpoint exceeds ${logos.MAX_RUNTIME_BYTES} bytes`
      );
      checkpointFields = { liveRuntimeCheckpoint };
    } else {
      checkpointFields = { runtimeCheckpoint: logos.saveRuntimeCheckpoint(runtime) };
    }
    const head = {
      format,
      ...(manualControl ? { control: Object.fromEntries(actorIds.map((id) => [id, null])) } : {}),
      incarnationId,
      runGeneration,
      ...checkpointFields,
      wakeEpochs: Object.fromEntries(actorIds.map((id) => [id, 0])),
      compilerEpochs: Object.fromEntries(actorIds.map((id) => [id, 0])),
      wakes: Object.fromEntries(actorIds.map((id) => [id, null])),
      compilers: Object.fromEntries(actorIds.map((id) => [id, null])),
      holds: {},
      quarantine: {},
      sensedEdges: Object.fromEntries(actorIds.map((id) => [id, []])),
      settledLog: [],
      ...(historyStorage === "ledger" ? { historyLedger: createEmptyHistoryLedger(actorIds) } : {}),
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

function allocateWake(head, runtime, actorId, source, ledgerAnchor = null) {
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
    ...(hasManualControl(head.format) ? { source } : {}),
    mockUnits: source === "human" ? 0 : 1,
    reservedAtTick: runtime.state.tick,
    ...(ledgerAnchor !== null ? ledgerAnchor : {}),
  };
  return key;
}

// Intent to control is the only additional per-body state. Always derive
// readiness from the same persisted Wake, VM and job that the scheduler sees.
function controlState(head, runtime, actorId) {
  requireCondition(hasManualControl(head.format), "manual control disabled");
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
function replayControl(db, { mode = "full" } = {}) {
  return withReadTx(db, () => {
    const { head, runtime, archiveCursor } = readStateInTx(db);
    requireCondition(hasManualControl(head.format), "manual control disabled");
    requireCondition(mode === "full" || mode === "streaming", `Unknown replay mode: ${mode}`);
    if (!hasPartitionedWorld(head.format)) {
      requireCondition(mode === "full", "streaming replay requires partitioned worldStorage");
      return {
        source: "history_replay",
        state: world.replay(runtime.state.config, runtime.state.journal),
        settlements: head.settledLog,
      };
    }
    liveStore.verifyWorldArchiveInTx(db, runtime, archiveCursor);
    const res = mode === "full"
      ? liveStore.replayFullFromDb(db, runtime.state)
      : liveStore.replayStreamingFromDb(db, runtime.state);
    return {
      source: "history_replay",
      mode,
      state: res.state,
      fingerprint: res.fingerprint,
      settlements: head.settledLog,
    };
  });
}

function applyRequestControl(head, runtime, actorId) {
  const state = controlState(head, runtime, actorId);
  requireCondition(state.waiting !== "dead", "inactive actor");
  head.control[actorId] ??= crypto.randomUUID();
  return controlState(head, runtime, actorId);
}

function requestControl(db, actorId, { onBeforeCommit = null } = {}) {
  return changeHead(db, (head, runtime) => applyRequestControl(head, runtime, actorId), { onBeforeCommit });
}

function applyReleaseControl(head, runtime, actorId, token) {
  const state = controlState(head, runtime, actorId);
  requireCondition(token && token === state.token, "stale control");
  head.control[actorId] = null;
  return controlState(head, runtime, actorId);
}

function releaseControl(db, actorId, token, { onBeforeCommit = null } = {}) {
  return changeHead(db, (head, runtime) => applyReleaseControl(head, runtime, actorId, token), { onBeforeCommit });
}

// A local program needs no transport, model message, budget or compiler privilege.
// Admission and reservation are atomic. Installation still belongs to tick().
function applySubmitHumanRun(head, runtime, { actorId, token, tick }, program) {
  const state = controlState(head, runtime, actorId);
  requireCondition(token && token === state.token && tick === state.tick, "stale control");
  requireCondition(!state.waiting, state.waiting);
  const key = allocateWake(head, runtime, actorId, "human");
  const receipt = validateWakeReceipt({ key, program });
  requireCondition(Buffer.byteLength(JSON.stringify({ code: receipt.program.source })) <= 64 * 1024, "program too large");
  logos.compileSource(receipt.program);
  head.wakes[actorId] = { status: "ready", key, originTick: tick, receipt };
  return key;
}

function submitHumanRun(db, target, program, { onBeforeCommit = null } = {}) {
  return changeHead(db, (head, runtime) => applySubmitHumanRun(head, runtime, target, program), { onBeforeCommit });
}

function reserveWake(db, actorId, options = {}) {
  const { key, request, requestRef } = reserve(db, actorId, options, null);
  return { key, request, requestRef };
}

function applyReserve(head, runtime, ledger, actorId, { replace = false }, lang) {
  const body = runtime.state.bodies.get(actorId);
  requireCondition(Boolean(body && body.alive), "inactive actor");
  requireCondition(world.isReady(runtime.state, actorId), "actor busy");
  requireCondition(!isVmActive(runtime, actorId), "vm active");

  if (hasManualControl(head.format)) {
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
  let requestRef = null;
  let user;
  let requestDigest;
  const isLedger = hasLedgerStorage(head.format);
  if (lang) {
    user = { role: "user", content: world.canonicalJson({ lang, view, sensed }) };
    if (isLedger) {
      const priorMessages = (ledger.byActor.get(actorId) ?? []).flatMap((entry) => deepClone(entry.turn.messages));
      request = { tools: [native.tool], messages: [...priorMessages, user] };
      requestDigest = finalizeNativeRequestDigest(
        ledger.actorPrefixHashes.get(actorId)[head.historyLedger.actors[actorId].count],
        user
      );
    } else {
      head.nativeHistory ??= [];
      request = { tools: [native.tool], messages: [...nativeMessages(head, actorId), user] };
      requestDigest = world.sha256Hex(world.canonicalJson(request));
    }
  } else {
    requestDigest = world.sha256Hex(world.canonicalJson(request));
  }
  if (lang && isLedger) {
    const actorMeta = head.historyLedger.actors[actorId];
    requestRef = {
      format: MOCK_REQUEST_REF_FORMAT,
      actorId,
      prefixCount: actorMeta.count,
      prefixDigest: actorMeta.digest,
      toolsVersion: NATIVE_TOOLS_VERSION,
      toolsDigest: NATIVE_TOOLS_DIGEST,
      user: deepClone(user),
      requestDigest,
    };
  }

  const key = allocateWake(
    head,
    runtime,
    actorId,
    "mock_model",
    isLedger ? { requestDigest, requestMode: lang ? "ref" : "inline" } : null
  );
  head.wakes[actorId] = {
    status: "sent",
    key: deepClone(key),
    originTick: runtime.state.tick,
    ...(lang ? { native: { lang, user } } : {}),
    requestDigest,
    superseded: false,
    receipt: null,
  };
  return { key, request, requestRef };
}

function reserve(db, actorId, { replace = false, onBeforeCommit = null }, lang) {
  return changeHead(
    db,
    (head, runtime, ledger) => ({
      ...applyReserve(head, runtime, ledger, actorId, { replace }, lang),
      encodeKeys: hasPartitionedWorld(head.format),
    }),
    { onBeforeCommit }
  );
}

function nativeMessages(head, actorId) {
  return (head.nativeHistory ?? []).filter(turn => turn.key.actorId === actorId)
    .flatMap(turn => turn.messages);
}

function dispatchNativeWake(db, actorId, responder, { lang = "py", replace, onBeforeCommit, afterReserve } = {}) {
  requireCondition(lang === "py" || lang === "js", "Invalid native frontend");
  const { key, request, requestRef, encodeKeys } = reserve(db, actorId, { replace, onBeforeCommit }, lang);
  if (afterReserve) afterReserve(deepClone(key));
  let reply;
  try {
    reply = native.projectChoice(responder(world.deepFreeze(deepClone(request)), world.deepFreeze(deepClone(key))));
  } catch {
    reply = { status: "external_unknown" };
  }
  const receipt = { key, reply };
  recordMockAcceptance(db, key, request, receipt, requestRef, { encodeKeys });
  return receipt;
}

// Called only inside the admission or terminal tick transaction. No recovery-time append.
function closeNative(head, slot, result, pendingTurns = null) {
  const { user, assistant } = slot.native;
  const tool = {
    role: "tool",
    tool_call_id: assistant.tool_calls[0].id,
    content: JSON.stringify({ wake: slot.key.epoch, observedTick: slot.originTick, ...result }),
  };
  if (hasLedgerStorage(head.format)) {
    requireCondition(Array.isArray(pendingTurns), "Missing pending ledger turns buffer");
    const key = deepClone(slot.key);
    const turn = { key, messages: [deepClone(user), deepClone(assistant), tool] };
    const turnJson = world.canonicalJson(turn);
    const turnDigest = world.sha256Hex(turnJson);
    const toolCallId = turn.messages[1].tool_calls[0].id;
    const ledgerMeta = head.historyLedger;
    const actorMeta = ledgerMeta.actors[key.actorId];
    const seq = ledgerMeta.count + 1;
    const actorSeq = actorMeta.count + 1;
    const actorChainDigest = computeActorChainDigest(
      actorMeta.digest,
      key.actorId,
      actorSeq,
      key,
      toolCallId,
      turnDigest
    );
    const globalChainDigest = computeGlobalChainDigest(
      ledgerMeta.digest,
      seq,
      key.actorId,
      actorSeq,
      key,
      toolCallId,
      turnDigest
    );
    actorMeta.count = actorSeq;
    actorMeta.lastEpoch = key.epoch;
    actorMeta.digest = actorChainDigest;
    ledgerMeta.count = seq;
    ledgerMeta.digest = globalChainDigest;
    pendingTurns.push({
      seq,
      actorId: key.actorId,
      actorSeq,
      epoch: key.epoch,
      idempotencyKey: key.idempotencyKey,
      toolCallId,
      turnJson,
      turnDigest,
      actorChainDigest,
      globalChainDigest,
    });
  } else {
    head.nativeHistory.push({ key: slot.key, messages: [user, assistant, tool] });
  }
  delete slot.native;
}

function applyDeliverNativeWakeReply(db, head, runtime, ledger, receipt, pendingTurns) {
  const key = validateWakeKey(receipt.key);
  const slot = head.wakes[key.actorId];
  requireCondition(runtime.state.bodies.get(key.actorId)?.alive && slot?.native &&
    slot.status === "sent" && canonicalEqual(slot.key, key), "inactive");
  const { reply } = verifyAgainstMockService(db, key, receipt, slot.requestDigest, head, ledger);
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
  const duplicate = ledger
    ? ledger.callIds.has(JSON.stringify([key.actorId, id]))
    : head.nativeHistory.some(turn => turn.key.actorId === key.actorId && turn.messages[2].tool_call_id === id);
  if (duplicate) return reject("duplicate_call_id");

  slot.native.assistant = deepClone(reply.assistant);
  const { program, error } = native.preflight(slot.native.assistant, slot.native.lang);
  if (error) {
    closeNative(head, slot, { status: "compile_error", error }, pendingTurns);
    return reject("compile_error");
  }
  slot.receipt = { key, program };
  slot.status = "ready";
  return { ...key, accepted: true };
}

function deliverNativeWakeReply(db, receipt, { onBeforeCommit = null } = {}) {
  requireCondition(hasExactKeys(receipt, ["key", "reply"]), "Invalid native receipt");
  validateWakeKey(receipt.key);
  return changeHead(
    db,
    (head, runtime, ledger, pendingTurns) => applyDeliverNativeWakeReply(db, head, runtime, ledger, receipt, pendingTurns),
    { onBeforeCommit }
  );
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
    (head, runtime, ledger) => {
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
      if (verifyMockService) verifyAgainstMockService(db, key, normalized, null, head, ledger);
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

function applyMarkCompilerSent(head, runtime, actorId) {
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
}

function dispatchCompiler(db, actorId, mockCompilerFn, { onBeforeCommit = null, afterMarkSent = null } = {}) {
  const { key, request, encodeKeys } = changeHead(
    db,
    (head, runtime) => ({
      ...applyMarkCompilerSent(head, runtime, actorId),
      encodeKeys: hasPartitionedWorld(head.format),
    }),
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
  recordMockAcceptance(db, key, request, receipt, null, { encodeKeys });
  return receipt;
}

function applyDeliverCompilerReply(db, head, runtime, ledger, normalized, { verifyMockService = false } = {}) {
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
  if (verifyMockService || hasManualControl(head.format)) {
    verifyAgainstMockService(db, key, normalized, null, head, ledger);
  }
  slot.status = "ready";
  slot.receipt = deepClone(normalized);
  return deepClone(key);
}

function deliverCompilerReply(db, receipt, { verifyMockService = false, onBeforeCommit = null } = {}) {
  const normalized = validateCompilerReceipt(receipt);
  return changeHead(
    db,
    (head, runtime, ledger) => applyDeliverCompilerReply(db, head, runtime, ledger, normalized, { verifyMockService }),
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
  const pendingTurns = [];
  if (hasLedgerStorage(head.format)) {
    projected.historyLedger = deepClone(head.historyLedger);
  } else if (head.nativeHistory) {
    projected.nativeHistory = head.nativeHistory.slice();
  }
  for (const [actorId, current] of Object.entries(head.wakes)) {
    if (current?.status !== "settled" || current.vmError) continue;
    const slot = { ...current };
    projected.wakes[actorId] = slot;
    const proc = runtime.procs.get(actorId);
    if (slot.native) {
      const run = slot.native;
      requireCondition(proc && runtime.wakes.get(actorId) === run.installation, "lost native installation");
      const result = native.terminal(proc, run.startedTick, runtime.state.tick);
      if (result) closeNative(projected, slot, result, pendingTurns);
    }
    if (proc?.status === "fault" && proc.error) slot.vmError = proc.error;
  }
  return { projected, pendingTurns };
}

function finishTick(
  head,
  runtime,
  archiveCursor,
  changed,
  priorReturns,
  pendingTurnsOut,
  worldDeltasOut,
  { fastSizeCheck = false } = {}
) {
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

  const partitioned = hasPartitionedWorld(head.format);
  let delta = null;
  let nextCursor = archiveCursor;
  if (partitioned) {
    delta = liveStore.partitionTickDelta(runtime, archiveCursor);
    nextCursor = delta.nextCursor;
  }

  let candidates;
  for (;;) {
    const checkpoint = partitioned
      ? logos.saveLiveRuntimeCheckpoint(runtime, nextCursor)
      : logos.saveRuntimeCheckpoint(runtime);
    if (Buffer.byteLength(checkpoint) <= logos.MAX_RUNTIME_BYTES) {
      const { projected, pendingTurns } = projectOutcomes(head, runtime);
      const turnsFit = pendingTurns.every((row) => Buffer.byteLength(row.turnJson, "utf8") <= MAX_ENVELOPE_BYTES);
      if (partitioned) projected.liveRuntimeCheckpoint = checkpoint;
      else projected.runtimeCheckpoint = checkpoint;
      const envFits = fastSizeCheck && Buffer.byteLength(JSON.stringify(projected), "utf8") + 88 <= MAX_ENVELOPE_BYTES - 4096
        ? true
        : Buffer.byteLength(encodeEnvelope(projected)) <= MAX_ENVELOPE_BYTES;
      if (turnsFit && envFits) {
        Object.assign(head, projected);
        pendingTurnsOut.push(...pendingTurns);
        if (partitioned) worldDeltasOut.push(delta);
        return nextCursor;
      }
    }

    // For aggregate overflow consider only growing VM state from this tick.
    // Never reclaim history, the journal, idle actors or prior return values.
    if (!candidates) {
      const before = vmSizes(partitioned ? head.liveRuntimeCheckpoint : head.runtimeCheckpoint);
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

function validateStimulus(stimulus) {
  if (stimulus === null) return null;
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
    return new Set(stimulus.actors);
  }
  return null;
}

function applyTick(
  head,
  runtime,
  archiveCursor,
  pendingTurns,
  worldDeltas,
  { interventions = null, stimulus = null, fastSizeCheck = false } = {}
) {
  const stimulusActors = validateStimulus(stimulus);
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
        ...(hasLedgerStorage(head.format)
          ? { requestDigest: world.sha256Hex(world.canonicalJson(request)), requestMode: "inline" }
          : {}),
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
        ...(hasManualControl(head.format) ? {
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

  const nextCursor = finishTick(head, runtime, archiveCursor, changed, priorReturns, pendingTurns, worldDeltas, { fastSizeCheck });
  return {
    nextCursor,
    result: {
      tick: runtime.state.tick,
      consumedWakes: [...consumedWakeIds].sort(),
      admittedCompilers: [...admittedCompilerIds].sort(),
      sensedNow,
    },
  };
}

function tick(db, { interventions = null, stimulus = null, onBeforeCommit = null } = {}) {
  validateStimulus(stimulus);
  return changeHead(
    db,
    (head, runtime, _ledger, pendingTurns, worldDeltas, archiveCursor) =>
      applyTick(head, runtime, archiveCursor, pendingTurns, worldDeltas, { interventions, stimulus }).result,
    { onBeforeCommit }
  );
}

// Offline deterministic benchmark advancement ONLY (not a crash-safe external dispatch protocol).
// Advances `count` ticks inside one BEGIN IMMEDIATE transaction while producing and persisting
// every single tick's journal, events, retired items/refs/conflicts, native_history turns, and
// mock_service acceptances through the exact same transition helpers as the public single-step APIs.
function stepOfflineBatch(db, count, driver) {
  requireCondition(Number.isSafeInteger(count) && count >= 0, "Invalid batch count");
  requireCondition(isPlainObject(driver) && typeof driver.beforeTick === "function", "Invalid batch driver");
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch (err) {
    verifiedPartitionedDb.delete(db);
    throw err;
  }
  try {
    let { head, runtime, archiveCursor, ledger } = readStateInTx(db);
    const partitioned = hasPartitionedWorld(head.format);
    if (partitioned && !isArchiveVerifiedForDb(db, cursorCacheKey(archiveCursor))) {
      liveStore.verifyWorldArchiveInTx(db, runtime, archiveCursor);
    }
    const isLedger = hasLedgerStorage(head.format);
    const archiveStmts = partitioned ? liveStore.prepareArchiveInserts(db) : null;
    const insertTurnStmt = isLedger ? prepareLedgerInsert(db) : null;
    const mockStmts = prepareMockInsert(db, isLedger);

    function persistTurns(turns) {
      if (turns.length === 0) return;
      requireCondition(isLedger, "Pending ledger turns require ledger store");
      insertPendingTurns(insertTurnStmt, turns, { encodeKeys: partitioned });
      for (const row of turns) appendLedgerTurnInMemory(ledger, row, head);
      requireCondition(ledger.turns.length === head.historyLedger.count, "native_history in-memory count mismatch");
    }

    const txApi = {
      get tick() { return runtime.state.tick; },
      controlState(actorId) { return controlState(head, runtime, actorId); },
      requestControl(actorId) { return applyRequestControl(head, runtime, actorId); },
      releaseControl(actorId, token) { return applyReleaseControl(head, runtime, actorId, token); },
      submitHumanRun(status, program) { return applySubmitHumanRun(head, runtime, status, program); },
      getBody(actorId) {
        const b = runtime.state.bodies.get(actorId);
        if (!b) return null;
        return { alive: b.alive, x: b.x, z: b.z, S: b.S, E: b.E, busyUntil: b.busyUntil, jobKind: b.job?.kind ?? null };
      },
      dispatchAndDeliverNativeWake(actorId, responder, { lang = "py", replace = false } = {}) {
        requireCondition(lang === "py" || lang === "js", "Invalid native frontend");
        const { key, request, requestRef } = applyReserve(head, runtime, ledger, actorId, { replace }, lang);
        let reply;
        try {
          reply = native.projectChoice(responder(world.deepFreeze(deepClone(request)), world.deepFreeze(deepClone(key))));
        } catch {
          reply = { status: "external_unknown" };
        }
        const receipt = { key, reply };
        insertMockAcceptanceInTx(mockStmts, key, request, receipt, requestRef, { encodeKeys: partitioned });
        const pendingTurns = [];
        const outcome = applyDeliverNativeWakeReply(db, head, runtime, ledger, receipt, pendingTurns);
        persistTurns(pendingTurns);
        return { receipt, outcome };
      },
      dispatchAndDeliverCompiler(actorId, mockCompilerFn) {
        const { key, request } = applyMarkCompilerSent(head, runtime, actorId);
        const res = mockCompilerFn(world.deepFreeze(deepClone(request)), world.deepFreeze(deepClone(key)));
        const rawReceipt = isPlainObject(res) && res.error === true
          ? { key, error: true }
          : { key, raw: res };
        const receipt = validateCompilerReceipt(rawReceipt);
        insertMockAcceptanceInTx(mockStmts, key, request, receipt, null, { encodeKeys: partitioned });
        applyDeliverCompilerReply(db, head, runtime, ledger, receipt, { verifyMockService: false });
        return receipt;
      },
    };

    for (let i = 0; i < count; i++) {
      const hook = driver.beforeTick(txApi) || {};
      const pendingTurns = [];
      const worldDeltas = [];
      const stepOut = applyTick(head, runtime, archiveCursor, pendingTurns, worldDeltas, {
        interventions: hook.interventions ?? null,
        stimulus: hook.stimulus ?? null,
        fastSizeCheck: true,
      });
      if (worldDeltas.length > 0) {
        for (const delta of worldDeltas) liveStore.applyDeltaInserts(archiveStmts, delta);
      }
      persistTurns(pendingTurns);
      archiveCursor = stepOut.nextCursor;
    }

    const encoded = checkedEnvelope(head);
    db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(encoded);
    db.exec("COMMIT");
    verifiedPartitionedDb.delete(db);
    return { tick: runtime.state.tick, headBytes: Buffer.byteLength(encoded, "utf8") };
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    verifiedPartitionedDb.delete(db);
    throw err;
  }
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
    { onBeforeCommit, forceVerifyWorldArchive: true }
  );
}

// Original project research projection. Keep archive verification and all UI reads
// on one SQLite snapshot. The event tail never becomes part of the live state.
function inspectResearchView(db, actorId, actors) {
  return withReadTx(db, () => {
    const { head, runtime, archiveCursor } = readStateInTx(db);
    const { state } = runtime;
    let events;
    if (hasPartitionedWorld(head.format)) {
      liveStore.verifyWorldArchiveInTx(db, runtime, archiveCursor);
      events = db.prepare("SELECT entry FROM world_events WHERE seq <= ? ORDER BY seq DESC LIMIT 10")
        .all(archiveCursor.events.count).reverse().map(row => JSON.parse(row.entry));
    } else {
      events = state.events.slice(-10);
    }
    const status = controlState(head, runtime, actorId);
    const view = status.waiting === "dead" ? null :
      status.view ?? projectLocalReadOnly(state, runtime.spawns, actorId);
    const controls = actors.map(actor => {
      const { waiting, requested } = actor === actorId ? status : controlState(head, runtime, actor);
      return { actor, waiting, requested };
    });
    return { state, status, view, controls, events, settlements: head.settledLog.slice(-12) };
  });
}

function inspectStore(db) {
  return withReadTx(db, () => {
    const { head, runtime, archiveCursor, ledger } = readStateInTx(db);
    const out = {
      head,
      runtime,
      nativeHistory: ledger ? deepClone(ledger.turns) : deepClone(head.nativeHistory ?? []),
    };
    if (hasPartitionedWorld(head.format)) out.archiveCursor = archiveCursor;
    return out;
  });
}

function verifyWorldArchive(db) {
  let verifiedCursorKey = null;
  let verifiedStamp = null;
  try {
    const out = withReadTx(db, () => {
      const { head, runtime, archiveCursor } = readStateInTx(db);
      requireCondition(hasPartitionedWorld(head.format), "world archive disabled");
      const res = liveStore.verifyWorldArchiveInTx(db, runtime, archiveCursor);
      verifiedCursorKey = cursorCacheKey(archiveCursor);
      verifiedStamp = dbMutationStamp(db);
      return res;
    });
    if (verifiedCursorKey !== null && verifiedStamp !== null) {
      publishVerifiedArchiveForDb(db, verifiedCursorKey, verifiedStamp);
    }
    return out;
  } catch (err) {
    verifiedPartitionedDb.delete(db);
    throw err;
  }
}

function replayWorldArchive(db, { mode = "full" } = {}) {
  return withReadTx(db, () => {
    const { head, runtime, archiveCursor } = readStateInTx(db);
    requireCondition(hasPartitionedWorld(head.format), "world archive disabled");
    requireCondition(mode === "full" || mode === "streaming", `Unknown replay mode: ${mode}`);
    liveStore.verifyWorldArchiveInTx(db, runtime, archiveCursor);
    const res = mode === "full"
      ? liveStore.replayFullFromDb(db, runtime.state)
      : liveStore.replayStreamingFromDb(db, runtime.state);
    return { ok: true, mode, tick: res.tick, fingerprint: res.fingerprint, state: res.state };
  });
}

function inspectWorldArchive(db) {
  return withReadTx(db, () => {
    const row = db.prepare("SELECT envelope FROM head WHERE id = 1").get();
    requireCondition(Boolean(row && typeof row.envelope === "string"), "Missing dispatcher head row");
    const { head, archiveCursor } = readStateInTx(db);
    requireCondition(hasPartitionedWorld(head.format), "world archive disabled");
    const { counts, logicalArchiveBytes } = liveStore.getArchiveStats(db);
    return {
      archiveCursor,
      counts,
      logicalArchiveBytes,
      headBytes: Buffer.byteLength(row.envelope, "utf8"),
      liveRuntimeBytes: Buffer.byteLength(head.liveRuntimeCheckpoint, "utf8"),
    };
  });
}

function inspectCreatureView(db, actorId) {
  return withReadTx(db, () => {
    const { runtime, head } = readStateInTx(db);
    requireCondition(runtime.state.bodies.has(actorId), `Unknown actor: ${actorId}`);
    return world.deepFreeze({
      view: projectLocalReadOnly(runtime.state, runtime.spawns, actorId),
      sensed: deepClone(head.sensedEdges[actorId]),
    });
  });
}

function listNativeHistory(db, { actorId = null } = {}) {
  return withReadTx(db, () => {
    const { head, runtime, ledger } = readStateInTx(db);
    if (actorId !== null) {
      requireCondition(isNonEmptyString(actorId) && runtime.state.bodies.has(actorId), "Unknown actor");
    }
    const turns = ledger ? ledger.turns : (head.nativeHistory ?? []);
    return actorId === null
      ? deepClone(turns)
      : deepClone(turns.filter((turn) => turn.key.actorId === actorId));
  });
}

function listMockAcceptances(db) {
  return withReadTx(db, () => {
    const { head, ledger } = readStateInTx(db);
    if (!hasLedgerStorage(head.format)) {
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
    return db
      .prepare("SELECT seq, idempotency_key, kind, binding, request, request_ref, receipt FROM mock_service ORDER BY seq ASC")
      .all()
      .map((row) => {
        const idempotencyKey = hasPartitionedWorld(head.format)
          ? liveStore.decodeSqliteTextKey(row.idempotency_key, MAX_ENVELOPE_BYTES)
          : row.idempotency_key;
        const binding = world.parseStrictJson(row.binding, MAX_ENVELOPE_BYTES);
        const bindingKey = row.kind === "wake_intent" ? validateWakeKey(binding) : validateCompilerKey(binding);
        const hold = head.holds[idempotencyKey];
        requireCondition(
          Boolean(hold) &&
            hold.kind === row.kind &&
            hold.source !== "human" &&
            bindingKey.idempotencyKey === idempotencyKey &&
            bindingKey.kind === row.kind &&
            bindingKey.incarnationId === head.incarnationId &&
            bindingKey.runGeneration === head.runGeneration &&
            ledger.byActor.has(bindingKey.actorId) &&
            canonicalEqual(hold.key, bindingKey) &&
            row.binding === world.canonicalJson(hold.key),
          "Invalid mock_service binding"
        );
        requireCondition((row.request !== null) !== (row.request_ref !== null), "Invalid mock_service request storage");
        let request;
        if (hold.requestMode === "ref") {
          requireCondition(
            row.request_ref !== null && row.request === null && row.kind === "wake_intent",
            "Invalid mock_service request_ref storage"
          );
          request = resolveMockRequestRef(row.request_ref, bindingKey, head, ledger, "Invalid mock_service request_ref").request;
        } else {
          requireCondition(
            hold.requestMode === "inline" && row.request !== null && row.request_ref === null,
            "Invalid mock_service inline request storage"
          );
          request = world.parseStrictJson(row.request, MAX_ENVELOPE_BYTES);
          requireCondition(
            row.request === world.canonicalJson(request) && world.sha256Hex(row.request) === hold.requestDigest,
            "Invalid mock_service inline request digest"
          );
        }
        const receipt = world.parseStrictJson(row.receipt, MAX_ENVELOPE_BYTES);
        requireCondition(
          isPlainObject(receipt) && Object.hasOwn(receipt, "key") && canonicalEqual(receipt.key, hold.key),
          "Invalid mock_service receipt binding"
        );
        return {
          seq: row.seq,
          idempotencyKey,
          kind: row.kind,
          binding,
          request,
          receipt,
        };
      });
  });
}

module.exports = {
  DISPATCHER_FORMAT,
  CONTROL_FORMAT,
  DISPATCHER_LEDGER_FORMAT,
  CONTROL_LEDGER_FORMAT,
  CONTROL_PARTITIONED_FORMAT,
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
  stepOfflineBatch,
  recover,
  inspectStore,
  inspectResearchView,
  inspectCreatureView,
  listNativeHistory,
  listMockAcceptances,
  verifyWorldArchive,
  replayWorldArchive,
  inspectWorldArchive,
  validateWakeKey,
  validateCompilerKey,
  validateWakeReceipt,
  validateCompilerReceipt,
};
