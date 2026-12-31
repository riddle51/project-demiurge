# Live-state vs history/audit/replay partitioning

**Decision: viable opt-in candidate validated through tick 15,000.**
Separating only `journal` (L1) or `journal + events` (L2) leaves linear growth
in retired `items` and bidirectional `refs`. Partitioning all five append-only
streams (`journal`, `events`, retired `items`, retired `refs`, and retired
`item:*` `conflictCounts`) reduces the hot runtime head to **flat O(1)
(~8–15 KiB, >99.8% smaller near the old 4 MiB boundary)** with zero deleted
history, zero ID/ref reuse, unchanged 4 MiB reader caps, unchanged defaults,
and deterministic full + streaming replay parity.

Original project research and minimal opt-in prototype against
`cfe3ea35c1665b5afd3b47e4e601e17176821bdf` on branch
`research/genesis-live-state-partition-2027-01-01`.

## Provenance and references

- **Adapted from** `genesis/experiments/world-journal.cjs`
  (`cfe3ea35c1665b5afd3b47e4e601e17176821bdf`) for the `sustained`, `mixed`,
  and `idle` three-Creature workloads and the 3-tick `DELETE`/`FULL` close +
  reopen timing methodology.
- **Adapted from** `genesis/tests/persistent-runtime.test.cjs` for the real
  Windows `child.kill("SIGKILL")` (`TerminateProcess`) + `ARMED` /
  `Atomics.wait` crash-before-commit harness in
  [live-state-worker.cjs](../tests/live-state-worker.cjs).
- **Compared against** `PZ_PARALLEL` (simultaneous start-of-tick observation
  and atomic step settlement), `SWARM_STEP` (resumable fuel-metered VM state
  whose live locals pin entity references), `SWM_HANDOFF` (deferred semantic
  crafting contract with pinned material parts), and `MLIR_FULL` (fail-closed
  strict validation) in [REFERENCES.md](../../REFERENCES.md).
  *Mechanism / reason / differences*: we adopt atomic settlement boundaries and
  strict fail-closed verification, and keep active VM frames and pending craft
  jobs as hard retirement roots; unlike `SWM_HANDOFF` or dispatcher-level
  studies, we leave `creature-dispatcher.cjs`, `creature-native.cjs`, Dream,
  Context, LOGOS syntax/VM, and the separate `native-history` ledger branch
  untouched.
- **Unverified assumptions**: SQLite `DELETE`/`FULL` durability on real power
  loss, POSIX `SIGKILL`, concurrent multi-owner access, WAL mode, cold-cache
  I/O, real LLM/Qwen inference, and multi-million-tick B-tree scaling.
- Internal repository code and Node built-ins (`node:sqlite`, `node:crypto`)
  only. Zero external code copied, zero third-party packages, zero research
  citations in model prompts.

## Frozen environment and reproduction

Windows, Node.js `v24.22.3`, built-in SQLite `3.54.1`,
`MAX_RUNTIME_BYTES = 4194304` (4 MiB, unchanged), SQLite pragmas
`journal_mode=DELETE; synchronous=FULL; busy_timeout=5000`.
Run from repository root:

```powershell
node genesis/experiments/live-state-audit.cjs
node genesis/experiments/live-state-partition.cjs
node --test genesis/tests/live-state-partition.test.cjs
node --test genesis/tests/unified-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/native-run.test.cjs
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/multicreature-continuous/check-replay.cjs
```

## Stage 1: Field audit and L0–L4 counterfactual ablation

[live-state-audit.cjs](live-state-audit.cjs) runs unmodified
`creature-world.cjs` and `creature-logos.cjs` across four trajectories and
verifies `world.replay(scene, JSON.parse(JSON.stringify(state.journal)))`
deep-equals terminal `state`, with zero live (`body`/`ground`), tool, bush,
body, or recipe entries classified as retired.

