# Integrated Durable Persistence (`genesis.creature.dispatcher.manual.v3`)

Branch: `research/genesis-integrated-persistence-2027-01-01`  
Base commit (`manual-ledger`): `83da2f2d575f65860ade324be10d2f9d1592ef08`  
Integrated partition source (`live-state-partition`): `d8c5858e8f925d4eea7683318be9a1cedb1e4df3`  
Environment: Windows, Node.js `v24.22.3`, built-in `node:sqlite` (`SQLite 3.54.1`), zero third-party packages.  
Frozen caps (unchanged): `MAX_RUNTIME_BYTES = 4,194,304` (4 MiB), `MAX_ENVELOPE_BYTES = 8,388,608` (8 MiB).

## Decision and Summary

**Viable opt-in candidate (`genesis.creature.dispatcher.manual.v3`).** Integrating `manual.v2` (`83da2f2d`) with live-state partitioning (`d8c5858e`) required resolving four real semantic conflicts rather than splicing files together. Once resolved, a single SQLite `BEGIN IMMEDIATE ... COMMIT` transaction atomically publishes `head` (containing `liveRuntimeCheckpoint`, `archiveCursor`, `control`, `holds`, `wakes`, `compilers`, `quarantine`, `sensedEdges`, `settledLog`, and `historyLedger`), `native_history`, and all five world archive tables (`world_journal`, `world_events`, `archived_items`, `archived_refs`, `archived_conflicts`).

On a real three-Creature `slots-v3` + `hungerProjection` + manufacturing workload with interleaved human/Soul control and compiler execution:
- Hot `liveRuntimeCheckpoint` stays **flat `O(1)` (`12.7–15.3 KiB`, slope `+0.01 B/tick`)**, crossing the unpartitioned 4 MiB runtime-checkpoint boundary (`7350 -> 7351`, `4,193,390 -> 4,194,627` B) cleanly and reaching **tick `8,500`** with `headBytes = 3,256,285` B (3.11 MiB) and **zero deleted history**.
- **Not infinite:** `holds` (`88.71 B/tick`) and `settledLog` (`292.75 B/tick`) still grow linearly inside `head` (`+381.17 B/tick` total), projecting an unchanged **8 MiB `head` ceiling at roughly tick `21,965`** before accounting for any `quarantine` entries, active VM payloads, or wide in-flight `native.user` observations.
- **Per-transaction cost trade-off:** `head` rewrite and linear full-table `native_history` verification (`1,480` turns) grow with run length (`restoreMs = 442 ms` and full public-API loop `medianTickMs = 2,659 ms` at tick `8,500`).

## Provenance and Scope

Internal repository reuse only; zero external code copied, zero third-party packages, zero live model/provider/network calls, zero credentials, zero research citations in model payloads.
- Base `genesis/creature-dispatcher.cjs`, `slots-v3`, and `hungerProjection` from `83da2f2d575f65860ade324be10d2f9d1592ef08`.
- Opt-in live-state partitioning (`genesis/creature-world.cjs`, `genesis/creature-logos.cjs`, `genesis/creature-live-store.cjs`, `genesis/tests/live-state-partition.test.cjs`, `genesis/tests/live-state-worker.cjs`) integrated from audited commit `d8c5858e8f925d4eea7683318be9a1cedb1e4df3`.
- Compared against `SWM_HANDOFF` (deferred semantic crafting contract), `PZ_PARALLEL` (atomic tick settlement), `SWARM_STEP` (resumable fuel-metered VM state), and `MLIR_FULL` (fail-closed validation) in [REFERENCES.md](../REFERENCES.md).
- Original project integration in [genesis/creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs), [genesis/tests/integrated-persistence.test.cjs](../genesis/tests/integrated-persistence.test.cjs), and [genesis/experiments/integrated-persistence-compare.cjs](../genesis/experiments/integrated-persistence-compare.cjs).

Explicit exclusions:
- Default `initStore` remains `genesis.creature.dispatcher.v1`; all four existing formats (`v1`, `manual.v1`, `v2`, `manual.v2`) are preserved unchanged and mutually fenced with **no silent migration** and **no history deletion**.
- No edits to `genesis/play/**`, `demiurge/**`, frozen experiments, or existing test files.
- No UI, new memory/actions, force-cancel, capacity raises, or micro-optimizations under 3%. No push or merge to `main`.

