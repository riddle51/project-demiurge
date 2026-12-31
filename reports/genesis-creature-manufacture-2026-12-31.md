# Genesis Creature Manufacture-and-Use Slice (2026-12-31)

- **Branch**: `research/genesis-creature-manufacture-2026-12-31`
- **Base commit**: `3b9780f91a2dea224006104b41f7d7d2ce344ed3` (published three-Creature six-decision replay)
- **Compared remote commits**:
  - `1c7618317b968569cc12f9fee2a6d32b862701e8` (`research/genesis-next-structural-gaps-2026-12-31`)
  - `355fdcbe56a689ceda7419b384e1627c699c636c` (`research/genesis-manufacturing-integration-2026-12-31`)
- **Verified environment**: Windows, Node.js `v24.22.3`, Python `3.11.9` (not invoked by JS modules or new tests; zero `python3` shell-out)
- **Execution mode**: fully offline; scripted/mock/offline inputs only; zero external inference, zero credentials, zero `main` merge, zero edits to `genesis/experiments/`, `genesis/world.js`, `genesis/vm.js`, `genesis/session.js`, `genesis/index.html`, or `demiurge/`.

---

## 1. Actual Execution Path Identified on `3b9780f`

The actual Genesis multi-Creature execution path starting from `3b9780f` (shared by `multicreature-continuous`, `multicreature-one-action`, `multicreature-short-program`, `multicreature-transfer`, `logos-behavior-validation`, and the sibling console branch `09ca241`) is:

- `genesis/experiments/creature-bootstrap-repair/sim.cjs` (world physics, tick phases, observer-local opaque refs, grants, RC satiety decay, energy ledger, contender-only spatial rotation, replay, invariants)
- `genesis/experiments/creature-logos-integration-audit/adapter.cjs` (stateless projection, intent translation, receipt normalization)
- `genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs` (unmodified Capability-Direct LOGOS bytecode compiler & resumable fuel-metered VM)

---

## 2. Four-Way Comparison

| Baseline | Runtime / Language | Crafting / Deferred Settlement | Callable Tool Instance & Reuse | Replay / Checkpoint | Status in This Slice |
| --- | --- | --- | --- | --- | --- |
| `genesis/world.js` + `genesis/vm.js` + `genesis/session.js` | 32×16×32 voxel device workbench (`lamp`, `cell`, `rover`, `card`), flat LOGOS/0 (`yield;`, int/bool only, no strings/dicts/methods) | None | None (write-once program `card` only) | Command journal + FNV-1a fingerprint | Untouched |
| `3b9780f`: `creature-bootstrap-repair/sim.cjs` + `adapter.cjs` + `logos-creature-boundary/vm.cjs` | 2D multi-Creature grid with Capability-Direct LOGOS (Py/JS frontends -> shared bytecode IR) | None (`adapter.cjs` strips `invoke`; `sim.cjs` rejects `invoke` as `invalid_op`) | None | `sim.replay()` journal replay; no runtime checkpoint | Untouched (SHA-256 frozen across 5 manifests) |
| Remote `1c76183`: `genesis/experiments/structural-gaps/hook/` | Temp-patched copy of `sim.cjs` (`hook.patch`), `bridge.cjs` (shells out to `python3` G21 `strict()`), plus isolated Python `kernel.patch` | Deferred SWM v2 patch in Python only; JS `hook.patch` binds stick+fiber in 1 tick after 3-state compile | `stick.bind(cord)` -> `hook.reap(bush)` (distance-2 cardinal clear midpoint, shares `harvestGroups`); no recipe registry/reuse or checkpoint | `sim.replay()` (no checkpoint serialization) | Reference design only; no `python3` shell-out or temp-patch copied |
| Remote `355fdcbe`: `demiurge/` Python SWM v2/v3 port | Old Python SWM runtime (`demiurge/kernel.py`, `checkpoint.py`, `rules.py`, `runtime.py`, `text_adapter.py`) | Opt-in `deferred_craft_settlement` on SWM v2/v3 with pinned `{signature, candidate, parts}`, `released=[]`, strict checkpoint re-validation | Python SWM tool items only; no Genesis/LOGOS integration | `demiurge/checkpoint.py` round-trip | Explicitly out of scope; not imported, edited, or revived |