- **L0**: full `genesis.creature.runtime_checkpoint.v1` UTF-8 bytes.
- **L1**: L0 with `journal: []`.
- **L2**: L1 with `events: []`.
- **L3**: L2 with `consumed` and `crafted_into` items removed.
- **L4**: L3 with refs to retired items and `item:<retiredId>` entries in
  `conflictCounts` removed.

|Mode|Tick|Fits 4 MiB|L0 (B)|L1 (B)|L2 (B)|L3 (B)|L4 (B)|L4 reduction|
|---|---:|---|---:|---:|---:|---:|---:|---:|
|Sustained|1000|yes|538790|419451|201075|79374|8029|98.510%|
|Sustained|4500|yes|2417753|1876431|884477|333320|7893|99.674%|
|Sustained|7798|yes|4193781|3252863|1532189|576692|8075|99.807%|
|Sustained|10100|no|5434947|4214990|1985249|747177|8659|99.841%|
|Sustained|15000|no|8117352|6298775|2965468|1115244|8510|99.895%|
|Mixed|1000|yes|538790|419451|201075|79374|8029|98.510%|
|Mixed|4500|yes|2417753|1876431|884477|333320|7893|99.674%|
|Mixed|9486|yes|4192445|3206230|1496213|562796|7459|99.822%|
|Mixed|13200|no|5525922|4205337|1954620|734731|8165|99.852%|
|Mixed|15000|no|6172720|4689835|2176618|817729|8163|99.868%|
|Idle|4500|yes|126335|5166|4955|4955|4955|96.078%|
|Idle|148257|yes|4194290|5168|4957|4957|4957|99.882%|
|Craft active|50|yes|42257|34544|21276|15391|12058|71.465%|
|Craft active|500|yes|157410|119856|59534|30804|14130|91.023%|
|Craft active|2000|yes|503416|372112|168888|71325|14151|97.189%|

No other growing field appears between ticks 1000 and 15000 in `sustained`
(`config`: 592 B, `bodies`: 1215→1233 B, `bushes`: 521→525 B, `recipes`: 474 B,
`craftOutcomes`: 2 B, `ledger`: 291→292 B, `stats`: 262→269 B, `procs`:
1915→2581 B depending on in-flight program, `runtimeMeta`: 286→267 B).
`craft_active` terminal stats at tick 2000: `craftsCompleted: 4`,
`recipesRegistered: 1`, `recipesReused: 3`, `toolUses: 334`,
`berriesHarvested: 706`, `berriesConsumed: 705` (C starved at tick 30 and
dropped its hook; A/B remained alive). `pickupConflicts` was 0 in
`craft_active`; pickup-conflict retirement and archiving are tested explicitly
in [live-state-partition.test.cjs](../tests/live-state-partition.test.cjs).

## Minimal opt-in partition design and legality invariants

Added opt-in hooks in [creature-world.cjs](../creature-world.cjs) and
[creature-logos.cjs](../creature-logos.cjs), plus the independent single-owner
store [creature-live-store.cjs](../creature-live-store.cjs). Default v1
formats, `MAX_RUNTIME_BYTES`, `creature-dispatcher.cjs`, and
`creature-native.cjs` are unchanged.

- **Explicit non-spoofable formats**: `genesis.creature.live_world_state.v1`
  and `genesis.creature.live_runtime_state.v1` omit `events` and `journal` and
  carry a 5-stream `archiveCursor` (`count`, `chainDigest`, plus journal
  `lastTick`). v1 loaders reject live-state formats and vice versa;
  `saveCheckpoint` / `saveRuntimeCheckpoint` reject partitioned live state in
  reverse (preventing truncated v1 snapshots even after idle ticks);
  `saveLiveWorldState` refuses undrained `events` or `journal`; the 4 MiB
  strict JSON cap applies unchanged.
- **Append-only hash-chained SQLite tables**: `live_head` (single row),
  `world_journal` (PK `tick`), `world_events`, `archived_items`
  (`UNIQUE(item_id)`), `archived_refs` (`UNIQUE(body_id, local_ref)`,
  `UNIQUE(body_id, world_id)`), and `archived_conflicts` (`UNIQUE(target_key)`).
  Each stream uses `SHA-256(prevDigest + "\n" + canonicalJson(record))` from
  `"0".repeat(64)`. All five inserts and the `live_head` update commit in one
  `BEGIN IMMEDIATE ... COMMIT` transaction.