## Structural Conflicts Found and Resolved

1. **`slots-v3` `stepTick` `structuredClone(live)` vs `state.partition.hasRetiredItemId` function** ([creature-world.cjs](../genesis/creature-world.cjs)): `83da2f2d` calls `structuredClone(live)` whenever `cellCapacityStudy !== undefined`, which throws `DataCloneError` on the oracle function `hasRetiredItemId`. Fixed by destructuring `partition` out before `structuredClone(live)` and cloning `partition` manually (preserving `hasRetiredItemId` and cloning `archivedCraftedUnits`). Secondary gain: keeping `live.items` and `live.refs` `O(1)` eliminates `slots-v3`'s `O(T^2)` per-tick clone blowup (seen starkly in `fullReplay` vs `streamingReplay` below).
2. **`slots-v3` `allocateItemId` / `verifySlots` / `add_item` vs retired items** ([creature-world.cjs](../genesis/creature-world.cjs)): `83da2f2d` checks only `state.items.has(id)`. Extended `allocateItemId` with `{ isRetired, retiredCount }` via `allocateWorldItemId`, required the oracle when `archivedConsumedBerries + archivedCraftedCount > 0`, checked retired items in `add_item` and duplicate guards, and included `retiredCount` in `verifySlots`'s sequence-range check so retired IDs (`wberry-0001`, `wtool-0001`, etc.) are never reused.
3. **Partitioned `verifyInvariants` vs `slots-v3` corpses** ([creature-world.cjs](../genesis/creature-world.cjs)): `d8c5858e`'s `mfg && partition !== null` branch predated `slots-v3`. Updated it to validate `it.loc.kind === "corpse" && usesCorpses(state)` (dead owner and corpse `load`), allow tools on corpses, and count non-berry corpse items in `liveFreeUnits`. Corpse contents stay live until looted and later `consumed`/`crafted_into`.
4. **`hungerProjection` and duplicate-item guards in live-world serialization** ([creature-world.cjs](../genesis/creature-world.cjs), [creature-live-store.cjs](../genesis/creature-live-store.cjs)): preserved `hungerProjection` in `serializeWorldBase`, cross-checked it against `payload.config?.hungerProjection` in `loadLiveWorldState`, rejected duplicate item IDs (`items.size !== payload.items.length`), and added `hungerProjection` to `stateComparableSnapshot`/`replayFullFromDb`.
5. **Single-transaction atomic dispatcher design (`manual.v3`)** ([creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs)):
   - Selected only by `initStore(dbPath, config, { manualControl: true, historyStorage: "ledger", worldStorage: "partitioned" })` (format `genesis.creature.dispatcher.manual.v3`).
   - Single authoritative `head` row stores `liveRuntimeCheckpoint` (forbids `runtimeCheckpoint`, `nativeHistory`, and any `live_head` table). All writes to `head`, `native_history`, and all 5 world archive tables commit inside one SQLite `BEGIN IMMEDIATE ... COMMIT` transaction (`onBeforeCommit` fires after all 7 writes and before `COMMIT`).
   - Reuses `creature-live-store.cjs` via shared exports (`ARCHIVE_TABLES_SQL`, `createEmptyPartition`, `prepareArchiveInserts`, `applyDeltaInserts`, `getArchiveStats`, `verifyWorldArchiveInTx`, `replayFullFromDb`, `replayStreamingFromDb`).
   - `finishTick` runs `exceedsStringBudget` first, runs `partitionTickDelta` **once**, then runs the size-projection / aggregate-VM-fault loop so oversized human/Soul VMs are confined without double-draining `journal`/`events`.
   - `replayControl(db, { mode = "full" })` verifies all five archive tables and replays from `world_journal` (`"full"` or `"streaming"`) on `manual.v3` while leaving `manual.v1`/`manual.v2` return shapes unchanged. New read/audit helpers: `verifyWorldArchive`, `replayWorldArchive`, `inspectWorldArchive`.
   - Factored shared in-transaction helpers (`applyRequestControl`, `applyReleaseControl`, `applySubmitHumanRun`, `applyReserve`, `applyDeliverNativeWakeReply`, `applyMarkCompilerSent`, `applyDeliverCompilerReply`, `applyTick`) reused by both single-step public APIs and the explicitly offline benchmark helper `stepOfflineBatch`.