---

## 3. Concrete Contradictions Isolated (Why Direct In-Place Patching Was Rejected)

1. **Two Unreconciled Genesis Worlds**: The non-experiment `genesis/world.js` (3D voxels, LOGOS/0 devices) has zero Creatures, satiety/lifecycle, inventory, foraging, opaque observer refs, or Capability-Direct LOGOS. The real multi-Creature runtime lives exclusively under `genesis/experiments/`.
2. **Frozen Manifest Lock-In**: Five closed experiment manifests (`logos-behavior-validation`, `multicreature-transfer`, `multicreature-short-program`, `multicreature-one-action`, `multicreature-continuous`) pin the exact LF SHA-256 digests of `creature-bootstrap-repair/sim.cjs`, `creature-logos-integration-audit/adapter.cjs`, and `logos-creature-boundary/{vm,world,parse_py,parse_js}.cjs`. In addition, `test_integration_audit.cjs` (Adapter 3) explicitly asserts `adapter.cjs:translateIntent` strips `invoke` payloads and `sim.cjs` returns `invalid_op`.
3. **Monolithic `sim.stepTick` + `verifyInvariants`**: Unmodified `sim.stepTick` rejects distance-2 harvests before `orderContenders`, and its `verifyInvariants` throws on any non-berry `loc.kind` outside `body|ground` or any new non-berry item type. Wrapping `sim.stepTick` externally cannot truthfully settle simultaneous distance-2 hook vs distance-1 bare-hand contention, deferred multi-tick crafting, or exact unit conservation.

### Minimal Architectural Decisions Left to Scarlett (Not Decided Here)

1. Whether and when to unify the 2D multi-Creature runtime (`genesis/creature-world.cjs`) with the 3D voxel workbench (`genesis/world.js`) or keep them separate runtimes.
2. Whether to adopt `genesis/creature-world.cjs` + `genesis/creature-logos.cjs` as the single successor runtime (retiring frozen `sim.cjs`/`adapter.cjs` from future live work while leaving archived experiments untouched).
3. Whether to authorize any live model compiler/transport wiring (`Qwen3.7-Flash` / `Luna High`) behind the 3-state boundary (`accept`/`clarify`/`reject`).
4. Whether future formal manufacturing should remain `harvest_hook`-only or expand the allowed step/output DSL beyond `shape`/`bind` and `reap`.

---

## 4. Smallest Grounded Integration Selected

Instead of creating a parallel simulator, editing frozen experiments, or reviving Python SWM, this slice promotes the repaired multi-Creature runtime and LOGOS adapter into two canonical Genesis modules alongside **unmodified** `logos-creature-boundary/{vm,parse_py,parse_js}.cjs`:

- **[genesis/creature-world.cjs](../genesis/creature-world.cjs)**:
  - **Default mode (`manufacturing` off)**: preserves exact behavior, observation keys, journal format, energy ledger, ref prefixes, `invoke` rejection (`invalid_op`), and fingerprints of `creature-bootstrap-repair/sim.cjs` (exact parity with `3b9780f` `replay.json` and Exp 4 `1e39c8ce` / `c748e8b3`).
  - **Opt-in `manufacturing` mode**:
    - Exact unit-quantity items (`qty`), `loc.kind === "crafted_into"` back-reference conservation, `tool` binding (`harvest_hook`, `methods: ["reap"]`, `reach: 2`, `uses`, optional `maxUses`), and `craftedFrom` provenance.
    - Pure-JS RFC 8259 strict JSON parser (`parseStrictJson`, byte cap 4096, nesting cap 16, duplicate-key and forbidden-key rejection, zero `python3` shell-out) and 3-state offline compiler validation (`validateCompilerReply`: `accept` / `clarify` / `reject` / `invalid_reply` / `illegal_method` / `illegal_function` / `invalid_material_inputs`).
    - Settled failure rule: every failed `propose` (missing materials, invalid declaration, duplicate input, inaccessible/rival item, unauthorized, `provider_rejected`, `clarify`, malformed/duplicate-key reply, `illegal_method`, `illegal_function`, compiler mismatch, recipe conflict) and every failed `craft` (unknown recipe, wrong/missing materials) consumes normal action duration (`proposeDuration` / `craftDuration`) with `isReady === false` and `not_ready` rejection on intermediate ticks, while causing zero material change, output, or recipe registration.
    - Deferred atomic settlement: admissible `propose`/`craft` starts a pinned `{ candidate, parts }` job (zero upfront deduction, output, or recipe). At `due`, completion atomically re-verifies `alive`, `grants.make`, `compatibleRecipe`, exact pinned `itemId`/`type`/`qty` with **zero implicit substitution**, and bag capacity; then consumes exact quantities, registers/reuses the canonical recipe once, and mints the callable `harvest_hook` instance once. Same-tick incompatible candidates resolve via existing contender-only spatial rotation (`orderContenders`), registering once and interrupting losers with `recipe_conflict`. Starvation clears the job with `released: []` so original unconsumed items drop naturally without duplication.
    - Callable use: `hook.reap(bush)` checks `grants.use && grants.harvest`, held hook ownership, `maxUses`, and clear cardinal distance-2 midpoint (not water, not occupied); contenders enter the **exact same `harvestGroups` + `orderContenders`** queue as bare-hand `harvest` with zero priority. Losing a subsequent harvest contest leaves the hook instance, bindings, and recipe intact.
    - Deterministic replayable interventions (`revoke_grant`, `transfer_item`, `drop_item`, `add_item`, `reduce_qty`, `set_satiety`) recorded in `journal` for exact `replay()`.
    - World checkpoint (`saveCheckpoint`/`loadCheckpoint`, `genesis.creature.checkpoint.v1`) with SHA-256 digest and strict re-validation of all persisted recipes and active `craft`/`cooldown` jobs even when the digest is recomputed.
- **[genesis/creature-logos.cjs](../genesis/creature-logos.cjs)**:
  - Reuses **unmodified** `genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs` (zero VM or parser edits).
  - Default mode emits identical views/translations as `adapter.cjs`.
  - Opt-in manufacturing mode projects `self.workshop`, item `qty`, tool `methods`/`uses`/`reach`/`maxUses`, and `self.busy`/`self.busyUntil` (no global `self.recipes` catalog and no `recipeRef` on observed items); normalizes nested `{ item: <handle>, qty }` args to ref strings inside `translateIntent`; exposes `made.reap(bush)` and `made.recipe.craft(...)` (with exact content-derived `recipeRef` and local usage info) directly from the discovering/crafting Creature's settled receipt; keeps the VM suspended in `awaiting_settlement` while `!world.isReady(state, body.id)` and delivers receipts strictly on settlement.
  - Full runtime checkpoint (`saveRuntimeCheckpoint`/`loadRuntimeCheckpoint`, `genesis.creature.runtime_checkpoint.v1`) serializing world checkpoint plus VM frames/stack/counters (with `Object.create(null)` locals dicts, `__logos_self__` sentinel rejection, and source recompilation on load).

---

## 5. What Is Real vs. What Is Not Real

| Real in This Slice | Not Real / Out of Scope |
| --- | --- |
| Deterministic Genesis multi-Creature physics, energy/satiety decay, and unit-level conservation in `genesis/creature-world.cjs` | No live LLM inference (`Qwen3.7-Flash` or `GPT-6 Luna High`); compiler boundary uses scripted/mock offline callbacks only |
| Exact parity with `3b9780f` `multicreature-continuous/replay.json` and Exp 4 (`1e39c8ce`, 6/6 ID permutations `c748e8b3`) | No open-ended natural-language synthesis or arbitrary tool generation (DSL restricted to `shape`/`bind` -> `harvest_hook`/`reap`/`bush`/reach `2`) |
| Unmodified Capability-Direct LOGOS execution (`parse_py.cjs`, `parse_js.cjs`, `vm.cjs`) with identical Py vs JS execution | No integration into 3D voxel `genesis/world.js`, `genesis/vm.js`, `genesis/server.cjs`, or `genesis/index.html` console UI |
| Deferred multi-tick crafting, paired same-duration failure controls, per-tick eligibility, no implicit substitution, peer isolation | No live transport, credentials, billing, or external scheduler |
| Callable `harvest_hook` instance competing fairly against bare-hand `harvest`; recipe reuse by self & sibling with 0 extra compiler calls | No new ecology, lifecycle, sleep/dream/compact hooks, personalities, or multi-step repair/disassembly mechanics |
| Mid-craft runtime checkpoint save/restore matching uninterrupted runs & rejecting tampered capabilities/reach/parts/signatures | No crash-durable external database, power-loss fsync testing, or hostile multi-tenant sandboxing |
| Zero edits to frozen experiments; all 5 `MANIFEST.json` SHA-256 digests unchanged | No merge to `main`, no update to `demiurge/` Python SWM port |

