# Dispatcher Scale Attribution and Cold-Metadata Partition (`genesis.creature.dispatcher.manual.v4`)

Branch: `research/genesis-dispatcher-scale-2027-01-01`  
Base commit: `3e24dd3314f0b41ab954b03d6d3c1ec182674953` (`manual.v3` with locked pre-`COMMIT` verification stamps)  
Environment: Windows, Node.js `v24.22.3`, built-in `node:sqlite` (`SQLite 3.54.1`), zero third-party packages.  
Frozen caps (unchanged): `MAX_RUNTIME_BYTES = 4,194,304` (4 MiB), `MAX_ENVELOPE_BYTES = 8,388,608` (8 MiB).

## Decision and Summary

**Viable opt-in candidate (`genesis.creature.dispatcher.manual.v4`).** Empirical attribution on `3e24dd3` showed that SQLite `DELETE`/`FULL` commit I/O is negligible (`3.33 ms` at tick `4,000`, `4.95 ms` at tick `8,500`), while **two structural bottlenecks** dominated runtime cost and remaining `head` growth:

1. **Cold `settledLog` and cold retired `holds` inside `head` (~99.3% of `head` at tick `8,500`):** `settledLog` (`2,481,541 B`, 23,882 rows) + `holds` (`755,033 B`, 1,620 holds of which only 4 are active and 1,616 are cold) drove `head` to `3,256,285 B` (`3.11 MiB`) and cost `240.47 ms` per `readStateInTx` (`parse 89.22 + canonicalJson/SHA-256 98.41 + clone 48.79 + SQL 4.04 ms`) plus repeated `checkedEnvelope` / `finishTick` re-encoding (`~857 ms` quiet `tick()`, `~2,568–4,158 ms` full public loop).
2. **Uncached per-transaction full `native_history` verification and `O(N)` `COUNT(*)` boundary checks:** `loadAndVerifyLedger` cost `124.66 ms` per transaction at tick `8,500` (and `~386–413 ms` on wide-view `radius=90` with `13.45 MB` `native_history`), executed repeatedly inside a single loop (`inspectStore` + `3x inspectControl` + `tick`, where `inspectControl` previously called `inspectStore` and cloned all `nativeHistory` only to discard it). `verifyFastBoundaries` `COUNT(*)` added `12.74 ms` per call at tick `8,500`.

Opt-in `manual.v4` (`{ manualControl: true, historyStorage: "ledger", worldStorage: "partitioned", metadataStorage: "partitioned" }`) keeps **all five existing formats (`v1`, `manual.v1`, `v2`, `manual.v2`, `manual.v3`) unchanged**, deletes **zero history**, raises **zero caps**, and modifies **only** [genesis/creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs):
- Moves retired holds to `archived_holds` and settled action records to `settled_log` (hash-chained against `head.holdsLedger` / `head.settledLogLedger`), keeping `head.holds` strictly equal to live slot holds + quarantined holds.
- Caches verified cold dispatcher tables (`archived_holds`, `settled_log`, `native_history` immutable copied `crypto.Hash` tail prefixes) and world-archive verification per open handle in `verifiedV4Db` (`WeakMap`) keyed by locked pre-`COMMIT` `(PRAGMA data_version, total_changes(), PRAGMA schema_version)` plus all four cursor digests.
- At tick **`8,500`** (paired offline batched gap, exact `c6932f16` streaming & metadata parity):
  - `headBytes`: `3,256,285` B -> **`21,732` B** (**`-99.33%`**, `149.8x` smaller); `head.holds`: `1,620` (`755,033` B) -> **`4` (`1,803` B)**.
  - Continuous clean single-writer quiet `tick()`: `856.61 ms` -> **`12.62 ms`** (**`67.9x` faster**); quiet full loop (`inspectStore + 3x inspectControl + tick`): `2,568.26 ms` -> **`45.05 ms`** (**`57.0x` faster**); quiet live-control loop (`3x inspectControl + tick`): `2,130.53 ms` -> **`23.17 ms`** (**`92.0x` faster**); wake `tick()`: `869.94 ms` -> **`12.54 ms`** (**`69.4x` faster**); wake full loop: `4,157.86 ms` -> **`110.65 ms`** (**`37.6x` faster**); isolated wake dispatch+deliver+tick: `2,463.72 ms` -> **`47.81 ms`** (**`51.5x` faster**); human cycle+tick: `3,194.81 ms` -> **`32.76 ms`** (**`97.5x` faster**).
  - First reopen (cold handle): `recoverMs`: `1,432.28 ms` -> **`1,272.20 ms`** (`-11.2%`); `firstTickOnlyMs`: `1,574.49 ms` -> **`1,341.71 ms`** (`-14.8%`); `inspectStoreMs`: `466.45 ms` -> `613.55 ms` (`+31.5%`, one-time full cold verification); `inspectControlMs`: `426.91 ms` -> `596.96 ms` (`+39.8%`, one-time full cold verification).
  - **Full DB size (including all preserved cold history + SHA-256 digests + indexes):** `25,157,632` B -> `27,856,896` B (`+10.7%`, `+2.70 MB` mainly from `settledLogDigestBytes = 1,528,448` B + `archivedHoldsDigestBytes = 103,424` B + SQLite row/index overhead).
