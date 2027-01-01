// Independent opt-in SQLite live-state store partitioning hot live state from
// append-only hash-chained journal, events, retired items, retired local refs, and
// retired item conflict counters.
// Provenance (per AGENTS.md; keys in REFERENCES.md):
// - Original project design built on cfe3ea35c1665b5afd3b47e4e601e17176821bdf, integrated from
//   audited commit d8c5858e8f925d4eea7683318be9a1cedb1e4df3.
// - Directly consumes promoted genesis/creature-world.cjs and genesis/creature-logos.cjs
//   with opt-in live_world_state.v1 / live_runtime_state.v1 hooks.
// - Shared archive-table SQL, delta-insert, verification, and replay helpers are also consumed by
//   genesis/creature-dispatcher.cjs for the opt-in manual.v3 format (no live_head table there).
// - Archive SQLite TEXT key columns (item_id, body_id, world_id, target_key) use canonical
//   \x1bjson: prefix encoding ONLY for strings with unpaired UTF-16 surrogates or starting with
//   that prefix so all legal JS UTF-16 identifiers round-trip losslessly with zero byte overhead
//   on normal strings. Mutating entry points (stepLiveStore, stepLiveStoreBatch) verify the full
//   archive once per opened handle (cached via WeakMap against cursor, PRAGMA data_version,
//   total_changes(), and PRAGMA schema_version). Stamps are captured strictly while holding the
//   active transaction lock before COMMIT and published only after COMMIT succeeds (zero
//   post-COMMIT SQL queries). External callbacks that mutate SQLite state, onBeforeCommit hooks,
//   stepLiveStoreBatch, and any rollback or lock conflict conservatively invalidate the cache;
//   callbacks running inside an active write transaction remain trusted not to corrupt archive
//   tables for the already-in-progress step itself. Unkeyed SHA-256 remains a trusted-host
//   consistency check, not protection against a hostile writer rewriting/re-signing the whole DB.
// - Standalone openLiveStore/initLiveStore behavior remains unchanged; built-in node:sqlite
//   (DatabaseSync) only, zero third-party packages, zero edits to frozen experiments, zero
//   model/API calls, zero raised 4 MiB reader caps.
// - Single-active-owner scope: SQLite BEGIN IMMEDIATE serializes individual DB transactions,
//   not concurrent external owners.
// - Compared against PZ_PARALLEL (atomic tick settlement) and SWARM_STEP (resumable VM state).
"use strict";

const { DatabaseSync } = require("node:sqlite");
const world = require("./creature-world.cjs");
const logos = require("./creature-logos.cjs");

const CHAIN_INIT = "0".repeat(64);
const LOCAL_ITEM_REF_RE = /^it-([1-9]\d*)$/;
const SQLITE_KEY_ESC = "\x1bjson:";

function encodeSqliteTextKey(value) {
  if (typeof value !== "string") throw new Error("SQLite text key must be a string");
  if (!value.isWellFormed() || value.startsWith(SQLITE_KEY_ESC)) {
    return SQLITE_KEY_ESC + JSON.stringify(value);
  }
  return value;
}

function decodeSqliteTextKey(raw, maxBytes = logos.MAX_RUNTIME_BYTES) {
  if (typeof raw !== "string") throw new Error("SQLite text key must be a string");
  if (raw.startsWith(SQLITE_KEY_ESC)) {
    const decoded = world.parseStrictJson(raw.slice(SQLITE_KEY_ESC.length), maxBytes);
    if (typeof decoded !== "string" || (decoded.isWellFormed() && !decoded.startsWith(SQLITE_KEY_ESC))) {
      throw new Error("Non-canonical encoded SQLite text key");
    }
    return decoded;
  }
  if (!raw.isWellFormed()) throw new Error("Malformed SQLite text key");
  return raw;
}

const verifiedLiveDb = new WeakMap();

function cursorCacheKey(cursor) {
  return world.canonicalJson(cursor);
}

function dbMutationStamp(db) {
  if (!db.isTransaction) throw new Error("dbMutationStamp requires an active transaction");
  return {
    dataVersion: db.prepare("PRAGMA data_version").get().data_version,
    totalChanges: db.prepare("SELECT total_changes() AS n").get().n,
    schemaVersion: db.prepare("PRAGMA schema_version").get().schema_version,
  };
}

function isArchiveVerifiedForDb(db, cursorKey) {
  const cached = verifiedLiveDb.get(db);
  if (!cached || cached.cursorKey !== cursorKey) return false;
  const stamp = dbMutationStamp(db);
  return (
    cached.dataVersion === stamp.dataVersion &&
    cached.totalChanges === stamp.totalChanges &&
    cached.schemaVersion === stamp.schemaVersion
  );
}

function publishVerifiedArchiveForDb(db, cursorKey, stamp) {
  verifiedLiveDb.set(db, {
    cursorKey,
    dataVersion: stamp.dataVersion,
    totalChanges: stamp.totalChanges,
    schemaVersion: stamp.schemaVersion,
  });
}

const ARCHIVE_TABLES_SQL = `
  CREATE TABLE world_journal (
    tick INTEGER PRIMARY KEY,
    entry TEXT NOT NULL,
    chain_digest TEXT NOT NULL
  );
  CREATE TABLE world_events (
    seq INTEGER PRIMARY KEY,
    tick INTEGER NOT NULL,
    entry TEXT NOT NULL,
    chain_digest TEXT NOT NULL
  );
  CREATE TABLE archived_items (
    seq INTEGER PRIMARY KEY,
    item_id TEXT NOT NULL UNIQUE,
    retired_at_tick INTEGER NOT NULL,
    kind TEXT NOT NULL,
    entry TEXT NOT NULL,
    chain_digest TEXT NOT NULL
  );
  CREATE TABLE archived_refs (
    seq INTEGER PRIMARY KEY,
    body_id TEXT NOT NULL,
    local_ref TEXT NOT NULL,
    world_id TEXT NOT NULL,
    retired_at_tick INTEGER NOT NULL,
    chain_digest TEXT NOT NULL,
    UNIQUE(body_id, local_ref),
    UNIQUE(body_id, world_id)
  );
  CREATE TABLE archived_conflicts (
    seq INTEGER PRIMARY KEY,
    target_key TEXT NOT NULL UNIQUE,
    count INTEGER NOT NULL,
    retired_at_tick INTEGER NOT NULL,
    chain_digest TEXT NOT NULL
  );
`;

const SCHEMA_SQL = `
  CREATE TABLE live_head (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    envelope TEXT NOT NULL
  );
` + ARCHIVE_TABLES_SQL;

function deepClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function advanceChain(prevDigest, record) {
  return world.sha256Hex(prevDigest + "\n" + world.canonicalJson(record));
}

function openLiveStore(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;");
  return db;
}