---

## 6. Verification & Reproduction

Run from repository root (Windows PowerShell 5.1, Node.js `v24.22.3`, offline):

```powershell
node --test genesis/tests/creature-manufacture.test.cjs
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/multicreature-continuous/check-replay.cjs
node genesis/experiments/multicreature-continuous/reach.cjs
node --test genesis/tests/kernel.test.cjs genesis/tests/card.test.cjs genesis/tests/relay.test.cjs genesis/tests/service.test.cjs genesis/tests/action-boundary.test.cjs genesis/tests/intake.test.cjs genesis/tests/hunger-rc.test.cjs genesis/tests/observation.test.cjs genesis/tests/renderer.test.cjs
```

### Verified Results (this run)

- `genesis/tests/creature-manufacture.test.cjs`: **32/32 pass** (0 fail) covering:
  - Baseline parity (`1a`–`1c`): exact `3b9780f` 6-round + T13 replay, Exp 4 Py/JS/single (`1e39c8ce`) & 6/6 ID permutations (`c748e8b3`), default `invoke` refusal, grants, and `vis=0` opacity.
  - Paired same-duration controls & per-tick eligibility (`2a`–`2c`): 16 early-failed `propose` cases (2-tick control), 2 early-failed `craft` cases (3-tick control), deferred-start intermediate ticks (`not_ready` refusal, zero upfront change, exact peer isolation).
  - Exact materials/quantities & conservation (`3a`–`3c`): single-unit `crafted_into` + death drop, multi-unit remainder (`stick 3->2`, `fiber 2->crafted_into`), full-bag capacity refusal, forged-method rejection, bound-fiber reuse rejection.
  - Competing possession & peer isolation (`4a`–`4e`): ground stick pickup race (`offset=0,1`), mid-craft transfer + replacement fiber (`inaccessible`, zero substitution), partial qty reduction + spare fiber (`invalid_material_inputs`, zero substitution), late `grants.make` revocation & starvation (`released: []`), same-tick competing incompatible recipes (`recipe_conflict`, zero-callback replay verified).
  - Manufacture, instance use, contest loss & reuse via LOGOS (`5a`–`5e`): end-to-end Py & JS equivalence, bare-hand vs hook contest (`offset=0,1`, losing does not invalidate hook/bindings/recipe), reach/LOS/grant negative controls, self & sibling recipe reuse (1 total compiler call including replay validation, independent `uses` counters).
  - Checkpoint recovery (`6a`–`6c`): mid-craft round-trip matching unchanged execution across completion/use/reuse, interruption, and recipe conflict; tamper rejection for `method: "teleport"`, `reach: 5`, duplicate `parts`, and forged `signature` even with recomputed SHA-256 digests.
  - Audit repairs (`7a`–`7f`): throwing compiler (Error and non-Error) settles timed `compiler_error` with zero raw payload leakage and matching peer/control progression; invalid replies record closed normalized refusal codes only; nondeterministic/blocked alternate compilers are never invoked during replay and missing `compilerDecisions` fails closed; same-tick `A throw + B accept + C harvest` and incompatible competing candidates replay cleanly with callbacks blocked; checkpoint restart continues with a blocked compiler (0 post-restart calls) and rejects tampered `journal[*].compilerDecisions` even with recomputed digests; frozen request isolation, no busy duplicate compile, and re-entrant `stepTick` caught cleanly as `compiler_error`.
  - Local recipe knowledge exposure boundary (`8a`–`8d`): no `recipes` catalog or `recipeRef` in `observe()`/`projectView()` while physically observed ground/held tools remain usable via `methods`/`uses`/`reach`/`maxUses`; explicit acquired exact `recipeRef` reuses registered recipe with 0 compiler calls while guessed/wrong/mismatched queries consume default `craftDuration` (not leaking a custom recipe duration) and leak zero remote recipe metadata; independent identical rediscovery deduplicates globally in `state.recipes`; independent conflicting rediscovery fails cleanly without leaking remote `maxUses` or `recipeRef`.