- **Not infinite:** unresolved `quarantine` entries + their matching `head.holds`, active VM frames/locals/returns, and wide in-flight `native.user` payloads remain inside `head` / `liveRuntimeCheckpoint` and still fail closed at the unchanged `4 MiB` / `8 MiB` limits (verified directly by Test 5a).

## Provenance and Scope

Original project storage-layer design on exact base commit `3e24dd3314f0b41ab954b03d6d3c1ec182674953` in:
- [genesis/creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs) (opt-in `manual.v4`, cold tables, `verifiedV4Db`, `listSettledLog`, `listHolds`, `inspectStore(..., { includeHistory })`, direct `inspectControl` read path)
- [genesis/experiments/dispatcher-scale-attribution.cjs](../genesis/experiments/dispatcher-scale-attribution.cjs) (paired attribution harness reusing the frozen three-Creature schedule from `integrated-persistence-compare.cjs`)
- [genesis/tests/dispatcher-scale.test.cjs](../genesis/tests/dispatcher-scale.test.cjs) (adversarial, parity, SIGKILL, tamper, counterexample, and locked-stamp cache tests)

Compared against `SWM_HANDOFF` (deferred semantic crafting contract), `PZ_PARALLEL` (atomic tick settlement), `SWARM_STEP` (bounded resumable VM state), and `MLIR_FULL` (fail-closed validation) in [REFERENCES.md](../REFERENCES.md). Internal repository reuse only; zero external code copied, zero third-party packages, zero live LLM/provider/network calls, zero credentials, zero research citations in model payloads.

Explicit exclusions:
- Zero edits to `genesis/creature-world.cjs`, `genesis/creature-logos.cjs`, `genesis/creature-native.cjs`, `genesis/creature-live-store.cjs`, `genesis/play/**`, `demiurge/**`, frozen experiments, or existing test files.
- Default `initStore` remains `genesis.creature.dispatcher.v1`. No silent migration, no history deletion, no capacity raises, no micro-optimizations under 3%, no UI/Dream/model/cache changes, no push or merge to `main`.

## Design Summary (`manual.v4`)

| Options (`initStore`) | Format | `head` Checkpoint | `head` Metadata | Cold SQLite Tables | Control |
| --- | --- | --- | --- | --- | --- |
| default | `genesis.creature.dispatcher.v1` | `runtimeCheckpoint` | `holds`, `settledLog` | none | disabled |
| `manualControl: true` | `genesis.creature.dispatcher.manual.v1` | `runtimeCheckpoint` | `holds`, `settledLog` | none | enabled |
| `historyStorage: "ledger"` | `genesis.creature.dispatcher.v2` | `runtimeCheckpoint` | `holds`, `settledLog`, `historyLedger` | `native_history` | disabled |
| `manualControl: true, historyStorage: "ledger"` | `genesis.creature.dispatcher.manual.v2` | `runtimeCheckpoint` | `holds`, `settledLog`, `historyLedger` | `native_history` | enabled |
| `manualControl: true, historyStorage: "ledger", worldStorage: "partitioned"` | `genesis.creature.dispatcher.manual.v3` | `liveRuntimeCheckpoint` | `holds`, `settledLog`, `historyLedger` | `native_history` + 5 world tables | enabled |
| `manualControl: true, historyStorage: "ledger", worldStorage: "partitioned", metadataStorage: "partitioned"` | `genesis.creature.dispatcher.manual.v4` | `liveRuntimeCheckpoint` | active+quarantine `holds`, `historyLedger`, `holdsLedger`, `settledLogLedger` | `native_history` + `archived_holds` + `settled_log` + 5 world tables | enabled |

