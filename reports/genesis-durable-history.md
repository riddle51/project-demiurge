# Opt-in ledger history storage for the durable Genesis dispatcher

Branch: `research/genesis-durable-history-2027-01-01`  
Base commit: `bdbbccc6ec640b1cbdc744f365c48f346807abbe`  
Environment: Windows, Node.js `v24.22.3`, built-in `node:sqlite` (`SQLite 3.54.1`), zero third-party packages.

## Provenance and scope

Original project storage-layer candidate implemented in [genesis/creature-dispatcher.cjs](../genesis/creature-dispatcher.cjs) as opt-in `initStore(dbPath, config, { historyStorage: "ledger" })` (format `genesis.creature.dispatcher.v2`). Default `initStore` behavior (`historyStorage = "inline"`, format `genesis.creature.dispatcher.v1`) is unchanged. Directly reuses promoted `genesis/creature-world.cjs`, `genesis/creature-logos.cjs`, `genesis/creature-native.cjs`, and unmodified `genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs`. Comparison workloads are adapted from [genesis/experiments/storage-growth.cjs](../genesis/experiments/storage-growth.cjs) and [genesis/tests/native-run.test.cjs](../genesis/tests/native-run.test.cjs). Internal repository reuse only; no external code copied, no live model/provider/network calls, no research citations in model payloads.

Unchanged boundaries:
- `MAX_ENVELOPE_BYTES` (`8 * 1024 * 1024`) and `MAX_RUNTIME_BYTES` (`4 * 1024 * 1024`) unchanged.
- No edits to `creature-world.cjs`, `creature-logos.cjs`, `creature-native.cjs`, `storage-growth.cjs`, `storage-growth.md`, frozen experiments, or `demiurge/`.
- No context selection, Dream/Compact, memory, lifecycle, timing, language, model, Kernel, or default changes. No trimming and no limit raises.

## Design summary

- **`native_history` table (v2)**: stores each completed immutable native turn once in the same SQLite `BEGIN IMMEDIATE` transaction as settlement (`tick`) or `compile_error` admission (`deliverNativeWakeReply`), with `UNIQUE(idempotency_key)`, `UNIQUE(actor_id, actor_seq)`, `UNIQUE(actor_id, epoch)`, and `UNIQUE(actor_id, tool_call_id)`.
- **Verified ledger metadata and active native slot binding in `head`**: `head.historyLedger` holds global `{ count, digest }` and per-actor `{ count, lastEpoch, digest }` SHA-256 chain heads; `head.nativeHistory` is omitted. Every `readStateInTx` (`decodeEnvelope` -> `verifyHeadInvariants` -> `loadAndVerifyLedger`) verifies schema columns/table presence, canonical `turn_json`, `turn_digest`, per-actor and global chain digests, monotonic epochs, matching holds, unique `(actor_id, tool_call_id)`, active `slot.native` exact per-status shapes, canonical `{ lang, sensed, view }` payload matching `slot.native.lang` and `slot.originTick`, strict `assistant` tool call schema, and single-pass streaming SHA-256 request digests (`crypto.createHash("sha256").copy()`) matching `hold.requestDigest` for both closed ledger turns and active native slots (without quadratic re-hashing).
- **Prefix-referenced `mock_service` rows and immutable hold anchors (v2)**: every v2 reservation records immutable `requestDigest` and `requestMode` (`"ref" | "inline"`) inside `head.holds[idempotencyKey]` (with canonical wake/compiler token format and epoch bounds validated in `verifyHeadInvariants`, plus active slot digest/mode checks). Native wake rows leave `request` `NULL` and store `request_ref` (`genesis.creature.mock_request_ref.v1`) containing `{ actorId, prefixCount, prefixDigest, toolsVersion, toolsDigest, user, requestDigest }`. `listMockAcceptances`, `verifyAgainstMockService`, and `resolveMockRequestRef` require an exact matching `head.holds[row.idempotency_key]` entry (`kind`, full `key`, canonical `binding`, `receipt.key`, and `requestMode`), verify `requestDigest` via cached streaming prefix hashes (`{ buildRequest: false }` in `verifyAgainstMockService`, full `{ tools, messages }` reconstruction in `listMockAcceptances`), and confirm `actualDigest === ref.requestDigest === hold.requestDigest` (even for failed, superseded/replaced, or quarantined rows that are no longer active and have no closed `native_history` turn). `reserve()` also computes v2 native `requestDigest` via the cached streaming prefix hash. Non-native wake and compiler rows store canonical inline `request` checked against `hold.requestDigest` (`CHECK ((request IS NULL) != (request_ref IS NULL))`).
- **Old-store readable / fail-closed boundaries**: v1 stores (pre-native and inline `nativeHistory`) remain readable/writable; stray `native_history` or `historyLedger` on v1 fails closed. Dropping `native_history` or injecting `nativeHistory` into a v2 head fails closed. v2 fails v1 format checks (`format !== "genesis.creature.dispatcher.v1"`) and v1 mock reader assumptions (`request === null`).

