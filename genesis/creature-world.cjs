// Canonical Genesis multi-Creature world with opt-in deferred crafting and callable tool instances.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
//   for single-occupancy grid physics, tick phase order, observer-local opaque refs, grants, RC satiety decay,
//   energy ledger, contender-only spatial rotation, journal replay, and invariants.
// - Adapted from genesis/experiments/structural-gaps/hook/{hook.patch,run.cjs} and hook/atomic/{test.cjs,kernel.patch}
//   (remote 1c7618317b968569cc12f9fee2a6d32b862701e8) for stick + fiber harvest_hook binding, distance-2 clear-cardinal
//   reach sharing harvestGroups contention, 3-state strict JSON compiler boundary, and deferred craft commitment.
// - Adapted from demiurge/{kernel,checkpoint,rules}.py (remote 355fdcbe56a689ceda7419b384e1627c699c636c)
//   for deferred craft job payload pinning, no-substitution completion check, released=[] starvation handling,
//   and strict checkpoint re-validation even when digest is recomputed (implemented natively in JS; no Python SWM import).
// - Inspired by SWARM_STEP (bounded deterministic tick execution and preemption), TOONTALK_LOGO (world-object carriers),
//   and PZ_PARALLEL (simultaneous start-of-tick observation and atomic step settlement).
// - Compared against SWM_HANDOFF (deferred semantic crafting contract).
// - Original opt-in hungerProjection mode hides private satiety S from observe() and emits hungry: true only when alive && S < HUNGER_THRESHOLD_S (adapted from HUNGER.md/INTAKE.md/PROJECTION.md; preserves legacy observe/checkpoint payloads when disabled).
// - Original opt-in live-state partition hooks (genesis.creature.live_world_state.v1) integrated from
//   audited commit d8c5858e8f925d4eea7683318be9a1cedb1e4df3, adapted for slots-v3 corpse/allocated-ID
//   retirement-oracle parity and hungerProjection serialization; default checkpoint.v1 and unpartitioned
//   behavior remain unchanged.
// - Original project promotion; zero external dependencies, zero edits to frozen experiments, zero model API calls.
"use strict";

const crypto = require("node:crypto");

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

const DEFAULT_MFG_GRANTS = Object.freeze({
  move: true,
  harvest: true,
  pickup: true,
  eat: true,
  make: true,
  use: true,
});

const ALLOWED_RECIPE_STEPS = new Set(["shape", "bind"]);
const COMPILER_REFUSAL_REASONS = new Set([
  "no_compiler",
  "compiler_error",
  "provider_rejected",
  "clarify",
  "invalid_reply",
  "illegal_method",
  "illegal_function",
  "invalid_material_inputs",
]);
const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const RECIPE_ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
const RECIPE_REF_RE = /^rcp-[0-9a-f]{16}$/;
const CHECKPOINT_FORMAT = "genesis.creature.checkpoint.v1";
const LIVE_WORLD_FORMAT = "genesis.creature.live_world_state.v1";
const LOCAL_ITEM_REF_RE = /^it-([1-9]\d*)$/;
const LOCAL_BUSH_REF_RE = /^b-([1-9]\d*)$/;
const LOCAL_BODY_REF_RE = /^c-([1-9]\d*)$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const ARCHIVE_ZERO_DIGEST = "0".repeat(64);
const activeStepping = new WeakSet();

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const manhattan = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const posKey = (x, z) => `${x},${z}`;
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isIntIn = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi;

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

const HUNGER_THRESHOLD_S = 50;

function isHungrySatiety(S) {
  return typeof S === "number" && Number.isFinite(S) && S < HUNGER_THRESHOLD_S;
}

function normalizeHungerProjectionConfig(raw) {
  if (raw === undefined || raw === false) return false;
  if (raw === true) return true;
  throw new Error("hungerProjection must be a boolean");
}

function computeCapacity(L, S) {
  if (L <= 0 || S <= 10) return 0;
  const loss = clamp((HUNGER_THRESHOLD_S - S) / 40, 0, 1);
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

function sha256Hex(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

// Pure-JS RFC 8259 strict JSON parser enforcing byte cap, nesting cap, no duplicate keys,
// no forbidden keys, and no trailing tokens. Zero shell-out to external runtimes.
function parseStrictJson(raw, maxBytes = 4096) {
  if (typeof raw !== "string") throw new Error("JSON input must be a string");
  if (Buffer.byteLength(raw, "utf8") > maxBytes) throw new Error(`JSON exceeds ${maxBytes} bytes`);

  let pos = 0;
  const len = raw.length;

  function skipWs() {
    while (pos < len) {
      const ch = raw.charCodeAt(pos);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) pos++;
      else break;
    }
  }

  function parseString() {
    if (raw[pos] !== '"') throw new Error("Expected '\"'");
    pos++;
    let out = "";
    while (pos < len) {
      const ch = raw[pos++];
      if (ch === '"') return out;
      const code = ch.charCodeAt(0);
      if (code < 0x20) throw new Error("Unescaped control character in string");
      if (ch === "\\") {
        if (pos >= len) throw new Error("Unterminated escape");
        const esc = raw[pos++];
        if (esc === '"') out += '"';
        else if (esc === "\\") out += "\\";
        else if (esc === "/") out += "/";
        else if (esc === "b") out += "\b";
        else if (esc === "f") out += "\f";
        else if (esc === "n") out += "\n";
        else if (esc === "r") out += "\r";
        else if (esc === "t") out += "\t";
        else if (esc === "u") {
          const hex = raw.slice(pos, pos + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error("Invalid unicode escape");
          pos += 4;
          out += String.fromCharCode(parseInt(hex, 16));
        } else {
          throw new Error(`Invalid escape \\${esc}`);
        }
      } else {
        out += ch;
      }
    }
    throw new Error("Unterminated string");
  }

  function parseNumber() {
    const start = pos;
    if (raw[pos] === "-") pos++;
    if (pos >= len) throw new Error("Invalid number");
    if (raw[pos] === "0") {
      pos++;
      if (pos < len && raw[pos] >= "0" && raw[pos] <= "9") {
        throw new Error("Leading zero in number");
      }
    } else if (raw[pos] >= "1" && raw[pos] <= "9") {
      while (pos < len && raw[pos] >= "0" && raw[pos] <= "9") pos++;
    } else {
      throw new Error("Invalid number");
    }
    if (raw[pos] === ".") {
      pos++;
      if (!(pos < len && raw[pos] >= "0" && raw[pos] <= "9")) throw new Error("Invalid fraction");
      while (pos < len && raw[pos] >= "0" && raw[pos] <= "9") pos++;
    }
    if (raw[pos] === "e" || raw[pos] === "E") {
      pos++;
      if (raw[pos] === "+" || raw[pos] === "-") pos++;
      if (!(pos < len && raw[pos] >= "0" && raw[pos] <= "9")) throw new Error("Invalid exponent");
      while (pos < len && raw[pos] >= "0" && raw[pos] <= "9") pos++;
    }
    const num = Number(raw.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error("Non-finite number");
    return num;
  }

  function parseValue(depth) {
    if (depth > 16) throw new Error("JSON nesting too deep");
    skipWs();
    if (pos >= len) throw new Error("Unexpected end of JSON");
    const ch = raw[pos];
    if (ch === "{") {
      pos++;
      const obj = Object.create(null);
      const seen = new Set();
      skipWs();
      if (raw[pos] === "}") {
        pos++;
        return obj;
      }
      while (true) {
        skipWs();
        if (raw[pos] !== '"') throw new Error("Expected object key string");
        const key = parseString();
        if (FORBIDDEN_JSON_KEYS.has(key)) throw new Error(`Forbidden key: ${key}`);
        if (seen.has(key)) throw new Error(`Duplicate key: ${key}`);
        seen.add(key);
        skipWs();
        if (raw[pos] !== ":") throw new Error("Expected ':'");
        pos++;
        obj[key] = parseValue(depth + 1);
        skipWs();
        if (raw[pos] === "}") {
          pos++;
          return obj;
        }
        if (raw[pos] !== ",") throw new Error("Expected ',' or '}'");
        pos++;
      }
    }
    if (ch === "[") {
      pos++;
      const arr = [];
      skipWs();
      if (raw[pos] === "]") {
        pos++;
        return arr;
      }
      while (true) {
        arr.push(parseValue(depth + 1));
        skipWs();
        if (raw[pos] === "]") {
          pos++;
          return arr;
        }
        if (raw[pos] !== ",") throw new Error("Expected ',' or ']'");
        pos++;
      }
    }
    if (ch === '"') return parseString();
    if (ch === "-" || (ch >= "0" && ch <= "9")) return parseNumber();
    if (raw.startsWith("true", pos)) {
      pos += 4;
      return true;
    }
    if (raw.startsWith("false", pos)) {
      pos += 5;
      return false;
    }
    if (raw.startsWith("null", pos)) {
      pos += 4;
      return null;
    }
    throw new Error(`Unexpected token at ${pos}`);
  }

  const value = parseValue(0);
  skipWs();
  if (pos !== len) throw new Error("Trailing content after JSON");
  return value;
}

function normalizeInputsList(inputs) {
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > 8) return null;
  const seen = new Set();
  const list = [];
  for (const entry of inputs) {
    if (!isPlainObject(entry)) return null;
    const keys = Object.keys(entry);
    if (keys.length !== 2 || !Object.hasOwn(entry, "type") || !Object.hasOwn(entry, "qty")) return null;
    if (typeof entry.type !== "string" || !/^[a-z][a-z0-9_]{0,31}$/.test(entry.type)) return null;
    if (seen.has(entry.type)) return null;
    if (!Number.isSafeInteger(entry.qty) || entry.qty < 1 || entry.qty > 64) return null;
    seen.add(entry.type);
    list.push({ type: entry.type, qty: entry.qty });
  }
  list.sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
  return list;
}

function sameInputs(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].type !== b[i].type || a[i].qty !== b[i].qty) return false;
  }
  return true;
}

function signatureFor(inputs, steps, outputType) {
  const sortedInputs = [...inputs]
    .map((e) => ({ type: e.type, qty: e.qty }))
    .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
  return canonicalJson({ inputs: sortedInputs, steps: steps.slice(), output: outputType });
}

function recipeRefFor(signature) {
  return `rcp-${sha256Hex(signature).slice(0, 16)}`;
}

function findRecipeByRef(state, recipeRef) {
  if (typeof recipeRef !== "string" || !RECIPE_REF_RE.test(recipeRef)) return null;
  for (const rec of state.recipes.values()) {
    if (recipeRefFor(rec.signature) === recipeRef) return rec;
  }
  return null;
}

function validateRecipeDefinition(def, { defaultDuration = 3, expectedInputs = null } = {}) {
  if (!isPlainObject(def)) return { ok: false, reason: "invalid_reply" };
  const keys = Object.keys(def);
  const allowedTop = new Set(["id", "inputs", "steps", "output", "duration", "signature"]);
  if (keys.some((k) => !allowedTop.has(k))) return { ok: false, reason: "invalid_reply" };
  for (const req of ["id", "inputs", "steps", "output"]) {
    if (!Object.hasOwn(def, req)) return { ok: false, reason: "invalid_reply" };
  }
  if (typeof def.id !== "string" || !RECIPE_ID_RE.test(def.id)) {
    return { ok: false, reason: "invalid_reply" };
  }

  let duration = defaultDuration;
  if (Object.hasOwn(def, "duration")) {
    if (!isIntIn(def.duration, 1, 12)) return { ok: false, reason: "invalid_reply" };
    duration = def.duration;
  }

  // Validate method steps strictly against allowed manufacturing operations.
  if (!Array.isArray(def.steps) || def.steps.length === 0 || def.steps.length > 4) {
    return { ok: false, reason: "illegal_method" };
  }
  const steps = [];
  for (const s of def.steps) {
    if (typeof s !== "string" || !ALLOWED_RECIPE_STEPS.has(s)) {
      return { ok: false, reason: "illegal_method" };
    }
    steps.push(s);
  }
  if (!steps.includes("bind")) {
    return { ok: false, reason: "illegal_method" };
  }

  // Validate output callable function strictly against harvest_hook / reap / bush / reach 2.
  const out = def.output;
  if (!isPlainObject(out)) return { ok: false, reason: "invalid_reply" };
  const allowedOut = new Set(["type", "method", "target", "reach", "maxUses"]);
  if (Object.keys(out).some((k) => !allowedOut.has(k))) return { ok: false, reason: "invalid_reply" };
  for (const req of ["type", "method", "target", "reach"]) {
    if (!Object.hasOwn(out, req)) return { ok: false, reason: "invalid_reply" };
  }
  let maxUses = null;
  if (Object.hasOwn(out, "maxUses") && out.maxUses !== null) {
    if (!isIntIn(out.maxUses, 1, 16)) return { ok: false, reason: "invalid_reply" };
    maxUses = out.maxUses;
  }
  if (
    out.type !== "harvest_hook" ||
    out.method !== "reap" ||
    out.target !== "bush" ||
    out.reach !== 2
  ) {
    return { ok: false, reason: "illegal_function" };
  }

  // Validate material inputs.
  const inputs = normalizeInputsList(def.inputs);
  if (!inputs) return { ok: false, reason: "invalid_material_inputs" };
  const byType = new Map(inputs.map((e) => [e.type, e.qty]));
  if ((byType.get("stick") || 0) < 1 || (byType.get("fiber") || 0) < 1) {
    return { ok: false, reason: "invalid_material_inputs" };
  }
  if (expectedInputs !== null && !sameInputs(inputs, expectedInputs)) {
    return { ok: false, reason: "invalid_material_inputs" };
  }

  const signature = signatureFor(inputs, steps, out.type);
  if (Object.hasOwn(def, "signature") && def.signature !== signature) {
    return { ok: false, reason: "invalid_reply" };
  }

  return {
    ok: true,
    candidate: {
      id: def.id,
      signature,
      inputs,
      steps,
      duration,
      output: {
        type: out.type,
        method: out.method,
        target: out.target,
        reach: out.reach,
        maxUses,
      },
    },
  };
}

function validateCompilerReply(rawReply, expectedInputs, defaultCraftDuration = 3) {
  let parsed;
  try {
    parsed = parseStrictJson(rawReply, 4096);
  } catch {
    return { ok: false, status: "invalid_reply", reason: "invalid_reply" };
  }
  if (!isPlainObject(parsed) || typeof parsed.status !== "string") {
    return { ok: false, status: "invalid_reply", reason: "invalid_reply" };
  }
  const keys = Object.keys(parsed);
  if (parsed.status === "reject") {
    if (keys.length !== 1) return { ok: false, status: "invalid_reply", reason: "invalid_reply" };
    return { ok: false, status: "reject", reason: "provider_rejected" };
  }
  if (parsed.status === "clarify") {
    if (keys.length !== 1) return { ok: false, status: "invalid_reply", reason: "invalid_reply" };
    return { ok: false, status: "clarify", reason: "clarify" };
  }
  if (parsed.status === "accept") {
    if (keys.length !== 2 || !Object.hasOwn(parsed, "artifact")) {
      return { ok: false, status: "invalid_reply", reason: "invalid_reply" };
    }
    const art = parsed.artifact;
    if (!isPlainObject(art) || Object.hasOwn(art, "signature")) {
      return { ok: false, status: "invalid_reply", reason: "invalid_reply" };
    }
    const res = validateRecipeDefinition(art, {
      defaultDuration: defaultCraftDuration,
      expectedInputs,
    });
    if (!res.ok) {
      return { ok: false, status: res.reason, reason: res.reason };
    }
    return { ok: true, status: "accept", candidate: res.candidate };
  }
  return { ok: false, status: "invalid_reply", reason: "invalid_reply" };
}