function createEmptyCursor() {
  return {
    journal: { count: 0, lastTick: null, chainDigest: CHAIN_INIT },
    events: { count: 0, chainDigest: CHAIN_INIT },
    retiredItems: { count: 0, chainDigest: CHAIN_INIT },
    retiredRefs: { count: 0, chainDigest: CHAIN_INIT },
    retiredConflicts: { count: 0, chainDigest: CHAIN_INIT },
  };
}

function createEmptyPartition(hasRetiredItemId = null) {
  return {
    archivedConsumedBerries: 0,
    archivedCraftedCount: 0,
    archivedCraftedUnits: new Map(),
    hasRetiredItemId,
  };
}

function makeRetiredItemOracle(db) {
  const stmt = db.prepare("SELECT 1 AS found FROM archived_items WHERE item_id = ?");
  return (itemId) => Boolean(stmt.get(encodeSqliteTextKey(itemId)));
}

function initLiveStore(dbPath, config, { maxTicksPerWake = 20, fuel = 512 } = {}) {
  const db = openLiveStore(dbPath);
  try {
    db.exec(SCHEMA_SQL);
    const runtime = logos.createCreatureRuntime(config, { maxTicksPerWake, fuel });
    runtime.state.partition = createEmptyPartition(null);
    const cursor = createEmptyCursor();
    const envelope = logos.saveLiveRuntimeCheckpoint(runtime, cursor);
    if (Buffer.byteLength(envelope, "utf8") > logos.MAX_RUNTIME_BYTES) {
      throw new Error(`Live runtime checkpoint exceeds ${logos.MAX_RUNTIME_BYTES} bytes`);
    }
    logos.loadLiveRuntimeCheckpoint(envelope);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT INTO live_head(id, envelope) VALUES (1, ?)").run(envelope);
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
    return { headBytes: Buffer.byteLength(envelope, "utf8"), tick: runtime.state.tick };
  } finally {
    db.close();
  }
}

function verifyFastBoundaries(db, cursor, startTick) {
  const jStat = db.prepare("SELECT COUNT(*) AS cnt, MIN(tick) AS min_k, MAX(tick) AS max_k FROM world_journal").get();
  if (jStat.cnt !== cursor.journal.count) {
    throw new Error(`world_journal count mismatch: ${jStat.cnt} !== ${cursor.journal.count}`);
  }
  if (jStat.cnt > 0) {
    if (jStat.min_k !== startTick || jStat.max_k !== cursor.journal.lastTick) {
      throw new Error(`world_journal bounds mismatch: [${jStat.min_k}, ${jStat.max_k}]`);
    }
    const tail = db.prepare("SELECT chain_digest FROM world_journal WHERE tick = ?").get(jStat.max_k);
    if (!tail || tail.chain_digest !== cursor.journal.chainDigest) {
      throw new Error("world_journal tail digest mismatch");
    }
  }

  const seqTables = [
    ["world_events", cursor.events],
    ["archived_items", cursor.retiredItems],
    ["archived_refs", cursor.retiredRefs],
    ["archived_conflicts", cursor.retiredConflicts],
  ];
  for (const [table, stream] of seqTables) {
    const stat = db.prepare(`SELECT COUNT(*) AS cnt, MIN(seq) AS min_k, MAX(seq) AS max_k FROM ${table}`).get();
    if (stat.cnt !== stream.count) {
      throw new Error(`${table} count mismatch: ${stat.cnt} !== ${stream.count}`);
    }
    if (stat.cnt > 0) {
      if (stat.min_k !== 1 || stat.max_k !== stream.count) {
        throw new Error(`${table} bounds mismatch: [${stat.min_k}, ${stat.max_k}]`);
      }
      const tail = db.prepare(`SELECT chain_digest FROM ${table} WHERE seq = ?`).get(stat.max_k);
      if (!tail || tail.chain_digest !== stream.chainDigest) {
        throw new Error(`${table} tail digest mismatch`);
      }
    }
  }
}

function loadLiveStore(db) {
  const row = db.prepare("SELECT envelope FROM live_head WHERE id = 1").get();
  if (!row || typeof row.envelope !== "string") {
    throw new Error("Missing live_head row");
  }
  const hasRetiredItemId = makeRetiredItemOracle(db);
  const { runtime, archiveCursor } = logos.loadLiveRuntimeCheckpoint(row.envelope, { hasRetiredItemId });
  verifyFastBoundaries(db, archiveCursor, runtime.state.config.startTick ?? 0);
  return {
    runtime,
    archiveCursor,
    headBytes: Buffer.byteLength(row.envelope, "utf8"),
  };
}