## Reproduction

From the repository root:

```powershell
node --test genesis/tests/durable-history.test.cjs
node --test genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/multicreature-continuous/check-replay.cjs
node genesis/experiments/durable-history-compare.cjs
node genesis/experiments/storage-growth.cjs
```

## Exact comparison results

All figures are logical serialized bytes or SQLite DB/WAL file sizes under the frozen single-owner offline fixtures (`S=80`, `E=40`, manufacturing enabled, A then B, fixed Python `run` calls, no padding). No claims are made about physical SSD writes, device write amplification, or real model input token costs.

### 1. Fixed 48-Wake living baseline (`7x7`, `visibility=2`, 24 rounds / 72 ticks)

| Storage | Mode | Final Head | `nativeHistory` in Head | `native_history` Bytes | Stored Mock Req/Ref | Largest Stored Req/Ref | Logical Mock Req | Rewritten Head (168 updates) | Repeated History in Head | `journalSample` | Final DB | WAL before close | Warm `recoverMs` |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline` (v1) | DELETE | 158,159 | 94,949 | 0 | 1,027,162 | 41,270 | 1,027,162 | 13,907,768 | 7,724,310 | 2,827,488 | 1,429,504 | 0 | 63 ms |
| `ledger` (v2) | DELETE | 68,469 | 0 | 94,900 | 81,606 | 1,703 | 1,027,162 | 6,663,724 | 0 | 3,287,136 | 569,344 | 0 | 46 ms |
| `inline` (v1) | WAL* | 158,159 | 94,949 | 0 | 1,027,162 | 41,270 | 1,027,162 | 13,907,768 | 7,724,310 | 0 | 1,429,504** | 17,814,912 | 59 ms |
| `ledger` (v2) | WAL* | 68,469 | 0 | 94,900 | 81,606 | 1,703 | 1,027,162 | 6,663,724 | 0 | 0 | 569,344** | 10,308,272 | 40 ms |

\* `PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0` set after init for measurement only.  
\** Reopened DB size after close checkpointing into DELETE mode.

Key deltas at 48 turns (after adding immutable per-hold `requestDigest` / `requestMode` anchors; prior unanchored v2 head was `63,525`, DB `561,152`, WAL `9,883,912`):
- `head` bytes: `158,159` -> `68,469` (**-56.7%**, `repeatedHistoryInHead`: `7,724,310` -> `0`).
- Stored mock request bytes: `1,027,162` -> `81,606` (**-92.1%**); largest row: `41,270` -> `1,703` (**-95.9%**, flat across turns 12–48).
- Rewritten head bytes across 168 updates: `13,907,768` -> `6,663,724` (**-52.1%**); `native_history` received 48 single inserts totaling `94,900` bytes.
- Final DB size: `1,429,504` -> `569,344` (**-60.2%**); WAL before close: `17,814,912` -> `10,308,272` (**-42.1%**).
- Partial DELETE rollback `journalSample` increased from `2,827,488` to `3,287,136` (**+16.3%**), reflecting extra B-tree/index pages touched per transaction.
- Reconstructed logical mock requests (`1,027,162` bytes, largest `41,270` bytes), canonical JSON, SHA-256 digests, completed histories, and `world.replay` matched identically between `inline` and `ledger`.

### 2. Small unfed control (`7x7`, `visibility=2`, 6 rounds / 12 ticks) and idle cap

| Storage | Final Head | `nativeHistory` in Head | `native_history` Bytes | Stored Mock Req/Ref | Largest Stored | Logical Mock Req | Rewritten Head (36 updates) | Repeated History | Final DB | `journalSample` | Warm `recoverMs` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline` (v1) | 33,027 | 21,417 | 0 | 63,255 | 9,131 | 63,255 | 709,987 | 340,483 | 163,840 | 592,992 | 8 ms |
| `ledger` (v2) | 13,157 | 0 | 21,404 | 18,730 | 1,598 | 63,255 | 405,391 | 0 | 151,552 | 703,800 | 7 ms |

Separate idle 4 MiB runtime/world-journal cap on `ledger` (v2) is unchanged: tick `148,315` recovers (`runtime=4,194,288`, `journal=4,190,494`, `world=4,193,359`, `head=4,796,108`, `recoverInspectMs=4303`); tick `148,316` needs `4,194,317` runtime bytes and fails closed with `storage capacity exhausted`, preserving the exact prior envelope.