Key invariants enforced in a single SQLite `BEGIN IMMEDIATE ... COMMIT` transaction across all 9 mutable tables (`head`, `native_history`, `archived_holds`, `settled_log`, and 5 world archive tables):
- **Active-only `head.holds`:** `verifyHeadInvariants` enforces exact set equality between `Object.keys(head.holds)` and `{quarantine keys} U {non-null wakes} U {non-null compilers}`. Quarantined holds (`crash_uncertain`, `external_unknown`, `superseded`, `starvation`) stay in `head.holds` and are never archived.
- **Atomic hold retirement & completeness:** `retireHoldIfCold` moves superseded holds into `archived_holds` at the three slot-overwrite sites (`applySubmitHumanRun`, `applyReserve`, `submitCompiler`) after `compileSource` / `archiveQuarantine`. `verifyV4ColdTablesInTx` verifies `seq`, canonical JSON, `validateSingleHold`, non-overlap with `head.holds` / `head.quarantine`, strict epoch supersession, SHA-256 chain digest, and per-actor completeness (`live + archived === wakeEpochs[actor]` and `compilerEpochs[actor]`).
- **`settled_log`:** appended atomically during `tick`, verified for `seq`, canonical JSON, non-decreasing `tick` in `[startTick, state.tick]`, `wake_epoch` bounds, `source` in `("human", "mock_model")`, `lastTick`, and SHA-256 chain digest.
- **Lossless UTF-16 key encoding:** reuses `liveStore.encodeSqliteTextKey` / `decodeSqliteTextKey` on `archived_holds.{idempotency_key,actor_id}` and `settled_log.actor_id` (zero overhead on normal strings; preserves unpaired surrogates and literal `\x1bjson:` prefixes).
- **Locked pre-`COMMIT` stamp cache (`verifiedV4Db`):** separate from `manual.v3`'s `verifiedPartitionedDb`. Samples `(PRAGMA data_version, total_changes(), PRAGMA schema_version)` strictly while `db.isTransaction === true` (after `SELECT` acquires SHARED lock in `withReadTx` or `BEGIN IMMEDIATE` acquires RESERVED lock in `changeHead` / `recordMockAcceptance`), checks all four cursor digests (`archiveCursor`, `historyLedger`, `holdsLedger`, `settledLogLedger`), never mutates cached `crypto.Hash` objects (always `.copy()`), and conservatively clears on `onBeforeCommit`, `stepOfflineBatch`, rollback, `BEGIN` error, or `SQLITE_BUSY`. Explicit `recover(db)`, `verifyWorldArchive(db)`, and `replayWorldArchive(db)` pass `forceVerifyCold: true` (and `recover` passes `forceVerifyAll: true`) so they unconditionally re-verify all cold tables + world archive even on an already-primed handle.
- **Fast active-slot check on cache hit:** `verifyV4ActiveSlotsFastInTx` uses indexed SQLite lookups (`native_history(actor_id, tool_call_id)` and `native_history(idempotency_key)`) and cached actor tail prefix hashes to enforce every active-slot digest and duplicate-ID invariant without rescanning history.
- **Read APIs:** `inspectControl` reads `readStateInTx` directly instead of calling `inspectStore` and cloning all history; `inspectStore(db, { includeHistory = true })` supports opting out of loading `nativeHistory`; new `listSettledLog(db, { actorId })` and `listHolds(db)` expose full parity across all six formats.

## Empirical Evidence (`dispatcher-scale-attribution.cjs --with-8500`)

Frozen workload from `integrated-persistence-compare.cjs`: 3 Creatures (`A`, `B`, `C`), `7x7`, `visibility=2`, `manufacturing: true`, `hungerProjection: true`, `cellCapacityStudy: { version: "slots-v3", piles: [{ x: 3, z: 1 }] }`, `S=80`, `E=40`, 4 bushes (`regenEvery: 3`, `berries: 1`), `C` crafts one `harvest_hook` via real compiler pipeline (`duration: 3`), `A`/`B` periodically contest center bush, human takes over `A` every 4th wake cycle.

Note on measurement isolation: `rollbackBytes` is measured in a separate cloned-DB `d.tick(..., { onBeforeCommit })` call so the `onBeforeCommit` hook's conservative cache invalidation does not pollute continuous clean single-writer timings.

### Part 1 & Part 4: Paired Horizon Attribution (`100..4,000` + Targeted `8,500`)