function partitionTickDelta(runtime, cursor) {
  const { state } = runtime;
  if (!state.partition) throw new Error("partitionTickDelta requires partitioned state");
  if (state.journal.length !== 1) {
    throw new Error(`Expected exactly 1 journal entry per tick, got ${state.journal.length}`);
  }
  const journalEntry = state.journal[0];
  const expectedTick = state.tick - 1;
  if (journalEntry.tick !== expectedTick) {
    throw new Error(`Journal entry tick mismatch: ${journalEntry.tick} !== ${expectedTick}`);
  }

  const nextCursor = deepClone(cursor);
  const retiredAtTick = state.tick;

  const journalDigest = advanceChain(nextCursor.journal.chainDigest, {
    tick: journalEntry.tick,
    entry: journalEntry,
  });
  const journalRow = {
    tick: journalEntry.tick,
    entry: JSON.stringify(journalEntry),
    chainDigest: journalDigest,
  };
  nextCursor.journal.count += 1;
  nextCursor.journal.lastTick = journalEntry.tick;
  nextCursor.journal.chainDigest = journalDigest;

  const eventRows = [];
  for (const ev of state.events) {
    const seq = nextCursor.events.count + 1;
    const digest = advanceChain(nextCursor.events.chainDigest, {
      seq,
      tick: ev.tick,
      entry: ev,
    });
    eventRows.push({ seq, tick: ev.tick, entry: JSON.stringify(ev), chainDigest: digest });
    nextCursor.events.count = seq;
    nextCursor.events.chainDigest = digest;
  }

  const pinnedItemIds = logos.collectActiveVmPinnedItemIds(runtime);
  const toRetire = [];
  for (const it of state.items.values()) {
    if ((it.loc.kind === "consumed" || it.loc.kind === "crafted_into") && !pinnedItemIds.has(it.id)) {
      if (it.loc.kind === "crafted_into") {
        const target = state.items.get(it.loc.id);
        if (!target || !target.tool || !Array.isArray(target.craftedFrom) ||
            !target.craftedFrom.some((p) => p.itemId === it.id && p.type === it.type && p.qty === it.qty)) {
          throw new Error(`Cannot retire unlinked crafted_into item ${it.id}`);
        }
      }
      toRetire.push(it);
    }
  }

  const bodyIds = [...state.refs.keys()].sort();
  const itemRows = [];
  const refRows = [];
  const conflictRows = [];

  for (const it of toRetire) {
    const clonedItem = deepClone(it);
    const kind = it.loc.kind;
    const itemSeq = nextCursor.retiredItems.count + 1;
    const itemDigest = advanceChain(nextCursor.retiredItems.chainDigest, {
      seq: itemSeq,
      itemId: it.id,
      retiredAtTick,
      kind,
      entry: clonedItem,
    });
    itemRows.push({
      seq: itemSeq,
      itemId: it.id,
      retiredAtTick,
      kind,
      entry: JSON.stringify(clonedItem),
      chainDigest: itemDigest,
    });
    nextCursor.retiredItems.count = itemSeq;
    nextCursor.retiredItems.chainDigest = itemDigest;

    for (const bodyId of bodyIds) {
      const tbl = state.refs.get(bodyId);
      const refKey = `item:${it.id}`;
      const localRef = tbl.toLocal.get(refKey);
      if (localRef !== undefined) {
        const refSeq = nextCursor.retiredRefs.count + 1;
        const refDigest = advanceChain(nextCursor.retiredRefs.chainDigest, {
          seq: refSeq,
          bodyId,
          localRef,
          worldId: it.id,
          retiredAtTick,
        });
        refRows.push({
          seq: refSeq,
          bodyId,
          localRef,
          worldId: it.id,
          retiredAtTick,
          chainDigest: refDigest,
        });
        nextCursor.retiredRefs.count = refSeq;
        nextCursor.retiredRefs.chainDigest = refDigest;
        tbl.toLocal.delete(refKey);
        tbl.toWorld.delete(localRef);
      }
    }

    const cKey = `item:${it.id}`;
    if (state.conflictCounts.has(cKey)) {
      const count = state.conflictCounts.get(cKey);
      const cSeq = nextCursor.retiredConflicts.count + 1;
      const cDigest = advanceChain(nextCursor.retiredConflicts.chainDigest, {
        seq: cSeq,
        targetKey: cKey,
        count,
        retiredAtTick,
      });
      conflictRows.push({
        seq: cSeq,
        targetKey: cKey,
        count,
        retiredAtTick,
        chainDigest: cDigest,
      });
      nextCursor.retiredConflicts.count = cSeq;
      nextCursor.retiredConflicts.chainDigest = cDigest;
      state.conflictCounts.delete(cKey);
    }

    state.items.delete(it.id);
    if (kind === "consumed") {
      state.partition.archivedConsumedBerries += 1;
    } else {
      state.partition.archivedCraftedCount += 1;
      state.partition.archivedCraftedUnits.set(
        it.type,
        (state.partition.archivedCraftedUnits.get(it.type) || 0) + it.qty
      );
    }
  }

  state.journal.length = 0;
  state.events.length = 0;
  world.verifyInvariants(state);

  return { nextCursor, journalRow, eventRows, itemRows, refRows, conflictRows };
}

function prepareArchiveInserts(db) {
  return {
    journal: db.prepare("INSERT INTO world_journal(tick, entry, chain_digest) VALUES (?, ?, ?)"),
    event: db.prepare("INSERT INTO world_events(seq, tick, entry, chain_digest) VALUES (?, ?, ?, ?)"),
    item: db.prepare("INSERT INTO archived_items(seq, item_id, retired_at_tick, kind, entry, chain_digest) VALUES (?, ?, ?, ?, ?, ?)"),
    ref: db.prepare("INSERT INTO archived_refs(seq, body_id, local_ref, world_id, retired_at_tick, chain_digest) VALUES (?, ?, ?, ?, ?, ?)"),
    conflict: db.prepare("INSERT INTO archived_conflicts(seq, target_key, count, retired_at_tick, chain_digest) VALUES (?, ?, ?, ?, ?)"),
  };
}

function prepareInserts(db) {
  return {
    ...prepareArchiveInserts(db),
    head: db.prepare("UPDATE live_head SET envelope = ? WHERE id = 1"),
  };
}

function applyDeltaInserts(stmts, delta) {
  stmts.journal.run(delta.journalRow.tick, delta.journalRow.entry, delta.journalRow.chainDigest);
  for (const r of delta.eventRows) {
    stmts.event.run(r.seq, r.tick, r.entry, r.chainDigest);
  }
  for (const r of delta.itemRows) {
    stmts.item.run(r.seq, encodeSqliteTextKey(r.itemId), r.retiredAtTick, r.kind, r.entry, r.chainDigest);
  }
  for (const r of delta.refRows) {
    stmts.ref.run(r.seq, encodeSqliteTextKey(r.bodyId), r.localRef, encodeSqliteTextKey(r.worldId), r.retiredAtTick, r.chainDigest);
  }
  for (const r of delta.conflictRows) {
    stmts.conflict.run(r.seq, encodeSqliteTextKey(r.targetKey), r.count, r.retiredAtTick, r.chainDigest);
  }
}

function stepLiveStore(db, actorPrograms, {
  compile = null,
  interventions = null,
  submitCompiler,
  compilerReplies,
  preserveIdle = true,
  onBeforeCommit = null,
} = {}) {
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch (err) {
    verifiedLiveDb.delete(db);
    throw err;
  }
  try {
    const { runtime, archiveCursor } = loadLiveStore(db);
    if (!isArchiveVerifiedForDb(db, cursorCacheKey(archiveCursor))) {
      verifyWorldArchiveInTx(db, runtime, archiveCursor);
    }
    const beforeCbStamp = dbMutationStamp(db);
    logos.stepRuntime(runtime, actorPrograms, {
      compile,
      interventions,
      submitCompiler,
      compilerReplies,
      preserveIdle,
    });
    const afterCbStamp = dbMutationStamp(db);
    const callbacksMutatedDb =
      beforeCbStamp.dataVersion !== afterCbStamp.dataVersion ||
      beforeCbStamp.totalChanges !== afterCbStamp.totalChanges ||
      beforeCbStamp.schemaVersion !== afterCbStamp.schemaVersion;
    const delta = partitionTickDelta(runtime, archiveCursor);
    const envelope = logos.saveLiveRuntimeCheckpoint(runtime, delta.nextCursor);
    const headBytes = Buffer.byteLength(envelope, "utf8");
    if (headBytes > logos.MAX_RUNTIME_BYTES) {
      throw new Error(`Live runtime checkpoint exceeds ${logos.MAX_RUNTIME_BYTES} bytes`);
    }
    logos.loadLiveRuntimeCheckpoint(envelope, { hasRetiredItemId: runtime.state.partition.hasRetiredItemId });
    const stmts = prepareInserts(db);
    applyDeltaInserts(stmts, delta);
    stmts.head.run(envelope);
    const hasHook = typeof onBeforeCommit === "function";
    if (hasHook) onBeforeCommit();
    const postStamp = !hasHook && !callbacksMutatedDb ? dbMutationStamp(db) : null;
    db.exec("COMMIT");
    if (postStamp !== null) publishVerifiedArchiveForDb(db, cursorCacheKey(delta.nextCursor), postStamp);
    else verifiedLiveDb.delete(db);
    return {
      tick: runtime.state.tick,
      headBytes,
      retiredItems: delta.itemRows.length,
      retiredRefs: delta.refRows.length,
      retiredConflicts: delta.conflictRows.length,
      archivedEvents: delta.eventRows.length,
    };
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    verifiedLiveDb.delete(db);
    throw err;
  }
}

