# Opt-in hunger sensation projection (black-box satiety `S`)

- Branch: `research/genesis-hunger-projection-2027-01-01`
- Base commit: `cf6a3e355469fcdca9876c83c3c8f2d7560d638a`
- Environment: Windows, Node.js `v24.22.3`, built-in `node:sqlite`, offline deterministic tests only.
- Frozen conditions: Zero behavioral or mathematical changes to physiology, RC decay (`halfLife`), `berryNutrition`, capacity curve (`computeCapacity` keeps the exact `(50 - S) / 40` formula, referencing shared constant `HUNGER_THRESHOLD_S = 50` instead of literal `50`), energy `E`, lethal boundary (`S <= 10`), threshold value (`S < 50`), Wake/compiler slot rules, sleep/Dream, UI, VM/parsers (`genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs`), or frozen experiments. No external models, APIs, credentials, or network calls.

## Audited projection paths and stimulus semantics

1. **Direct `S` emission points (changed only under opt-in `hungerProjection: true`)**:
   - `genesis/creature-world.cjs` (`observe`): previously always emitted `self.S = me.S`.
   - `genesis/creature-logos.cjs` (`projectView`): previously always emitted `self.S = simObs.self.S`.
2. **Other Creature-facing paths (verified free of direct `S`, `sGain`, `halfLife`, `berryNutrition`, and time-to-starve)**:
   - `body.lastResult` in `creature-world.cjs` (`eat` emits `{ ok: true, op: "eat" }` or `{ ok: false, op: "eat", reason }`); `others` emits only `{ ref, dx, dz }`.
   - `normalizeReceipt` in `creature-logos.cjs` (`eat` emits `{ ok: true, op: "eat", tick }` or `{ ok: false, op: "eat", reason, tick }`).
   - `stepRuntime` in `creature-logos.cjs` passes `projectView` to both `actorPrograms` and VM `self.sense()`.
   - `projectLocalReadOnly` in `creature-dispatcher.cjs` feeds `projectView` to `reserve()` (both legacy `dispatchWake` and native `dispatchNativeWake` `user` messages stored in `head.nativeHistory` and `mock_service`).
   - `genesis/creature-native.cjs` required no edits.
3. **Passive `stimulus` semantics in `creature-dispatcher.cjs`**:
   - `tick(db, { stimulus })` only runs `detectLocalBushEdges(beforeView, afterView)` (berry count changes on visible bushes) to append `{ tick, ref, count }` to `head.sensedEdges[actorId]` and optionally supersede an in-flight `"sent"` Wake.
   - No hunger-crossing passive event or forced-Wake scheduler exists. Per scope, no new scheduler, passive hunger event, or forced-Wake policy was introduced. Hunger is represented solely as persistent `hungry: true` while `alive && S < 50`, and omitted otherwise.

## Minimal opt-in change

- `genesis/creature-world.cjs`: added `HUNGER_THRESHOLD_S = 50`, `isHungrySatiety(S)`, and boolean validation via `normalizeHungerProjectionConfig`; `computeCapacity` replaced literal `50` with shared constant `HUNGER_THRESHOLD_S = 50` (identical formula/output). When `config.hungerProjection === true`, `state.hungerProjection = true` is persisted in world checkpoints (loader enforces single-field consistency between `payload.hungerProjection` and `payload.config.hungerProjection`, rejecting accidental drift or single-field corruption even if the digest was recomputed), and `observe()` omits `self.S` and emits `hungry: true` iff `me.alive && isHungrySatiety(me.S)`. When omitted or `false`, `state`, `observe()`, and checkpoints retain identical legacy keys and values.
- `genesis/creature-logos.cjs`: `projectView(simObs, spawn, options = {})` supports opt-in `{ hungerProjection: true }` and respects upstream omission of `S` (stripping `S` and emitting `hungry: true` iff `alive && S < 50`). Added read-only `projectLocalView(runtime, bodyId, options = {})` cloning `state.refs` before calling `observe()`.
- `genesis/creature-dispatcher.cjs`: `projectLocalReadOnly` delegates to `logos.projectLocalView`; added read-only `inspectCreatureView(db, actorId)` returning the exact Creature-facing local `{ view, sensed }` pair so a human playing a Creature receives the same local perception while researchers keep `inspectStore(db)` with true internal `S`, `sAnchor`, `sAnchorTick`, `L`, `energyLedger`, `events`, and `journal`.

## Verification and reproduction

Run from the repository root:

```powershell
node --test genesis/tests/hunger-projection.test.cjs
node --test genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs
node --test genesis/tests/hunger-rc.test.cjs genesis/tests/intake.test.cjs
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/multicreature-continuous/check-replay.cjs
```

Observed results:

