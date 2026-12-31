# Opt-in combined manual control and durable native-history ledger (`genesis.creature.dispatcher.manual.v2`)

Branch: `research/genesis-manual-ledger-2027-01-01`  
Base commit: `d6d9d8aa742b86304ec452f801dc30b282bf98d1` (manual control `manual.v1` + `slots-v3` + `hungerProjection`, same real Kernel)  
Audited ledger source: `880b3cf3337118553655bb33ad7715d4dff521e9` (`genesis.creature.dispatcher.v2`, imported verbatim for non-overlapping tests/harnesses/reports)  
Environment: Windows, Node.js `v24.22.3`, built-in `node:sqlite` (`SQLite 3.54.1`), zero third-party packages.

## Provenance and scope

Original project integration in [genesis/creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs), uniting the two orthogonal opt-in axes without duplicating scheduler or ledger logic:
- `manualControl: false | true` (default `false`), integrated from `9e9e8f96fad532d1acc0a03cea31068e6a69554f` / `d6d9d8aa742b86304ec452f801dc30b282bf98d1`.
- `historyStorage: "inline" | "ledger"` (default `"inline"`), integrated from audited commit `880b3cf3337118553655bb33ad7715d4dff521e9` (based on `bdbbccc6ec640b1cbdc744f365c48f346807abbe`).

Internal project reuse only; directly consumes unchanged `genesis/creature-world.cjs`, `genesis/creature-logos.cjs`, `genesis/creature-native.cjs`, and unmodified `genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs`. Compared against `SWM_HANDOFF`, `PZ_PARALLEL`, and `SWARM_STEP` (`REFERENCES.md`). Test and comparison fixtures are adapted from `manual-control.test.cjs`, `durable-history.test.cjs`, `cell-capacity.test.cjs`, `hunger-projection.test.cjs`, and `durable-history-compare.cjs`. Zero external code copied, zero model/provider/network calls, zero research citations in model payloads.

Explicit exclusions:
- **Not default & no silent migration**: default `initStore` remains `genesis.creature.dispatcher.v1` (`inline`, `!manualControl`). All four formats are mutually fenced.
- **No world live-partitioning**: the world live-partition line remains separately audited and is NOT mixed into this branch.
- **No edits outside the dispatcher integration**: `creature-world.cjs`, `creature-logos.cjs`, `creature-native.cjs`, `genesis/play/**`, `demiurge/**`, and frozen experiments are untouched.
- **No UI, new game data/mechanics, live APIs, credentials, network access, push, or `main` changes.**
- **No micro-optimization patches** for small (~3%) storage differences.

## Unified four-format design

Two shared capability predicates (`hasManualControl(format)` and `hasLedgerStorage(format)`) drive one shared scheduler, invariant verifier, and transaction path:

| Options (`initStore`) | Format constant | SQLite schema | Control | Native history |
| --- | --- | --- | --- | --- |
| default (`manualControl: false, historyStorage: "inline"`) | `genesis.creature.dispatcher.v1` | v1 (`head`, `mock_service` inline) | disabled | inline in `head` (if present) |
| `manualControl: true, historyStorage: "inline"` | `genesis.creature.dispatcher.manual.v1` | v1 (`head`, `mock_service` inline) | enabled | inline in `head` (if present) |
| `manualControl: false, historyStorage: "ledger"` | `genesis.creature.dispatcher.v2` | v2 (`head`, `native_history`, `mock_service` ref/inline) | disabled | `native_history` table + `historyLedger` |
| `manualControl: true, historyStorage: "ledger"` | `genesis.creature.dispatcher.manual.v2` | v2 (`head`, `native_history`, `mock_service` ref/inline) | enabled | `native_history` table + `historyLedger` |