- **Material conservation & bound tool identity**: When `state.partition` is
  present, `verifyInvariants` checks ref-table bijections and monotonic bounds
  (`1 <= num <= seq[kind]`), berry conservation including
  `archivedConsumedBerries` (`archivedConsumedBerries + liveConsumedBerries ===
  stats.berriesConsumed`), and non-berry conservation as
  `liveFreeUnits + boundToolUnits === expected` (handling full-stack,
  partial-stack, and multi-craft retirement where a stack is partially used by
  tool 1 and later fully consumed by tool 2). Live tools retain `craftedFrom`;
  `verifyLiveArchive` cross-checks every archived `crafted_into` item against
  its live tool's `craftedFrom` and vice versa, plus per-body ref completeness
  (`liveItemRefs + archivedItemRefs === tbl.seq.item`) and exact JSON text
  integrity (`JSON.stringify(entry) === row.entry`).
- **Stale-ref non-reuse and error-code parity**: `tbl.seq.item` is never
  decremented or reset. `isRetiredLocalItemRef(table, localRef)` identifies
  retired local refs (`it-k` absent from `toWorld` with `1 <= k <= seq.item`)
  so `pickup` without `dir` returns `"unavailable"` (vs `"no_target"` for
  unassigned refs; when `dir` is also provided directly to the Kernel, `dir`
  precedence preserves `"no_target"`) and `validateDeclaredInputs`
  (`propose`/`craft`) returns `"inaccessible"` (vs `"missing_materials"` for
  unassigned refs), matching unpartitioned `world.stepTick`. Exogenous
  `add_item` consults the `hasRetiredItemId` oracle against `archived_items`
  and rejects retired IDs with `Duplicate item in add_item`.
  `archived_conflicts.count` validates against `initialConflictOffset + 1`
  (matching `orderContenders`'s legal domain for negative offsets).
- **Safe retirement roots**: `collectActiveVmPinnedItemIds(runtime)` pins
  every `body.job.parts` entry for alive bodies, every item ref in
  `body.lastResult`, and every item ref appearing in object keys or values of
  `frames` (`locals`, `iters`), `stack`, or `pendingIntent` of any alive
  body's active VM (across ALL actors, not just the consumer/crafter). Live
  (`body`/`ground`), corpse-dropped, and exhausted (`maxUses`) tools are never
  retired.

Audit-hardening note (post-`4cc876a`): the four boundary fixes above (reverse
v1 save rejection, negative `initialConflictOffset` domain, `pickup`
`dir`-precedence parity, and VM dict-key scanning) do not change any
trajectory, byte count, or archive layout in Stage 1 / Stage 2; verified at
frozen point `sustained` tick 1000 without needing to re-run the full 15,000-tick
matrix.

## Stage 2: Measured performance and storage

[live-state-partition.cjs](live-state-partition.cjs) measures logical payload
bytes (`live_head`, per-table columns, and 64-byte hex SHA-256 chain digests)
separately from SQLite file length (`dbBytes`) and pre-commit rollback journal
length (`rollbackBytes`, sampled before `COMMIT`). **File lengths include
SQLite B-tree/index pages and free-list rounding; they are NOT OS/NVMe
physical write counters, and no WAL or cold-cache claim is made.** Timings are
component-wise medians over the 3-tick window (single sample at tick 1 and at
adjacent ticks 7799 / 9487), subject to local cache, GC, and scheduler noise.

### Part A: 100% real tick-by-tick single-tick `DELETE`/`FULL` commits (zero batching)

|Workload|Tick|Head (B)|Live items|Archive logical (B)|Of which digests (B)|DB len (B)|Rollback (B)|Step ms|Part+Enc ms|SQL ms|Restore ms|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|Sustained|1|10731|3|1315|256|57344|21032|11.29|6.02|3.46|3.93|
|Sustained|250|9460|3|207951|89664|315392|45656|0.27|2.04|3.90|2.63|
|Sustained|500|10303|4|415481|179264|565248|25136|0.25|1.92|3.83|2.84|
|Sustained|750|8685|2|623831|269184|806912|45656|0.21|1.96|3.94|3.06|
|Sustained|1000|8702|2|832082|359040|1056768|53864|0.25|1.92|3.60|3.26|
|Craft active|1|13075|5|1947|256|61440|21032|1.77|3.48|3.59|2.91|
|Craft active|100|11049|6|77631|32128|163840|41552|0.31|2.58|3.80|2.87|
|Craft active|250|11314|6|137933|60032|229376|41552|0.23|2.68|3.84|2.94|
|Craft active|500|14802|7|234966|105408|344064|25136|0.17|2.33|3.55|2.92|

Baseline comparison at `Sustained 1000` (`world-journal.md`): v1 runtime
`538790` B, DB `1081344` B, encode `51.23` ms, SQL `6.15` ms, restore
`72.93` ms.

Part A audits (note `replayLiveArchive` timings **include** the leading
`verifyLiveArchive` full chain verification):

- `Sustained 1000`: `verifyLiveArchive` **80 ms**, `fullReplay` **266 ms**,
  `streamingReplay` **235 ms** (`berriesHarvested: 888`, `berriesConsumed: 887`,
  `harvestConflicts: 167`, `craftsCompleted: 1`).
- `Craft active 500`: `verifyLiveArchive` **25 ms**, `fullReplay` **77 ms**,
  `streamingReplay` **85 ms** (`craftsCompleted: 4`, `recipesReused: 3`,
  `toolUses: 84`, `berriesConsumed: 205`).

### Part B: Long-horizon runs past the 4 MiB and journal-only walls

**Explicit batching disclosure**: between endpoint windows, ticks are advanced
via `stepLiveStoreBatch` (writing every single tick's journal, events, and
retired records inside one transaction per gap). At each endpoint, **3 real
single-tick `DELETE`/`FULL` commits** (1 at exact crossing ticks `7799` and
`9487`) execute with close + reopen. This is NOT a measurement of 15,000
individual fsync commits.

|Mode|Tick|Head (B)|Archive logical (B)|Of which digests (B)|DB len (B)|Rollback (B)|Step ms|Part+Enc ms|SQL ms|Restore ms|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|Sustained|1000|8702|832082|359040|1056768|53864|0.27|2.01|4.31|3.38|
|Sustained|4500|8792|3763727|1616000|4554752|53864|0.31|1.96|4.35|7.77|
|Sustained|7798|8753|6529560|2800128|7880704|45656|0.34|2.06|4.22|11.46|
|Sustained|7799|10385|6530201|2800384|7880704|25136|0.33|2.06|3.76|11.48|
|Sustained|10100|9561|8460931|3626816|10190848|25136|0.27|2.10|4.40|13.48|
|Sustained|15000|9645|12610808|5386496|15187968|45656|0.31|1.99|4.32|19.08|
|Mixed|1000|8702|832082|359040|1056768|53864|0.27|1.91|3.77|3.33|
|Mixed|4500|8792|3763727|1616000|4554752|53864|0.27|1.88|4.93|7.55|
|Mixed|9486|8137|6612024|2874880|7958528|49760|0.20|1.98|4.17|11.31|
|Mixed|9487|9708|6612503|2875072|7958528|29240|0.28|2.34|3.94|11.74|
|Mixed|13200|9067|8743614|3812288|10522624|45656|0.23|1.86|4.11|14.36|
|Mixed|15000|9065|9777714|4266688|11771904|45656|0.23|1.86|4.06|15.50|

Exact baseline comparison (`world-journal.md`):
- `Sustained 7798/7799`: unpartitioned failed at 7799 (`4195802 > 4194304` B;
  7798 encode `378.22` ms, SQL `26.39` ms, restore `490.39` ms). Partitioned
  `live_head` is `8753` / `10385` B (restore `11.46` / `11.48` ms).
- `Mixed 9486/9487`: unpartitioned failed at 9487 (`4194306 > 4194304` B;
  9486 encode `393.59` ms, SQL `25.00` ms, restore `507.56` ms). Partitioned
  `live_head` is `8137` / `9708` B (restore `11.31` / `11.74` ms).
- Both trajectories cleanly pass the prior zero-cost journal-only limits
  (`10100` sustained, `13200` mixed) and reach `15000` with `<10 KiB` live head.

Terminal audits at tick `15000` (`replayLiveArchive` includes `verifyLiveArchive`):

- `Sustained 15000`: 15,000 journal, 42,500 events, 13,332 retired items,
  13,332 retired refs (`1803578` journal + `3290808` events + `1876614`
  retiredItems + `253312` retiredRefs + `5386496` digests = `12610808` B
  logical, `15187968` B DB). `verifyLiveArchive`: **1094 ms**; `fullReplay`:
  **14347 ms**; `streamingReplay`: **3013 ms** (exact fingerprint & state
  parity). Note `streamingReplay` stays O(1) in live `state.items`, whereas
  unmodified `world.replay` retains all retired items in RAM.
- `Mixed 15000`: 15,000 journal, 32,001 events, 9,833 retired items, 9,833
  retired refs (`1467886` journal + `2481217` events + `1378424` retiredItems
  + `183499` retiredRefs + `4266688` digests = `9777714` B logical, `11771904`
  B DB). `verifyLiveArchive`: **859 ms**; `fullReplay`: **9271 ms**;
  `streamingReplay`: **2402 ms**.

Observations on remaining linear terms in the archive/verification layer:
1. Per-row 64-byte hex SHA-256 digests account for **42.7%–43.6%** of total
   logical archive bytes at tick 15,000. Per-tick/per-batch Merkle or binary
   digests would shrink archive bytes without altering live-state semantics.
2. `restoreMs` rises slowly (`3.26 ms` at 1,000 → `11.46 ms` at 7,798 →
   `19.08 ms` at 15,000) because `verifyFastBoundaries` performs `COUNT(*) /
   MIN / MAX` scans over the five SQLite archive tables on open (no JSON
   parsing or full rewrite).

## Undecided structural design points and unbreakable boundaries

1. **Dispatcher head integration (not implemented here)**: `creature-dispatcher.cjs`
   still stores `holds`, `settledLog`, `quarantine`, and `nativeHistory` inside
   the single 8 MiB envelope (and the separate `native-history` ledger branch
   is intentionally unmerged here). Any future integration must publish the
   live runtime head, archive cursors, dispatcher state, and native ledger
   atomically in one SQLite transaction, and **must never** silently drop or
   double-execute active/quarantined holds or in-flight/`unknown` wake and
   compiler slots.
2. **Exhausted physical tools (`maxUses !== null && uses >= maxUses`)**:
   exhausted tools remain live physical objects (observable in bags/ground,
   return `"exhausted"` on reuse). Retiring them requires a separate
   world-physics decision (e.g., durability breakage/decay rules).
3. **Archive storage layout and rotation**: append-only SQLite tables are the
   minimal opt-in transactional candidate here. Segment rotation, cold-file
   archival, compact binary/per-batch digests, `O(1)` boundary checks (instead
   of `COUNT(*)`), and WAL checkpoint policies remain open operational choices.
4. **Limits of evidence**: single-active-owner scope only (no distributed
   leases); Windows `SIGKILL` (`TerminateProcess`) verified rollback atomicity
   on one local run in [live-state-partition.test.cjs](../tests/live-state-partition.test.cjs),
   not POSIX `SIGKILL` or hardware power-loss fsync durability; all runs are
   offline deterministic mocks with no real Qwen, credentials, network
   transport, or live model context budgets.