- Frozen experiment suites (`test_repair.cjs`, `test_integration_audit.cjs`, `test_boundary.cjs`): **31/31 pass** (0 fail).
- `multicreature-continuous/check-replay.cjs`: **pass** (`totals: [38139, 22144, 2866, 2392, 41005]`, `costCNY: 0.00637756`, `settled: 18`, `successful: 15`, `eligible: 2`, `recovered: 1`, `eaters: 2`, `survivors: 2`).
- `multicreature-continuous/reach.cjs`: **pass**.
- Core Genesis tests (`kernel`, `card`, `relay`, `service`, `action-boundary`, `intake`, `hunger-rc`, `observation`, `renderer`): **72/72 pass** (0 fail).
- All 5 frozen `MANIFEST.json` LF SHA-256 checks: `logos-behavior-validation` **12/12**, `multicreature-transfer` **14/14**, `multicreature-short-program` **16/16**, `multicreature-one-action` **15/15**, `multicreature-continuous` **20/20** `MATCH`.

### Limits of Evidence

- All compiler verdicts, proposals, and test interventions are deterministic offline scripts/mocks; they prove runtime contract enforcement, not model reliability, natural-language understanding, or spontaneous tool invention.
- `genesis/build.cjs --check` was not expected to pass on untouched Windows CRLF checkouts; `genesis/index.html` and `genesis/build.cjs` were left completely untouched.
- Independent audit is pending; stop after this local-knowledge boundary commit.

---

## 7. Audit Repair Addendum (Post-`e0f8b50`) & Local Recipe Knowledge Boundary (Post-`2a2b415`)

An independent Sonnet audit of local commit `e0f8b50` reproduced `22/22` tests plus `300` scripted random 25-tick runs (`134` hooks, zero invariant/replay/checkpoint divergences), and identified two structural failures repaired on this branch without changing default mode, frozen artifacts, global recipe exposure, or material/time semantics:

1. **Throwing compiler broke tick/journal atomicity**: `stepTick` previously pushed `journalEntry` before Phase 3 and did not catch exceptions thrown by `options.compile`, leaving `journal.length > state.tick` and energy spent without advancing `state.tick`.
   - **Repair ([genesis/creature-world.cjs](../genesis/creature-world.cjs))**: wrapped `stepTick` with an `activeStepping` `WeakSet` re-entrancy guard; froze the compiler request (`deepFreeze`); wrapped `options.compile(request)` in `try/catch` normalizing any throw to the closed refusal `{ status: "refused", reason: "compiler_error" }` (never storing raw exception text, stack traces, or raw replies) and settling normal `proposeDuration` failure while peers and clock advance; deferred `state.journal.push(journalEntry)` until after settlement and clock advance.
2. **Replay and `runCreatureLogos` re-invoked `compile`**: `replay()` previously forwarded `options.compile` into `stepTick`, allowing nondeterministic alternate replies to diverge and duplicating external provider calls during validation/replay.
   - **Repair ([genesis/creature-world.cjs](../genesis/creature-world.cjs), [genesis/creature-logos.cjs](../genesis/creature-logos.cjs))**: recorded validated authoritative per-tick decisions in `journalEntry.compilerDecisions` (only when manufacturing is enabled and at least one actor reached the compiler stage; closed set `COMPILER_REFUSAL_REASONS` or validated `{ status: "accept", candidate }`), made `replay()` strictly ignore callbacks (`replayMode: true`) and fail closed if a `propose` decision is missing, removed `{ compile }` from `runCreatureLogos`'s replay validation call, and re-validated `journal[*].compilerDecisions` on `loadCheckpoint()` even when digests are recomputed.