// Multi-tick transaction batching strictly for advancing benchmark horizons between
// real single-tick commit sample windows. Every tick's journal, events, and retired
// records are still produced and inserted into the SQLite archive tables.
function stepLiveStoreBatch(db, count, actorPrograms, {
  compile = null,
  interventionsFn = null,
  preserveIdle = true,
} = {}) {
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid batch count");
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch (err) {
    verifiedLiveDb.delete(db);
    throw err;
  }
  try {
    const { runtime, archiveCursor } = loadLiveStore(db);
    if (!isArchiveVerifiedForDb(db, cursorCacheKey(archiveCursor))) {
      verifyWorldArchiveInTx(db, runtime, archiveCursor);
    }
    const stmts = prepareInserts(db);
    let cursor = archiveCursor;
    for (let i = 0; i < count; i++) {
      const interventions = typeof interventionsFn === "function" ? interventionsFn(runtime.state) : null;
      logos.stepRuntime(runtime, actorPrograms, { compile, interventions, preserveIdle });
      const delta = partitionTickDelta(runtime, cursor);
      applyDeltaInserts(stmts, delta);
      cursor = delta.nextCursor;
    }
    const envelope = logos.saveLiveRuntimeCheckpoint(runtime, cursor);
    const headBytes = Buffer.byteLength(envelope, "utf8");
    if (headBytes > logos.MAX_RUNTIME_BYTES) {
      throw new Error(`Live runtime checkpoint exceeds ${logos.MAX_RUNTIME_BYTES} bytes`);
    }
    logos.loadLiveRuntimeCheckpoint(envelope, { hasRetiredItemId: runtime.state.partition.hasRetiredItemId });
    stmts.head.run(envelope);
    db.exec("COMMIT");
    verifiedLiveDb.delete(db);
    return { tick: runtime.state.tick, headBytes };
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    verifiedLiveDb.delete(db);
    throw err;
  }
}

function getArchiveStats(db) {
  const j = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(CAST(entry AS BLOB))), 0) AS bytes, COALESCE(SUM(LENGTH(CAST(chain_digest AS BLOB))), 0) AS digest_bytes FROM world_journal").get();
  const e = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(CAST(entry AS BLOB))), 0) AS bytes, COALESCE(SUM(LENGTH(CAST(chain_digest AS BLOB))), 0) AS digest_bytes FROM world_events").get();
  const it = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(CAST(item_id AS BLOB)) + LENGTH(CAST(kind AS BLOB)) + LENGTH(CAST(entry AS BLOB))), 0) AS bytes, COALESCE(SUM(LENGTH(CAST(chain_digest AS BLOB))), 0) AS digest_bytes FROM archived_items").get();
  const rf = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(CAST(body_id AS BLOB)) + LENGTH(CAST(local_ref AS BLOB)) + LENGTH(CAST(world_id AS BLOB))), 0) AS bytes, COALESCE(SUM(LENGTH(CAST(chain_digest AS BLOB))), 0) AS digest_bytes FROM archived_refs").get();
  const cf = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(CAST(target_key AS BLOB))), 0) AS bytes, COALESCE(SUM(LENGTH(CAST(chain_digest AS BLOB))), 0) AS digest_bytes FROM archived_conflicts").get();
  return {
    counts: {
      journal: j.cnt,
      events: e.cnt,
      retiredItems: it.cnt,
      retiredRefs: rf.cnt,
      retiredConflicts: cf.cnt,
    },
    logicalArchiveBytes: {
      journal: j.bytes,
      events: e.bytes,
      retiredItems: it.bytes,
      retiredRefs: rf.bytes,
      retiredConflicts: cf.bytes,
      digests: j.digest_bytes + e.digest_bytes + it.digest_bytes + rf.digest_bytes + cf.digest_bytes,
      total: j.bytes + e.bytes + it.bytes + rf.bytes + cf.bytes + j.digest_bytes + e.digest_bytes + it.digest_bytes + rf.digest_bytes + cf.digest_bytes,
    },
  };
}

function inspectLiveStore(db) {
  const { runtime, archiveCursor, headBytes } = loadLiveStore(db);
  const { counts, logicalArchiveBytes } = getArchiveStats(db);
  return { runtime, archiveCursor, headBytes, counts, logicalArchiveBytes };
}