Key invariants enforced on `manual.v2` (same single SQLite `BEGIN IMMEDIATE` transaction):
- **Human Wakes**: hold carries `source: "human"`, `mockUnits: 0`, canonical wake token format and epoch bound, and NO `requestDigest` / `requestMode`. Wake slot allows only `ready | settled | dead`, clears `receipt` on `settled`/`dead`, and forbids `native`, `requestDigest`, quarantine entries, `mock_service` rows, and `native_history` turns. `submitHumanRun` does not consume `sensedEdges` and rejects stale tokens/ticks or any non-null `waiting` boundary.
- **Native mock Wakes**: hold carries `source: "mock_model"`, `mockUnits: 1`, `requestMode: "ref"`, and immutable `requestDigest`. Legacy `reserveWake`/`dispatchWake` remain disabled (`native Wake required`). `mock_service` stores `request = NULL` and prefix-referenced `request_ref` (`genesis.creature.mock_request_ref.v1`), verified via linear streaming prefix SHA-256 against `hold.requestDigest` and active `slot.native` metadata (`lang`, `user`, `originTick`, `assistant`). After human handback, the next Soul native Wake receives exact prior native history plus the new legal local observation (`view`, queued `sensed`), with zero synthetic human turn and zero private human return value or hidden `S` / bush name.
- **Compiler proposals**: both human- and Soul-proposed compiler tickets record inline `requestDigest` / `requestMode: "inline"` anchors on holds; `deliverCompilerReply` automatically verifies against `mock_service` when `hasManualControl(head.format)` is true.
- **Read verification**: `inspectStore`, `inspectCreatureView`, `inspectControl`, `replayControl`, `listNativeHistory`, and `listMockAcceptances` all run through `withReadTx` -> `readStateInTx` so ledger/invariant tampering fails closed across every read and write entry point.
- **Optional commit hooks**: `requestControl`, `releaseControl`, and `submitHumanRun` accept optional trailing `{ onBeforeCommit = null }` (backward-compatible) for crash-rollback testing.
- **Cross-format fencing**: stray `native_history` tables on inline stores, missing `native_history` or embedded `nativeHistory` on ledger stores, `historyLedger` on inline stores, `control` on non-manual stores, or missing `control` on manual stores all fail closed.

## Storage comparison (`manual.v1` vs `manual.v2`)

Run via `node genesis/experiments/manual-ledger-compare.cjs` (offline deterministic mocks, `slots-v3` with pile, `hungerProjection: true`, manufacturing enabled, 3 bodies A/B/C, A taken over by human every 3rd round):

### 1. Three-Creature interleaved (`7x7`, `visibility=2`, 18 rounds / 54 ticks, 6 human runs + 48 Soul turns)

| Format | Head | `nativeHistory` in Head | `native_history` Table | Holds | `settledLog` | Stored Mock Req/Ref | Largest Stored | Logical Mock Req | Rewritten Head | Repeated History | Final DB | `recoverMs` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `manual.v1` (inline) | 189,024 | 112,981 | 0 | 19,750 | 11,074 | 871,483 | 39,956 | 871,483 | 17,076,835 | 9,230,915 | 1,351,680 | 115 ms |
| `manual.v2` (ledger) | 81,410 | 0 | 112,932 | 24,694 | 11,074 | 92,798 | 2,021 | 871,483 | 8,349,577 | 0 | 606,208 | 100 ms |

Relative deltas at tick 54: `head` **-56.9%**, `storedMockRequestBytes` **-89.4%**, `largestStoredMockRequest` **-94.9%**, `rewrittenHead` **-51.1%**, `repeatedHistoryInHead` **-100%**, `dbBytes` **-55.2%**. Normalized history, every reconstructed canonical mock request and SHA-256 digest, `settledLog` sources, and full world checkpoint/replay matched identically.

### 2. Wide-view three-Creature stress (`183x183`, `visibility=90`, wait only, human A every 3rd round)

| Format | Tick / Turns | Outcome | Head | `native_history` Bytes | Stored Mock Req/Ref | Largest Stored | Logical Mock Req | Rewritten Head | Repeated History | Final DB | `recoverMs` |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `manual.v1` (inline) | 6 / 8 | Blocked round 4 `reserve A round 4` (`JSON exceeds 8388608 bytes`) | 7,767,635 | 0 (7,686,997 in head) | 14,408,758 | 2,881,814 | 14,408,758 | 121,082,327 | 82,634,393 | 30,003,200 | 4,620 ms |
| `manual.v2` (ledger) | 6 / 8 | Exact parity with `manual.v1` round 3 | 81,878 | 7,686,988 | 7,685,196 | 960,671 | 14,408,758 | 38,471,106 | 0 | 17,526,784 | — |
| `manual.v2` (ledger) | 10 / 14 | Completed rounds 4 & 5 cleanly (1 human run + 14 Soul turns) | 86,152 | 13,452,403 | 13,449,264 | 960,687 | 38,424,216 | 68,637,117 | 0 | 30,048,256 | 2,884 ms |

At round 3 (`tick=6, turns=8`), `manual.v2` cuts `head` from **7.77 MB** to **81.9 KB** and final DB size by **41.6%** (`30.00 MB` -> `17.53 MB`). Note that the slight overhead in `holds` (`24,694` vs `19,750` bytes at 48 turns) comes from immutable `requestDigest`/`requestMode` anchors carried verbatim from audited `880b3cf` to prevent cross-actor and post-close `mock_service` forgery.