### Five-Format Isolation Matrix

| Options (`initStore`) | Format | `head` Checkpoint | `native_history` | World Archive (5 tables) | Control |
| --- | --- | --- | --- | --- | --- |
| default | `genesis.creature.dispatcher.v1` | `runtimeCheckpoint` | absent | absent | disabled |
| `manualControl: true` | `genesis.creature.dispatcher.manual.v1` | `runtimeCheckpoint` | absent | absent | enabled |
| `historyStorage: "ledger"` | `genesis.creature.dispatcher.v2` | `runtimeCheckpoint` | present | absent | disabled |
| `manualControl: true, historyStorage: "ledger"` | `genesis.creature.dispatcher.manual.v2` | `runtimeCheckpoint` | present | absent | enabled |
| `manualControl: true, historyStorage: "ledger", worldStorage: "partitioned"` | `genesis.creature.dispatcher.manual.v3` | `liveRuntimeCheckpoint` | present | present | enabled |

## Empirical Evidence (`integrated-persistence-compare.cjs`)

Workload: 3 Creatures (`A`, `B`, `C`) on `7x7`, `visibility=2`, `manufacturing: true`, `hungerProjection: true`, `cellCapacityStudy: { version: "slots-v3", piles: [{ x: 3, z: 1 }] }`, `S=80`, `E=40`, 4 bushes (`regenEvery: 3`, `berries: 1`), `C` holds `stick` + `fiber` and crafts one `harvest_hook` through the real compiler pipeline (`duration: 3`); `A`/`B` periodically contest the shared center bush; bounded `maxTicksPerWake = 24`, `fuel = 512` `smartLoop`; human takes over `A` every 4th wake cycle via `requestControl`/`submitHumanRun`/`releaseControl`.

### Part A: 100% Real Tick-by-Tick Single-Tick `DELETE`/`FULL` Commits (Zero Batching, 300 Ticks)

All metrics use close+reopen 3-tick median windows (single sample at tick 1) via ONLY public single-step dispatcher APIs. `medianTickMs` measures the **full public-API loop** (`inspectStore` + `inspectControl` checks + any wake/compiler dispatch + `d.tick(db)`), NOT raw kernel step time.

| Tick | Format | `head` (B) | Runtime (B) | `holds` (B) | `settledLog` (B) | `native_history` (B) | Mock Stored (B) | Archive Data / Digests (B) | DB (B) | Rollback (B) | `medianTickMs` | `medianRestoreMs` |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | `manual.v2` | 26,276 | 12,855 | 1,884 | 345 | 0 | 5,703 | 0 / 0 | 90,112 | 16,928 | 96.49 | 3.24 |
| 1 | `manual.v3` | 26,421 | 13,050 | 1,884 | 345 | 0 | 5,703 | 440 / 192 | 131,072 | 25,136 | 78.16 | 2.49 |
| 100 | `manual.v2` | 130,606 | 68,233 | 10,199 | 28,435 | 42,327 | 39,209 | 0 / 0 | 446,464 | 16,928 | 100.20 | 14.99 |
| 100 | `manual.v3` | 65,268 | 14,901 | 10,199 | 28,435 | 42,327 | 39,209 | 48,661 / 40,192 | 458,752 | 29,240 | 53.70 | 8.44 |
| 200 | `manual.v2` | 235,964 | 123,914 | 19,405 | 56,778 | 86,533 | 74,071 | 0 / 0 | 806,912 | 16,928 | 178.20 | 26.80 |
| 200 | `manual.v3` | 102,169 | 14,379 | 19,405 | 56,778 | 86,533 | 74,071 | 98,878 / 82,048 | 790,528 | 45,656 | 80.73 | 13.22 |
| 300 | `manual.v2` | 339,647 | 180,515 | 27,685 | 85,431 | 128,221 | 105,110 | 0 / 0 | 1,150,976 | 16,928 | 287.20 | 39.00 |
| 300 | `manual.v3` | 136,729 | 14,217 | 27,685 | 85,431 | 128,221 | 105,110 | 149,583 / 124,480 | 1,114,112 | 25,136 | 112.50 | 18.29 |