function verifyWorldArchiveInTx(db, runtime, archiveCursor) {
  const { state } = runtime;
  const startTick = state.config.startTick ?? 0;

  // 1. world_journal full chain
  let jCount = 0;
  let jDigest = CHAIN_INIT;
  let expectedTick = startTick;
  for (const row of db.prepare("SELECT tick, entry, chain_digest FROM world_journal ORDER BY tick ASC").iterate()) {
    if (row.tick !== expectedTick) {
      throw new Error(`world_journal gap/order mismatch: got ${row.tick}, expected ${expectedTick}`);
    }
    const entry = world.parseStrictJson(row.entry, logos.MAX_RUNTIME_BYTES);
    if (JSON.stringify(entry) !== row.entry) {
      throw new Error(`world_journal non-canonical JSON at tick ${row.tick}`);
    }
    if (entry.tick !== row.tick) {
      throw new Error(`world_journal entry tick mismatch at ${row.tick}`);
    }
    jDigest = advanceChain(jDigest, { tick: row.tick, entry });
    if (jDigest !== row.chain_digest) {
      throw new Error(`world_journal chain digest mismatch at tick ${row.tick}`);
    }
    jCount += 1;
    expectedTick += 1;
  }
  if (jCount !== archiveCursor.journal.count || jDigest !== archiveCursor.journal.chainDigest) {
    throw new Error("world_journal cursor mismatch");
  }

  // 2. world_events full chain
  let eCount = 0;
  let eDigest = CHAIN_INIT;
  for (const row of db.prepare("SELECT seq, tick, entry, chain_digest FROM world_events ORDER BY seq ASC").iterate()) {
    const expectedSeq = eCount + 1;
    if (row.seq !== expectedSeq) {
      throw new Error(`world_events gap/order mismatch: got ${row.seq}, expected ${expectedSeq}`);
    }
    const entry = world.parseStrictJson(row.entry, logos.MAX_RUNTIME_BYTES);
    if (JSON.stringify(entry) !== row.entry) {
      throw new Error(`world_events non-canonical JSON at seq ${row.seq}`);
    }
    if (entry.tick !== row.tick) {
      throw new Error(`world_events entry tick mismatch at seq ${row.seq}`);
    }
    eDigest = advanceChain(eDigest, { seq: row.seq, tick: row.tick, entry });
    if (eDigest !== row.chain_digest) {
      throw new Error(`world_events chain digest mismatch at seq ${row.seq}`);
    }
    eCount += 1;
  }
  if (eCount !== archiveCursor.events.count || eDigest !== archiveCursor.events.chainDigest) {
    throw new Error("world_events cursor mismatch");
  }

  // 3. archived_items full chain + conservation cross-checks
  let iCount = 0;
  let iDigest = CHAIN_INIT;
  let consumedCount = 0;
  let craftedCount = 0;
  const craftedUnits = new Map();
  const retiredIds = new Set();
  const archivedCrafted = new Map();
  for (const row of db.prepare("SELECT seq, item_id, retired_at_tick, kind, entry, chain_digest FROM archived_items ORDER BY seq ASC").iterate()) {
    const expectedSeq = iCount + 1;
    if (row.seq !== expectedSeq) {
      throw new Error(`archived_items gap/order mismatch: got ${row.seq}, expected ${expectedSeq}`);
    }
    const entry = world.parseStrictJson(row.entry, logos.MAX_RUNTIME_BYTES);
    if (JSON.stringify(entry) !== row.entry) {
      throw new Error(`archived_items non-canonical JSON at seq ${row.seq}`);
    }
    const itemId = decodeSqliteTextKey(row.item_id);
    if (entry.id !== itemId || entry.loc?.kind !== row.kind) {
      throw new Error(`archived_items metadata mismatch at seq ${row.seq}`);
    }
    if (row.kind !== "consumed" && row.kind !== "crafted_into") {
      throw new Error(`archived_items invalid kind ${row.kind} at seq ${row.seq}`);
    }
    if (state.items.has(itemId)) {
      throw new Error(`archived_items overlaps live item ${itemId}`);
    }
    if (retiredIds.has(itemId)) {
      throw new Error(`Duplicate archived item ${itemId}`);
    }
    if (row.retired_at_tick < startTick || row.retired_at_tick > state.tick) {
      throw new Error(`Invalid retired_at_tick ${row.retired_at_tick} for ${itemId}`);
    }
    iDigest = advanceChain(iDigest, {
      seq: row.seq,
      itemId,
      retiredAtTick: row.retired_at_tick,
      kind: row.kind,
      entry,
    });
    if (iDigest !== row.chain_digest) {
      throw new Error(`archived_items chain digest mismatch at seq ${row.seq}`);
    }
    retiredIds.add(itemId);
    if (row.kind === "consumed") {
      if (entry.type !== "berry") throw new Error(`Non-berry archived as consumed: ${itemId}`);
      consumedCount += 1;
    } else {
      const target = state.items.get(entry.loc.id);
      if (!target || !target.tool || !Array.isArray(target.craftedFrom) ||
          !target.craftedFrom.some((p) => p.itemId === entry.id && p.type === entry.type && p.qty === entry.qty)) {
        throw new Error(`Archived crafted_into ${itemId} missing matching live tool ${entry.loc.id}`);
      }
      craftedCount += 1;
      craftedUnits.set(entry.type, (craftedUnits.get(entry.type) || 0) + entry.qty);
      archivedCrafted.set(entry.id, entry);
    }
    iCount += 1;
  }
  if (iCount !== archiveCursor.retiredItems.count || iDigest !== archiveCursor.retiredItems.chainDigest) {
    throw new Error("archived_items cursor mismatch");
  }
  if (consumedCount !== state.partition.archivedConsumedBerries) {
    throw new Error(`archivedConsumedBerries mismatch: ${consumedCount} !== ${state.partition.archivedConsumedBerries}`);
  }
  if (craftedCount !== state.partition.archivedCraftedCount) {
    throw new Error(`archivedCraftedCount mismatch: ${craftedCount} !== ${state.partition.archivedCraftedCount}`);
  }
  if (world.canonicalJson([...craftedUnits.entries()].sort()) !==
      world.canonicalJson([...state.partition.archivedCraftedUnits.entries()].sort())) {
    throw new Error("archivedCraftedUnits mismatch");
  }
  for (const it of state.items.values()) {
    if (it.tool) {
      for (const p of it.craftedFrom) {
        const liveSrc = state.items.get(p.itemId);
        if (liveSrc) {
          if (liveSrc.type !== p.type || liveSrc.tool) {
            throw new Error(`Live tool ${it.id} source mismatch for ${p.itemId}`);
          }
        } else {
          const archSrc = archivedCrafted.get(p.itemId);
          if (!archSrc || archSrc.type !== p.type) {
            throw new Error(`Live tool ${it.id} missing archived crafted_into source ${p.itemId}`);
          }
        }
      }
    }
  }

  // 4. archived_refs full chain + non-overlap + seq bounds + per-body completeness
  let rCount = 0;
  let rDigest = CHAIN_INIT;
  const archivedRefCounts = new Map();
  for (const row of db.prepare("SELECT seq, body_id, local_ref, world_id, retired_at_tick, chain_digest FROM archived_refs ORDER BY seq ASC").iterate()) {
    const expectedSeq = rCount + 1;
    if (row.seq !== expectedSeq) {
      throw new Error(`archived_refs gap/order mismatch: got ${row.seq}, expected ${expectedSeq}`);
    }
    const bodyId = decodeSqliteTextKey(row.body_id);
    const worldId = decodeSqliteTextKey(row.world_id);
    const tbl = state.refs.get(bodyId);
    if (!tbl) throw new Error(`archived_refs unknown body ${bodyId}`);
    const m = LOCAL_ITEM_REF_RE.exec(row.local_ref);
    if (!m || Number(m[1]) < 1 || Number(m[1]) > tbl.seq.item) {
      throw new Error(`archived_refs invalid local_ref ${row.local_ref} for ${bodyId}`);
    }
    if (tbl.toWorld.has(row.local_ref) || tbl.toLocal.has(`item:${worldId}`)) {
      throw new Error(`archived_refs overlaps live ref table for ${bodyId}`);
    }
    if (!retiredIds.has(worldId)) {
      throw new Error(`archived_refs points to non-archived item ${worldId}`);
    }
    rDigest = advanceChain(rDigest, {
      seq: row.seq,
      bodyId,
      localRef: row.local_ref,
      worldId,
      retiredAtTick: row.retired_at_tick,
    });
    if (rDigest !== row.chain_digest) {
      throw new Error(`archived_refs chain digest mismatch at seq ${row.seq}`);
    }
    archivedRefCounts.set(bodyId, (archivedRefCounts.get(bodyId) || 0) + 1);
    rCount += 1;
  }
  if (rCount !== archiveCursor.retiredRefs.count || rDigest !== archiveCursor.retiredRefs.chainDigest) {
    throw new Error("archived_refs cursor mismatch");
  }
  for (const [bodyId, tbl] of state.refs.entries()) {
    let liveItemRefs = 0;
    for (const target of tbl.toWorld.values()) {
      if (target.kind === "item") liveItemRefs += 1;
    }
    const archivedItemRefs = archivedRefCounts.get(bodyId) || 0;
    if (liveItemRefs + archivedItemRefs !== tbl.seq.item) {
      throw new Error(`Ref completeness mismatch for ${bodyId}: live=${liveItemRefs}, archived=${archivedItemRefs}, seq=${tbl.seq.item}`);
    }
  }

  // 5. archived_conflicts full chain + non-overlap
  let cCount = 0;
  let cDigest = CHAIN_INIT;
  for (const row of db.prepare("SELECT seq, target_key, count, retired_at_tick, chain_digest FROM archived_conflicts ORDER BY seq ASC").iterate()) {
    const expectedSeq = cCount + 1;
    if (row.seq !== expectedSeq) {
      throw new Error(`archived_conflicts gap/order mismatch: got ${row.seq}, expected ${expectedSeq}`);
    }
    const targetKey = decodeSqliteTextKey(row.target_key);
    if (!targetKey.startsWith("item:")) {
      throw new Error(`archived_conflicts invalid target_key ${targetKey}`);
    }
    const worldId = targetKey.slice(5);
    if (!retiredIds.has(worldId)) {
      throw new Error(`archived_conflicts points to non-archived item ${worldId}`);
    }
    if (state.conflictCounts.has(targetKey)) {
      throw new Error(`archived_conflicts overlaps live conflictCounts for ${targetKey}`);
    }
    const minConflictCount = Number.isSafeInteger(state.initialConflictOffset)
      ? state.initialConflictOffset + 1
      : Number.MIN_SAFE_INTEGER;
    if (!Number.isSafeInteger(row.count) || row.count < minConflictCount) {
      throw new Error(`archived_conflicts invalid count at seq ${row.seq}`);
    }
    cDigest = advanceChain(cDigest, {
      seq: row.seq,
      targetKey,
      count: row.count,
      retiredAtTick: row.retired_at_tick,
    });
    if (cDigest !== row.chain_digest) {
      throw new Error(`archived_conflicts chain digest mismatch at seq ${row.seq}`);
    }
    cCount += 1;
  }
  if (cCount !== archiveCursor.retiredConflicts.count || cDigest !== archiveCursor.retiredConflicts.chainDigest) {
    throw new Error("archived_conflicts cursor mismatch");
  }

  const { counts, logicalArchiveBytes } = getArchiveStats(db);
  return { ok: true, counts, logicalArchiveBytes };
}