### 3. Wide-view stress (`183x183`, `visibility=90`, wait only, DELETE)

| Storage | Turns / Tick | Outcome | Head | `native_history` Bytes | Stored Mock Req/Ref | Largest Stored | Logical Mock Req | Rewritten Head | Repeated History | Final DB |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `inline` (v1) | 8 / tick 8 | Blocked round 5 `reserve A` (`JSON exceeds 8388608 bytes`) | 7,764,505 | 0 (7,686,575 in head) | 19,210,760 | 3,842,219 | 19,210,760 | 109,420,360 | 76,864,863 | 34,803,712 |
| `ledger` (v2) | 8 / tick 8 | Exact parity with `inline` round 4 | 79,064 | 7,686,566 | 7,684,790 | 960,625 | 19,210,760 | 32,574,473 | 0 | 17,518,592 |
| `ledger` (v2) | 12 / tick 12 | Completed rounds 5 & 6 cleanly (`recoverMs=802`) | 81,821 | 11,529,932 | 11,527,258 | 960,642 | 40,343,103 | 48,911,267 | 0 | 25,227,264 |

In `ledger` wide-view stress, `rewrittenHead` still includes the active in-flight wake's `user` observation (`~960 KB`) in `head.wakes[actor].native.user` until that turn closes and moves into `native_history`; once closed, `head` remains flat (`~79-82 KB`).

## Verification summary

- `node --test genesis/tests/durable-history.test.cjs`: **6/6 pass** (exact equivalence/digests vs `inline`, real Windows `SIGKILL` rollbacks before settlement and before `compile_error` admission commit, post-settlement durability, duplicate rejection, quarantine + peer progress, missing/extra/reordered/tampered `native_history` and `request_ref` fail-closed checks, v1/v2 readability and schema boundaries, oversized 24-doubling VM fault parity, adversarial hold-anchor regressions on `mock_service`, and active-slot `lang`/`user`/stripped-`native`/re-chained-closed-turn fail-closed checks across `sent`, `unknown`, `ready`, and `settled` stages plus `SIGKILL` rollback/recovery).
- `node --test genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs`: **88/88 pass**.
- Frozen experiment suites (`test_repair.cjs`, `test_integration_audit.cjs`, `test_boundary.cjs`): **31/31 pass**.
- `node genesis/experiments/multicreature-continuous/check-replay.cjs`: **pass** (`settled: 18`, `successful: 15`, `eligible: 2`, `recovered: 1`, `eaters: 2`, `survivors: 2`).
- `node genesis/experiments/durable-history-compare.cjs`: **pass** (`ALL_COMPARISONS_AND_PARITY_CHECKS_PASSED`).
- `node genesis/experiments/storage-growth.cjs`: **pass** (unchanged baseline counts reproduced: 48-Wake `head=158,159`, `nativeHistory=94,949`, `requests=1,027,162`, `db=1,429,504`, `rewritten=13,907,768`, `wal=17,814,912`; wide-view blocked round 5 `reserve A`; idle cap `148,315 -> 148,316`).

## Limits of evidence

- **Single active owner**: SQLite `BEGIN IMMEDIATE` serializes individual transactions, not concurrent external dispatch across multiple owner processes.
- **No whole-DB rollback fence or cryptographic host authentication**: restoring an older copy of the entire SQLite file can still revert head, ledger, and mock rows together. All SHA-256 digests (`head.envelope`, `head.holds`, `historyLedger`, `native_history`, `mock_service`) are unkeyed internal consistency checks under a trusted single-owner host and are **not** a cryptographic guarantee against a hostile writer with full SQLite write access who coherently rewrites and re-signs the entire database.
- **Separate growing state remains**: `holds`, `settledLog`, active in-flight `native.user` payloads, the runtime checkpoint, and the append-only world journal still grow inside `head` / `runtimeCheckpoint`. Separating the world journal and VM checkpoint identity are separate tasks.
- **Read-time full verification cost**: `readStateInTx` re-reads and verifies all `native_history` rows and hashes in one linear streaming pass per transaction (plus canonical payload parsing on active `slot.native` entries), avoiding quadratic prefix re-hashing while retaining fail-closed tamper detection (measured `46 ms` at 48 normal turns, `802 ms` at 12 radius-90 turns, `104.3 s` full comparison suite).
- **Offline synthetic scope**: Windows `child.kill("SIGKILL")` (`TerminateProcess`), deterministic mocks, no POSIX `SIGKILL` / power-loss testing, no multi-GB runs, and no live model/token cost evaluation.