- `genesis/tests/hunger-projection.test.cjs`: **7/7 pass** (legacy preservation & validation, `S = 50` boundary / RC decay / dead omission / legacy-vs-opt-in world parity, hungry -> insufficient eat -> sufficient eat -> decay hungry parity across native Wake / VM `self.sense()` / `inspectCreatureView` in both `py` and `js`, already-full no redundant state, direct `self.S` probe fault + `.get("S")` / `"S" in v.self`, three-body independent run with ordinary failures + bush-edge `stimulus` + hunger-crossing non-interruption + real child-process reopen/`recover()` + single-field consistency check + exact `world.replay`, and Creature/public legal command isolation plus trusted-host full-archive resign counterexample).
- `genesis/tests/hunger-rc.test.cjs` + `genesis/tests/intake.test.cjs`: **17/17 pass**.
- `genesis/experiments/creature-bootstrap-repair/test_repair.cjs` + `test_integration_audit.cjs` + `test_boundary.cjs`: **31/31 pass**.
- `genesis/experiments/multicreature-continuous/check-replay.cjs`: **pass** (`settled: 18`, `successful: 15`, `eligible: 2`, `recovered: 1`, `eaters: 2`, `survivors: 2`).
- Core baseline suite (`native-run`, `persistent-runtime`, `creature-manufacture`, `unified-runtime`): **88/88 pass** (0 fail, ~48 s).

## Limits of evidence

- **Boundary scope: Creature isolation, not anti-host-tamper security**: Verified Creature-facing and ordinary public legal commands (VM `self.sense()`, key enumeration, `get`/`in`/index/`__proto__` probes, frozen observation mutation, action intents, native/legacy Wake replies, `projectView`/`projectLocalView(..., { hungerProjection: false })` on a `hungerProjection: true` world, and `inspectCreatureView`) cannot disable `hungerProjection` or read raw host state / `S`. By contrast, the checkpoint loader's single-field check (mutating only `payload.hungerProjection` with a recomputed digest fails closed with `Checkpoint hungerProjection mismatch`) only detects accidental drift or single-field corruption. Because checkpoints and the SQLite `head` envelope use unsigned SHA-256 digests with no independent trust anchor, a trusted host/researcher rewriting **both** `payload.hungerProjection` and `payload.config.hungerProjection` and recomputing all digests (`worldCheckpoint`, `runtimeCheckpoint`, SQLite `head`) cleanly loads the rewritten archive and re-exposes `self.S` (witnessed in test 7). This is **not** a security promise against host/researcher tampering—researchers already have direct access to internal `S` via `inspectStore(db)`—and no signing, encryption, or hidden physics was added.
- **Inference below `S = 50` is not hidden**: `E` and effective `C` remain existing visible concepts; this change omits direct private `S` (and `S` gain / time-to-starve), rather than attempting cryptographic secrecy against inferring `S` from `C` when `S < 50`.
- **Unmodified VM optional-attribute ergonomics**: because `genesis/experiments/logos-creature-boundary/vm.cjs` throws `Missing attribute` on missing keys in `GET_ATTR`, Creature programs check optional hunger via `v.self.get("hungry")` (supported in both `py` and `js`) or `"hungry" in v.self` (`py`), while `v.self.S` faults cleanly and `v.self.get("S")` returns `null`.
- **Offline scope**: no live LLM, network transport, UI implementation, slot-rule edits, or memory/compaction policy changes were tested.

## Unresolved threshold / notification decisions

1. **Hunger-crossing passive event / forced Wake**: currently no hunger-crossing edge event exists in `creature-dispatcher.cjs` (only bush-count edges via `detectLocalBushEdges`). Whether crossing `S < 50` (or a separate lower urgency threshold) should emit a queued passive edge or interrupt an in-flight Wake / future Sleep remains undecided.
2. **Onset vs urgency threshold**: `S = 50` marks the existing onset of capacity loss (`C < L`). A separate urgency/sleep-interrupt threshold (as sketched in `HUNGER.md` / `INTAKE.md`) has not been chosen for `creature-world.cjs`.
3. **Binary vs qualitative sensation tiers**: this slice emits only binary `hungry: true` while `alive && S < 50` (omitted when full or dead). Whether to expose coarse qualitative tiers (e.g., hungry vs starving) remains undecided.
4. **VM optional-attribute ergonomics**: whether to keep `get("hungry")` / `"hungry" in v.self` or later extend VM/surface syntax for optional fields belongs to a separate VM decision.

## Provenance

Original project research module additions across `genesis/creature-world.cjs`, `genesis/creature-logos.cjs`, `genesis/creature-dispatcher.cjs`, `genesis/tests/hunger-projection.test.cjs`, and this report. Adapted from internal project design documents `genesis/experiments/port-audit/{HUNGER.md,INTAKE.md,PROJECTION.md}` (keeping `S` private behind the body/Kernel boundary while preserving `E`, `C`, and researcher auditability) and compared against `SWM_HANDOFF`, `PZ_PARALLEL`, and `SWARM_STEP` (`REFERENCES.md`). No external code copied; no research citations placed in model prompts or Creature request payloads.