function verifyLiveArchive(db) {
  if (db.isTransaction) {
    try {
      const { runtime, archiveCursor } = loadLiveStore(db);
      return verifyWorldArchiveInTx(db, runtime, archiveCursor);
    } catch (err) {
      verifiedLiveDb.delete(db);
      throw err;
    }
  }
  try {
    db.exec("BEGIN");
  } catch (err) {
    verifiedLiveDb.delete(db);
    throw err;
  }
  try {
    const { runtime, archiveCursor } = loadLiveStore(db);
    const res = verifyWorldArchiveInTx(db, runtime, archiveCursor);
    const verifiedCursorKey = cursorCacheKey(archiveCursor);
    const verifiedStamp = dbMutationStamp(db);
    db.exec("COMMIT");
    publishVerifiedArchiveForDb(db, verifiedCursorKey, verifiedStamp);
    return res;
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    verifiedLiveDb.delete(db);
    throw err;
  }
}

function replayEntryPolicies(entry) {
  const policies = {};
  for (const [id, intent] of Object.entries(entry.intents)) {
    if (intent && intent.op === "__busy__") {
      if (intent.attempted) policies[id] = () => intent.attempted;
      continue;
    }
    policies[id] = () => intent;
  }
  return policies;
}

function stateComparableSnapshot(state) {
  const mapSorted = (m) => [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return {
    config: state.config,
    tick: state.tick,
    width: state.width,
    height: state.height,
    map: state.map,
    visibility: state.visibility,
    tactileSense: state.tactileSense,
    contact: state.contact,
    halfLife: state.halfLife,
    sliceCost: state.sliceCost,
    moveCost: state.moveCost,
    berryNutrition: { e: state.berryNutrition.e, s: state.berryNutrition.s },
    initialConflictOffset: state.initialConflictOffset,
    manufacturing: state.manufacturing,
    hungerProjection: state.hungerProjection === true,
    bodies: [...state.bodies.entries()],
    bushes: [...state.bushes.entries()],
    items: [...state.items.entries()],
    recipes: state.manufacturing?.enabled ? mapSorted(state.recipes) : [],
    craftOutcomes: state.manufacturing?.enabled ? state.craftOutcomes : [],
    refs: mapSorted(state.refs).map(([bodyId, tbl]) => [
      bodyId,
      {
        seq: tbl.seq,
        toLocal: [...tbl.toLocal.entries()],
        toWorld: [...tbl.toWorld.entries()],
      },
    ]),
    nextWorldItemSeq: state.nextWorldItemSeq,
    conflictCounts: mapSorted(state.conflictCounts),
    ledger: {
      initialBushBerries: state.ledger.initialBushBerries,
      initialItemsByType: mapSorted(state.ledger.initialItemsByType).map(([k, s]) => [k, [...s].sort()]),
      initialTotalE: state.ledger.initialTotalE,
      totalIntakeE: state.ledger.totalIntakeE,
      totalSpentE: state.ledger.totalSpentE,
      totalClippedOrLostE: state.ledger.totalClippedOrLostE,
      ...(state.manufacturing?.enabled
        ? {
            initialNonBerryUnits: mapSorted(state.ledger.initialNonBerryUnits),
            exogenousAddedUnits: mapSorted(state.ledger.exogenousAddedUnits),
            exogenousRemovedUnits: mapSorted(state.ledger.exogenousRemovedUnits),
          }
        : {}),
    },
    stats: state.stats,
  };
}

function replayFullFromDb(db, liveState) {
  const journalEntries = [];
  for (const row of db.prepare("SELECT tick, entry FROM world_journal ORDER BY tick ASC").iterate()) {
    journalEntries.push(world.parseStrictJson(row.entry, logos.MAX_RUNTIME_BYTES));
  }
  const replayed = world.replay(liveState.config, journalEntries);

  // Compare live-equivalent fields (excluding partitioned items/refs/conflictCounts/events/journal)
  const replayedSnap = stateComparableSnapshot(replayed);
  const liveSnap = stateComparableSnapshot(liveState);
  for (const k of [
    "config", "tick", "width", "height", "map", "visibility", "tactileSense",
    "contact", "halfLife", "sliceCost", "moveCost", "berryNutrition",
    "initialConflictOffset", "manufacturing", "hungerProjection", "bodies", "bushes", "recipes",
    "craftOutcomes", "nextWorldItemSeq", "ledger", "stats",
  ]) {
    if (world.canonicalJson(replayedSnap[k]) !== world.canonicalJson(liveSnap[k])) {
      throw new Error(`Full replay mismatch on field ${k}`);
    }
  }
  if (world.fingerprint(replayed) !== world.fingerprint(liveState)) {
    throw new Error("Full replay fingerprint mismatch");
  }

  // Exact world_events parity
  const evIter = db.prepare("SELECT seq, tick, entry FROM world_events ORDER BY seq ASC").iterate();
  let evIdx = 0;
  for (const row of evIter) {
    if (evIdx >= replayed.events.length) {
      throw new Error("world_events has more rows than replayed.events");
    }
    const parsed = world.parseStrictJson(row.entry, logos.MAX_RUNTIME_BYTES);
    if (world.canonicalJson(parsed) !== world.canonicalJson(replayed.events[evIdx])) {
      throw new Error(`world_events mismatch at seq ${row.seq}`);
    }
    evIdx += 1;
  }
  if (evIdx !== replayed.events.length) {
    throw new Error(`world_events missing rows: ${evIdx} !== ${replayed.events.length}`);
  }

  // Reconstructed items = live items (exact insertion order & values) U archived_items
  const archivedItems = new Map();
  for (const row of db.prepare("SELECT item_id, entry FROM archived_items ORDER BY seq ASC").iterate()) {
    archivedItems.set(decodeSqliteTextKey(row.item_id), world.parseStrictJson(row.entry, logos.MAX_RUNTIME_BYTES));
  }
  const replayedLiveItems = [];
  let archivedMatched = 0;
  for (const [id, it] of replayed.items.entries()) {
    if (liveState.items.has(id)) {
      replayedLiveItems.push([id, it]);
    } else {
      const arch = archivedItems.get(id);
      if (!arch || world.canonicalJson(arch) !== world.canonicalJson(it)) {
        throw new Error(`Archived item mismatch for ${id}`);
      }
      archivedMatched += 1;
    }
  }
  if (archivedMatched !== archivedItems.size) {
    throw new Error(`Archived items count mismatch: ${archivedMatched} !== ${archivedItems.size}`);
  }
  if (world.canonicalJson(replayedLiveItems) !== world.canonicalJson([...liveState.items.entries()])) {
    throw new Error("Live items order or value mismatch after full replay");
  }

  // Reconstructed refs = live refs U archived_refs
  const archivedRefsByBody = new Map();
  for (const row of db.prepare("SELECT body_id, local_ref, world_id FROM archived_refs ORDER BY seq ASC").iterate()) {
    const bodyId = decodeSqliteTextKey(row.body_id);
    const worldId = decodeSqliteTextKey(row.world_id);
    if (!archivedRefsByBody.has(bodyId)) archivedRefsByBody.set(bodyId, []);
    archivedRefsByBody.get(bodyId).push({ body_id: bodyId, local_ref: row.local_ref, world_id: worldId });
  }
  for (const [bodyId, repTbl] of replayed.refs.entries()) {
    const liveTbl = liveState.refs.get(bodyId);
    if (!liveTbl || world.canonicalJson(repTbl.seq) !== world.canonicalJson(liveTbl.seq)) {
      throw new Error(`Ref seq mismatch for ${bodyId}`);
    }
    const mergedToLocal = new Map(liveTbl.toLocal);
    const mergedToWorld = new Map(liveTbl.toWorld);
    for (const r of archivedRefsByBody.get(bodyId) || []) {
      mergedToLocal.set(`item:${r.world_id}`, r.local_ref);
      mergedToWorld.set(r.local_ref, { kind: "item", worldId: r.world_id });
    }
    if (mergedToLocal.size !== repTbl.toLocal.size || mergedToWorld.size !== repTbl.toWorld.size) {
      throw new Error(`Ref table size mismatch for ${bodyId}`);
    }
    for (const [k, v] of repTbl.toLocal.entries()) {
      if (mergedToLocal.get(k) !== v) throw new Error(`Ref toLocal mismatch for ${bodyId}:${k}`);
    }
    for (const [k, v] of repTbl.toWorld.entries()) {
      if (world.canonicalJson(mergedToWorld.get(k)) !== world.canonicalJson(v)) {
        throw new Error(`Ref toWorld mismatch for ${bodyId}:${k}`);
      }
    }
    // Also verify live entry insertion order matches replayed relative order
    const repLiveLocal = [...repTbl.toLocal.entries()].filter(([k]) => liveTbl.toLocal.has(k));
    const repLiveWorld = [...repTbl.toWorld.entries()].filter(([k]) => liveTbl.toWorld.has(k));
    if (world.canonicalJson(repLiveLocal) !== world.canonicalJson([...liveTbl.toLocal.entries()]) ||
        world.canonicalJson(repLiveWorld) !== world.canonicalJson([...liveTbl.toWorld.entries()])) {
      throw new Error(`Live ref insertion order mismatch for ${bodyId}`);
    }
  }

  // Reconstructed conflictCounts = live conflictCounts U archived_conflicts
  const mergedConflicts = new Map(liveState.conflictCounts);
  for (const row of db.prepare("SELECT target_key, count FROM archived_conflicts ORDER BY seq ASC").iterate()) {
    mergedConflicts.set(decodeSqliteTextKey(row.target_key), row.count);
  }
  const mapSorted = (m) => [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (world.canonicalJson(mapSorted(mergedConflicts)) !== world.canonicalJson(mapSorted(replayed.conflictCounts))) {
    throw new Error("conflictCounts mismatch after full replay");
  }

  return { ok: true, mode: "full", tick: replayed.tick, fingerprint: world.fingerprint(replayed), state: replayed };
}

function replayStreamingFromDb(db, liveState) {
  const retiredSet = new Set();
  const w = world.createWorld(liveState.config);
  w.partition = createEmptyPartition((id) => retiredSet.has(id));
  const bodyIds = [...w.refs.keys()].sort();

  const evIter = db.prepare("SELECT seq, tick, entry, chain_digest FROM world_events ORDER BY seq ASC").iterate();
  const itemIter = db.prepare("SELECT seq, item_id, retired_at_tick, kind, entry, chain_digest FROM archived_items ORDER BY seq ASC").iterate();
  const refIter = db.prepare("SELECT seq, body_id, local_ref, world_id, retired_at_tick, chain_digest FROM archived_refs ORDER BY seq ASC").iterate();
  const confIter = db.prepare("SELECT seq, target_key, count, retired_at_tick, chain_digest FROM archived_conflicts ORDER BY seq ASC").iterate();

  let nextItem = itemIter.next();
  let nextRef = refIter.next();
  let nextConf = confIter.next();
  let evSeq = 0;

  for (const jRow of db.prepare("SELECT tick, entry FROM world_journal ORDER BY tick ASC").iterate()) {
    const entry = world.parseStrictJson(jRow.entry, logos.MAX_RUNTIME_BYTES);
    if (w.tick !== entry.tick) throw new Error(`Streaming replay tick mismatch: ${w.tick} !== ${entry.tick}`);
    if (!w.manufacturing.enabled && Object.hasOwn(entry, "compilerDecisions") && entry.compilerDecisions !== undefined) {
      throw new Error("Unexpected compilerDecisions in non-manufacturing streaming replay");
    }
    if (entry.compilerPending !== undefined && !Array.isArray(entry.compilerPending)) {
      throw new Error("Invalid recorded pending list in streaming replay");
    }
    world.stepTick(w, replayEntryPolicies(entry), {
      replayMode: true,
      replayDecisions: entry.compilerDecisions || null,
      replayPending: entry.compilerPending,
      compilerReplies: entry.compilerReplies,
      interventions: entry.interventions || null,
    });
    if (entry.compilerPending !== undefined &&
        world.canonicalJson(w.journal.at(-1).compilerPending ?? []) !== world.canonicalJson(entry.compilerPending)) {
      throw new Error("Unmatched recorded pending proposal in streaming replay");
    }

    for (const ev of w.events) {
      const eRes = evIter.next();
      if (eRes.done) throw new Error(`world_events ended early at tick ${w.tick}`);
      const eRow = eRes.value;
      evSeq += 1;
      if (eRow.seq !== evSeq || eRow.tick !== ev.tick) {
        throw new Error(`world_events seq/tick mismatch at ${evSeq}`);
      }
      const parsed = world.parseStrictJson(eRow.entry, logos.MAX_RUNTIME_BYTES);
      if (world.canonicalJson(parsed) !== world.canonicalJson(ev)) {
        throw new Error(`world_events payload mismatch at seq ${evSeq}`);
      }
    }

    let retiredAny = false;
    while (!nextItem.done && nextItem.value.retired_at_tick === w.tick) {
      const iRow = nextItem.value;
      const itemId = decodeSqliteTextKey(iRow.item_id);
      const it = w.items.get(itemId);
      if (!it || it.loc.kind !== iRow.kind) {
        throw new Error(`Streaming replay cannot retire ${itemId} at tick ${w.tick}`);
      }
      const parsedItem = world.parseStrictJson(iRow.entry, logos.MAX_RUNTIME_BYTES);
      if (world.canonicalJson(it) !== world.canonicalJson(parsedItem)) {
        throw new Error(`Streaming replay retired item mismatch for ${itemId}`);
      }
      for (const bodyId of bodyIds) {
        const tbl = w.refs.get(bodyId);
        const refKey = `item:${it.id}`;
        const localRef = tbl.toLocal.get(refKey);
        if (localRef !== undefined) {
          if (nextRef.done) throw new Error(`archived_refs ended early for ${bodyId}:${it.id}`);
          const rRow = nextRef.value;
          const rBodyId = decodeSqliteTextKey(rRow.body_id);
          const rWorldId = decodeSqliteTextKey(rRow.world_id);
          if (rBodyId !== bodyId || rRow.local_ref !== localRef ||
              rWorldId !== it.id || rRow.retired_at_tick !== w.tick) {
            throw new Error(`archived_refs mismatch during streaming replay at ${rRow.seq}`);
          }
          tbl.toLocal.delete(refKey);
          tbl.toWorld.delete(localRef);
          nextRef = refIter.next();
        }
      }
      const cKey = `item:${it.id}`;
      if (w.conflictCounts.has(cKey)) {
        if (nextConf.done) throw new Error(`archived_conflicts ended early for ${cKey}`);
        const cRow = nextConf.value;
        const cTargetKey = decodeSqliteTextKey(cRow.target_key);
        if (cTargetKey !== cKey || cRow.count !== w.conflictCounts.get(cKey) ||
            cRow.retired_at_tick !== w.tick) {
          throw new Error(`archived_conflicts mismatch during streaming replay at ${cRow.seq}`);
        }
        w.conflictCounts.delete(cKey);
        nextConf = confIter.next();
      }
      w.items.delete(it.id);
      retiredSet.add(it.id);
      if (iRow.kind === "consumed") {
        w.partition.archivedConsumedBerries += 1;
      } else {
        w.partition.archivedCraftedCount += 1;
        w.partition.archivedCraftedUnits.set(
          it.type,
          (w.partition.archivedCraftedUnits.get(it.type) || 0) + it.qty
        );
      }
      retiredAny = true;
      nextItem = itemIter.next();
    }
    if (retiredAny) world.verifyInvariants(w);

    w.events.length = 0;
    w.journal.length = 0;
  }

  if (!evIter.next().done) throw new Error("Unconsumed trailing world_events rows");
  if (!nextItem.done) throw new Error("Unconsumed trailing archived_items rows");
  if (!nextRef.done) throw new Error("Unconsumed trailing archived_refs rows");
  if (!nextConf.done) throw new Error("Unconsumed trailing archived_conflicts rows");

  world.verifyInvariants(w);
  const replayedSnap = stateComparableSnapshot(w);
  const liveSnap = stateComparableSnapshot(liveState);
  if (world.canonicalJson(replayedSnap) !== world.canonicalJson(liveSnap)) {
    throw new Error("Streaming replay final state mismatch");
  }
  const mapSorted = (m) => [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (w.partition.archivedConsumedBerries !== liveState.partition.archivedConsumedBerries ||
      w.partition.archivedCraftedCount !== liveState.partition.archivedCraftedCount ||
      world.canonicalJson(mapSorted(w.partition.archivedCraftedUnits)) !==
      world.canonicalJson(mapSorted(liveState.partition.archivedCraftedUnits))) {
    throw new Error("Streaming replay partition metadata mismatch");
  }
  return { ok: true, mode: "streaming", tick: w.tick, fingerprint: world.fingerprint(w), state: w };
}

function replayLiveArchive(db, { mode = "full" } = {}) {
  verifyLiveArchive(db);
  const { runtime } = loadLiveStore(db);
  let res;
  if (mode === "full") res = replayFullFromDb(db, runtime.state);
  else if (mode === "streaming") res = replayStreamingFromDb(db, runtime.state);
  else throw new Error(`Unknown replay mode: ${mode}`);
  return { ok: res.ok, mode: res.mode, tick: res.tick, fingerprint: res.fingerprint };
}

module.exports = {
  CHAIN_INIT,
  SQLITE_KEY_ESC,
  encodeSqliteTextKey,
  decodeSqliteTextKey,
  ARCHIVE_TABLES_SQL,
  openLiveStore,
  createEmptyCursor,
  createEmptyPartition,
  initLiveStore,
  makeRetiredItemOracle,
  verifyFastBoundaries,
  loadLiveStore,
  partitionTickDelta,
  prepareArchiveInserts,
  applyDeltaInserts,
  getArchiveStats,
  stepLiveStore,
  stepLiveStoreBatch,
  inspectLiveStore,
  verifyWorldArchiveInTx,
  verifyLiveArchive,
  replayFullFromDb,
  replayStreamingFromDb,
  replayLiveArchive,
};