At tick 300 (`humanRuns: 5`, `turns: 52`, `journal: 300`, `events: 1,111`, `retiredItems: 267`, `retiredRefs: 267`): `EXACT` parity across normalized `nativeHistory`, canonical reconstructed `mock_service` SHA-256 digests, `settledLog` (including sources), full world checkpoint, and streaming replay fingerprint. Relative deltas at tick 300: runtime `-92.1%`, `head` `-59.7%`, `dbBytes` `-3.2%`, `medianTickMs` `-60.8%` (2.55x faster), `medianRestoreMs` `-53.1%` (2.13x faster).

### Part B: Long Horizon Past the Old 4 MiB World-Snapshot Wall (Ticks 1,000–8,500)

**Explicit batching disclosure:** Between endpoint windows, `manual.v3` advances via `stepOfflineBatch` (one `BEGIN IMMEDIATE` transaction per gap, still generating and inserting every tick's `world_journal`, `world_events`, retired items/refs/conflicts, `native_history` turns, and `mock_service` acceptances through the same transition helpers). At each endpoint (`1000`, `4000`, `7350`, `8000`, `8500`), **3 real single-tick `DELETE`/`FULL` close+reopen commits** (1 at exact crossing tick `7351`) execute via ONLY public single-step dispatcher APIs — totaling **exactly `8,484` batched ticks (`997 + 2,997 + 3,347 + 646 + 497`) + `16` public single-tick `DELETE`/`FULL` commits (`3 + 3 + 3 + 1 + 3 + 3`) = `8,500` ticks**. This is **NOT** a measurement of 8,500 individual fsync commits.

Unpartitioned `manual.v2` was run on SQLite to tick `1,000` (`headBytes=1,079,469`, `runtimeBytes=572,558`, `dbBytes=2,588,672`, **`EXACT` parity** with `manual.v3` at tick 1,000). The exact adjacent 4 MiB runtime crossing was located via unmodified `logos.stepRuntime` + `logos.saveRuntimeCheckpoint` + `logos.loadRuntimeCheckpoint` under the identical deterministic schedule (avoiding ~15 min of `O(T^2)` `manual.v2` full-snapshot SQLite rewrites):
- Tick **`7,350`**: `runtimeBytes = 4,193,390` (accepted; substituting it into `manual.v3`'s tick-7,350 `head` yields `m2EstimatedHeadBytes = 7,900,258`, fitting 8 MiB — so **4 MiB `MAX_RUNTIME_BYTES` binds first**).
- Tick **`7,351`**: `runtimeBytes = 4,194,627` (rejected: `JSON exceeds 4194304 bytes`).

| Tick | Window | `head` (B) | Live Runtime (B) | `holds` (B) | `settledLog` (B) | Turns | `native_history` (B) | Mock Stored (B) | Archive Data / Digests (B) | DB (B) | Rollback (B) | `medianTickMs` | `medianRestoreMs` |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | `batch_997+3x1` | 397,475 | 12,652 | 89,745 | 285,930 | 175 | 430,414 | 343,734 | 501,189 / 416,896 | 3,440,640 | 66,176 | 319.61 | 55.12 |
| 4,000 | `batch_2997+3x1` | 1,542,945 | 15,343 | 355,937 | 1,162,015 | 697 | 1,716,348 | 1,357,088 | 2,026,022 / 1,670,400 | 13,422,592 | 25,136 | 1,253.23 | 206.93 |
| 7,350 | `batch_3347+3x1` | 2,823,797 | 14,539 | 653,317 | 2,144,296 | 1,279 | 3,151,012 | 2,488,933 | 3,735,149 / 3,071,488 | 24,596,480 | 26,128 | 3,005.63 | 488.18 |
| 7,351 | `1x1tick` | 2,825,131 | 15,351 | 653,317 | 2,144,656 | 1,279 | 3,151,012 | 2,488,933 | 3,735,570 / 3,071,744 | 24,596,480 | 26,128 | 2,800.00 | 525.19 |
| 8,000 | `batch_646+3x1` | 3,071,921 | 14,489 | 710,785 | 2,335,001 | 1,392 | 3,429,558 | 2,708,205 | 4,066,822 / 3,343,296 | 26,738,688 | 62,992 | 2,932.73 | 598.13 |
| 8,500 | `batch_497+3x1` | 3,256,285 | 12,703 | 755,033 | 2,481,541 | 1,480 | 3,646,445 | 2,875,153 | 4,322,391 / 3,552,768 | 28,413,952 | 67,088 | 2,659.22 | 442.26 |

Terminal tick-`8,500` audit (`fingerprint: "c6932f16"`, `humanRuns: 138`, `nativeTurns: 1,480`, `mockRows: 1,482`, `journal: 8,500`, `events: 31,592`, `retiredItems: 7,710`, `retiredRefs: 7,710`, `retiredConflicts: 0`; `logicalArchiveBytes`: `979,915` journal + `2,120,894` events + `1,078,420` retiredItems + `143,162` retiredRefs + `3,552,768` digests = **`7,875,159` B**):
- `recoverMs`: **774 ms** (`quarantined: []`)
- `verifyWorldMs`: **1,110 ms**
- `fullReplayMs`: **134,463 ms** (`world.replay` accumulates all 7,710 retired items/refs across `slots-v3`'s per-tick `structuredClone`)
- `streamReplayMs`: **3,403 ms** (**39.5x faster** because live items/refs stay `O(1)`; exact fingerprint match)
- `listHistoryMs`: **439 ms**
- `listMocksMs`: **5,816 ms**
- Total audit wall time: **146,005 ms**.

Linear growth rates measured over ticks `1,000 -> 8,500` (`dt = 7,500`) and remaining **8 MiB `head` ceiling** analysis:

| Stream / Component | Bytes/tick (`1000..8500`) | Location | Notes |
| --- | ---: | --- | --- |
| `liveRuntimeCheckpoint` | **0.01** | `head` | Flat `O(1)` (~12.7–15.3 KiB); grows only with active VM frames/locals or in-flight items |
| `holds` | **88.71** | `head` | Linear; grows with every human/Soul/compiler reservation (immutable `requestDigest` anchors) |
| `settledLog` | **292.75** | `head` | Linear; grows with every settled action/job |
| `quarantine` | 0.00 (no unknowns) | `head` | Linear in unresolved `unknown`/`superseded` incidents when present |
| `head` total | **381.17** | `head` (8 MiB cap) | Fixed overhead `19,711` B at tick 8,500; **`5,132,323` B remaining -> projected cap ~tick `21,965`** |
| `native_history` | 428.80 | SQLite table | Outside `head`; linearly verified on every `readStateInTx` |
| `mock_service` stored | 337.52 | SQLite table | Outside `head`; prefix-referenced native requests |
| `worldArchive` data | 509.49 | 5 SQLite tables | Outside `head`; journal/events/retired items & refs |
| `worldArchive` digests | 418.12 | 5 SQLite tables | **45.1%** of archive bytes (64-byte hex SHA-256 per row) |
| SQLite DB file | 3,329.77 | Disk file | Includes B-tree/index pages and SQLite page rounding (`28.4 MiB` at tick 8,500) |

Active VM state (`procs`/`returns`) and in-flight `native.user` payloads (until closed into `native_history`) also sit inside `head` / `liveRuntimeCheckpoint` and still count toward the unchanged 4 MiB / 8 MiB caps.

### Part C: Wide-View Stress (`183x183`, `visibility=90`, 5 Rounds, Human `A` Every 3rd Round)

| Format | Tick / Turns | `humanRuns` | `head` (B) | Runtime (B) | `native_history` (B) | Mock Stored (B) | Archive Total (B) | DB (B) | `recoverMs` |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `manual.v2` | 10 / 14 | 1 | 86,152 | 73,901 | 13,452,403 | 13,449,264 | 0 | 30,048,256 | 2,819 |
| `manual.v3` | 10 / 14 | 1 | 85,089 | 73,156 | 13,452,403 | 13,449,264 | 2,960 | 30,081,024 | 2,852 |

Exact parity across `nativeHistory`, canonical reconstructed `mock_service` SHA-256 digests, `settledLog`, and full world checkpoint (`streaming` replay matched `full`).

## Crash Recovery, Counterexamples, and Tamper Boundaries

Covered in [genesis/tests/integrated-persistence.test.cjs](../genesis/tests/integrated-persistence.test.cjs) (**6/6 pass**):
- **Real Windows `SIGKILL` (`TerminateProcess`) atomic rollback across all 7 tables**: killing at `onBeforeCommit` during a `tick` that simultaneously retires a consumed berry (`world_journal`, `world_events`, `archived_items`, `archived_refs`), closes a Soul turn (`native_history`), settles a human action (`settledLog`), and updates `head` rolls back all 7 tables cleanly; resuming after `recover()` matches an unkilled reference run byte-for-byte. Also verified on `deliverNativeWakeReply` (`compile_error`) and `submitHumanRun`, plus two-connection and two-process commit serialization.
- **Old-version & cross-format counterexamples**: `logos.loadRuntimeCheckpoint(head.liveRuntimeCheckpoint)` throws; `world.saveCheckpoint(partitionedState)` and `logos.saveRuntimeCheckpoint(partitionedRuntime)` throw; downgrading `head.format` to `manual.v2` or injecting `runtimeCheckpoint`, `nativeHistory`, or a `live_head` table fails closed across all read and write entry points; injecting any world archive table into `manual.v2` fails closed.
- **Naive live-journal replay counterexample**: calling `world.replay(scene, inspectStore(db).runtime.state.journal)` on a multi-tick `manual.v3` store returns `tick === 0` (empty drained live journal), whereas `d.replayControl(db, { mode: "full" | "streaming" })` reconstructs the exact terminal world.
- **Unchanged 8 MiB `head` cap counterexample**: padding `settledLog` to just under 8 MiB causes the next `tick` to fail closed (`Dispatcher storage capacity exhausted` / `JSON exceeds 8388608 bytes`) and roll back cleanly.
- **Two-tier archive verification boundary (hardened post-`2ec1153`)**: dropping any of the 5 archive tables or tampering tail digests/bounds fails closed immediately in `inspectStore`/`tick`/`recover` (`verifyFastBoundaries`), while corrupting a **middle row** (`world_journal`, `archived_items`, etc.) passes read-only `inspectStore` (fast tail/bounds check) and fails closed in `recover`, `tick`, `stepOfflineBatch`, `verifyWorldArchive`, and `replayControl` (`full` and `streaming`). Forging a human `native_history` turn or `mock_service` row fails closed on every entry point.

## Post-Audit Boundary Fixes (post-`2ec1153`)

Two boundaries found by independent Codex review of `2ec1153435410c4cb7361758fff275d074f7adc9` are closed minimally without changing the four legacy formats (`v1`, `manual.v1`, `v2`, `manual.v2`), capacity caps (`4 MiB` / `8 MiB`), or the original `8,500`-tick evidence tables above (note: `holds` + `settledLog` separation remains a separate future study and is not mixed into this revision):

1. **Lossless canonical SQLite text-key encoding (`\x1bjson:` prefix)** ([creature-live-store.cjs](../genesis/creature-live-store.cjs), [creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs)): SQLite `TEXT` columns in `node:sqlite` replace unpaired UTF-16 surrogates (`\uD800..\uDFFF`, `!s.isWellFormed()`) with `U+FFFD`, corrupting legal JS IDs such as `"b-init" + String.fromCharCode(55296) + "x"` and collapsing distinct surrogate variants in `UNIQUE` indexes. `encodeSqliteTextKey` / `decodeSqliteTextKey` wrap ONLY non-well-formed strings or strings already starting with `"\x1bjson:"` via canonical JSON (`\x1bjson:"..."`) — **zero extra bytes on normal strings** and fail-closed rejection of non-canonical wrapped normal strings or raw malformed strings. Applied on `manual.v3` (and standalone `creature-live-store.cjs`) across `archived_items.item_id`, `archived_refs.{body_id,world_id}`, `archived_conflicts.target_key`, `native_history.{actor_id,idempotency_key,tool_call_id}`, and `mock_service.idempotency_key`. Legacy `v1`/`manual.v1`/`v2`/`manual.v2` remain untouched (Test 7b explicitly reproduces `manual.v2`'s unchanged `native_history unknown actor` error on a lone-surrogate `actorId`).
2. **Fail-closed full archive verification before advancing** ([creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs), [creature-live-store.cjs](../genesis/creature-live-store.cjs)): previously, `UPDATE archived_items SET item_id='other' WHERE seq=1` (letting `add_item` re-add retired `"b-init"`) and `UPDATE world_journal SET entry='{}' WHERE tick=1` could slip past `recover` + `tick` because `verifyFastBoundaries` checks only `COUNT(*)`, `MIN`, `MAX`, and tail digests. Now `recover(db)` unconditionally runs `verifyWorldArchiveInTx`, and mutating entry points (`changeHead`, `stepOfflineBatch`, `stepLiveStore`, `stepLiveStoreBatch`) run `verifyWorldArchiveInTx` **once per opened handle**, cached via `WeakMap` keyed by `(archiveCursor, PRAGMA data_version, total_changes(), PRAGMA schema_version)`. Clean single-handle ticking avoids per-tick full rescans; reopen, same-handle raw SQL edits, and cross-connection edits all fail closed before advancing. Read-only helpers (`inspectStore`, `inspectControl`, `inspectCreatureView`, `inspectWorldArchive`) remain fast tail/bounds boundary checks only. One-time reopen verification cost is `~1.1 s` at tick `8,500` (from `verifyWorldMs = 1,110 ms` above). Unkeyed SHA-256 still cannot stop a hostile writer with full SQLite write access from rewriting and re-signing the entire database.
3. **Locked pre-`COMMIT` verification-stamp capture & conservative callback invalidation (post-`f519fa8`)** ([creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs), [creature-live-store.cjs](../genesis/creature-live-store.cjs)): Codex's re-audit of `f519fa8` found a real lock-free race where `markArchiveVerifiedForDb` sampled `PRAGMA data_version` and `total_changes()` *after* `COMMIT` released the SQLite lock, letting a concurrent writer triggered between `COMMIT` and stamp sampling (reproduced via `db.setAuthorizer` on unlocked `data_version`) slip its mutated `data_version` into the verified cache. `markArchiveVerifiedForDb` is replaced across all five sites (`changeHead`, `recordMockAcceptance`, `stepOfflineBatch`, `verifyWorldArchive`, and standalone `creature-live-store.cjs` `stepLiveStore`/`stepLiveStoreBatch`/`verifyLiveArchive`) by:
   - `dbMutationStamp(db)` requiring `db.isTransaction === true` and capturing `(PRAGMA data_version, total_changes(), PRAGMA schema_version)` **while holding the SQLite transaction lock before `COMMIT`**, paired with pure in-memory `publishVerifiedArchiveForDb(db, cursorKey, stamp)` executed only after `COMMIT` succeeds (zero post-`COMMIT` SQL queries).
   - **Conservative invalidation and trusted-callback boundary**: `onBeforeCommit` hooks (`changeHead`, `stepLiveStore`), `stepOfflineBatch`, `stepLiveStoreBatch`, `stepLiveStore` callbacks whose SQLite stamp changes during `logos.stepRuntime`, and any rollback or `BEGIN IMMEDIATE` lock conflict (`SQLITE_BUSY`) clear the handle's cache (`WeakMap.delete(db)`), guaranteeing the very next mutating call re-verifies the full archive and fails closed before advancing. External callbacks executing inside an active write transaction remain trusted not to corrupt archive tables for the already-in-progress step itself. `verifyLiveArchive(db)` handles an already-open transaction without starting a nested `BEGIN` and without publishing a cached stamp.

## Verification and Reproduction

From the repository root (Windows, Node `v24.22.3`, SQLite `3.54.1`):

```powershell
node --test genesis/tests/integrated-persistence.test.cjs
node --test genesis/tests/live-state-partition.test.cjs
node --test genesis/tests/manual-ledger.test.cjs genesis/tests/manual-control.test.cjs genesis/tests/durable-history.test.cjs genesis/tests/cell-capacity.test.cjs genesis/tests/hunger-projection.test.cjs genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs
node --test genesis/play/session.test.cjs genesis/tests/hunger-rc.test.cjs genesis/tests/intake.test.cjs genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/multicreature-continuous/check-replay.cjs
node genesis/experiments/integrated-persistence-compare.cjs
node genesis/experiments/manual-ledger-compare.cjs
node genesis/experiments/durable-history-compare.cjs
node genesis/experiments/storage-growth.cjs
```

Observed results (original `2ec1153` full run; all exit code `0`, zero failures/skips):
- `integrated-persistence.test.cjs`: **6/6 pass** (6.98 s)
- `live-state-partition.test.cjs`: **9/9 pass** (6.88 s)
- Core suites (`manual-ledger`, `manual-control`, `durable-history`, `cell-capacity`, `hunger-projection`, `native-run`, `persistent-runtime`, `creature-manufacture`, `unified-runtime`): **144/144 pass**
- Play/hunger/frozen suites (`session.test.cjs`, `hunger-rc`, `intake`, `test_repair`, `test_integration_audit`, `test_boundary`): **55/55 pass**
- `check-replay.cjs`: **pass** (`settled: 18`, `successful: 15`, `eligible: 2`, `recovered: 1`, `eaters: 2`, `survivors: 2`)
- `integrated-persistence-compare.cjs`: **pass** (`INTEGRATED_PERSISTENCE_COMPARE_PASSED`, 9m35s including `fullReplayMs=134,463 ms`)
- `manual-ledger-compare.cjs`: **pass** (`MANUAL_LEDGER_COMPARE_PASSED`)
- `durable-history-compare.cjs`: **pass** (`ALL_COMPARISONS_AND_PARITY_CHECKS_PASSED`)
- `storage-growth.cjs`: **pass** (unchanged baseline counts reproduced)

Targeted regression results after post-`f519fa8` locked pre-`COMMIT` stamp hardening (exit code `0`, zero failures/skips; full 9m35s `8,500`-tick compare not re-run):
- `integrated-persistence.test.cjs`: **9/9 pass** (8.08 s; includes Tests 7–9 covering lone-surrogate/escape-prefix round-tripping across all raw SQLite text keys, local `archived_items`/`world_journal` corruption, Codex's exact `setAuthorizer` post-`COMMIT` race counterexample, zero unlocked `data_version` queries across all five cache sites, external-callback mutation invalidation, rollback/`SQLITE_BUSY` invalidation, and steady-state cache hit)
- `live-state-partition.test.cjs`: **9/9 pass** (6.96 s)
- Core 9 suites: **144/144 pass** (48.35 s)

## Limits of Evidence

- **Not infinite:** `holds` and `settledLog` (plus `quarantine`, active VM state, and in-flight `native.user` payloads) remain inside the single 8 MiB `head` envelope, projecting an 8 MiB hit near tick `21,965` on this workload. Partitioning dispatcher metadata is a separate future decision.
- **Linear per-transaction CPU cost:** every `readStateInTx` parses/verifies the entire `head` envelope (`3.26 MiB` at tick `8,500`) and all `native_history` rows (`1,480` turns -> `442 ms` restore, `2,659 ms` full public-API tick loop). `verifyWorldArchive` (`1,110 ms` at tick `8,500`) and `replayControl` are explicit full-audit operations, not run on every tick.
- **Single active owner & trusted host:** SQLite `BEGIN IMMEDIATE` serializes individual DB transactions, not multi-step external dispatch across concurrent owners. Run `recover()` only after the prior owner exits. All SHA-256 digests are unkeyed internal consistency checks, **not** cryptographic protection against a hostile writer with full SQLite write access rewriting and re-signing the entire database or rolling back the whole DB file.
- **Platform, durability & batching limits:** Windows `child.kill("SIGKILL")` (`TerminateProcess`) in `DELETE`/`FULL` mode only; no POSIX `SIGKILL`, power-loss fsync testing, WAL-mode benchmarking, cold-cache I/O, physical SSD/NVMe write-amplification counters, or multi-GB B-tree scaling. Part B uses `stepOfflineBatch` for gaps between real 1-tick endpoint windows.
- **IEEE-754 energy tolerance:** an earlier 10,000-tick exploratory `eatLoop` (with high wasted-action counts) hit `World energy conservation violated: delta=1.0186340659856796e-9` around tick `8,000+`; replacing `eatLoop` with `smartLoop` is a verification choice on the frozen benchmark scene to reach tick `8,500` without modifying the Kernel's `1e-9` check, **not** a general fix for cumulative floating-point drift at very high action counts.
- **Offline synthetic scope:** deterministic mocks only; no real Qwen/LLM inference, network transport, credentials, remote authentication, UI, or real token-cost measurement.