## Verification and reproduction

From the repository root (Windows, Node `v24.22.3`, SQLite `3.54.1`):

```powershell
node --test genesis/tests/manual-ledger.test.cjs
node --test genesis/tests/manual-control.test.cjs genesis/tests/durable-history.test.cjs genesis/tests/cell-capacity.test.cjs genesis/tests/hunger-projection.test.cjs genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs
node --test genesis/play/session.test.cjs genesis/tests/hunger-rc.test.cjs genesis/tests/intake.test.cjs genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/multicreature-continuous/check-replay.cjs
node genesis/experiments/manual-ledger-compare.cjs
node genesis/experiments/durable-history-compare.cjs
node genesis/experiments/storage-growth.cjs
```

Observed results:
- `genesis/tests/manual-ledger.test.cjs`: **6/6 pass** (format matrix & defaults; 3-Creature `slots-v3` + `hungerProjection` + manufacturing byte-for-byte parity vs `manual.v1` with zero synthetic human turns and legal post-human Soul observation; `slots-v3` crowding/starvation corpse/bounded displacement & human looting across restart; wake & compiler `unknown` isolation, `wake_superseded` replacement, and stale/duplicate reply rejection; real Windows `SIGKILL` rollbacks on `tick`, `compile_error` admission, and `submitHumanRun`, two-connection and two-process atomic commit contention, and oversized 24-doubling VM fault isolation on both human & Soul VMs; fail-closed tamper & cross-format boundary suite).
- Core dispatcher/world/control/ledger suites (`manual-control`, `durable-history`, `cell-capacity`, `hunger-projection`, `native-run`, `persistent-runtime`, `creature-manufacture`, `unified-runtime`): **138/138 pass**.
- Play/hunger/frozen experiment suites (`session.test.cjs`, `hunger-rc`, `intake`, `test_repair`, `test_integration_audit`, `test_boundary`): **55/55 pass**.
- `genesis/experiments/multicreature-continuous/check-replay.cjs`: **pass** (`settled: 18`, `successful: 15`, `eligible: 2`, `recovered: 1`, `eaters: 2`, `survivors: 2`).
- `genesis/experiments/manual-ledger-compare.cjs`: **pass** (`MANUAL_LEDGER_COMPARE_PASSED`).
- `genesis/experiments/durable-history-compare.cjs`: **pass** (`ALL_COMPARISONS_AND_PARITY_CHECKS_PASSED`, matching every byte-count reported in `880b3cf`, including idle boundary `tick 148,315 -> 148,316`).
- `genesis/experiments/storage-growth.cjs`: **pass** (reproduced unchanged baseline byte-counts: 48-Wake `head=158,159`, `nativeHistory=94,949`, `requests=1,027,162`, `db=1,429,504`, `rewritten=13,907,768`, `wal=17,814,912`; wide-view blocked round 5 `reserve A`; idle cap `148,315 -> 148,316`).

## Limits of evidence

- **Single active owner**: SQLite `BEGIN IMMEDIATE` serializes individual DB transactions (verified across two connections and two processes on the same token), NOT multi-step external dispatch across concurrent owners. Run `recover()` only after the prior owner exits.
- **No whole-DB rollback fence or cryptographic host authentication**: all SHA-256 digests (`head.envelope`, `head.holds`, `historyLedger`, `native_history`, `mock_service`) are unkeyed internal consistency checks under a trusted single-owner host, NOT protection against a hostile writer with full SQLite write access rewriting and re-signing the entire file.
- **Remaining growing state**: `holds`, `settledLog`, active in-flight `native.user` payloads (until closed into `native_history`), `runtimeCheckpoint`, and the append-only world journal still grow inside `head` / `runtimeCheckpoint`. The separate 4 MiB runtime/journal cap (`tick 148,315 -> 148,316`) is unchanged.
- **Full-ledger read verification cost**: `readStateInTx` verifies all `native_history` rows in a single linear streaming pass on each transaction (`100 ms` warm recover at 48 turns in `interleaved-18`, `2,884 ms` at 14 radius-90 turns in `wide-90`).
- **Offline synthetic scope**: Windows `child.kill("SIGKILL")` (`TerminateProcess`), deterministic mocks, no POSIX `SIGKILL` / power-loss testing, no multi-GB runs, no remote authentication or persistent playable HTTP entry, no live LLM/API/token-cost evaluation.
