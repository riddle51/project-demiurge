# Genesis cell capacity research candidate

Original project design against cf6a3e355469fcdca9876c83c3c8f2d7560d638a.
The user's slot analogy motivates bounded local observations. No third-party code,
game assets or external source were used. The offline tests exercise the existing
project workshop and native run contracts. No frozen experiment was changed.

## Reproduction

From the repository root on Windows with Node v24.22.3 run

```
node --test genesis/tests/cell-capacity.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/unified-runtime.test.cjs
```

Observed 114 passed, zero failed or skipped, including 26 capacity tests.

Use a new manufacturing scene with the following config fields.

```js
manufacturing: true,
cellCapacityStudy: { version: "slots-v3", piles: [{ x: 2, z: 1 }] }
```

An empty piles array selects ordinary ground everywhere. Piles are unique passable
coordinates on the existing layer, with no additional item or interaction radius.
The marker survives checkpointing via config and affects the fingerprint. Omit
the entire field for historical behavior, including old crowded cells. No migration.
Use this branch to read study saves. Older kernels do not enforce the new field.

## Item input and generated identity checks in v2 and v3

Reproduced on d178557: a reserved wberry-0001 or wtool-0001 could abort
settlement. An add_item without type could commit in memory and fail on
checkpoint load. Both opt-in versions now reserve explicit IDs before initial
automatic naming and skip existing IDs when minting harvest or workshop
outputs. Skipped numbers advance the serialized cursor deterministically.
An ID already present, including a consumed or crafted ingredient, is never
reused. The bound for a single allocation is the occupied ID count plus one.

- Initial IDs may be omitted. Explicit IDs and types must be nonblank strings.
  add_item requires both. Quantity defaults to one when absent and must be an
  integer from 1 to 64. Initial berries are singletons. Exogenous add_item
  cannot introduce berries because the food ledger only credits initial stock
  and regeneration. Harvest still creates berries normally.
- Supply either a live holder ID or integer coordinates on passable ground.
  add_item accepts only kind, id, type, qty, holder, x and z. Invalid input
  aborts the draft before publication. An otherwise valid full destination
  still emits a local refusal and peers advance. Restores check item key/ID
  agreement, uniqueness, type and sequence range.
- V1 and unversioned behavior are unchanged. Formerly malformed v2/v3 inputs
  may now fail validation during replay. No existing files are rewritten.
  Coverage is for the item paths above, not arbitrary world configuration or
  external callback validation.

## Bounded displacement in slots-v3

This original project extension to c4aa676 changes the search for a vacancy
after death. Use slots-v2 to replay the original single-step rule. The v2
permissions, death inventory, active placement refusals and occupancy limits
below still apply to v3.

- Search breadth first from each displaced ground ID in existing actor and
  item order. Check direct neighbors before any chain. At equal path length,
  prefer an empty cell over an available slot in a partially filled pile.
  Break remaining ties in north, south, east, west traversal order. This is
  a local greedy policy with no reordering to improve global throughput.
- Only ordinary, occupied ground cells can pass pressure along. Living bodies
  can stand above an available destination as before but cannot be crossed.
  Do not push through bushes, water, boundaries, corpses or piles, or open a
  container to find space. Only loose floor IDs move. A pile with free capacity
  can accept one item per available slot. Already moved IDs cannot move again
  that tick. Ordinary active placement continues to refuse collisions locally.
- Candidate bound: four cardinal steps, at most 41 distinct coordinates
  including the origin per search, at most four searches per dying body.
  A single temporary map indexes floor items and blockers per death phase.
  Coordinates are visited once per search. No recursion or retry. Mutations
  start only after a path exists. Work backwards from the vacancy, emitting
  one displaced event per ID and one edge per event. If there is no path,
  retain the old occupied slot and emit crowding_blocked with no_local_path.
  A fifth-step vacancy or a path through a previously moved item is out of scope.
- The study keeps the v2 worst case of four blocked floor IDs plus four
  contained IDs and one marker at a pile. At ordinary ground the limit is
  one blocked ID plus four contained IDs and one marker. Only an authorized
  adjacent observer can see contents. No intermediate path is projected.
  Empty corpses can still block corridors indefinitely.
- Tests cover a turning chain through SQLite recovery, competing sources,
  refusal at the fifth step, cyclic saturated ground and the earlier v2 replay.
  All 2,304 single-origin occupied/empty patterns on a 3x3 open grid are
  checked against Manhattan distance to the nearest vacancy. This oracle
  excludes obstacles, piles and competing sources. A manual observe call
  allocates local refs outside the tick journal. Compare after equivalent
  observations on both sides when checking byte-identical checkpoints.