Publication status: committed locally only on `research/genesis-creature-manufacture-2026-12-31` (no push and no `git config` email modification, preserving GH007 privacy protection).

### Local Recipe Knowledge Boundary (Scarlett Approved, Separate Commit After `2a2b415`)

Per Scarlett's explicit approval (`"同意，配方知识局部获得"`), the Creature-facing global recipe catalog was removed without creating any teaching, memory, communication, authorization mechanic, or per-Creature knowledge database:

- **Internal global deduplication preserved**: `state.recipes` keeps canonical recipe registration and deduplication in `genesis/creature-world.cjs` (with canonical `recipeRefFor(signature)` collision checking in `verifyInvariants`).
- **No catalog or tool `recipeRef` leak**: `observe()` and `projectView()` no longer emit `obs.recipes`, `self.recipes`, or `recipeRef` on held or ground items. Locally visible physical tool instances continue exposing `methods`, `uses`, `reach`, and `maxUses` under existing physical observation permissions.
- **Content-derived exact identifier & local receipt only**: registered recipes are addressed by `recipeRefFor(signature) = "rcp-" + sha256Hex(signature).slice(0, 16)` (replacing sequential `rcp-N` refs). Only the discovering/crafting Creature's completion receipt (`lastResult` / `normalizeReceipt`) returns `recipeRef`, `recipeId`, and local usage info (`inputs`, `steps`, `duration`, `outputKind`, `methods: ["craft"]`).
- **Exact execution without metadata leakage**: any Creature supplying an exact acquired `recipeRef` with valid materials can execute `workshop.craft(recipeRef, inputs)` (or `made.recipe.craft(inputs)`). Failed queries, missing/guessed IDs, and wrong-material calls consume default `craftDuration` (never revealing a remote recipe's custom duration) and emit zero remote recipe metadata.
- **Independent rediscovery**: another Creature independently inventing an identical recipe deduplicates against `state.recipes` (`reused: true`, same `recipeRef`); conflicting rediscovery fails with `recipe_conflict` without leaking the existing recipe's `maxUses` or `recipeRef`.

---

## 8. Provenance (per `AGENTS.md`, keys in `REFERENCES.md`)

- **Adapted from**: `genesis/experiments/creature-bootstrap-repair/sim.cjs` (`480c969528af5bb0675ff53ecc731bef16c8a74a`), `genesis/experiments/creature-logos-integration-audit/adapter.cjs` (`f63fd713e8e7454d7b9c19773f81bf3fd04b5253`), `genesis/experiments/structural-gaps/hook/{hook.patch,run.cjs,test.cjs}` and `hook/atomic/{test.cjs,kernel.patch}` (`1c7618317b968569cc12f9fee2a6d32b862701e8`), and `demiurge/{kernel,checkpoint,rules}.py` (`355fdcbe56a689ceda7419b384e1627c699c636c`, design concepts re-implemented natively in JS with zero Python SWM import).
- **Reused unmodified**: `genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs` (`040f092bd30b212e86d1be48236653fbd0a71558`).
- **Inspired by**: `SWARM_STEP` (bounded deterministic tick execution and fuel preemption), `TOONTALK_LOGO` (world-object capability carriers), `PZ_PARALLEL` (simultaneous start-of-tick observation and atomic step settlement), `WOT_TD11` (uniform method affordance discovery), `PTC_ANTHROPIC` (bounded local execution), and `MLIR_FULL` (fail-closed validation).
- **Compared against**: `SWM_HANDOFF`, `genesis/world.js`, `genesis/vm.js`, `genesis/session.js`, `genesis/experiments/multicreature-continuous/replay.json` (`3b9780f`).
- **Original work**: canonical promoted modules (`genesis/creature-world.cjs`, `genesis/creature-logos.cjs`), pure-JS strict JSON parser, runtime checkpoint serialization, 22-test acceptance suite (`genesis/tests/creature-manufacture.test.cjs`), and this report. Zero third-party code or external assets added.