function validateRecordedCompilerDecision(decision, expectedInputs = null) {
  if (!isPlainObject(decision) || typeof decision.status !== "string") {
    throw new Error("Invalid recorded compiler decision");
  }
  const keys = Object.keys(decision);
  if (decision.status === "refused") {
    if (keys.length !== 2 || !Object.hasOwn(decision, "reason") ||
        typeof decision.reason !== "string" || !COMPILER_REFUSAL_REASONS.has(decision.reason)) {
      throw new Error("Invalid recorded compiler refusal decision");
    }
    return { status: "refused", reason: decision.reason };
  }
  if (decision.status === "accept") {
    if (keys.length !== 2 || !Object.hasOwn(decision, "candidate") || !isPlainObject(decision.candidate)) {
      throw new Error("Invalid recorded compiler accept decision");
    }
    const vr = validateRecipeDefinition(decision.candidate, { expectedInputs });
    if (!vr.ok || !Object.hasOwn(decision.candidate, "signature") ||
        decision.candidate.signature !== vr.candidate.signature) {
      throw new Error("Invalid recorded compiler candidate");
    }
    return { status: "accept", candidate: deepClone(vr.candidate) };
  }
  throw new Error("Invalid recorded compiler decision status");
}

function canonicalRecipeKey(rule) {
  return canonicalJson({
    id: rule.id,
    inputs: rule.inputs,
    steps: rule.steps,
    duration: rule.duration,
    output: rule.output,
  });
}

function compatibleRecipe(state, candidate) {
  const existing = state.recipes.get(candidate.signature);
  if (!existing) return { ok: true, rule: candidate, reused: false };
  if (canonicalRecipeKey(existing) !== canonicalRecipeKey(candidate)) {
    return { ok: false, reason: "recipe_conflict" };
  }
  return { ok: true, rule: existing, reused: true };
}