## Death and congestion in slots-v2

The original v1 study at 4f0783a remains selectable for exact replay. V2
changes death settlement and placement refusal for new scenes only.

- Death reserves the existing body position, including when inventory is empty.
  A dead body is an immobile four-slot container. Its items have
  `loc: { kind: "corpse", id: body.id }`. The starved event distinguishes
  contained IDs from dropped IDs. No new physical item is minted. The original
  item quantity, source IDs, tool state and recipe ledger survive. A corpse
  prevents movement into its cell and blocks tool reach through that cell.
  No decay, removal or resurrection rule exists. Even an empty corpse can
  permanently obstruct a corridor. A configured pile at that position stays
  in the terrain configuration but cannot accept new stock.
- All deaths are marked before displacement. Process in existing start-of-tick
  spatial order (z then x), then item insertion order. Each ground ID tries
  north, south, east, west once, using ordinary ground and pile limits.
  Living occupants can stand over items. Water, bushes, boundaries, full slots
  and all corpses exclude targets. A displaced item never moves twice in the
  phase. A greedy result can leave an item blocked even if a different priority
  could fit more. This is a candidate ordering, without a global search.
- A sealed one-cell world with a full backpack and a floor item has five IDs
  for four corpse slots. Strict exclusive occupancy cannot conserve them all.
  Proposed fallback pending confirmation: keep only the pre-existing blocked
  ground IDs in their existing slots. Emit crowding_blocked once per blocked ID,
  with no retry. Those slots can only drain. Worst case is a blocked four-slot
  pile plus four contained IDs under one corpse marker. No second corpse can
  enter that cell. Successful moves emit displaced with both coordinates.
- A visible corpse is a nearby marker of kind corpse. Investigation uses
  existing sense with pickup permission and Manhattan distance at most one,
  further restricted by contact and visibility. Only there can up to four
  contained entries appear with contained=true. Use self.take on a local item
  ref. Directional pickup only examines floor items. Recheck contact, grant,
  capacity and ownership at settlement with normal pickup arbitration.
  Neither a marker nor a stored item ref grants remote access.
- Ordinary placement does not push. A valid intervention whose target is full
  emits placement_refused and leaves its source intact. Other interventions
  and peers proceed. Malformed inputs still raise errors. No new active drop
  operation. V2 tests include SQLite recovery followed by a scripted native
  self.take, simultaneous deaths, refusal, permission revocation, movement,
  starvation after tool manufacture and journal replay.

## Shared limits and historical slots-v1 behavior

- One free ground ID per ordinary cell, four per marked cell, four per body.
  Existing default body capacity is four. Incompatible overrides fail validation.
  A raw material ID carries 1–64 units. Independent equal-type IDs stay separate.
  No new bundle, merge, split, or auto-retry. Moving a body leaves ground intact.
  Real tools have individual uses, recipes and input links. Berries stay single
  because the existing food ledger and eat operation count whole IDs.
- Initialization and checkpoint loading validate occupancy. Test-only add/drop
  interventions check before placement, after intent collection and before pickup.
  Transfer remains a test intervention. No creature gains remote access or a
  drop command. In v1 failed placements reject the tick. No partial v1 batch persists.
  Harvest and workshop outputs go to the body. Partial recipe deductions stay
  on the selected IDs. Generated IDs cannot overwrite an existing study item.
- Local observation still emits one local ref per visible item, with existing
  quantity and tool fields. Directional pickup with multiple targets remains
  ambiguous. Contact and conflict arbitration are unchanged. No global pile list
  enters the model view. The durable test uses two scripted native run replies,
  SQLite close/reopen and recovery. No model service, UI or performance claims.
- Historical v1 only. Death on a cell with enough space drops all held IDs there. Otherwise the
  experiment raises "Cell study unresolved: death overflow" and publishes no
  tick. This guard also applies when adjacent cells are free. It is a research
  boundary pending a decision. Repeating identical inputs would block all actors.
  A local spill rule would need explicit radius and tie order and still fails on
  a sealed map. A recoverable estate would need new ownership, observation,
  access and serialization rules plus a hard bound across repeated deaths.
  Existing invariants prohibit dead holders. No migration, deletion or spill.
- The study clones mutable live world state per tick and appends new history only
  after validation. This costs time and memory proportional to live state and
  changes nested object identities. Read state again after steps. External callback
  side effects and caller-owned VM state cannot be rolled back by world.stepTick.
  Use the transactional dispatcher for durable runs. Global history size, number
  of bodies, bush resources and visibility radius remain independent limits.