**Explicit batching disclosure:** Gaps between endpoints advance via `stepOfflineBatch` (one `BEGIN IMMEDIATE` transaction per gap, still generating and persisting every tick's `world_journal`, `world_events`, retired items/refs/conflicts, `native_history`, `archived_holds`, `settled_log`, and `mock_service` rows). Timings measure real single-tick `DELETE`/`FULL` public API calls on cloned DBs at each endpoint — **NOT** 8,500 individual fsync commits. (`manual.v2`, tick `7,350`, and `O(T^2)` `fullReplay` were intentionally not re-run.)

#### Sizes and Micro-Attribution (ms)

| Tick | Format | `head` (B) | `head.holds` (cnt / B) | `settledLog` in `head` (B) | `archived_holds` (B) | `settled_log` table / digests (B) | `native_history` (B) | Full DB (B) | `head` read (parse / canon+hash / clone ms) | `ledger` verify (ms) | `holds` / `settled_log` verify (ms) | `worldArchive` verify (ms) | `head UPDATE+COMMIT` (ms) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | `manual.v3` | 65,268 | 22 / 10,199 | 28,435 | 0 | 0 / 0 | 42,327 | 401,408 | 4.15 (1.45 / 1.65 / 0.81) | 1.96 | 0 / 0 | 10.87 | 0.20 |
| 100 | `manual.v4` | 28,734 | 4 / 1,887 | 0 | 7,430 | 28,153 / 17,984 | 42,327 | 450,560 | 1.09 (0.41 / 0.33 / 0.23) | 1.60 | 0.50 / 2.81 | 8.58 | 0.15 |
| 500 | `manual.v3` | 214,409 | 99 / 45,769 | 142,661 | 0 | 0 / 0 | 214,328 | 1,646,592 | 13.74 (5.10 / 5.24 / 3.06) | 7.01 | 0 / 0 | 42.36 | 0.50 |
| 500 | `manual.v4` | 28,092 | 4 / 1,899 | 0 | 39,147 | 141,256 / 89,856 | 214,328 | 1,785,856 | 1.07 (0.41 / 0.32 / 0.22) | 7.10 | 2.04 / 14.40 | 38.94 | 0.15 |
| 1,000 | `manual.v3` | 397,475 | 194 / 89,745 | 285,930 | 0 | 0 / 0 | 430,414 | 3,256,320 | 29.23 (10.25 / 11.47 / 6.72) | 13.94 | 0 / 0 | 79.86 | 0.75 |
| 1,000 | `manual.v4` | 23,915 | 4 / 1,899 | 0 | 78,373 | 283,121 / 179,712 | 430,414 | 3,391,488 | 0.97 (0.36 / 0.29 / 0.20) | 14.28 | 3.94 / 26.02 | 81.15 | 0.16 |
| 2,000 | `manual.v3` | 780,693 | 383 / 177,669 | 576,923 | 0 | 0 / 0 | 853,910 | 6,365,184 | 57.56 (21.56 / 22.16 / 12.82) | 30.21 | 0 / 0 | 160.77 | 1.35 |
| 2,000 | `manual.v4` | 28,228 | 4 / 1,911 | 0 | 156,753 | 571,302 / 359,680 | 853,910 | 6,631,424 | 1.26 (0.62 / 0.31 / 0.22) | 31.56 | 7.52 / 54.17 | 159.03 | 0.14 |
| 4,000 | `manual.v3` | 1,542,945 | 765 / 355,937 | 1,162,015 | 0 | 0 / 0 | 1,716,348 | 12,660,736 | 109.91 (38.91 / 46.34 / 22.46) | 58.41 | 0 / 0 | 321.52 | 3.33 |
| 4,000 | `manual.v4` | 27,013 | 4 / 1,803 | 0 | 315,647 | 1,150,776 / 719,232 | 1,716,348 | 13,176,832 | 1.03 (0.41 / 0.29 / 0.21) | 67.12 | 16.45 / 107.83 | 317.35 | 0.15 |
| 8,500 | `manual.v3` | 3,256,285 | 1,620 / 755,033 | 2,481,541 | 0 | 0 / 0 | 3,646,445 | 25,157,632 | 240.47 (89.22 / 98.41 / 48.79) | 124.66 | 0 / 0 | 679.82 | 4.95 |
| 8,500 | `manual.v4` | 21,732 | 4 / 1,803 | 0 | 671,138 | 2,457,658 / 1,528,448 | 3,646,445 | 27,856,896 | 1.17 (0.48 / 0.28 / 0.22) | 122.09 | 31.67 / 237.55 | 670.42 | 0.15 |

Parity checks: tick `1,000` **EXACT** across `listNativeHistory`, reconstructed `listMockAcceptances` SHA-256 digests, normalized `listHolds`, `listSettledLog`, and `replayControl` (`full` & `streaming`); tick `8,500` **EXACT** (`fingerprint: "c6932f16"`, `streaming` replay, `settlements`, `listNativeHistory.length = 1,480`, and normalized `listHolds`). `liveRtBytes` remained identical between `manual.v3` and `manual.v4` at every horizon (`12.65–15.34 KiB`). Note: `fastBoundMs` grew from `0.94 ms` (`100`) to `12.74 ms` (`8,500`) on `manual.v3` and was skipped on cached `manual.v4` calls; `worldArchiveTotalBytes` was `7,875,159` B (`digests: 3,552,768` B) and `mockServiceStoredBytes` was `2,875,153` B at tick `8,500`.

#### First Reopen (Cold Handle) vs Continuous Clean Single-Writer (ms)

| Tick | Format | Reopen `recover` | Reopen `inspectStore` | Reopen `inspectControl` | Reopen `1st tick` | Warm `inspectControl` | Warm `inspectStore` (noHist / full) | Quiet `tick()` | Quiet Full Loop | Quiet Live Loop | Wake `tick()` | Wake Full Loop | Wake Live Loop | Iso Wake+Tick | Human Cycle+Tick | Rollback (B) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | `manual.v3` | 32.41 | 14.06 | 11.97 | 35.66 | 9.32 | 9.41 / 10.01 | 22.88 | 59.46 | 49.60 | 22.48 | 136.97 | n/a | 60.91 | 76.70 | 45,656 |
| 100 | `manual.v4` | 27.92 | 13.95 | 13.25 | 32.15 | 5.37 | 3.57 / 4.01 | 12.46 | 26.84 | 22.54 | 12.10 | 69.79 | n/a | 29.38 | 41.70 | 49,760 |
| 500 | `manual.v3` | 93.69 | 30.11 | 28.91 | 103.77 | 25.15 | 25.03 / 28.07 | 59.71 | 163.98 | 140.33 | 61.63 | 281.20 | 247.45 | 169.26 | 213.89 | 29,240 |
| 500 | `manual.v4` | 86.63 | 44.06 | 41.09 | 91.01 | 3.47 | 3.75 / 4.23 | 12.75 | 27.61 | 22.86 | 12.74 | 52.82 | 46.15 | 34.94 | 42.06 | 33,344 |
| 1,000 | `manual.v3` | 180.91 | 57.46 | 55.21 | 194.14 | 50.41 | 47.50 / 54.24 | 108.47 | 311.47 | 264.88 | 110.11 | 508.06 | 463.91 | 303.81 | 383.49 | 45,656 |
| 1,000 | `manual.v4` | 161.47 | 79.46 | 76.90 | 165.87 | 3.08 | 2.98 / 4.35 | 12.85 | 27.95 | 23.17 | 12.76 | 56.41 | 48.02 | 30.26 | 32.16 | 49,760 |
| 2,000 | `manual.v3` | 345.10 | 107.97 | 101.62 | 375.41 | 99.11 | 98.42 / 104.27 | 209.23 | 615.72 | 511.49 | 208.69 | 993.08 | 889.44 | 590.87 | 759.66 | 70,280 |
| 2,000 | `manual.v4` | 310.28 | 144.75 | 143.81 | 314.14 | 3.47 | 3.78 / 7.64 | 14.71 | 31.90 | 22.84 | 13.02 | 56.03 | 50.61 | 38.34 | 39.31 | 74,384 |
| 4,000 | `manual.v3` | 694.36 | 220.54 | 197.40 | 730.23 | 194.81 | 195.40 / 206.56 | 406.41 | 1,203.58 | 1,012.97 | 427.10 | 1,956.69 | 1,757.87 | 1,135.08 | 1,490.21 | 74,384 |
| 4,000 | `manual.v4` | 613.28 | 292.25 | 281.85 | 615.63 | 3.67 | 3.45 / 12.07 | 13.06 | 36.26 | 23.74 | 12.82 | 64.81 | 54.73 | 41.85 | 42.98 | 78,488 |
| 8,500 | `manual.v3` | 1,432.28 | 466.45 | 426.91 | 1,574.49 | 418.72 | 421.15 / 456.48 | 856.61 | 2,568.26 | 2,130.53 | 869.94 | 4,157.86 | 3,718.82 | 2,463.72 | 3,194.81 | 46,608 |
| 8,500 | `manual.v4` | 1,272.20 | 613.55 | 596.96 | 1,341.71 | 3.19 | 2.93 / 21.79 | 12.62 | 45.05 | 23.17 | 12.54 | 110.65 | 61.56 | 47.81 | 32.76 | 49,760 |

`n/a` at tick `100`: no wake landed in the trimmed 9-tick live-loop window. `Quiet Full Loop` = `inspectStore + 3x inspectControl + tick`; `Quiet Live Loop` = `3x inspectControl + tick`. Notice why `warmInspectStoreFull` grows mildly (`4.01 -> 21.79 ms`): returning `nativeHistory` materializes all 1,480 turns via `JSON.parse` (while `warmInspectStoreNoHist` stays flat at `2.93–3.78 ms` and `warmInspectControl` stays flat at `3.08–5.37 ms`).

### Part 2: 100% Real Tick-by-Tick Single-Tick `DELETE`/`FULL` Commits (Zero Batching, 300 Ticks)

All 300 ticks ran through public single-step dispatcher APIs on one continuous clean writer handle (3-tick trailing median; single sample at tick `1`).

| Tick | Format | `head` (B) | Full DB (B) | `contFullLoopMedMs` | `contTickOnlyMedMs` |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1 | `manual.v3` | 26,421 | 131,072 | 67.41 | 11.32 |
| 1 | `manual.v4` | 26,284 | 143,360 | 68.90 | 11.54 |
| 100 | `manual.v3` | 65,268 | 458,752 | 53.60 | 21.28 |
| 100 | `manual.v4` | 28,734 | 471,040 | 26.09 | 12.30 |
| 200 | `manual.v3` | 102,169 | 790,528 | 80.29 | 30.71 |
| 200 | `manual.v4` | 28,098 | 794,624 | 26.17 | 12.43 |
| 300 | `manual.v3` | 136,729 | 1,114,112 | 107.38 | 40.01 |
| 300 | `manual.v4` | 25,617 | 1,105,920 | 24.38 | 11.24 |

Parity at tick `300` (`humanRuns: 5`): **EXACT** across `listNativeHistory`, reconstructed `listMockAcceptances` SHA-256 digests, normalized `listHolds`, `listSettledLog`, and `replayControl` (`full` & `streaming`).

### Part 3: Orthogonal Wide-View Stress (`183x183`, `visibility=90`, 5 Rounds = 10 Ticks / 14 Turns + 1 Timed Tick -> Tick `11`)

Isolates `native_history` (`13,452,403` B) verification from `head` bloat (`~78–85 KiB`):

| Format | `head` (B) | `liveRt` (B) | `native_history` (B) | Mock Stored (B) | Cold Tables (B) | Full DB (B) | Reopen `recover` (ms) | Reopen `inspectControl` (ms) | Warm `inspectControl` (ms) | Warm `inspectStore` (noHist ms) | Warm `tick()` (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `manual.v3` | 85,074 | 73,141 | 13,452,403 | 13,449,264 | 0 | 30,081,024 | 393.48 | 383.26 | 412.61 | 385.84 | 489.35 |
| `manual.v4` | 78,412 | 73,141 | 13,452,403 | 13,449,264 | 6,268 | 30,089,216 | 445.14 | 395.03 | **4.66** | **4.31** | **40.70** |

Parity: **EXACT**. Continuous clean single-writer speedups on wide-view: `warmInspectControl` **`88.5x`**, `warmInspectStoreNoHist` **`89.5x`**, `warmTickOnly` **`12.0x`**.

## Crash Recovery, Counterexamples, and Tamper Boundaries

Covered in [genesis/tests/dispatcher-scale.test.cjs](../genesis/tests/dispatcher-scale.test.cjs) (**6/6 pass**):
1. **Six-format matrix & fencing:** option validation, exact 10-table `manual.v4` schema, legacy non-migration across all 5 older formats, rejecting injected `archived_holds` / `holdsLedger` on legacy formats, and rejecting downgrade of `manual.v4` -> `manual.v3`.
2. **Exact parity vs `manual.v3`:** interleaved human/Soul/compiler + `stepOfflineBatch` parity on `listNativeHistory`, reconstructed `listMockAcceptances` SHA-256 digests, `listHolds`, `listSettledLog`, `replayControl` (`full` & `streaming`), and `head.holds` staying at `4` live slots while `archived_holds` grows.
3. **Identity, late/duplicate/`unknown`/`superseded`, compiler hold archiving & UTF-16 surrogates:** quarantined holds stay in `head.holds`; late/duplicate replies and `duplicate_call_id` against archived holds/turns fail closed; `compile_error` wakes archive cleanly on the next wake while still validating in `listMockAcceptances`; two compiler proposals by the same actor archive the first `compiler_proposal` hold into `archived_holds` (`kind === "compiler_proposal"`, `epoch === 1`); unpaired UTF-16 surrogates and `\x1bjson:` prefixes round-trip losslessly across `archived_holds` and `settled_log` while non-canonical wrapped normal strings fail closed.
4. **True Windows `SIGKILL` (`TerminateProcess`) atomic rollback across all 9 tables:** hard kill at `onBeforeCommit` during `tick`, `dispatchNativeWake` (`reserve` retiring a prior hold), `submitHumanRun` (retiring a prior hold), and `deliverNativeWakeReply` (`compile_error`) rolls back cleanly and resumes identically to an unkilled reference run after `recover()`.
5. **Counterexamples & middle-row corruption across all cold tables:**
   - **Unchanged 8 MiB `head` cap counterexample:** padding `head.quarantine` + matching `head.holds` just under 8 MiB causes the next `tick()` to fail closed (`Dispatcher storage capacity exhausted` / `JSON exceeds 8388608 bytes`) — proving `manual.v4` is **not** infinite.
   - **Naive `head.settledLog` / `head.holds` counterexample:** `head.settledLog === undefined` and `head.holds` contains only active holds while `listSettledLog`, `listHolds`, and `replayControl` expose full history.
   - **Middle-row tampering:** editing/deleting rows in `archived_holds`, `settled_log`, `native_history`, or overlapping `head.holds` with `archived_holds` fails closed across **all 11 read & write entry points** on reopen, same-handle raw SQL, and cross-connection raw SQL. Middle-row `world_journal` corruption fails closed on `recover`, `tick`, `verifyWorldArchive`, `replayControl`, and `stepOfflineBatch`.
6. **Locked pre-`COMMIT` stamp race, cache hit, & invalidation:** `db.setAuthorizer` confirms **zero** unlocked `PRAGMA data_version` queries across `verifyWorldArchive`, `inspectControl`, `inspectStore`, `dispatchNativeWake`, `deliverNativeWakeReply`, `tick`, `requestControl`, `submitHumanRun`, `releaseControl`, `recover`, and `stepOfflineBatch`, with concurrent cross-connection writes blocked while the lock is held. Steady-state clean single-writer calls perform **zero** reads of `archived_holds.hold_json`, `settled_log.entry_json`, `native_history.turn_digest`, or `world_journal.entry`. Explicit `recover(db)` on an already-primed handle unconditionally rescans all four. `onBeforeCommit`, `afterReserve`, `stepOfflineBatch` callbacks, rollback, `BEGIN` error, and `SQLITE_BUSY` all invalidate `verifiedV4Db`.

## Verification and Reproduction

From the repository root (Windows, Node `v24.22.3`, SQLite `3.54.1`):

```powershell
node --test genesis/tests/dispatcher-scale.test.cjs
node --test genesis/tests/integrated-persistence.test.cjs genesis/tests/live-state-partition.test.cjs
node --test genesis/tests/manual-ledger.test.cjs genesis/tests/manual-control.test.cjs genesis/tests/durable-history.test.cjs genesis/tests/cell-capacity.test.cjs genesis/tests/hunger-projection.test.cjs genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs
node --test genesis/play/session.test.cjs genesis/tests/hunger-rc.test.cjs genesis/tests/intake.test.cjs genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/multicreature-continuous/check-replay.cjs
node genesis/experiments/dispatcher-scale-attribution.cjs --with-8500
```

Observed results on the final code (all exit code `0`, zero failures/skips):
- `dispatcher-scale.test.cjs`: **6/6 pass** (`9.15 s`)
- `integrated-persistence.test.cjs` + `live-state-partition.test.cjs`: **18/18 pass** (`8.64 s`)
- Core 9 suites: **144/144 pass** (`47.60 s`)
- Play/hunger/frozen suites: **55/55 pass** (`0.53 s`)
- `check-replay.cjs`: **pass** (`settled: 18`, `successful: 15`, `eligible: 2`, `recovered: 1`, `eaters: 2`, `survivors: 2`)
- `dispatcher-scale-attribution.cjs --with-8500` (solo run): **pass** (`DISPATCHER_SCALE_ATTRIBUTION_PASSED`, `7m22s`)

## Limits of Evidence

- **Not infinite:** unresolved `quarantine` entries (plus their matching `head.holds`), active VM state (`procs` / `returns`), and wide in-flight `native.user` payloads still live inside the single `4 MiB` / `8 MiB` `head` envelope.
- **Full DB still grows linearly (with cold-table overhead):** keeping all immutable history on disk adds `+4.1%` at tick `4,000` (`12.66 -> 13.18 MB`) and `+10.7%` at tick `8,500` (`25.16 -> 27.86 MB`) from SHA-256 chain digests (`settled_log` digests `1.53 MB`, `archived_holds` digests `0.10 MB`) and SQLite row/index pages.
- **First-reopen verification scales linearly with history:** cold-handle `recover` takes `1,272 ms` at tick `8,500` (`verifyWorldArchive 670 ms` + `settled_log 238 ms` + `native_history 122 ms` + `archived_holds 32 ms` + SQLite/overhead). Read-only first-open `inspectStore` / `inspectControl` incur a one-time full cold-table verify (`~597–614 ms` at tick `8,500`) to prime the handle cache.
- **`listMockAcceptances` and `inspectStore({ includeHistory: true })` materialization:** `inspectStore` with history enabled grows linearly with `native_history` (`21.8 ms` at `1,480` turns); `listMockAcceptances` reconstructs every full prefix-referenced request (`O(T^2)` in turn count) and is an explicit audit helper, not a per-tick API. `onBeforeCommit` hooks and `stepOfflineBatch` conservatively invalidate `verifiedV4Db`.
- **Single active owner & trusted host:** SQLite `BEGIN IMMEDIATE` serializes individual DB transactions, not concurrent external dispatch across owners. Run `recover()` only after the prior owner exits. Unkeyed SHA-256 digests protect against accidental local corruption under a trusted host, **not** against a hostile writer with full SQLite write access coherently rewriting/re-signing or rolling back the entire DB file.
- **Platform, batching, & offline scope:** Windows `child.kill("SIGKILL")` (`TerminateProcess`) in `DELETE`/`FULL` mode only; no POSIX `SIGKILL`, power-loss fsync testing, WAL-mode benchmarking, cold-cache disk I/O, or physical SSD write-amplification counters. Part 1 & Part 4 use `stepOfflineBatch` for gaps between real single-tick endpoint windows; only Part 2 (`300` ticks) is zero-batching tick-by-tick. Deterministic mocks only — zero real LLM inference, network transport, credentials, UI, or token-cost measurements.

## Post-QA P0 Boundary Fixes (post-`4b4fc2f`)

Following independent QA counterexamples against `4b4fc2f5c8d20730a3b57f17f383d222c68b2a39`, [genesis/creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs) received minimal `manual.v4`-scoped hardening (zero changes to the five legacy formats, default `initStore`, Kernel, behavior language, `creature-live-store.cjs`, `creature-native.cjs`, Dream, UI, or `4 MiB`/`8 MiB` caps):

- **CE2a/b/c (same-connection TEMP & auxiliary SQLite objects):**
  - Added `assertNoTempOrAuxiliaryObjects(db)`, failing closed on any non-internal row in `sqlite_temp_master` (`TEMP VIEW`, `TEMP TABLE`, `TEMP TRIGGER`, etc.) and any `trigger` or `view` in `main.sqlite_master`.
  - Extended `dbMutationStamp(db)` (and `stampsEqual` / cache checks) with `tempSchemaVersion` from `PRAGMA temp.schema_version`, so even transient create-then-drop TEMP objects between calls invalidate `verifiedV4Db`.
  - Qualified `manual.v4` SQL statements with `main.` (including `SELECT envelope FROM main.head WHERE id = 1` in `readStateInTx` / `inspectWorldArchive`, `main.sqlite_master` / `PRAGMA main.table_info(...)`, `main.native_history`, `main.archived_holds`, `main.settled_log`, `main.mock_service`, and `UPDATE main.head`).
  - Enforced `assertNoTempOrAuxiliaryObjects(db)` in `verifySchemaForFormat` (for `manual.v4`), `changeHead`, `recordMockAcceptance`, `withReadTx` (before cache publishing), `verifyWorldArchive`, and `stepOfflineBatch` (before `COMMIT`).
- **CE3 (side-effecting getters / unmanaged in-transaction mutations):**
  - In `changeHead` for `manual.v4`, captured `preUpdaterStamp` before `updater(...)`, enforced `assertNoTempOrAuxiliaryObjects(db)` + `stampsEqual(preUpdaterStamp, postUpdaterStamp)` immediately after `updater(...)`, counted exact `expectedChanges` across `worldDeltas`, `pendingTurns`, `pendingArchivedHolds`, `pendingSettledLog`, and `UPDATE main.head`, and enforced exact `totalChanges` delta plus unchanged `schemaVersion`, `tempSchemaVersion`, and `dataVersion` before `onBeforeCommit` / `COMMIT` (reusing `postWriteStamp` on the hook-free hot path with zero extra queries).
  - Passed `isV4` into `recordMockAcceptance` from `reserve` -> `dispatchNativeWake` and `dispatchCompiler`, enforcing `assertNoTempOrAuxiliaryObjects(db)` and exact `+1` `totalChanges` delta (unchanged `schemaVersion`, `tempSchemaVersion`, `dataVersion`) before `COMMIT`.
  - Attached `preStamp` in `readStateInTx` `onV4Verified` and verified unchanged stamp in `withReadTx` before `COMMIT` when publishing `verifiedV4Db`. Any failure rolls back and deletes the handle from `verifiedV4Db`.
- **CE6 (`listHolds` exact original reservation key order):**
  - Added `alloc_seq INTEGER NOT NULL UNIQUE` to `archived_holds` (bound into `computeArchivedHoldChainDigest`), `nextSeq` to `head.holdsLedger`, and `head.liveHoldSeqs` (`O(1)` map of only active/quarantined `head.holds` tokens to their monotonic reservation `allocSeq`; forbidden on `v1..manual.v3`).
  - Verified exact bijection `{1..nextSeq}` across `liveHoldSeqs` and `archived_holds.alloc_seq` in `verifyHeadInvariants` and `verifyV4ColdTablesInTx`.
  - Updated `listHolds(db)` on `manual.v4` to merge `main.archived_holds` and `head.holds` sorted ascending by `allocSeq`, matching `manual.v3` `head.holds` in exact reservation order with zero hot-path overhead.

### Post-Patch Verification vs Prior `4b4fc2f` Measurements

**Important scope distinction:** The multi-horizon attribution tables, 300-tick zero-batching run, wide-view stress test, and 8,500-tick results above were measured on commit **`4b4fc2f5c8d20730a3b57f17f383d222c68b2a39`** and were **NOT re-run** after this minimal boundary patch (per explicit constraint to run only short targeted regressions).

Short targeted regressions run on the post-`4b4fc2f` patch (Windows, Node `v24.22.3`, SQLite `3.54.1`):
- `node --test genesis/tests/dispatcher-scale.test.cjs`: **7/7 pass** (`10.30 s`), including new Test 7 closing CE2a (`TEMP VIEW native_history` cannot bypass `duplicate_call_id`; create+drop invalidates cache via `temp.schema_version`), CE2b (`TEMP TABLE settled_log` rolls back cleanly), CE2c (`TEMP TRIGGER`, `main TRIGGER`, and `TEMP VIEW head` fail closed without poisoning), CE3 (side-effecting `program.source` getters mutating `settled_log`, `world_journal`, `native_history`, or creating a `TEMP VIEW`, plus a side-effecting `interventions` array-element getter inside `logos.stepRuntime`, all roll back cleanly and invalidate/rewarm `verifiedV4Db`), and CE6 (exact un-sorted key and value-tuple order parity between `manual.v4` `listHolds` and `manual.v3` `head.holds` across interleaved human, Soul, quarantined superseded, replacement, and compiler holds).
- `node --test genesis/tests/integrated-persistence.test.cjs genesis/tests/live-state-partition.test.cjs`: **18/18 pass** (`8.39 s`).
- `node --test genesis/tests/manual-ledger.test.cjs genesis/tests/manual-control.test.cjs genesis/tests/durable-history.test.cjs`: **23/23 pass** (`3.28 s`).
- Short 100-tick clean single-writer warm-cache sanity check (`manual.v4`, 3 Creatures, real `DELETE`/`FULL` single-tick commits, active wake dispatch+deliver+tick loop): **`coldReads === 0`** across all 100 ticks (`105` archived holds, `108` settled rows, `headBytes: 10,239` B, `totalMs: 3,570.6` ms, `meanMsPerTick: 35.71` ms; a trailing `inspectWorldArchive` call after the loop accounted for the single `world_journal.entry` read in `getArchiveStats`, confirmed `0` hits during ticks 0..99).

Remaining limits unchanged: single-active-owner / trusted-host scope (hostile code executing arbitrary SQL inside the same Node process outside managed checks or rewriting/re-signing the DB file is out of scope), unchanged `4 MiB`/`8 MiB` head caps, and `manual.v4` stores created pre-patch (`4b4fc2f`) without `alloc_seq`/`nextSeq`/`liveHoldSeqs` are intentionally rejected as incompatible (no silent migration).