function normalizeManufacturingConfig(raw) {
  if (!raw || raw === false) {
    return { enabled: false, proposeDuration: 0, craftDuration: 0 };
  }
  if (raw === true) {
    return { enabled: true, proposeDuration: 2, craftDuration: 3 };
  }
  if (!isPlainObject(raw)) throw new Error("Invalid manufacturing config");
  if (raw.enabled === false) {
    return { enabled: false, proposeDuration: 0, craftDuration: 0 };
  }
  const proposeDuration = raw.proposeDuration ?? 2;
  const craftDuration = raw.craftDuration ?? 3;
  if (!isIntIn(proposeDuration, 1, 12)) throw new Error("proposeDuration must be integer 1..12");
  if (!isIntIn(craftDuration, 1, 12)) throw new Error("craftDuration must be integer 1..12");
  return { enabled: true, proposeDuration, craftDuration };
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

function isRetiredLocalItemRef(table, localRef) {
  if (typeof localRef !== "string" || table.toWorld.has(localRef)) return false;
  const m = LOCAL_ITEM_REF_RE.exec(localRef);
  if (!m) return false;
  const num = Number(m[1]);
  return Number.isSafeInteger(num) && num >= 1 && num <= table.seq.item;
}

function isReady(state, bodyId) {
  const body = state.bodies.get(bodyId);
  if (!body || !body.alive) return false;
  if (!state.manufacturing?.enabled) return true;
  return state.tick >= body.busyUntil && body.job === null;
}

function validItemText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

const ADD_ITEM_FIELDS = new Set(["kind", "id", "type", "qty", "holder", "x", "z"]);

// v2/v3 distinguish malformed item input from a valid but occupied destination.
function validateItemInput(state, spec, initial) {
  if (!isPlainObject(spec) || !validItemText(spec.type) ||
      ((!initial || Object.hasOwn(spec, "id")) && !validItemText(spec.id)) ||
      (Object.hasOwn(spec, "qty") && !isIntIn(spec.qty, 1, 64))) {
    throw new Error("Invalid item fields");
  }
  if (!initial && Object.keys(spec).some(key => !ADD_ITEM_FIELDS.has(key))) {
    throw new Error("Invalid add_item field");
  }
  // The food ledger has no exogenous berry credits.
  if (!initial && spec.type === "berry") throw new Error("Invalid add_item berry supply");
  if (Object.hasOwn(spec, "holder")) {
    if (Object.hasOwn(spec, "x") || Object.hasOwn(spec, "z") ||
        !validItemText(spec.holder) || !state.bodies.get(spec.holder)?.alive) {
      throw new Error("Invalid item holder");
    }
  } else if (!Number.isSafeInteger(spec.x) || !Number.isSafeInteger(spec.z) ||
             !passable(state, spec.x, spec.z)) {
    throw new Error("Invalid item position");
  }
}

// Each occupied or retired candidate consumes a distinct sequence number. At most
// occupied.size + retiredCount + 1 probes are needed even for a contiguous reserved prefix.
function allocateItemId(cursor, prefix, occupied, { isRetired = null, retiredCount = 0 } = {}) {
  for (let i = 0; i <= occupied.size + retiredCount; i++) {
    const id = prefix + "-" + String(cursor.nextWorldItemSeq++).padStart(4, "0");
    if (!occupied.has(id) && !(isRetired && isRetired(id))) return id;
  }
  throw new Error("Invalid item sequence");
}

function allocateWorldItemId(state, prefix) {
  if (!usesCorpses(state)) {
    return `${prefix}-${String(state.nextWorldItemSeq++).padStart(4, "0")}`;
  }
  const partition = state.partition || null;
  const retiredCount = partition
    ? partition.archivedConsumedBerries + partition.archivedCraftedCount
    : 0;
  let isRetired = null;
  if (partition) {
    if (typeof partition.hasRetiredItemId === "function") {
      isRetired = partition.hasRetiredItemId;
    } else if (retiredCount > 0) {
      throw new Error(`Retired item oracle required for allocateItemId on partitioned state: ${prefix}`);
    }
  }
  return allocateItemId(state, prefix, state.items, { isRetired, retiredCount });
}

function createWorld(config) {
  const map = config.map.map((row) => String(row));
  const height = map.length;
  const width = map[0].length;
  const startTick = config.startTick ?? 0;
  const visibility = config.visibility ?? 2;
  const tactileSense = config.tactileSense ?? false;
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
  const manufacturing = normalizeManufacturingConfig(config.manufacturing);
  const hungerProjection = normalizeHungerProjectionConfig(config.hungerProjection);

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
  const baseGrants = manufacturing.enabled ? DEFAULT_MFG_GRANTS : DEFAULT_GRANTS;
  for (const spec of config.bodies) {
    if (bodies.has(spec.id)) throw new Error(`Duplicate body id: ${spec.id}`);
    const L = spec.L ?? 100;
    const S = spec.S ?? 80;
    const C = computeCapacity(L, S);
    const alive = L > 0 && S > 10;
    const E = alive ? Math.min(C, Math.max(0, spec.E ?? C)) : 0;
    const bodyGrants = { ...baseGrants, ...(spec.grants || {}) };
    const bodyVisibility = spec.visibility ?? visibility;
    const bodyTactile = spec.tactileSense ?? tactileSense;
    const body = {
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
    };
    if (manufacturing.enabled) {
      body.busyUntil = startTick;
      body.job = null;
    }
    bodies.set(spec.id, body);
    refs.set(spec.id, createRefTable());
    initialTotalE += E;
  }

  const items = new Map();
  const initialItemsByType = new Map();
  const initialNonBerryUnits = new Map();
  const cursor = { nextWorldItemSeq: 1 };
  const initial = { config, map, width, height, bodies, bushes };
  const reserved = usesCorpses(initial) ? new Set() : null;
  if (reserved) {
    if (config.items !== undefined && !Array.isArray(config.items)) throw new Error("Invalid initial items");
    for (const it of config.items || []) {
      validateItemInput(initial, it, true);
      if (it.id) reserved.add(it.id);
    }
  }
  for (const it of config.items || []) {
    const worldId = it.id || (reserved ? allocateItemId(cursor, "witem", reserved)
      : `witem-${String(cursor.nextWorldItemSeq++).padStart(4, "0")}`);
    if (items.has(worldId)) throw new Error(`Duplicate item id: ${worldId}`);
    const loc = it.holder
      ? { kind: "body", id: it.holder }
      : { kind: "ground", x: it.x, z: it.z };
    if (manufacturing.enabled) {
      const qty = it.qty ?? 1;
      if (!isIntIn(qty, 1, 64)) throw new Error(`Invalid item qty for ${worldId}`);
      items.set(worldId, {
        id: worldId,
        type: it.type,
        qty,
        loc,
        tool: null,
        craftedFrom: null,
      });
      if (it.type !== "berry") {
        initialNonBerryUnits.set(it.type, (initialNonBerryUnits.get(it.type) || 0) + qty);
      }
    } else {
      items.set(worldId, { id: worldId, type: it.type, loc });
    }
    if (!initialItemsByType.has(it.type)) initialItemsByType.set(it.type, new Set());
    initialItemsByType.get(it.type).add(worldId);
  }

  const ledger = {
    initialBushBerries,
    initialItemsByType,
    initialTotalE,
    totalIntakeE: 0,
    totalSpentE: 0,
    totalClippedOrLostE: 0,
  };
  if (manufacturing.enabled) {
    ledger.initialNonBerryUnits = initialNonBerryUnits;
    ledger.exogenousAddedUnits = new Map();
    ledger.exogenousRemovedUnits = new Map();
  }

  const stats = {
    berriesHarvested: 0,
    berriesConsumed: 0,
    berriesRegenerated: 0,
    moveConflicts: 0,
    harvestConflicts: 0,
    pickupConflicts: 0,
  };
  if (manufacturing.enabled) {
    stats.craftsStarted = 0;
    stats.craftsCompleted = 0;
    stats.craftsFailed = 0;
    stats.craftsInterrupted = 0;
    stats.recipesRegistered = 0;
    stats.recipesReused = 0;
    stats.toolUses = 0;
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
    manufacturing,
    ...(hungerProjection ? { hungerProjection: true } : {}),
    bodies,
    bushes,
    items,
    recipes: manufacturing.enabled ? new Map() : undefined,
    craftOutcomes: manufacturing.enabled ? [] : undefined,
    refs,
    nextWorldItemSeq: cursor.nextWorldItemSeq,
    conflictCounts: new Map(),
    ledger,
    events: [],
    journal: [],
    stats,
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

// Original project experiment. Scope, provenance and unresolved cases: reports/genesis-cell-capacity.md.
function groundLimits(state) {
  const study = state.config.cellCapacityStudy;
  if (study === undefined) return null;
  if (!state.manufacturing.enabled || !["slots-v1", "slots-v2", "slots-v3"].includes(study?.version) || !Array.isArray(study.piles)) {
    throw new Error("Invalid cell capacity study");
  }
  const piles = new Set();
  for (const { x, z } of study.piles) {
    const key = x + "," + z;
    if (!Number.isInteger(x) || !Number.isInteger(z) || !passable(state, x, z) || piles.has(key)) {
      throw new Error("Invalid storage pile");
    }
    piles.add(key);
  }
  return piles;
}

function placementEnabled(state) {
  const study = state.config.cellCapacityStudy;
  return study?.version === "slots-v3" && study.placement === true;
}

function canPlace(body) {
  return body.grants.pickup === true && body.grants.place === true;
}

function usesCorpses(state) {
  const version = state.config.cellCapacityStudy?.version;
  return version === "slots-v2" || version === "slots-v3";
}

function corpseAt(state, x, z) {
  if (usesCorpses(state)) {
    for (const b of state.bodies.values()) if (!b.alive && b.x === x && b.z === z) return b;
  }
  return null;
}

function freeGroundSlot(state, piles, x, z) {
  return passable(state, x, z) && !corpseAt(state, x, z) &&
    groundItemsAt(state, x, z).length < (piles.has(x + "," + z) ? 4 : 1);
}

function placeOrRefuse(state, loc, item, actor) {
  if (!usesCorpses(state)) {
    checkIncoming(state, loc);
    return true;
  }
  const { x, z } = loc;
  if (Number.isInteger(x) && Number.isInteger(z) && freeGroundSlot(state, groundLimits(state), x, z)) return true;
  recordEvent(state, "placement_refused", actor, { item, at: [x, z], reason: "no_ground_slot" });
  return false;
}

// One index per death phase. Only ordinary, stationary floor IDs can transmit
// pressure. Piles can receive items but cannot be emptied to open a path.
function crowdingIndex(state, piles) {
  const floor = new Map();
  for (const item of state.items.values()) {
    if (item.loc.kind !== "ground") continue;
    const key = posKey(item.loc.x, item.loc.z);
    if (!floor.has(key)) floor.set(key, []);
    floor.get(key).push(item);
  }
  const blocked = new Set([...state.bushes.values()].map(b => posKey(b.x, b.z)));
  const living = new Set();
  for (const b of state.bodies.values()) (b.alive ? living : blocked).add(posKey(b.x, b.z));
  return { floor, blocked, living, piles, moved: new Set() };
}

const MAX_PUSH_STEPS = 4;
function pushToVacancy(state, index, actor, item) {
  const { floor, blocked, living, piles, moved } = index;
  const { x, z } = item.loc;
  const seen = new Set([posKey(x, z)]);
  let layer = [{ x, z, item, prev: null }];
  let end = null;
  for (let depth = 1; depth <= MAX_PUSH_STEPS && layer.length && !end; depth++) {
    const next = [];
    for (const prev of layer) {
      for (const [dx, dz] of Object.values(DIRS)) {
        const nx = prev.x + dx, nz = prev.z + dz;
        const key = posKey(nx, nz);
        if (seen.has(key)) continue;
        seen.add(key);
        const terrain = terrainAt(state, nx, nz);
        if (!terrain || terrain === "w" || blocked.has(key)) continue;
        const stock = floor.get(key) ?? [];
        if (!stock.length || (piles.has(key) && stock.length < 4)) {
          // At equal depth, prefer a completely empty cell over a spare pile slot.
          if (!end || (!stock.length && end.partial)) end = { x: nx, z: nz, prev, partial: !!stock.length };
        } else if (!piles.has(key) && !living.has(key) && !moved.has(stock[0].id)) {
          next.push({ x: nx, z: nz, item: stock[0], prev });
        }
      }
    }
    layer = next;
  }
  if (!end) {
    recordEvent(state, "crowding_blocked", actor, { item: item.id, at: [x, z], reason: "no_local_path" });
    return;
  }
  // Fill the vacancy first. Every event is one legal edge, with no transient overflow.
  for (let dest = end; dest.prev; dest = dest.prev) {
    const src = dest.prev;
    const from = floor.get(posKey(src.x, src.z));
    const key = posKey(dest.x, dest.z);
    if (!floor.has(key)) floor.set(key, []);
    from.splice(from.indexOf(src.item), 1);
    floor.get(key).push(src.item);
    src.item.loc = { kind: "ground", x: dest.x, z: dest.z };
    moved.add(src.item.id);
    recordEvent(state, "displaced", actor, { item: src.item.id, from: [src.x, src.z], to: [dest.x, dest.z] });
  }
}

// All deaths are already marked. No displacement may enter another death cell.
function settleCorpses(state, deaths) {
  if (!deaths.length) return;
  const piles = groundLimits(state);
  const index = state.config.cellCapacityStudy.version === "slots-v3" ? crowdingIndex(state, piles) : null;
  for (const body of deaths) {
    const { x, z, id } = body;
    const held = inventoryOf(state, id);
    for (const item of held) item.loc = { kind: "corpse", id };
    recordEvent(state, "starved", id, { at: [x, z], dropped: [], contained: held.map(i => i.id) });
    if (index) {
      const sources = index.floor.get(posKey(x, z)) ?? [];
      for (const item of sources.slice()) pushToVacancy(state, index, id, item);
      continue;
    }
    for (const item of groundItemsAt(state, x, z)) {
      const step = Object.values(DIRS).find(([dx, dz]) => freeGroundSlot(state, piles, x + dx, z + dz));
      if (!step) {
        // The pre-existing ground slot remains occupied and can only be emptied.
        recordEvent(state, "crowding_blocked", id, { item: item.id, at: [x, z], reason: "no_adjacent_slot" });
        continue;
      }
      const [nx, nz] = [x + step[0], z + step[1]];
      item.loc = { kind: "ground", x: nx, z: nz };
      recordEvent(state, "displaced", id, { item: item.id, from: [x, z], to: [nx, nz] });
    }
  }
}

function checkPlacement(state, piles, loc, occupied, death = false) {
  const { x, z } = loc;
  if (!Number.isInteger(x) || !Number.isInteger(z) || !passable(state, x, z)) {
    throw new Error("Invalid ground placement");
  }
  const limit = piles.has(x + "," + z) ? 4 : 1;
  if (occupied >= limit) {
    throw new Error(death ? "Cell study unresolved: death overflow" : "Ground cell full");
  }
}

function checkIncoming(state, loc, death = false) {
  const piles = groundLimits(state);
  if (piles) checkPlacement(state, piles, loc, groundItemsAt(state, loc.x, loc.z).length, death);
}

function checkInventorySlot(state, id, item) {
  const body = state.bodies.get(id);
  if (body?.alive && inventoryOf(state, id).length < body.capacity) return true;
  if (!usesCorpses(state)) throw new Error("No inventory slot");
  recordEvent(state, "placement_refused", id, { item, reason: "no_inventory_slot" });
  return false;
}

// New opt-in scenes only. Check both config and effective checkpoint fields.
function verifyPlacementRanges(state) {
  const { contact = 1, visibility = 2, bodies } = state.config;
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  if (!valid(contact) || !valid(visibility) ||
      state.contact !== contact || state.visibility !== visibility) {
    throw new Error("Invalid placement range");
  }
  const ranges = new Map(bodies.map(b => [b.id, b.visibility === undefined ? visibility : b.visibility]));
  for (const [id, body] of state.bodies) {
    if (!valid(body.visibility) || body.visibility !== ranges.get(id)) {
      throw new Error("Invalid placement range");
    }
  }
}

function verifySlots(state) {
  if (placementEnabled(state)) verifyPlacementRanges(state);
  const piles = groundLimits(state);
  if (!piles) return;
  const counts = new Map();
  if (usesCorpses(state)) {
    const retiredCount = state.partition
      ? state.partition.archivedConsumedBerries + state.partition.archivedCraftedCount
      : 0;
    if (!isIntIn(state.nextWorldItemSeq, 1, Number.MAX_SAFE_INTEGER - state.items.size - retiredCount - 1)) {
      throw new Error("Invalid item sequence");
    }
    for (const [id, it] of state.items) {
      if (!validItemText(id) || it.id !== id || !validItemText(it.type)) throw new Error("Invalid item identity");
    }
  }
  for (const body of state.bodies.values()) {
    if (body.capacity !== 4) throw new Error("Cell study requires four inventory slots");
  }
  for (const { loc, type, tool, qty } of state.items.values()) {
    if ((tool || type === "berry") && qty !== 1) throw new Error("Non-stackable item quantity");
    if (loc.kind !== "ground") continue;
    const key = loc.x + "," + loc.z;
    const count = counts.get(key) ?? 0;
    checkPlacement(state, piles, loc, count);
    counts.set(key, count + 1);
  }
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
  return passable(state, nx, nz) && !bodyAt(state, nx, nz) && !corpseAt(state, nx, nz);
}

function observe(state, bodyId) {
  const me = state.bodies.get(bodyId);
  if (!me) throw new Error(`Unknown body: ${bodyId}`);
  const refTable = state.refs.get(bodyId);
  // No in-map tile is farther away than the map's Manhattan diameter.
  const r = placementEnabled(state) ? Math.min(me.visibility, state.width + state.height - 2) : me.visibility;
  const mfg = Boolean(state.manufacturing?.enabled);

  const placementPiles = placementEnabled(state) ? groundLimits(state) : null;
  const tiles = [];
  for (let z = me.z - r; z <= me.z + r; z++) {
    for (let x = me.x - r; x <= me.x + r; x++) {
      const t = terrainAt(state, x, z);
      if (t && manhattan([me.x, me.z], [x, z]) <= r) {
        const tile = { dx: x - me.x, dz: z - me.z, terrain: t };
        if (placementPiles) {
          tile.slots = passable(state, x, z) && !corpseAt(state, x, z)
            ? (placementPiles.has(x + "," + z) ? 4 : 1) : 0;
        }
        tiles.push(tile);
      }
    }
  }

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
  const visibleStock = [];
  if (usesCorpses(state) && me.alive && me.grants.pickup === true) {
    for (const it of state.items.values()) {
      if (it.loc.kind !== "corpse") continue;
      const owner = state.bodies.get(it.loc.id);
      if (manhattan([me.x, me.z], [owner.x, owner.z]) <= Math.min(1, state.contact, r)) {
        visibleStock.push({ ...it, loc: { kind: "ground", x: owner.x, z: owner.z }, contained: true });
      }
    }
  }
  const itemsInView = [...state.items.values(), ...visibleStock]
    .filter((it) => it.loc.kind === "ground" && manhattan([me.x, me.z], [it.loc.x, it.loc.z]) <= r)
    .sort((a, b) => a.loc.z - b.loc.z || a.loc.x - b.loc.x || a.type.localeCompare(b.type));
  for (const it of itemsInView) {
    const view = {
      ref: getOrAssignLocalRef(refTable, "item", it.id),
      type: it.type,
      dx: it.loc.x - me.x,
      dz: it.loc.z - me.z,
    };
    if (mfg) {
      view.qty = it.qty;
      if (it.tool) {
        view.methods = it.tool.methods.slice();
        view.uses = it.tool.uses;
        view.reach = it.tool.reach;
        view.maxUses = it.tool.maxUses;
      }
    }
    if (usesCorpses(state) && it.contained) view.contained = true;
    visibleItems.push(view);
  }

  const visibleBodies = [];
  const othersInView = [...state.bodies.values()]
    .filter((o) => o.id !== me.id && (o.alive || usesCorpses(state)) && manhattan([me.x, me.z], [o.x, o.z]) <= r)
    .sort((a, b) => a.z - b.z || a.x - b.x);
  for (const o of othersInView) {
    visibleBodies.push({
      ref: getOrAssignLocalRef(refTable, "body", o.id),
      ...(!o.alive ? { corpse: true } : {}),
      dx: o.x - me.x,
      dz: o.z - me.z,
    });
  }

  const inv = inventoryOf(state, me.id).map((it) => {
    const view = {
      ref: getOrAssignLocalRef(refTable, "item", it.id),
      type: it.type,
    };
    if (mfg) {
      view.qty = it.qty;
      if (it.tool) {
        view.methods = it.tool.methods.slice();
        view.uses = it.tool.uses;
        view.reach = it.tool.reach;
        view.maxUses = it.tool.maxUses;
      }
    }
    if (placementPiles && me.alive && canPlace(me)) {
      view.methods = [...(view.methods || []), "place"];
    }
    return view;
  });

  const sense = me.tactileSense
    ? {
        north: canStep(state, me, 0, -1),
        south: canStep(state, me, 0, 1),
        east: canStep(state, me, 1, 0),
        west: canStep(state, me, -1, 0),
      }
    : null;

  const hideSatiety = state.hungerProjection === true;
  const selfObj = {
    x: me.x,
    z: me.z,
    E: me.E,
    C: me.C,
    ...(hideSatiety ? (me.alive && isHungrySatiety(me.S) ? { hungry: true } : {}) : { S: me.S }),
    alive: me.alive,
    load: inv.length,
    capacity: me.capacity,
    lastResult: deepClone(me.lastResult),
  };

  const obs = {
    tick: state.tick,
    self: selfObj,
    sense,
    inventory: inv,
    tiles,
    bushes: visibleBushes,
    items: visibleItems,
    others: visibleBodies,
  };

  if (mfg) {
    selfObj.busy = !isReady(state, me.id);
    selfObj.busyUntil = me.busyUntil;
    obs.manufacturing = true;
  }

  return deepFreeze(obs);
}

function recordEvent(state, kind, actor, detail = {}) {
  state.events.push({ tick: state.tick, kind, actor, ...detail });
}

function spendEnergy(state, body, amount) {
  body.E -= amount;
  body.energyLedger.spent += amount;
  state.ledger.totalSpentE += amount;
}

function orderContenders(state, targetKey, contenders) {
  const sorted = [...contenders].sort((a, b) => a.startZ - b.startZ || a.startX - b.startX);
  if (sorted.length <= 1) return sorted;
  const count = state.conflictCounts.get(targetKey) ?? state.initialConflictOffset;
  state.conflictCounts.set(targetKey, count + 1);
  const offset = ((count % sorted.length) + sorted.length) % sorted.length;
  return sorted.slice(offset).concat(sorted.slice(0, offset));
}

function applyIntervention(state, iv) {
  if (!iv || typeof iv !== "object") throw new Error("Invalid intervention");
  if (iv.kind === "revoke_grant") {
    const body = state.bodies.get(iv.actor);
    if (!body) throw new Error(`Unknown actor for revoke_grant: ${iv.actor}`);
    body.grants[iv.grant] = false;
    recordEvent(state, "revoked", iv.actor, { grant: iv.grant });
    return;
  }
  if (iv.kind === "transfer_item") {
    const it = state.items.get(iv.itemId);
    const dest = state.bodies.get(iv.toBody);
    if (!it || !dest || !dest.alive) throw new Error(`Invalid transfer_item: ${iv.itemId}`);
    if (it.loc.kind !== "body" && it.loc.kind !== "ground") {
      throw new Error(`Cannot transfer non-free item: ${iv.itemId}`);
    }
    if (state.config.cellCapacityStudy && !(it.loc.kind === "body" && it.loc.id === dest.id)) {
      if (!checkInventorySlot(state, dest.id, it.id)) return;
    }
    it.loc = { kind: "body", id: dest.id };
    recordEvent(state, "exogenous_transfer", dest.id, { item: it.id });
    return;
  }
  if (iv.kind === "drop_item") {
    const it = state.items.get(iv.itemId);
    if (!it || it.loc.kind !== "body") throw new Error(`Invalid drop_item: ${iv.itemId}`);
    const holder = state.bodies.get(it.loc.id);
    if (!placeOrRefuse(state, holder, it.id, holder.id)) return;
    it.loc = { kind: "ground", x: holder.x, z: holder.z };
    recordEvent(state, "exogenous_drop", holder.id, { item: it.id });
    return;
  }
  if (iv.kind === "add_item") {
    if (usesCorpses(state)) validateItemInput(state, iv, false);
    if (state.items.has(iv.id)) throw new Error(`Duplicate item in add_item: ${iv.id}`);
    if (state.partition) {
      if (typeof state.partition.hasRetiredItemId === "function") {
        if (state.partition.hasRetiredItemId(iv.id)) {
          throw new Error(`Duplicate item in add_item: ${iv.id}`);
        }
      } else if (state.partition.archivedConsumedBerries > 0 || state.partition.archivedCraftedCount > 0) {
        throw new Error(`Retired item oracle required for add_item on partitioned state: ${iv.id}`);
      }
    }
    const qty = iv.qty ?? 1;
    if (!isIntIn(qty, 1, 64)) throw new Error(`Invalid add_item qty: ${qty}`);
    const loc = iv.holder
      ? { kind: "body", id: iv.holder }
      : { kind: "ground", x: iv.x, z: iv.z };
    if (loc.kind === "ground" && !placeOrRefuse(state, loc, iv.id, null)) return;
    if (loc.kind === "body" && state.config.cellCapacityStudy && !checkInventorySlot(state, loc.id, iv.id)) return;
    state.items.set(iv.id, {
      id: iv.id,
      type: iv.type,
      qty,
      loc,
      tool: null,
      craftedFrom: null,
    });
    if (iv.type !== "berry") {
      const m = state.ledger.exogenousAddedUnits;
      m.set(iv.type, (m.get(iv.type) || 0) + qty);
    }
    recordEvent(state, "exogenous_add", iv.holder || null, { item: iv.id, type: iv.type, qty });
    return;
  }
  if (iv.kind === "reduce_qty") {
    const it = state.items.get(iv.itemId);
    if (!it || it.tool || !isIntIn(iv.amount, 1, it.qty - 1)) {
      throw new Error(`Invalid reduce_qty for ${iv.itemId}`);
    }
    it.qty -= iv.amount;
    if (it.type !== "berry") {
      const m = state.ledger.exogenousRemovedUnits;
      m.set(it.type, (m.get(it.type) || 0) + iv.amount);
    }
    recordEvent(state, "exogenous_reduce", it.loc.kind === "body" ? it.loc.id : null, {
      item: it.id,
      amount: iv.amount,
      remaining: it.qty,
    });
    return;
  }
  if (iv.kind === "set_satiety") {
    const body = state.bodies.get(iv.actor);
    if (!body || typeof iv.S !== "number") throw new Error(`Invalid set_satiety: ${iv.actor}`);
    body.sAnchor = iv.S;
    body.sAnchorTick = state.tick;
    body.S = iv.S;
    recordEvent(state, "exogenous_satiety", iv.actor, { S: iv.S });
    return;
  }
  throw new Error(`Unknown intervention kind: ${iv.kind}`);
}

function validateDeclaredInputs(state, body, refTable, inputsList) {
  if (!Array.isArray(inputsList) || inputsList.length === 0 || inputsList.length > 8) {
    return { ok: false, reason: "invalid_material_inputs" };
  }
  const seenRefs = new Set();
  const seenWorldIds = new Set();
  const totals = new Map();
  const parts = [];

  for (const entry of inputsList) {
    if (!isPlainObject(entry)) return { ok: false, reason: "invalid_material_inputs" };
    const keys = Object.keys(entry);
    if (keys.length !== 2 || !Object.hasOwn(entry, "item") || !Object.hasOwn(entry, "qty")) {
      return { ok: false, reason: "invalid_material_inputs" };
    }
    const rawRef = typeof entry.item === "string"
      ? entry.item
      : (entry.item && typeof entry.item === "object" && typeof entry.item.ref === "string" ? entry.item.ref : null);
    if (!rawRef) return { ok: false, reason: "invalid_material_inputs" };
    if (!Number.isSafeInteger(entry.qty) || entry.qty < 1 || entry.qty > 64) {
      return { ok: false, reason: "invalid_material_inputs" };
    }
    if (seenRefs.has(rawRef)) return { ok: false, reason: "duplicate_input" };
    seenRefs.add(rawRef);

    const worldItemId = resolveLocalRef(refTable, "item", rawRef);
    const it = worldItemId ? state.items.get(worldItemId) : null;
    if (!it) {
      if (isRetiredLocalItemRef(refTable, rawRef)) return { ok: false, reason: "inaccessible" };
      return { ok: false, reason: "missing_materials" };
    }
    if (seenWorldIds.has(it.id)) return { ok: false, reason: "duplicate_input" };
    seenWorldIds.add(it.id);

    if (it.loc.kind !== "body" || it.loc.id !== body.id) {
      return { ok: false, reason: "inaccessible" };
    }
    if (it.tool || it.qty < entry.qty) {
      return { ok: false, reason: "invalid_material_inputs" };
    }
    totals.set(it.type, (totals.get(it.type) || 0) + entry.qty);
    parts.push({ itemId: it.id, type: it.type, qty: entry.qty });
  }

  parts.sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0));
  const expectedInputs = [...totals.entries()]
    .map(([type, qty]) => ({ type, qty }))
    .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
  return { ok: true, parts, expectedInputs, totals };
}

// Overlap candidate (reports/genesis-unified-runtime.md). Only validated
// declarations reach the compiler. The issue tick owns the one energy charge.
function compilerDecision(raw, inputs, duration) {
  const result = validateCompilerReply(raw, inputs, duration);
  return result.ok ? { status: "accept", candidate: result.candidate }
    : { status: "refused", reason: result.reason };
}

function failProposal(state, body, startedAt, reason) {
  const dur = state.manufacturing.proposeDuration;
  const due = Math.max(state.tick, startedAt + dur);
  state.stats.craftsFailed += 1;
  if (dur > 1 || body.job?.kind === "compiling") {
    body.busyUntil = due;
    body.job = { kind: "cooldown", op: "propose", startedAt, due, reason };
  }
  body.lastResult = { ok: false, op: "propose", reason, pending: dur > 1, due };
  recordEvent(state, "craft_failed", body.id, { op: "propose", reason, due });
}

function applyProposal(state, body, startedAt, parts, decision) {
  if (decision.status === "refused") return failProposal(state, body, startedAt, decision.reason);
  const compat = compatibleRecipe(state, decision.candidate);
  if (!compat.ok) return failProposal(state, body, startedAt, compat.reason);
  const candidate = compat.rule;
  const due = Math.max(state.tick, startedAt + candidate.duration);
  body.busyUntil = due;
  body.job = { kind: "craft", op: "propose", startedAt, due, candidate: deepClone(candidate), parts };
  state.stats.craftsStarted += 1;
  body.lastResult = { ok: true, op: "propose", status: "started", due };
  recordEvent(state, "craft_started", body.id, {
    op: "propose", due, recipeId: candidate.id, signature: candidate.signature,
  });
}

// Deliver at the closing boundary after physiology, before the ordinary due
// loops. A matching job is consumed even on refusal. Stale replies are inert.
function admitCompilerReplies(state, options, journalEntry) {
  for (const reply of options.compilerReplies ?? []) {
    const body = state.bodies.get(reply?.id);
    const job = body?.job;
    if (!body?.alive || job?.kind !== "compiling" || job.startedAt !== reply.startedAt) {
      if (options.replayMode) throw new Error("Unmatched recorded compiler reply");
      continue;
    }
    const decision = options.replayMode
      ? validateRecordedCompilerDecision(reply.decision, job.inputs)
      : reply.error === true ? { status: "refused", reason: "compiler_error" }
      : compilerDecision(reply.raw, job.inputs, state.manufacturing.craftDuration);
    (journalEntry.compilerReplies ??= []).push({
      id: body.id, startedAt: job.startedAt, decision: deepClone(decision),
    });
    applyProposal(state, body, job.startedAt, job.parts, decision);
  }
}

function stepTick(state, policies = {}, options = {}) {
  if (activeStepping.has(state)) {
    throw new Error("Re-entrant stepTick is forbidden");
  }
  activeStepping.add(state);
  try {
    if (state.config.cellCapacityStudy !== undefined) {
      // Stage mutations until all placements settle. Existing history is append-only.
      const { events, journal, config, berryNutrition, partition, ...live } = state;
      const draft = { ...structuredClone(live), config, berryNutrition,
        events: [], journal: [] };
      if (partition !== undefined) {
        draft.partition = partition === null ? null : {
          archivedConsumedBerries: partition.archivedConsumedBerries,
          archivedCraftedCount: partition.archivedCraftedCount,
          archivedCraftedUnits: new Map(partition.archivedCraftedUnits),
          hasRetiredItemId: partition.hasRetiredItemId,
        };
      }
      stepTickImpl(draft, policies, options);
      for (const event of draft.events) events.push(event);
      journal.push(...draft.journal);
      return Object.assign(state, draft, { events, journal });
    }
    return stepTickImpl(state, policies, options);
  } finally {
    activeStepping.delete(state);
  }
}

function stepTickImpl(state, policies = {}, options = {}) {
  // Check raw inputs before JSON cloning can erase invalid optional fields.
  if (usesCorpses(state) && options.interventions != null) {
    if (!Array.isArray(options.interventions)) throw new Error("Invalid interventions");
    for (const iv of options.interventions) {
      if (iv?.kind === "add_item") validateItemInput(state, iv, false);
    }
  }
  if (options.compilerReplies != null && !Array.isArray(options.compilerReplies)) {
    throw new Error("Expected compilerReplies array");
  }
  const mfg = Boolean(state.manufacturing?.enabled);
  const compilerDecisions = mfg ? {} : null;
  if (mfg) state.craftOutcomes.length = 0;

  const aliveBodies = [...state.bodies.values()]
    .filter((b) => b.alive)
    .sort((a, b) => a.z - b.z || a.x - b.x);

  // Phase 1 & 2: Snapshot & collect intents
  const intents = new Map();
  const busySubmitted = new Map();
  const journalEntry = { tick: state.tick, intents: {} };
  for (const body of aliveBodies) {
    if (mfg && !isReady(state, body.id)) {
      const policy = policies[body.id];
      if (policy) {
        const attempted = policy(observe(state, body.id));
        if (attempted && typeof attempted === "object") {
          busySubmitted.set(body.id, deepClone(attempted));
        }
      }
      journalEntry.intents[body.id] = busySubmitted.has(body.id)
        ? { op: "__busy__", attempted: busySubmitted.get(body.id) }
        : { op: "__busy__" };
      continue;
    }
    const obs = observe(state, body.id);
    const policy = policies[body.id];
    const rawIntent = policy ? policy(obs) : { op: "wait" };
    const intent = rawIntent && typeof rawIntent === "object" ? deepClone(rawIntent) : { op: "wait" };
    intents.set(body.id, intent);
    journalEntry.intents[body.id] = intent;
  }

  const interventions = mfg && Array.isArray(options.interventions) && options.interventions.length > 0
    ? deepClone(options.interventions)
    : null;
  if (interventions) {
    journalEntry.interventions = interventions;
  }

  // Apply deterministic test interventions after collect, before settle (replayable via journal).
  if (interventions) {
    for (const iv of interventions) {
      applyIntervention(state, iv);
    }
  }

  // Record not_ready refusals for busy bodies that attempted an action.
  if (mfg) {
    for (const [id, attempted] of busySubmitted.entries()) {
      recordEvent(state, "refused", id, { op: attempted.op, reason: "not_ready" });
    }
  }

  // Phase 3: Settle against S_T
  const startOccupied = new Set(aliveBodies.map((b) => posKey(b.x, b.z)));
  if (usesCorpses(state)) {
    for (const b of state.bodies.values()) if (!b.alive) startOccupied.add(posKey(b.x, b.z));
  }
  const startPos = new Map(aliveBodies.map((b) => [b.id, { x: b.x, z: b.z }]));
  const eatenThisTick = new Map();

  const moveGroups = new Map();
  const harvestGroups = new Map();
  const pickupGroups = new Map();
  const placeGroups = new Map();
  function refusePlace(body, reason) {
    body.lastResult = { ok: false, op: "place", reason };
    recordEvent(state, "refused", body.id, { op: "place", reason });
  }
  const eatList = [];

  for (const body of aliveBodies) {
    if (!intents.has(body.id)) continue;
    const id = body.id;
    const intent = intents.get(id);
    const refTable = state.refs.get(id);
    const { x: startX, z: startZ } = startPos.get(id);

    if (mfg && intent.op === "__idle__") {
      continue;
    }

    if (intent.op === "wait") {
      body.lastResult = { ok: true, op: "wait" };
      recordEvent(state, "wait", id);
      continue;
    }

    // Manufacturing & tool invoke branch (only when manufacturing is explicitly enabled)
    if (mfg && intent.op === "invoke") {
      const method = intent.method;
      const args = Array.isArray(intent.args) ? intent.args : [];
      const carrier = intent.carrier;

      if (method === "propose" && carrier === "self:workshop") {
        const failPropose = reason => failProposal(state, body, state.tick, reason);

        if (body.grants.make !== true) {
          failPropose("unauthorized");
          continue;
        }
        if (body.E < state.sliceCost) {
          body.lastResult = { ok: false, op: "propose", reason: "no_energy" };
          recordEvent(state, "refused", id, { op: "propose", reason: "no_energy" });
          continue;
        }
        spendEnergy(state, body, state.sliceCost);

        if (args.length !== 3) {
          failPropose("invalid_declaration");
          continue;
        }
        const [inputsList, processText, goalText] = args;
        if (
          typeof processText !== "string" || !processText.trim() || Buffer.byteLength(processText, "utf8") > 512 ||
          typeof goalText !== "string" || !goalText.trim() || Buffer.byteLength(goalText, "utf8") > 512
        ) {
          failPropose("invalid_declaration");
          continue;
        }
        const decl = validateDeclaredInputs(state, body, refTable, inputsList);
        if (!decl.ok) {
          failPropose(decl.reason);
          continue;
        }
        if ((decl.totals.get("stick") || 0) < 1 || (decl.totals.get("fiber") || 0) < 1) {
          failPropose("missing_materials");
          continue;
        }
        let decision;
        let pending = false;
        if (options.replayMode === true) {
          pending = options.replayPending?.includes(id);
          if (pending && Object.hasOwn(options.replayDecisions ?? {}, id)) {
            throw new Error("Conflicting compiler issue records");
          }
          if (!pending) {
            const raw = Object.hasOwn(options.replayDecisions ?? {}, id) ? options.replayDecisions[id] : null;
            if (!raw) throw new Error(`Replay missing recorded compiler decision for ${id} at tick ${state.tick}`);
            decision = validateRecordedCompilerDecision(raw, decl.expectedInputs);
          }
        } else if (typeof options.submitCompiler === "function" || typeof options.compile === "function") {
          const request = deepFreeze({
            inputs: deepClone(decl.expectedInputs), process: processText, goal: goalText,
          });
          let raw;
          try {
            if (typeof options.submitCompiler === "function") {
              raw = options.submitCompiler(request, Object.freeze({ id, startedAt: state.tick }));
              pending = raw === undefined;
            } else {
              raw = options.compile(request);
            }
          } catch {
            decision = { status: "refused", reason: "compiler_error" };
          }
          if (!pending && !decision) {
            decision = compilerDecision(raw, decl.expectedInputs, state.manufacturing.craftDuration);
          }
        } else {
          decision = { status: "refused", reason: "no_compiler" };
        }
        if (pending) {
          (journalEntry.compilerPending ??= []).push(id);
          body.busyUntil = null; // Unknown duration. A non-null job still blocks readiness.
          body.job = { kind: "compiling", startedAt: state.tick, parts: decl.parts, inputs: decl.expectedInputs };
          body.lastResult = { ok: true, op: "propose", status: "compiling" };
          continue;
        }
        compilerDecisions[id] = deepClone(decision);
        applyProposal(state, body, state.tick, decl.parts, decision);
        continue;
      }

      if (method === "craft") {
        const dur = state.manufacturing.craftDuration;
        const failCraft = (reason) => {
          state.stats.craftsFailed += 1;
          const due = state.tick + dur;
          if (dur > 1) {
            body.busyUntil = due;
            body.job = { kind: "cooldown", op: "craft", startedAt: state.tick, due, reason };
          }
          body.lastResult = { ok: false, op: "craft", reason, pending: dur > 1, due };
          recordEvent(state, "craft_failed", id, { op: "craft", reason, due });
        };

        if (body.grants.make !== true) {
          failCraft("unauthorized");
          continue;
        }
        if (body.E < state.sliceCost) {
          body.lastResult = { ok: false, op: "craft", reason: "no_energy" };
          recordEvent(state, "refused", id, { op: "craft", reason: "no_energy" });
          continue;
        }
        spendEnergy(state, body, state.sliceCost);

        let recipeRef;
        let inputsList;
        if (carrier === "self:workshop") {
          if (args.length !== 2) {
            failCraft("invalid_declaration");
            continue;
          }
          recipeRef = typeof args[0] === "string"
            ? args[0]
            : (args[0] && typeof args[0] === "object" && typeof args[0].ref === "string" ? args[0].ref : null);
          inputsList = args[1];
        } else {
          if (args.length !== 1) {
            failCraft("invalid_declaration");
            continue;
          }
          recipeRef = carrier;
          inputsList = args[0];
        }

        const recipe = findRecipeByRef(state, recipeRef);
        if (!recipe) {
          failCraft("recipe_unavailable");
          continue;
        }
        const decl = validateDeclaredInputs(state, body, refTable, inputsList);
        if (!decl.ok) {
          failCraft(decl.reason);
          continue;
        }
        if (!sameInputs(decl.expectedInputs, recipe.inputs)) {
          failCraft("invalid_material_inputs");
          continue;
        }
        const due = state.tick + recipe.duration;
        body.busyUntil = due;
        body.job = {
          kind: "craft",
          op: "craft",
          startedAt: state.tick,
          due,
          candidate: deepClone(recipe),
          parts: decl.parts,
        };
        state.stats.craftsStarted += 1;
        body.lastResult = { ok: true, op: "craft", status: "started", due };
        recordEvent(state, "craft_started", id, {
          op: "craft",
          due,
          recipeId: recipe.id,
          signature: recipe.signature,
        });
        continue;
      }

      if (method === "place" && placementEnabled(state)) {
        if (!canPlace(body)) {
          refusePlace(body, "unauthorized");
          continue;
        }
        if (body.E < state.sliceCost) {
          refusePlace(body, "no_energy");
          continue;
        }
        spendEnergy(state, body, state.sliceCost);
        const item = state.items.get(resolveLocalRef(refTable, "item", carrier));
        if (item?.loc.kind !== "body" || item.loc.id !== id) {
          refusePlace(body, "unavailable");
          continue;
        }
        const [dx, dz] = args;
        if (args.length !== 2 || !Number.isInteger(dx) || !Number.isInteger(dz) ||
            !(Math.abs(dx) + Math.abs(dz) <= Math.min(1, state.contact, body.visibility))) {
          refusePlace(body, "inaccessible");
          continue;
        }
        const x = startX + dx, z = startZ + dz;
        if (!passable(state, x, z) || corpseAt(state, x, z)) {
          refusePlace(body, "blocked");
          continue;
        }
        const key = posKey(x, z);
        if (!placeGroups.has(key)) placeGroups.set(key, []);
        placeGroups.get(key).push({ body, item, carrier, startX, startZ, x, z });
        continue;
      }

      if (method === "reap") {
        if (body.grants.use !== true || body.grants.harvest !== true) {
          body.lastResult = { ok: false, op: "reap", reason: "unauthorized" };
          recordEvent(state, "refused", id, { op: "reap", reason: "unauthorized" });
          continue;
        }
        if (body.E < state.sliceCost) {
          body.lastResult = { ok: false, op: "reap", reason: "no_energy" };
          recordEvent(state, "refused", id, { op: "reap", reason: "no_energy" });
          continue;
        }
        spendEnergy(state, body, state.sliceCost);

        if (args.length !== 1) {
          body.lastResult = { ok: false, op: "reap", reason: "no_target" };
          recordEvent(state, "refused", id, { op: "reap", reason: "no_target" });
          continue;
        }
        const worldToolId = resolveLocalRef(refTable, "item", carrier);
        const toolItem = worldToolId ? state.items.get(worldToolId) : null;
        if (
          !toolItem ||
          toolItem.loc.kind !== "body" ||
          toolItem.loc.id !== id ||
          !toolItem.tool ||
          !toolItem.tool.methods.includes("reap")
        ) {
          body.lastResult = { ok: false, op: "reap", reason: "unavailable" };
          recordEvent(state, "refused", id, { op: "reap", reason: "unavailable" });
          continue;
        }
        if (toolItem.tool.maxUses !== null && toolItem.tool.uses >= toolItem.tool.maxUses) {
          body.lastResult = { ok: false, op: "reap", reason: "exhausted" };
          recordEvent(state, "refused", id, { op: "reap", reason: "exhausted" });
          continue;
        }
        const worldBushId = resolveLocalRef(refTable, "bush", args[0]);
        const bush = worldBushId ? state.bushes.get(worldBushId) : null;
        if (!bush) {
          body.lastResult = { ok: false, op: "reap", reason: "no_target" };
          recordEvent(state, "refused", id, { op: "reap", reason: "no_target" });
          continue;
        }
        const distance = manhattan([startX, startZ], [bush.x, bush.z]);
        const mx = (startX + bush.x) / 2;
        const mz = (startZ + bush.z) / 2;
        const extended =
          distance === toolItem.tool.reach &&
          (startX === bush.x || startZ === bush.z) &&
          Number.isInteger(mx) &&
          Number.isInteger(mz) &&
          passable(state, mx, mz) &&
          !startOccupied.has(posKey(mx, mz));
        if (distance > state.contact && !extended) {
          body.lastResult = { ok: false, op: "reap", reason: "inaccessible" };
          recordEvent(state, "refused", id, { op: "reap", reason: "inaccessible" });
          continue;
        }
        if (!harvestGroups.has(bush.id)) harvestGroups.set(bush.id, []);
        harvestGroups.get(bush.id).push({ body, intent, bush, startX, startZ, toolItem });
        continue;
      }

      if (body.E < state.sliceCost) {
        body.lastResult = { ok: false, op: "invoke", reason: "no_energy" };
        recordEvent(state, "refused", id, { op: "invoke", reason: "no_energy" });
      } else {
        spendEnergy(state, body, state.sliceCost);
        body.lastResult = { ok: false, op: "invoke", reason: "invalid_op" };
        recordEvent(state, "refused", id, { op: "invoke", reason: "invalid_op" });
      }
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

    if (!body.grants[intent.op] || (usesCorpses(state) && intent.op === "pickup" && body.grants.pickup !== true)) {
      body.lastResult = { ok: false, op: intent.op, reason: "unauthorized" };
      recordEvent(state, "refused", id, { op: intent.op, reason: "unauthorized" });
      continue;
    }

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
        if (typeof intent.dir !== "string" && typeof intent.itemRef === "string" && isRetiredLocalItemRef(refTable, intent.itemRef)) {
          body.lastResult = { ok: false, op: "pickup", reason: "unavailable" };
          recordEvent(state, "refused", id, { op: "pickup", reason: "unavailable" });
          continue;
        }
        body.lastResult = { ok: false, op: "pickup", reason: "no_target" };
        recordEvent(state, "refused", id, { op: "pickup", reason: "no_target" });
        continue;
      }
      const contained = item.loc.kind === "corpse" && usesCorpses(state);
      const target = contained ? state.bodies.get(item.loc.id) : item.loc;
      if (!contained && item.loc.kind !== "ground") {
        body.lastResult = { ok: false, op: "pickup", reason: "unavailable" };
        recordEvent(state, "refused", id, { op: "pickup", reason: "unavailable" });
        continue;
      }
      if (manhattan([startX, startZ], [target.x, target.z]) > (contained ? Math.min(1, state.contact, body.visibility) : state.contact)) {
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

  // 3a. Move contention groups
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

  // 3b. Harvest contention groups (bare-hand harvest & hook reap share the exact same rotation!)
  for (const [bushId, contenders] of harvestGroups.entries()) {
    const ordered = orderContenders(state, `bush:${bushId}`, contenders);
    for (const entry of ordered) {
      const { body, bush, toolItem, intent } = entry;
      const opName = toolItem ? "reap" : "harvest";
      if (bush.berries <= 0) {
        state.stats.harvestConflicts += 1;
        body.lastResult = { ok: false, op: opName, reason: "depleted" };
        recordEvent(state, "refused", body.id, { op: opName, bush: bush.id, reason: "depleted" });
        continue;
      }
      if (inventoryOf(state, body.id).length >= body.capacity) {
        body.lastResult = { ok: false, op: opName, reason: "capacity" };
        recordEvent(state, "refused", body.id, { op: opName, bush: bush.id, reason: "capacity" });
        continue;
      }
      bush.berries -= 1;
      const worldItemId = allocateWorldItemId(state, "wberry");
      if (state.config.cellCapacityStudy && (state.items.has(worldItemId) || Boolean(state.partition?.hasRetiredItemId?.(worldItemId)))) {
        throw new Error("Duplicate harvest ID");
      }
      const berry = mfg
        ? { id: worldItemId, type: "berry", qty: 1, loc: { kind: "body", id: body.id }, tool: null, craftedFrom: null }
        : { id: worldItemId, type: "berry", loc: { kind: "body", id: body.id } };
      state.items.set(worldItemId, berry);
      const localItemRef = getOrAssignLocalRef(state.refs.get(body.id), "item", worldItemId);
      state.stats.berriesHarvested += 1;
      if (toolItem) {
        toolItem.tool.uses += 1;
        state.stats.toolUses += 1;
        body.lastResult = {
          ok: true,
          op: "reap",
          itemRef: localItemRef,
          toolRef: intent.carrier,
          uses: toolItem.tool.uses,
        };
        recordEvent(state, "harvested", body.id, {
          bush: bush.id,
          item: worldItemId,
          remaining: bush.berries,
          viaTool: toolItem.id,
        });
        recordEvent(state, "reaped", body.id, {
          item: toolItem.id,
          bush: bush.id,
          uses: toolItem.tool.uses,
        });
      } else {
        body.lastResult = { ok: true, op: "harvest", itemRef: localItemRef };
        recordEvent(state, "harvested", body.id, { bush: bush.id, item: worldItemId, remaining: bush.berries });
      }
    }
  }

  // 3c. Place before pickup, using slots free after any interventions. No displacement
  // and no same-tick take of a newly placed item (pickup targets already bound).
  const placePiles = placeGroups.size ? groundLimits(state) : null;
  for (const [key, contenders] of placeGroups) {
    for (const { body, item, carrier, x, z } of orderContenders(state, `place:${key}`, contenders)) {
      if (!freeGroundSlot(state, placePiles, x, z)) {
        refusePlace(body, "full");
        continue;
      }
      item.loc = { kind: "ground", x, z };
      body.lastResult = { ok: true, op: "place", itemRef: carrier, type: item.type };
      recordEvent(state, "placed", body.id, { item: item.id, x, z, qty: item.qty });
    }
  }

  for (const [worldItemId, contenders] of pickupGroups.entries()) {
    const ordered = orderContenders(state, `item:${worldItemId}`, contenders);
    for (const entry of ordered) {
      const { body, item } = entry;
      if (item.loc.kind !== "ground" && item.loc.kind !== "corpse") {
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

  // 3d. Eat actions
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

  // Phase 4: Advance clock -> regen -> satiety/death -> due crafting/cooldown settlement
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
      if (mfg && body.job !== null) {
        if (body.job.kind === "craft") {
          state.stats.craftsInterrupted += 1;
          recordEvent(state, "craft_interrupted", body.id, {
            recipeId: body.job.candidate.id,
            reason: "starvation",
            released: [],
          });
        }
        body.job = null;
        body.busyUntil = state.tick;
      }
      if (usesCorpses(state)) continue;
      const dropped = [];
      for (const it of inventoryOf(state, body.id)) {
        checkIncoming(state, body, true);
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

  if (usesCorpses(state)) settleCorpses(state, aliveBodies.filter(b => !b.alive));

  // Phase 4b: Settle due cooldowns and deferred craft jobs atomically (no implicit substitution!)
  if (mfg) {
    admitCompilerReplies(state, options, journalEntry);
    for (const body of aliveBodies) {
      if (!body.alive || !body.job || body.job.kind !== "cooldown" || body.job.due > state.tick) continue;
      const job = body.job;
      body.lastResult = { ok: false, op: job.op, reason: job.reason, tick: state.tick };
      body.job = null;
    }

    const dueCraftGroups = new Map();
    for (const body of aliveBodies) {
      if (!body.alive || !body.job || body.job.kind !== "craft" || body.job.due > state.tick) continue;
      const sig = body.job.candidate.signature;
      if (!dueCraftGroups.has(sig)) dueCraftGroups.set(sig, []);
      const sp = startPos.get(body.id);
      dueCraftGroups.get(sig).push({ body, job: body.job, startX: sp.x, startZ: sp.z });
    }

    const sortedSigs = [...dueCraftGroups.keys()].sort();
    for (const sig of sortedSigs) {
      const ordered = orderContenders(state, `recipe:${sig}`, dueCraftGroups.get(sig));
      for (const { body, job } of ordered) {
        const failInterrupt = (reason) => {
          state.stats.craftsInterrupted += 1;
          body.job = null;
          body.lastResult = {
            ok: false,
            op: job.op,
            reason,
            recipeId: job.candidate.id,
            tick: state.tick,
          };
          recordEvent(state, "craft_interrupted", body.id, {
            recipeId: job.candidate.id,
            reason,
            released: [],
          });
          state.craftOutcomes.push({
            actor: body.id,
            status: "interrupted",
            tick: state.tick,
            reason,
            recipeId: job.candidate.id,
          });
        };

        if (!body.alive) {
          body.job = null;
          continue;
        }
        if (body.grants.make !== true) {
          failInterrupt("unauthorized");
          continue;
        }
        const compat = compatibleRecipe(state, job.candidate);
        if (!compat.ok) {
          failInterrupt(compat.reason);
          continue;
        }
        const selected = [];
        let partError = null;
        let freedSlots = 0;
        for (const p of job.parts) {
          const it = state.items.get(p.itemId);
          if (!it || it.loc.kind !== "body" || it.loc.id !== body.id) {
            partError = "inaccessible";
            break;
          }
          if (it.type !== p.type || it.tool || it.qty < p.qty) {
            partError = "invalid_material_inputs";
            break;
          }
          if (it.qty === p.qty) freedSlots += 1;
          selected.push({ it, part: p });
        }
        if (partError) {
          failInterrupt(partError);
          continue;
        }
        const currentLoad = inventoryOf(state, body.id).length;
        if (currentLoad - freedSlots + 1 > body.capacity) {
          failInterrupt("capacity");
          continue;
        }

        // Atomic single commit: consume exact pinned parts, register/reuse recipe, mint tool instance.
        const canonicalRule = compat.rule;
        const outputItemId = allocateWorldItemId(state, "wtool");
        if (state.config.cellCapacityStudy && (state.items.has(outputItemId) || Boolean(state.partition?.hasRetiredItemId?.(outputItemId)))) {
          throw new Error("Duplicate tool ID");
        }
        for (const { it, part } of selected) {
          if (it.qty === part.qty) {
            it.loc = { kind: "crafted_into", id: outputItemId, tick: state.tick };
          } else {
            it.qty -= part.qty;
          }
        }
        const reused = state.recipes.has(canonicalRule.signature);
        if (!reused) {
          state.recipes.set(canonicalRule.signature, deepClone(canonicalRule));
          state.stats.recipesRegistered += 1;
          recordEvent(state, "recipe_registered", body.id, {
            recipeId: canonicalRule.id,
            signature: canonicalRule.signature,
          });
        } else {
          state.stats.recipesReused += 1;
          recordEvent(state, "recipe_reused", body.id, {
            recipeId: canonicalRule.id,
            signature: canonicalRule.signature,
          });
        }
        const toolItem = {
          id: outputItemId,
          type: canonicalRule.output.type,
          qty: 1,
          loc: { kind: "body", id: body.id },
          tool: {
            recipeId: canonicalRule.id,
            signature: canonicalRule.signature,
            methods: [canonicalRule.output.method],
            uses: 0,
            reach: canonicalRule.output.reach,
            maxUses: canonicalRule.output.maxUses,
          },
          craftedFrom: job.parts.map((p) => ({ itemId: p.itemId, type: p.type, qty: p.qty })),
        };
        state.items.set(outputItemId, toolItem);

        const refTable = state.refs.get(body.id);
        const localItemRef = getOrAssignLocalRef(refTable, "item", outputItemId);
        const recipeRef = recipeRefFor(canonicalRule.signature);
        const recipeInputs = canonicalRule.inputs.map((e) => ({ type: e.type, qty: e.qty }));
        const recipeSteps = canonicalRule.steps.slice();
        state.stats.craftsCompleted += 1;
        body.job = null;
        body.lastResult = {
          ok: true,
          op: job.op,
          itemRef: localItemRef,
          type: canonicalRule.output.type,
          methods: [canonicalRule.output.method],
          reach: canonicalRule.output.reach,
          uses: 0,
          maxUses: canonicalRule.output.maxUses,
          recipeRef,
          recipeId: canonicalRule.id,
          recipeInputs,
          recipeSteps,
          recipeDuration: canonicalRule.duration,
          reused,
          tick: state.tick,
        };
        recordEvent(state, "craft_completed", body.id, {
          item: outputItemId,
          type: canonicalRule.output.type,
          recipeId: canonicalRule.id,
          signature: canonicalRule.signature,
          reused,
          parts: deepClone(job.parts),
        });
        state.craftOutcomes.push({
          actor: body.id,
          status: "completed",
          tick: state.tick,
          itemRef: localItemRef,
          kind: canonicalRule.output.type,
          recipeRef,
          recipeId: canonicalRule.id,
          recipeInputs: deepClone(recipeInputs),
          recipeSteps: recipeSteps.slice(),
          recipeDuration: canonicalRule.duration,
          reused,
        });
      }
    }
  }

  // Commit journal entry only after settlement and clock advance complete.
  if (mfg && Object.keys(compilerDecisions).length > 0) {
    journalEntry.compilerDecisions = compilerDecisions;
  }
  state.journal.push(journalEntry);

  // Phase 5: Invariant verification
  verifyInvariants(state);
  return state;
}

function validateCraftJob(job, manufacturingEnabled, tick) {
  if (!manufacturingEnabled) throw new Error("Job present with manufacturing disabled");
  if (!isPlainObject(job)) throw new Error("Invalid job object");
  if (job.kind === "cooldown") {
    const allowed = new Set(["kind", "op", "startedAt", "due", "reason"]);
    if (Object.keys(job).some((k) => !allowed.has(k)) || Object.keys(job).length !== 5) {
      throw new Error("Invalid cooldown job keys");
    }
    if (!["propose", "craft"].includes(job.op)) throw new Error("Invalid cooldown job op");
    if (!isIntIn(job.startedAt, 0, tick) || !isIntIn(job.due, job.startedAt + 1, 1000000)) {
      throw new Error("Invalid cooldown job ticks");
    }
    if (typeof job.reason !== "string" || !job.reason) throw new Error("Invalid cooldown job reason");
    return;
  }
  if (job.kind === "craft" || job.kind === "compiling") {
    let inputs;
    if (job.kind === "compiling") {
      if (Object.keys(job).length !== 4 || !isIntIn(job.startedAt, 0, tick - 1) ||
          !Array.isArray(job.inputs) || !job.inputs.some(i => i.type === "stick") ||
          !job.inputs.some(i => i.type === "fiber")) throw new Error("Invalid compiling job");
      inputs = job.inputs;
    } else {
      const allowed = new Set(["kind", "op", "startedAt", "due", "candidate", "parts"]);
      if (Object.keys(job).some((k) => !allowed.has(k)) || Object.keys(job).length !== 6) {
        throw new Error("Invalid craft job keys");
      }
      if (!["propose", "craft"].includes(job.op)) throw new Error("Invalid craft job op");
      if (!isIntIn(job.startedAt, 0, tick) || !isIntIn(job.due, job.startedAt + 1, 1000000)) {
        throw new Error("Invalid craft job ticks");
      }
      const vr = validateRecipeDefinition(job.candidate);
      if (!vr.ok) throw new Error(`Invalid craft job candidate: ${vr.reason}`);
      if (!Object.hasOwn(job.candidate, "signature") || job.candidate.signature !== vr.candidate.signature) {
        throw new Error("Craft job candidate signature mismatch");
      }
      inputs = vr.candidate.inputs;
    }
    if (!Array.isArray(job.parts) || job.parts.length === 0) {
      throw new Error("Invalid craft job parts");
    }
    const seen = new Set();
    const totals = new Map();
    for (const p of job.parts) {
      if (!isPlainObject(p) || Object.keys(p).length !== 3 ||
          !Object.hasOwn(p, "itemId") || !Object.hasOwn(p, "type") || !Object.hasOwn(p, "qty")) {
        throw new Error("Invalid craft job part entry");
      }
      if (typeof p.itemId !== "string" || !p.itemId || seen.has(p.itemId)) {
        throw new Error("Duplicate or invalid craft job part itemId");
      }
      if (typeof p.type !== "string" || !p.type || !isIntIn(p.qty, 1, 64)) {
        throw new Error("Invalid craft job part type/qty");
      }
      seen.add(p.itemId);
      totals.set(p.type, (totals.get(p.type) || 0) + p.qty);
    }
    const sortedTotals = [...totals.entries()]
      .map(([type, qty]) => ({ type, qty }))
      .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
    if (!sameInputs(sortedTotals, inputs)) {
      throw new Error("Craft job parts do not match candidate inputs");
    }
    return;
  }
  throw new Error(`Unknown job kind: ${job.kind}`);
}

function verifyInvariants(state) {
  verifySlots(state);
  const mfg = Boolean(state.manufacturing?.enabled);

  // 1. Occupancy, bounds, life-boundary, and job integrity
  const occupied = new Set();
  let sumCurrentE = 0;
  for (const b of state.bodies.values()) {
    const bodyDelta = Math.abs(
      b.energyLedger.initial +
        b.energyLedger.intake -
        (b.E + b.energyLedger.spent + b.energyLedger.clippedOrLost)
    );
    if (bodyDelta > 1e-9) {
      throw new Error(`Body ${b.id} energy conservation violated: delta=${bodyDelta}`);
    }
    sumCurrentE += b.E;

    if (mfg && b.job !== null) {
      if (!b.alive) throw new Error(`Dead body ${b.id} holds active job`);
      validateCraftJob(b.job, mfg, state.tick);
      if (b.job.kind === "compiling" ? b.busyUntil !== null : b.busyUntil < b.job.due) {
        throw new Error(`Body ${b.id} invalid busyUntil for job`);
      }
    }

    if (!b.alive) {
      if (usesCorpses(state)) {
        const key = posKey(b.x, b.z);
        if (!passable(state, b.x, b.z) || occupied.has(key)) throw new Error("Invalid corpse occupancy");
        occupied.add(key);
      }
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

  const worldEDelta = Math.abs(
    state.ledger.initialTotalE +
      state.ledger.totalIntakeE -
      (sumCurrentE + state.ledger.totalSpentE + state.ledger.totalClippedOrLostE)
  );
  if (worldEDelta > 1e-9) {
    throw new Error(`World energy conservation violated: delta=${worldEDelta}`);
  }

  // 2. Registered recipes validity and canonical recipeRef collision check (when manufacturing enabled)
  if (mfg) {
    const seenRecipeRefs = new Set();
    for (const [sig, rec] of state.recipes.entries()) {
      const vr = validateRecipeDefinition(rec);
      if (!vr.ok || vr.candidate.signature !== sig) {
        throw new Error(`Invalid registered recipe: ${sig}`);
      }
      const ref = recipeRefFor(sig);
      if (seenRecipeRefs.has(ref)) {
        throw new Error(`Canonical recipeRef collision: ${ref}`);
      }
      seenRecipeRefs.add(ref);
    }
  }

  // 3. Item invariants & conservation
  const partition = state.partition || null;
  if (partition !== null) {
    if (!isPlainObject(partition)) throw new Error("Invalid state partition");
    if (!isIntIn(partition.archivedConsumedBerries, 0, Number.MAX_SAFE_INTEGER)) {
      throw new Error("Invalid archivedConsumedBerries");
    }
    if (!isIntIn(partition.archivedCraftedCount, 0, Number.MAX_SAFE_INTEGER)) {
      throw new Error("Invalid archivedCraftedCount");
    }
    if (!(partition.archivedCraftedUnits instanceof Map)) {
      throw new Error("Invalid archivedCraftedUnits");
    }
    for (const [type, units] of partition.archivedCraftedUnits.entries()) {
      if (typeof type !== "string" || !type || !isIntIn(units, 1, Number.MAX_SAFE_INTEGER)) {
        throw new Error(`Invalid archivedCraftedUnits entry for ${type}`);
      }
    }
    const kindRegex = {
      item: LOCAL_ITEM_REF_RE,
      bush: LOCAL_BUSH_REF_RE,
      body: LOCAL_BODY_REF_RE,
    };
    const liveMaps = {
      item: state.items,
      bush: state.bushes,
      body: state.bodies,
    };
    for (const [bodyId, tbl] of state.refs.entries()) {
      if (!isPlainObject(tbl) || !(tbl.toLocal instanceof Map) || !(tbl.toWorld instanceof Map) || !isPlainObject(tbl.seq)) {
        throw new Error(`Invalid ref table for ${bodyId}`);
      }
      for (const k of ["item", "bush", "body"]) {
        if (!isIntIn(tbl.seq[k], 0, Number.MAX_SAFE_INTEGER)) {
          throw new Error(`Invalid ref seq.${k} for ${bodyId}`);
        }
      }
      if (tbl.toLocal.size !== tbl.toWorld.size) {
        throw new Error(`Ref bijection size mismatch for ${bodyId}`);
      }
      for (const [key, local] of tbl.toLocal.entries()) {
        const rev = tbl.toWorld.get(local);
        if (!rev || `${rev.kind}:${rev.worldId}` !== key) {
          throw new Error(`Ref bijection broken for ${bodyId}: ${key} <-> ${local}`);
        }
        const re = kindRegex[rev.kind];
        const liveMap = liveMaps[rev.kind];
        if (!re || !liveMap) {
          throw new Error(`Unknown ref kind for ${bodyId}: ${rev.kind}`);
        }
        const m = re.exec(local);
        if (!m || !isIntIn(Number(m[1]), 1, tbl.seq[rev.kind])) {
          throw new Error(`Ref sequence bound violated for ${bodyId}: ${local}`);
        }
        if (!liveMap.has(rev.worldId)) {
          throw new Error(`Live ref points to missing ${rev.kind} ${rev.worldId} for ${bodyId}`);
        }
      }
    }
  }

  const load = new Map();
  let currentBerryItems = 0;
  let liveConsumedBerries = 0;

  if (!mfg) {
    if (partition !== null && (partition.archivedCraftedCount !== 0 || partition.archivedCraftedUnits.size !== 0)) {
      throw new Error("Archived crafted items present in non-manufacturing state");
    }
    const currentNonBerryByType = new Map();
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
        liveConsumedBerries += 1;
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
  } else if (partition !== null) {
    const liveFreeUnits = new Map();
    const boundToolUnits = new Map();
    for (const it of state.items.values()) {
      if (!isIntIn(it.qty, 1, 64)) throw new Error(`Invalid qty for item ${it.id}`);
      if (it.loc.kind === "corpse" && usesCorpses(state)) {
        const owner = state.bodies.get(it.loc.id);
        if (!owner || owner.alive) throw new Error("Invalid corpse owner");
        load.set(owner.id, (load.get(owner.id) || 0) + 1);
      } else if (it.loc.kind === "body") {
        const holder = state.bodies.get(it.loc.id);
        if (!holder || !holder.alive) throw new Error(`Item ${it.id} held by dead/missing ${it.loc.id}`);
        load.set(holder.id, (load.get(holder.id) || 0) + 1);
      } else if (it.loc.kind === "ground") {
        if (!passable(state, it.loc.x, it.loc.z)) {
          throw new Error(`Ground item ${it.id} on impassable/bush tile (${it.loc.x},${it.loc.z})`);
        }
      } else if (it.loc.kind === "consumed") {
        if (it.type !== "berry") throw new Error(`Non-edible item ${it.id} marked consumed`);
        liveConsumedBerries += 1;
      } else if (it.loc.kind === "crafted_into") {
        if (it.type === "berry" || it.tool) throw new Error(`Invalid crafted_into item ${it.id}`);
        const target = state.items.get(it.loc.id);
        if (!target || !target.tool || !Array.isArray(target.craftedFrom)) {
          throw new Error(`Dangling crafted_into ${it.id} -> ${it.loc.id}`);
        }
        const match = target.craftedFrom.find((p) => p.itemId === it.id && p.type === it.type && p.qty === it.qty);
        if (!match) throw new Error(`Mismatched crafted_into back-ref ${it.id} -> ${it.loc.id}`);
      } else {
        throw new Error(`Invalid loc for ${it.id}`);
      }

      if (it.tool) {
        if (it.type !== "harvest_hook") throw new Error(`Unexpected tool type ${it.type}`);
        if (it.loc.kind !== "body" && it.loc.kind !== "ground" && it.loc.kind !== "corpse") {
          throw new Error(`Invalid tool loc for ${it.id}`);
        }
        const rec = state.recipes.get(it.tool.signature);
        if (!rec || rec.id !== it.tool.recipeId || rec.output.type !== it.type) {
          throw new Error(`Tool ${it.id} lacks valid registered recipe`);
        }
        if (!isIntIn(it.tool.uses, 0, 1000000)) throw new Error(`Invalid tool uses on ${it.id}`);
        if (it.tool.maxUses !== null && it.tool.uses > it.tool.maxUses) {
          throw new Error(`Tool ${it.id} exceeds maxUses`);
        }
        if (!Array.isArray(it.craftedFrom) || it.craftedFrom.length === 0) {
          throw new Error(`Tool ${it.id} missing craftedFrom`);
        }
        const totals = new Map();
        for (const p of it.craftedFrom) {
          const src = state.items.get(p.itemId);
          if (src) {
            if (src.type !== p.type || src.tool) {
              throw new Error(`Tool ${it.id} references mismatched source ${p.itemId}`);
            }
          } else if (partition.archivedCraftedCount <= 0) {
            throw new Error(`Tool ${it.id} references missing source ${p.itemId}`);
          }
          totals.set(p.type, (totals.get(p.type) || 0) + p.qty);
          boundToolUnits.set(p.type, (boundToolUnits.get(p.type) || 0) + p.qty);
        }
        const sortedTotals = [...totals.entries()]
          .map(([type, qty]) => ({ type, qty }))
          .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
        if (!sameInputs(sortedTotals, rec.inputs)) {
          throw new Error(`Tool ${it.id} craftedFrom does not match recipe inputs`);
        }
      } else if (it.type === "berry") {
        currentBerryItems += 1;
      } else if (it.loc.kind === "body" || it.loc.kind === "ground" || (usesCorpses(state) && it.loc.kind === "corpse")) {
        liveFreeUnits.set(it.type, (liveFreeUnits.get(it.type) || 0) + it.qty);
      }
    }

    const allTypes = new Set([
      ...state.ledger.initialNonBerryUnits.keys(),
      ...state.ledger.exogenousAddedUnits.keys(),
      ...state.ledger.exogenousRemovedUnits.keys(),
      ...liveFreeUnits.keys(),
      ...boundToolUnits.keys(),
    ]);
    for (const type of allTypes) {
      const expected =
        (state.ledger.initialNonBerryUnits.get(type) || 0) +
        (state.ledger.exogenousAddedUnits.get(type) || 0) -
        (state.ledger.exogenousRemovedUnits.get(type) || 0);
      const actual = (liveFreeUnits.get(type) || 0) + (boundToolUnits.get(type) || 0);
      if (expected !== actual) {
        throw new Error(`Unit conservation violated for type=${type}: expected=${expected}, actual=${actual}`);
      }
    }
  } else {
    const accountedUnits = new Map();
    const partialUnits = new Map();
    for (const it of state.items.values()) {
      if (!isIntIn(it.qty, 1, 64)) throw new Error(`Invalid qty for item ${it.id}`);
      if (it.loc.kind === "corpse" && usesCorpses(state)) {
        const owner = state.bodies.get(it.loc.id);
        if (!owner || owner.alive) throw new Error("Invalid corpse owner");
        load.set(owner.id, (load.get(owner.id) || 0) + 1);
      } else if (it.loc.kind === "body") {
        const holder = state.bodies.get(it.loc.id);
        if (!holder || !holder.alive) throw new Error(`Item ${it.id} held by dead/missing ${it.loc.id}`);
        load.set(holder.id, (load.get(holder.id) || 0) + 1);
      } else if (it.loc.kind === "ground") {
        if (!passable(state, it.loc.x, it.loc.z)) {
          throw new Error(`Ground item ${it.id} on impassable/bush tile (${it.loc.x},${it.loc.z})`);
        }
      } else if (it.loc.kind === "consumed") {
        if (it.type !== "berry") throw new Error(`Non-edible item ${it.id} marked consumed`);
      } else if (it.loc.kind === "crafted_into") {
        if (it.type === "berry" || it.tool) throw new Error(`Invalid crafted_into item ${it.id}`);
        const target = state.items.get(it.loc.id);
        if (!target || !target.tool || !Array.isArray(target.craftedFrom)) {
          throw new Error(`Dangling crafted_into ${it.id} -> ${it.loc.id}`);
        }
        const match = target.craftedFrom.find((p) => p.itemId === it.id && p.type === it.type && p.qty === it.qty);
        if (!match) throw new Error(`Mismatched crafted_into back-ref ${it.id} -> ${it.loc.id}`);
      } else {
        throw new Error(`Invalid loc for ${it.id}`);
      }

      if (it.tool) {
        if (it.type !== "harvest_hook") throw new Error(`Unexpected tool type ${it.type}`);
        if (it.loc.kind !== "body" && it.loc.kind !== "ground" && it.loc.kind !== "corpse") {
          throw new Error(`Invalid tool loc for ${it.id}`);
        }
        const rec = state.recipes.get(it.tool.signature);
        if (!rec || rec.id !== it.tool.recipeId || rec.output.type !== it.type) {
          throw new Error(`Tool ${it.id} lacks valid registered recipe`);
        }
        if (!isIntIn(it.tool.uses, 0, 1000000)) throw new Error(`Invalid tool uses on ${it.id}`);
        if (it.tool.maxUses !== null && it.tool.uses > it.tool.maxUses) {
          throw new Error(`Tool ${it.id} exceeds maxUses`);
        }
        if (!Array.isArray(it.craftedFrom) || it.craftedFrom.length === 0) {
          throw new Error(`Tool ${it.id} missing craftedFrom`);
        }
        const totals = new Map();
        for (const p of it.craftedFrom) {
          const src = state.items.get(p.itemId);
          if (!src || src.type !== p.type) {
            throw new Error(`Tool ${it.id} references missing/mismatched source ${p.itemId}`);
          }
          totals.set(p.type, (totals.get(p.type) || 0) + p.qty);
          if (!(src.loc.kind === "crafted_into" && src.loc.id === it.id)) {
            partialUnits.set(p.type, (partialUnits.get(p.type) || 0) + p.qty);
          }
        }
        const sortedTotals = [...totals.entries()]
          .map(([type, qty]) => ({ type, qty }))
          .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
        if (!sameInputs(sortedTotals, rec.inputs)) {
          throw new Error(`Tool ${it.id} craftedFrom does not match recipe inputs`);
        }
      } else if (it.type === "berry") {
        currentBerryItems += 1;
      } else {
        accountedUnits.set(it.type, (accountedUnits.get(it.type) || 0) + it.qty);
      }
    }

    const allTypes = new Set([
      ...state.ledger.initialNonBerryUnits.keys(),
      ...state.ledger.exogenousAddedUnits.keys(),
      ...state.ledger.exogenousRemovedUnits.keys(),
      ...accountedUnits.keys(),
      ...partialUnits.keys(),
    ]);
    for (const type of allTypes) {
      const expected =
        (state.ledger.initialNonBerryUnits.get(type) || 0) +
        (state.ledger.exogenousAddedUnits.get(type) || 0) -
        (state.ledger.exogenousRemovedUnits.get(type) || 0);
      const actual = (accountedUnits.get(type) || 0) + (partialUnits.get(type) || 0);
      if (expected !== actual) {
        throw new Error(`Unit conservation violated for type=${type}: expected=${expected}, actual=${actual}`);
      }
    }
  }

  for (const [id, count] of load.entries()) {
    const body = state.bodies.get(id);
    if (count > body.capacity) throw new Error(`Body ${id} exceeds capacity ${count}/${body.capacity}`);
  }

  // 4. Berry conservation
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
  const archivedConsumedBerries = partition ? partition.archivedConsumedBerries : 0;
  if (totalBerrySupply !== onBushes + currentBerryItems + archivedConsumedBerries) {
    throw new Error(
      `Berry conservation violated: supply=${totalBerrySupply}, onBushes=${onBushes}, items=${currentBerryItems}, archived=${archivedConsumedBerries}`
    );
  }
  if (partition !== null && archivedConsumedBerries + liveConsumedBerries !== state.stats.berriesConsumed) {
    throw new Error(
      `Consumed berry count mismatch: archived=${archivedConsumedBerries}, live=${liveConsumedBerries}, stat=${state.stats.berriesConsumed}`
    );
  }

  return true;
}

function fingerprint(state, { labelInvariant = false } = {}) {
  const mfg = Boolean(state.manufacturing?.enabled);
  const bodies = [...state.bodies.values()]
    .sort((a, b) => a.z - b.z || a.x - b.x || (labelInvariant ? 0 : a.id.localeCompare(b.id)))
    .map((b) => {
      const stock = !b.alive && usesCorpses(state)
        ? [...state.items.values()].filter(it => it.loc.kind === "corpse" && it.loc.id === b.id)
        : inventoryOf(state, b.id);
      const row = {
        ...(labelInvariant ? {} : { id: b.id }),
        x: b.x,
        z: b.z,
        alive: b.alive,
        E: Math.round(b.E * 1e6) / 1e6,
        C: Math.round(b.C * 1e6) / 1e6,
        S: Math.round(b.S * 1e6) / 1e6,
        load: stock.length,
      };
      if (mfg) {
        row.busyUntil = b.busyUntil;
        row.jobKind = b.job ? b.job.kind : null;
        row.held = stock
          .map((it) => ({
            type: it.type,
            qty: it.qty,
            uses: it.tool ? it.tool.uses : null,
          }))
          .sort((a, b2) =>
            a.type.localeCompare(b2.type) || a.qty - b2.qty || (a.uses ?? -1) - (b2.uses ?? -1)
          );
      }
      return row;
    });
  const bushes = [...state.bushes.values()]
    .sort((a, b) => a.z - b.z || a.x - b.x)
    .map((b) => ({ x: b.x, z: b.z, berries: b.berries, regenerated: b.regenerated }));
  const groundItems = [...state.items.values()]
    .filter((it) => it.loc.kind === "ground")
    .map((it) => {
      const g = { type: it.type, x: it.loc.x, z: it.loc.z };
      if (mfg) {
        g.qty = it.qty;
        g.uses = it.tool ? it.tool.uses : null;
      }
      return g;
    })
    .sort((a, b) => a.z - b.z || a.x - b.x || a.type.localeCompare(b.type));
  const payload = { tick: state.tick, bodies, bushes, groundItems, stats: state.stats };
  if (mfg) {
    payload.recipes = [...state.recipes.keys()].sort();
  }
  const piles = groundLimits(state);
  if (piles) payload.cellCapacityStudy = { version: state.config.cellCapacityStudy.version, piles: [...piles].sort() };
  if (placementEnabled(state)) payload.cellCapacityStudy.placement = true;
  return fnv1a32(JSON.stringify(payload));
}

function replay(config, journal, _options = {}) {
  const w = createWorld(config);
  for (const entry of journal) {
    if (w.tick !== entry.tick) throw new Error(`Replay tick mismatch: ${w.tick} !== ${entry.tick}`);
    if (!w.manufacturing.enabled && Object.hasOwn(entry, "compilerDecisions") && entry.compilerDecisions !== undefined) {
      throw new Error("Unexpected compilerDecisions in non-manufacturing replay");
    }
    const policies = {};
    for (const [id, intent] of Object.entries(entry.intents)) {
      if (intent && intent.op === "__busy__") {
        if (intent.attempted) policies[id] = () => intent.attempted;
        continue;
      }
      policies[id] = () => intent;
    }
    if (entry.compilerPending !== undefined && !Array.isArray(entry.compilerPending)) {
      throw new Error("Invalid recorded pending list");
    }
    stepTick(w, policies, {
      replayMode: true,
      replayDecisions: entry.compilerDecisions || null,
      replayPending: entry.compilerPending,
      compilerReplies: entry.compilerReplies,
      interventions: entry.interventions || null,
    });
    if (entry.compilerPending !== undefined &&
        canonicalJson(w.journal.at(-1).compilerPending ?? []) !== canonicalJson(entry.compilerPending)) {
      throw new Error("Unmatched recorded pending proposal");
    }
  }
  return w;
}

function mapEntriesSorted(map) {
  return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function saveCheckpoint(state) {
  if (state.partition) {
    throw new Error("Cannot save partitioned live state as full v1 checkpoint");
  }
  const mfg = Boolean(state.manufacturing?.enabled);
  const refs = mapEntriesSorted(state.refs).map(([bodyId, tbl]) => [
    bodyId,
    {
      seq: deepClone(tbl.seq),
      toLocal: [...tbl.toLocal.entries()],
      toWorld: [...tbl.toWorld.entries()],
    },
  ]);
  const ledger = {
    initialBushBerries: state.ledger.initialBushBerries,
    initialItemsByType: mapEntriesSorted(state.ledger.initialItemsByType).map(([k, set]) => [
      k,
      [...set].sort(),
    ]),
    initialTotalE: state.ledger.initialTotalE,
    totalIntakeE: state.ledger.totalIntakeE,
    totalSpentE: state.ledger.totalSpentE,
    totalClippedOrLostE: state.ledger.totalClippedOrLostE,
  };
  if (mfg) {
    ledger.initialNonBerryUnits = mapEntriesSorted(state.ledger.initialNonBerryUnits);
    ledger.exogenousAddedUnits = mapEntriesSorted(state.ledger.exogenousAddedUnits);
    ledger.exogenousRemovedUnits = mapEntriesSorted(state.ledger.exogenousRemovedUnits);
  }
  const payload = {
    format: CHECKPOINT_FORMAT,
    config: deepClone(state.config),
    tick: state.tick,
    width: state.width,
    height: state.height,
    map: state.map.slice(),
    visibility: state.visibility,
    tactileSense: state.tactileSense,
    contact: state.contact,
    halfLife: state.halfLife,
    sliceCost: state.sliceCost,
    moveCost: state.moveCost,
    berryNutrition: { e: state.berryNutrition.e, s: state.berryNutrition.s },
    initialConflictOffset: state.initialConflictOffset,
    manufacturing: deepClone(state.manufacturing),
    ...(state.hungerProjection === true ? { hungerProjection: true } : {}),
    bodies: [...state.bodies.entries()].map(([k, v]) => [k, deepClone(v)]),
    bushes: [...state.bushes.entries()].map(([k, v]) => [k, deepClone(v)]),
    items: [...state.items.entries()].map(([k, v]) => [k, deepClone(v)]),
    recipes: mfg ? mapEntriesSorted(state.recipes).map(([k, v]) => [k, deepClone(v)]) : [],
    craftOutcomes: mfg ? deepClone(state.craftOutcomes) : [],
    refs,
    nextWorldItemSeq: state.nextWorldItemSeq,
    conflictCounts: mapEntriesSorted(state.conflictCounts),
    ledger,
    events: deepClone(state.events),
    journal: deepClone(state.journal),
    stats: deepClone(state.stats),
  };
  const serialized = canonicalJson(payload);
  return JSON.stringify({ payload, digest: sha256Hex(serialized) });
}

function loadCheckpoint(serialized) {
  const raw = typeof serialized === "string" ? parseStrictJson(serialized, 4 * 1024 * 1024) : serialized;
  if (!isPlainObject(raw) || Object.keys(raw).length !== 2 ||
      !Object.hasOwn(raw, "payload") || !Object.hasOwn(raw, "digest")) {
    throw new Error("Invalid checkpoint envelope");
  }
  const { payload, digest } = raw;
  if (!isPlainObject(payload) || payload.format !== CHECKPOINT_FORMAT) {
    throw new Error("Invalid checkpoint format");
  }
  if (sha256Hex(canonicalJson(payload)) !== digest) {
    throw new Error("Checkpoint digest mismatch");
  }
  const manufacturing = normalizeManufacturingConfig(payload.manufacturing);
  const mfg = manufacturing.enabled;
  const hungerProjection = normalizeHungerProjectionConfig(payload.hungerProjection);
  const configHungerProjection = normalizeHungerProjectionConfig(payload.config?.hungerProjection);
  if (hungerProjection !== configHungerProjection) {
    throw new Error("Checkpoint hungerProjection mismatch");
  }

  // Strictly re-validate every recipe even if digest matched.
  const recipes = mfg ? new Map() : undefined;
  if (mfg) {
    if (!Array.isArray(payload.recipes)) throw new Error("Invalid checkpoint recipes");
    for (const [sig, rec] of payload.recipes) {
      const vr = validateRecipeDefinition(rec);
      if (!vr.ok || vr.candidate.signature !== sig) {
        throw new Error(`Invalid checkpoint recipe: ${sig}`);
      }
      if (!Object.hasOwn(rec, "signature") || rec.signature !== sig) {
        throw new Error(`Checkpoint recipe signature mismatch: ${sig}`);
      }
      recipes.set(sig, deepClone(vr.candidate));
    }
  } else if (Array.isArray(payload.recipes) && payload.recipes.length > 0) {
    throw new Error("Recipes present in non-manufacturing checkpoint");
  }

  const bodies = new Map();
  for (const [id, b] of payload.bodies) {
    const body = deepClone(b);
    if (mfg && body.job !== null) {
      validateCraftJob(body.job, mfg, payload.tick);
    }
    bodies.set(id, body);
  }

  const bushes = new Map(payload.bushes.map(([id, b]) => [id, deepClone(b)]));
  const items = new Map(payload.items.map(([id, it]) => [id, deepClone(it)]));
  if (usesCorpses(payload) && items.size !== payload.items.length) throw new Error("Duplicate checkpoint item");
  const refs = new Map(
    payload.refs.map(([bodyId, tbl]) => [
      bodyId,
      {
        seq: deepClone(tbl.seq),
        toLocal: new Map(tbl.toLocal),
        toWorld: new Map(tbl.toWorld.map(([k, v]) => [k, deepClone(v)])),
      },
    ])
  );
  const ledger = {
    initialBushBerries: payload.ledger.initialBushBerries,
    initialItemsByType: new Map(payload.ledger.initialItemsByType.map(([k, arr]) => [k, new Set(arr)])),
    initialTotalE: payload.ledger.initialTotalE,
    totalIntakeE: payload.ledger.totalIntakeE,
    totalSpentE: payload.ledger.totalSpentE,
    totalClippedOrLostE: payload.ledger.totalClippedOrLostE,
  };
  if (mfg) {
    ledger.initialNonBerryUnits = new Map(payload.ledger.initialNonBerryUnits);
    ledger.exogenousAddedUnits = new Map(payload.ledger.exogenousAddedUnits);
    ledger.exogenousRemovedUnits = new Map(payload.ledger.exogenousRemovedUnits);
  }

  if (!Array.isArray(payload.journal)) throw new Error("Invalid checkpoint journal");
  for (const entry of payload.journal) {
    if (!isPlainObject(entry)) throw new Error("Invalid checkpoint journal entry");
    if (entry.compilerPending !== undefined && (!mfg || !Array.isArray(entry.compilerPending) ||
        entry.compilerPending.some(id => !bodies.has(id)))) throw new Error("Invalid pending compiler journal");
    if (entry.compilerReplies !== undefined) {
      if (!mfg || !Array.isArray(entry.compilerReplies)) throw new Error("Invalid compiler replies");
      for (const reply of entry.compilerReplies) {
        if (!bodies.has(reply.id) || !isIntIn(reply.startedAt, 0, entry.tick)) throw new Error("Invalid compiler ticket");
        validateRecordedCompilerDecision(reply.decision);
      }
    }
    if (Object.hasOwn(entry, "compilerDecisions") && entry.compilerDecisions !== undefined) {
      if (!mfg) throw new Error("compilerDecisions present in non-manufacturing checkpoint");
      if (!isPlainObject(entry.compilerDecisions)) {
        throw new Error("Invalid checkpoint compilerDecisions");
      }
      for (const dec of Object.values(entry.compilerDecisions)) {
        validateRecordedCompilerDecision(dec);
      }
    }
  }

  const state = {
    config: deepClone(payload.config),
    tick: payload.tick,
    width: payload.width,
    height: payload.height,
    map: payload.map.slice(),
    visibility: payload.visibility,
    tactileSense: payload.tactileSense,
    contact: payload.contact,
    halfLife: payload.halfLife,
    sliceCost: payload.sliceCost,
    moveCost: payload.moveCost,
    berryNutrition: Object.freeze({ e: payload.berryNutrition.e, s: payload.berryNutrition.s }),
    initialConflictOffset: payload.initialConflictOffset,
    manufacturing,
    ...(hungerProjection ? { hungerProjection: true } : {}),
    bodies,
    bushes,
    items,
    recipes,
    craftOutcomes: mfg ? deepClone(payload.craftOutcomes) : undefined,
    refs,
    nextWorldItemSeq: payload.nextWorldItemSeq,
    conflictCounts: new Map(payload.conflictCounts),
    ledger,
    events: deepClone(payload.events),
    journal: deepClone(payload.journal),
    stats: deepClone(payload.stats),
  };

  verifyInvariants(state);
  return state;
}

function validateStreamCursor(stream, name, { withLastTick = false } = {}) {
  if (!isPlainObject(stream)) throw new Error(`Invalid archive cursor stream: ${name}`);
  const expectedKeys = withLastTick ? ["count", "lastTick", "chainDigest"] : ["count", "chainDigest"];
  const keys = Object.keys(stream);
  if (keys.length !== expectedKeys.length || expectedKeys.some((k) => !Object.hasOwn(stream, k))) {
    throw new Error(`Invalid archive cursor keys for ${name}`);
  }
  if (!isIntIn(stream.count, 0, Number.MAX_SAFE_INTEGER)) {
    throw new Error(`Invalid archive cursor count for ${name}`);
  }
  if (typeof stream.chainDigest !== "string" || !HEX64_RE.test(stream.chainDigest)) {
    throw new Error(`Invalid archive cursor digest for ${name}`);
  }
  if (stream.count === 0 && stream.chainDigest !== ARCHIVE_ZERO_DIGEST) {
    throw new Error(`Non-zero digest for empty archive stream ${name}`);
  }
  if (withLastTick) {
    if (stream.count === 0) {
      if (stream.lastTick !== null) throw new Error(`Non-null lastTick for empty journal cursor`);
    } else if (!isIntIn(stream.lastTick, 0, Number.MAX_SAFE_INTEGER)) {
      throw new Error(`Invalid journal cursor lastTick`);
    }
  }
}

function validateArchiveCursor(cursor) {
  if (!isPlainObject(cursor)) throw new Error("Invalid archiveCursor");
  const expected = ["journal", "events", "retiredItems", "retiredRefs", "retiredConflicts"];
  const keys = Object.keys(cursor);
  if (keys.length !== expected.length || expected.some((k) => !Object.hasOwn(cursor, k))) {
    throw new Error("Invalid archiveCursor keys");
  }
  validateStreamCursor(cursor.journal, "journal", { withLastTick: true });
  validateStreamCursor(cursor.events, "events");
  validateStreamCursor(cursor.retiredItems, "retiredItems");
  validateStreamCursor(cursor.retiredRefs, "retiredRefs");
  validateStreamCursor(cursor.retiredConflicts, "retiredConflicts");
  return deepClone(cursor);
}

function serializeWorldBase(state) {
  const mfg = Boolean(state.manufacturing?.enabled);
  const refs = mapEntriesSorted(state.refs).map(([bodyId, tbl]) => [
    bodyId,
    {
      seq: deepClone(tbl.seq),
      toLocal: [...tbl.toLocal.entries()],
      toWorld: [...tbl.toWorld.entries()],
    },
  ]);
  const ledger = {
    initialBushBerries: state.ledger.initialBushBerries,
    initialItemsByType: mapEntriesSorted(state.ledger.initialItemsByType).map(([k, set]) => [
      k,
      [...set].sort(),
    ]),
    initialTotalE: state.ledger.initialTotalE,
    totalIntakeE: state.ledger.totalIntakeE,
    totalSpentE: state.ledger.totalSpentE,
    totalClippedOrLostE: state.ledger.totalClippedOrLostE,
  };
  if (mfg) {
    ledger.initialNonBerryUnits = mapEntriesSorted(state.ledger.initialNonBerryUnits);
    ledger.exogenousAddedUnits = mapEntriesSorted(state.ledger.exogenousAddedUnits);
    ledger.exogenousRemovedUnits = mapEntriesSorted(state.ledger.exogenousRemovedUnits);
  }
  return {
    config: deepClone(state.config),
    tick: state.tick,
    width: state.width,
    height: state.height,
    map: state.map.slice(),
    visibility: state.visibility,
    tactileSense: state.tactileSense,
    contact: state.contact,
    halfLife: state.halfLife,
    sliceCost: state.sliceCost,
    moveCost: state.moveCost,
    berryNutrition: { e: state.berryNutrition.e, s: state.berryNutrition.s },
    initialConflictOffset: state.initialConflictOffset,
    manufacturing: deepClone(state.manufacturing),
    ...(state.hungerProjection === true ? { hungerProjection: true } : {}),
    bodies: [...state.bodies.entries()].map(([k, v]) => [k, deepClone(v)]),
    bushes: [...state.bushes.entries()].map(([k, v]) => [k, deepClone(v)]),
    items: [...state.items.entries()].map(([k, v]) => [k, deepClone(v)]),
    recipes: mfg ? mapEntriesSorted(state.recipes).map(([k, v]) => [k, deepClone(v)]) : [],
    craftOutcomes: mfg ? deepClone(state.craftOutcomes) : [],
    refs,
    nextWorldItemSeq: state.nextWorldItemSeq,
    conflictCounts: mapEntriesSorted(state.conflictCounts),
    ledger,
    stats: deepClone(state.stats),
  };
}

function saveLiveWorldState(state, archiveCursor) {
  if (!state.partition) throw new Error("saveLiveWorldState requires partitioned state");
  if (state.events.length !== 0 || state.journal.length !== 0) {
    throw new Error("Cannot save live world state with undrained events or journal");
  }
  const cursor = validateArchiveCursor(archiveCursor);
  const startTick = state.config.startTick ?? 0;
  if (cursor.journal.count !== state.tick - startTick) {
    throw new Error(`Archive journal count mismatch: ${cursor.journal.count} !== ${state.tick - startTick}`);
  }
  if (cursor.journal.count > 0 && cursor.journal.lastTick !== state.tick - 1) {
    throw new Error(`Archive journal lastTick mismatch: ${cursor.journal.lastTick} !== ${state.tick - 1}`);
  }
  verifyInvariants(state);
  const payload = {
    format: LIVE_WORLD_FORMAT,
    ...serializeWorldBase(state),
    partition: {
      archivedConsumedBerries: state.partition.archivedConsumedBerries,
      archivedCraftedCount: state.partition.archivedCraftedCount,
      archivedCraftedUnits: mapEntriesSorted(state.partition.archivedCraftedUnits),
    },
    archiveCursor: cursor,
  };
  return JSON.stringify({ payload, digest: sha256Hex(canonicalJson(payload)) });
}

function loadLiveWorldState(serialized, { hasRetiredItemId = null } = {}) {
  const raw = typeof serialized === "string" ? parseStrictJson(serialized, 4 * 1024 * 1024) : serialized;
  if (!isPlainObject(raw) || Object.keys(raw).length !== 2 ||
      !Object.hasOwn(raw, "payload") || !Object.hasOwn(raw, "digest")) {
    throw new Error("Invalid live world envelope");
  }
  const { payload, digest } = raw;
  if (!isPlainObject(payload) || payload.format !== LIVE_WORLD_FORMAT) {
    throw new Error("Invalid live world format");
  }
  if (Object.hasOwn(payload, "events") || Object.hasOwn(payload, "journal")) {
    throw new Error("Live world state must not embed events or journal");
  }
  if (sha256Hex(canonicalJson(payload)) !== digest) {
    throw new Error("Live world digest mismatch");
  }
  const archiveCursor = validateArchiveCursor(payload.archiveCursor);
  const startTick = payload.config?.startTick ?? 0;
  if (!isIntIn(payload.tick, startTick, Number.MAX_SAFE_INTEGER)) {
    throw new Error("Invalid live world tick");
  }
  if (archiveCursor.journal.count !== payload.tick - startTick) {
    throw new Error("Live world journal cursor count mismatch");
  }
  if (archiveCursor.journal.count > 0 && archiveCursor.journal.lastTick !== payload.tick - 1) {
    throw new Error("Live world journal cursor lastTick mismatch");
  }

  const manufacturing = normalizeManufacturingConfig(payload.manufacturing);
  const mfg = manufacturing.enabled;
  const hungerProjection = normalizeHungerProjectionConfig(payload.hungerProjection);
  const configHungerProjection = normalizeHungerProjectionConfig(payload.config?.hungerProjection);
  if (hungerProjection !== configHungerProjection) {
    throw new Error("Live world hungerProjection mismatch");
  }

  const recipes = mfg ? new Map() : undefined;
  if (mfg) {
    if (!Array.isArray(payload.recipes)) throw new Error("Invalid live world recipes");
    for (const [sig, rec] of payload.recipes) {
      const vr = validateRecipeDefinition(rec);
      if (!vr.ok || vr.candidate.signature !== sig) {
        throw new Error(`Invalid live world recipe: ${sig}`);
      }
      if (!Object.hasOwn(rec, "signature") || rec.signature !== sig) {
        throw new Error(`Live world recipe signature mismatch: ${sig}`);
      }
      recipes.set(sig, deepClone(vr.candidate));
    }
  } else if (Array.isArray(payload.recipes) && payload.recipes.length > 0) {
    throw new Error("Recipes present in non-manufacturing live world state");
  }

  if (!Array.isArray(payload.bodies) || !Array.isArray(payload.bushes) ||
      !Array.isArray(payload.items) || !Array.isArray(payload.refs) ||
      !Array.isArray(payload.conflictCounts)) {
    throw new Error("Invalid live world collections");
  }

  const bodies = new Map();
  for (const [id, b] of payload.bodies) {
    const body = deepClone(b);
    if (mfg && body.job !== null) {
      validateCraftJob(body.job, mfg, payload.tick);
    }
    bodies.set(id, body);
  }
  const bushes = new Map(payload.bushes.map(([id, b]) => [id, deepClone(b)]));
  const items = new Map(payload.items.map(([id, it]) => [id, deepClone(it)]));
  if (items.size !== payload.items.length) throw new Error("Duplicate live world item");
  const refs = new Map(
    payload.refs.map(([bodyId, tbl]) => {
      if (!isPlainObject(tbl) || !Array.isArray(tbl.toLocal) || !Array.isArray(tbl.toWorld) || !isPlainObject(tbl.seq)) {
        throw new Error(`Invalid live world ref table for ${bodyId}`);
      }
      return [
        bodyId,
        {
          seq: deepClone(tbl.seq),
          toLocal: new Map(tbl.toLocal),
          toWorld: new Map(tbl.toWorld.map(([k, v]) => [k, deepClone(v)])),
        },
      ];
    })
  );
  const ledger = {
    initialBushBerries: payload.ledger.initialBushBerries,
    initialItemsByType: new Map(payload.ledger.initialItemsByType.map(([k, arr]) => [k, new Set(arr)])),
    initialTotalE: payload.ledger.initialTotalE,
    totalIntakeE: payload.ledger.totalIntakeE,
    totalSpentE: payload.ledger.totalSpentE,
    totalClippedOrLostE: payload.ledger.totalClippedOrLostE,
  };
  if (mfg) {
    ledger.initialNonBerryUnits = new Map(payload.ledger.initialNonBerryUnits);
    ledger.exogenousAddedUnits = new Map(payload.ledger.exogenousAddedUnits);
    ledger.exogenousRemovedUnits = new Map(payload.ledger.exogenousRemovedUnits);
  }

  if (!isPlainObject(payload.partition) || !Array.isArray(payload.partition.archivedCraftedUnits)) {
    throw new Error("Invalid live world partition metadata");
  }
  const archivedCraftedUnits = new Map();
  for (const pair of payload.partition.archivedCraftedUnits) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || !pair[0] ||
        !isIntIn(pair[1], 1, Number.MAX_SAFE_INTEGER) || archivedCraftedUnits.has(pair[0])) {
      throw new Error("Invalid archivedCraftedUnits entry in live world state");
    }
    archivedCraftedUnits.set(pair[0], pair[1]);
  }
  const partition = {
    archivedConsumedBerries: payload.partition.archivedConsumedBerries,
    archivedCraftedCount: payload.partition.archivedCraftedCount,
    archivedCraftedUnits,
    hasRetiredItemId: typeof hasRetiredItemId === "function" ? hasRetiredItemId : null,
  };

  const state = {
    config: deepClone(payload.config),
    tick: payload.tick,
    width: payload.width,
    height: payload.height,
    map: payload.map.slice(),
    visibility: payload.visibility,
    tactileSense: payload.tactileSense,
    contact: payload.contact,
    halfLife: payload.halfLife,
    sliceCost: payload.sliceCost,
    moveCost: payload.moveCost,
    berryNutrition: Object.freeze({ e: payload.berryNutrition.e, s: payload.berryNutrition.s }),
    initialConflictOffset: payload.initialConflictOffset,
    manufacturing,
    ...(hungerProjection ? { hungerProjection: true } : {}),
    bodies,
    bushes,
    items,
    recipes,
    craftOutcomes: mfg ? deepClone(payload.craftOutcomes) : undefined,
    refs,
    nextWorldItemSeq: payload.nextWorldItemSeq,
    conflictCounts: new Map(payload.conflictCounts),
    ledger,
    partition,
    events: [],
    journal: [],
    stats: deepClone(payload.stats),
  };

  verifyInvariants(state);
  return { state, archiveCursor };
}

module.exports = {
  DIRS,
  CHECKPOINT_FORMAT,
  LIVE_WORLD_FORMAT,
  isRetiredLocalItemRef,
  validateArchiveCursor,
  saveLiveWorldState,
  loadLiveWorldState,
  createWorld,
  observe,
  stepTick,
  isReady,
  verifyInvariants,
  HUNGER_THRESHOLD_S,
  isHungrySatiety,
  computeCapacity,
  currentSatiety,
  inventoryOf,
  manhattan,
  fingerprint,
  replay,
  parseStrictJson,
  COMPILER_REFUSAL_REASONS,
  signatureFor,
  recipeRefFor,
  validateRecipeDefinition,
  validateCompilerReply,
  validateRecordedCompilerDecision,
  compatibleRecipe,
  saveCheckpoint,
  loadCheckpoint,
  deepFreeze,
  canonicalJson,
  sha256Hex,
};
