# Genesis Multi-Creature Starting Environment & Feasibility Audit (2027-01-01)

- **Branch**: `research/genesis-world-feasibility-2027-01-01`
- **Base commit**: `32c47b9` (`Validate persistent single-owner mock Creature runtime and recovery`)
- **Runtime under test**: unmodified promoted `genesis/creature-world.cjs`, `genesis/creature-logos.cjs`, `genesis/creature-dispatcher.cjs`, and unmodified `genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs`
- **Environment**: Windows, Node.js `v24.22.3`, offline deterministic mocks only
- **Scope**: zero real model calls, zero credentials, zero network, zero push or `main` merge, zero edits to promoted runtime, frozen experiments, `demiurge/`, `REFERENCES.md`, or `AGENTS.md`

---

## 1. Executive Summary

1. **Prior `3b9780f` `multicreature-continuous` left `C` with no accessible food at tick 2 under frozen rules**: the reconstructed tick-2 state exact-matches frozen `replay.json` (`status.world.rounds[1].world`) with all three finite berries held by `A`/`B`, `0` on bushes, `0` on ground, and `regenEvery: 0`. Under frozen rules (no transfer/drop action, finite supply) and assuming `A`/`B` do not starve and drop berries before `C` dies at tick `12`, all **6 tested** post-tick-2 `C` policies starve at tick **12** (not an exhaustive enumeration of all legal sequences). The `reach.cjs` cooperative counterfactual dies at **`A=16, B=17, C=16`** (all alive at tick `13`); a minimal delayed 1-berry witness (eating at opening tick `11`) and the 1-berry eat-tick bound (`eatTick ∈ 0..11`) cap 3/3 joint survival below tick **22** (all dead by tick `22`).
2. **A symmetric `9×5` cross environment repairs post-loss access without forcing tool invention**: each seat starts seeing two opposite cardinal distance-2 bushes (`bush-c` shared hub + one private outer bush), one `stick`, one `fiber`, and zero blocking peers. Pure bare-hand foraging sustains **3/3 alive through tick 24** with zero compiler calls, while the same greedy `A` double-harvest still leaves `B` and `C` reachable food to eat and survive past tick 13.
3. **Tools create exact, falsifiable tradeoffs rather than unconditional wins**: across `N` harvests and `K` cardinal switches with craft duration `d` and `m` extra material-fetch moves, `ΔE = handE - hookE = 4K - 1 - 2m` and `ΔT = handTicks - hookTicks = 2K - (1 + d) - m` (at `d=3, m=0`: 1 bush `6 vs 7 E` hand dominates; 2 bushes `10 vs 7 E` Pareto tradeoff; 3 bushes `16 vs 9 E` ties ticks; 4 bushes `22 vs 11 E` and `15 vs 13 t` hook dominates both).
4. **Two critical constraints of `32c47b9` shape any live test**: (a) distance `1` (`<= contact`) is allowed directly, whereas extended distance-`2` `reap` requires cardinal alignment, a passable midpoint (`terrain !== "w"`, no bush), and an unoccupied midpoint at start of tick (`!startOccupied`) — so hooks cannot bridge water, bushes, or Creatures; and (b) single-action Wakes through `creature-dispatcher.cjs` pay a 1-tick `RETURN` gap per action (`2` ticks/action). With **minimal compiler latency** (`+0` past `craftDuration=3`, `admit=6, due=7`), the 5-step single-action hook path **survives** at `halfLife=4` (meal opening tick `10` / settled `11`). The `RETURN` gap **plus `+2` ticks of compiler delay** (`admit=9`) causes tick-`12` starvation at `halfLife=4`, while surviving at `halfLife=6` (meal opening tick `12` / settled `13`, `5` ticks before tick-18 death).
5. **Map impossibility is cleanly separated from hand-authored policy failure patterns**: paired fixtures isolate map-impossible configurations (`3b9780f` post-tick-2 under frozen rules, water-blocked midpoint, missing-fiber crafting, `S0=14`, `E=3`) from order sensitivity and hand-authored policy failure patterns on the exact same feasible map (`S0=24` craft-first vs bare-hand-first, premature ground-item `propose`, stubborn depleted-bush polling, compiler `clarify`/`reject` with bare-hand fallback).

---

## 2. Audit of Implemented World Rules (`32c47b9`)

| Mechanism | Implemented Rule | Operational Consequence |
| --- | --- | --- |
| Satiety decay (RC) | `S(t) = sAnchor * 2^(-(t - sAnchorTick) / halfLife)`, death iff `S <= 10`, capacity `C = L * (1 - clamp((50 - S)/40, 0, 1))` | `S0=80, halfLife=4 -> ceil(4*log2(8)) = 12` ticks; `halfLife=6 -> 18` ticks. With berry `s=45` (max `S=100`), steady-state survival requires eating at least every `P <= 10` ticks (`h=4`) or `P <= 15` ticks (`h=6`). |
| Action & energy costs | `wait` / `__idle__`: `0 E`; `pickup`/`harvest`/`eat`/`propose`/`craft`/`reap`: `1 E`; `move`: `2 E` (`sliceCost=1` + `moveCost=1`). Default `proposeDuration=2`, `craftDuration=3`. | Moving 2 tiles (`4 E, 2 t`) costs more than 1 stationary `reap` (`1 E, 1 t`) once the hook exists. |
| Extended reach (Reach/LOS Theorem) | Distance `<= contact` (`1`) is allowed directly. Distance `2` requires cardinal alignment plus `passable(state, mx, mz) && !startOccupied.has(posKey(mx, mz))` | Distance-`1` `reap` works like bare-hand contact; distance-`2` hooks **cannot** reach across water `"w"`, bushes, or Creatures occupied at start of tick. Every distance-`2` hook-reachable bush is already topologically walkable bare-hand; occupied midpoints act as live counterplay (`reason: "inaccessible"`). |
| Material & recipe scope | `harvest_hook` only (`method: "reap"`, `target: "bush"`, `reach: 2`, `steps ⊆ {shape, bind}` containing `bind`, inputs `stick >= 1`, `fiber >= 1`). Optional `maxUses ∈ [1, 16]`. | No `drop`, `give`, repair, disassembly, or messaging action exists. Recipes are deduplicated internally in `state.recipes` and addressed by content-derived `recipeRef` (`rcp-<16 hex>`), emitted only in the discovering/crafting Creature's receipt. |
| Dispatcher scheduling | `isVmActive` stays `true` on the tick after a single-action `return ...` settles until `RETURN` executes on the next tick. | Multi-action LOGOS runs 1 action/tick; single-action-per-Wake through `creature-dispatcher.cjs` takes **2 ticks/action**. |
| Nested-`self` VM constraint | `validateProcSerializable` rejects `SELF_SENTINEL` left on `proc.stack` across tick suspension. | Nested suspending calls such as `self.eat(self.take(b))` fault `unsupported_vm_value`. Intermediate receipts must be assigned to a local variable first (`b = h.reap(bush)` then `self.eat(b)`). |
| Contention & determinism | Simultaneous start-of-tick snapshot; `harvestGroups` shared equally by bare-hand `harvest` and hook `reap` via contender-only `(startZ, startX)` + per-target conflict counter rotation. | Losing a harvest contest does not break the hook, bindings, or recipe. `world.replay(cfg, state.journal)` reproduces state with zero compiler callbacks. |

---

## 3. Candidate Starting Environment (`9×5` Symmetric Cross)

Defined in [world-feasibility-fixtures.cjs](../genesis/tests/world-feasibility-fixtures.cjs) (`candidateCrossConfig`).

```text
z\x  0  1  2  3  4  5  6  7  8
0    .  .  .  .  N  .  .  .  .    N = bush-n (4,0), berries=1, max=1, regen=12
1    .  .  .  .  f  .  .  .  .    f = fiber-A (4,1)
2    .  .  .  s  A  .  .  .  .    s = stick-A (3,2), A = (4,2)
3    .  .  s  .  .  .  s  .  .    s = stick-B (2,3), stick-C (6,3)
4    W  f  B  .  C0 .  C  f  E    W = bush-w (0,4), C0 = bush-c (4,4, regen=6, max=2), E = bush-e (8,4)
```

*(Ascii key: `B=(2,4)`, `C=(6,4)`, `fiber-B=(1,4)`, `fiber-C=(7,4)`. Defaults: `visibility=2`, `contact=1`, `halfLife=4`, `S=80`, `E=40`, `baseCapacity=4`, `berryNutrition={e:20,s:45}`, `manufacturing={enabled:true, proposeDuration:2, craftDuration:3}`, `initialConflictOffset=0`.)*

- **Exact tick-0 symmetry (`2a`)**: every Creature sees exactly two opposite cardinal distance-2 bushes (`bush-c` plus its own outer bush), one `stick` and one `fiber` at distance 1, zero blocking peers, and zero `recipes` / `recipeRef` fields (checked via `hasNoRecipeLeak`).
- **No forced invention (`2b`)**: pure bare-hand patrolling sustains 3/3 alive through tick 24 (`craftsCompleted=0`, `compileCalls=0`).
- **Tested single-bush camper threshold strategies (`2c`, no optimality claim)**: camping solely on an outer `regenEvery=12` bush gives `eatThreshold=100` -> meals at opening ticks `[2, 13]`, starved tick **25**; `eatThreshold=16` -> meals `[10, 19, 28, 37]`, starved tick **49**; independently verified lower-threshold counterexample `eatThreshold=12` and `eatThreshold=13` -> meals `[11, 21, 31, 41, 51, 61]`, alive through tick `71`, starved tick **72** (no optimum is claimed).
- **Label invariance at `labelInvariant` fingerprint granularity (`4d`)**: across all `3! = 6` ID permutations of `["A","B","C"]`, `world.fingerprint(state, { labelInvariant: true })` yields exactly **1** unique fingerprint for both pure bare-hand and mixed hook+bare-hand cohorts. That fingerprint covers `tick`, sorted spatial body/bush/ground-item state, `stats`, and sorted `recipes` signatures; it intentionally omits body IDs and actor-ID-keyed event logs or ref tables.

---

## 4. Exact Tradeoff Analysis (Verified Against Runtime)

Closed-form formulas for `N` harvests, `K` cardinal switches between distance-2 bushes, craft duration `d=3`, and `m` extra material-fetch moves (`includeEats=true`):

- `handE = 2 + 4K + 2N`, `handTicks = 1 + 2K + 2N`
- `hookE = 3 + 2m + 2N`, `hookTicks = (2 + d) + m + 2N`
- `ΔE = handE - hookE = 4K - 1 - 2m`, `ΔT = handTicks - hookTicks = 2K - (1 + d) - m`

| Case (`tradeoffHubConfig` / `candidateCrossConfig`) | Hand (`E / t`) | Hook (`E / t`) | Comparison |
| --- | --- | --- | --- |
| 1 bush, 2 berries (`K=0, N=2, m=0`) | `6 E / 5 t` | `7 E / 9 t` | Hand dominates both (`-1 E, -4 t`) |
| 2 opposite bushes (`K=1, N=2, m=0`) | `10 E / 7 t` | `7 E / 9 t` | Pareto tradeoff (Hook `-3 E, +2 t`) |
| 3 separated bushes (`K=2, N=3, m=0`) | `16 E / 11 t` | `9 E / 11 t` | Hook ties ticks, saves `7 E` |
| 4 cardinal bushes (`K=3, N=4, m=0`) | `22 E / 15 t` | `11 E / 13 t` | Hook dominates both (`-11 E, -2 t`) |
| Remote stick `m=2`, `K=1, N=2` | `10 E / 7 t` | `11 E / 11 t` | Hand becomes cheaper again (`+1 E` penalty for hook) |
| Remote stick `m=2`, `K=2, N=3` | `16 E / 11 t` | `13 E / 13 t` | Hook reclaims `-3 E` advantage |
| Tight energy, 18-tick / 4-meal witness (`E0=8, e=2`, 2 bushes `regen=6`) | `3 meals, E=0, spent=14` (`no_energy` stall) | `4 meals, E=5, spent=11` (`uses=4` at tick 18) | Within this 18-tick / 4-meal witness, hook avoids the `no_energy` stall (`-2 + 2 = 0` net E per reap+eat cycle; no indefinite survival claim) |
| Post-loss contention agility (`offset=1`, `bush-c` loss at tick 5) | acquire at tick `8` (settled `9`, lag `4`, `5 E`), eat settled `10` | acquire at tick `6` (settled `7`, lag `2`, `1 E`), eat settled `8` | Hook saves `2` ticks and `4 E` on retarget; midpoint peer at `(4,3)` blocks `reap` (`inaccessible`) |

*(All `world-feasibility.test.cjs` witnesses match these numbers exactly with `assert.deepEqual(world.replay(cfg, state.journal), state)`.)*

---

## 5. Distinguishing Map Impossibility vs. Hand-Authored Policy Failure Patterns vs. Legal Pathways

| Category | Fixture / Test | Observed Outcome on `32c47b9` |
| --- | --- | --- |
| **Map-impossible (under frozen rules & non-drop assumption)** | `1a` (`3b9780f` post-tick-2 prefix) | Reconstructed tick-2 state exact-matches frozen `replay.json` (`status.world.rounds[1].world`): `0` bush berries, `0` ground berries, `3` held by `A`/`B`, `regenEvery=0`. With no transfer/drop rule and `A`/`B` waiting without starving/dropping before tick `12`, all **6 tested** `C` policies starve at tick `12` (not an exhaustive enumeration of all legal sequences). |
| **Finite-supply horizon bound** | `1b` (`3b9780f` finite 3 berries) | Cooperative `reach.cjs` witness keeps `3/3` alive at tick `13` and actually dies at **`A=16, B=17, C=16`**. Exhaustive 1-berry eat-tick calculation (`eatTick ∈ 0..11`, `S0=80, h=4, s=45`) caps death at tick **`22`** (achieved at `eatTick = 10, 11`), confirmed by a minimal delayed-eat witness (all 3 harvest distinct bushes at tick `0`, eat at opening tick `11`, die at tick `22`). No optimality claim beyond that 1-berry bound. |
| **Map-impossible** | `2e-i` (`waterMidpoints: true`) | Distance-`2` hook `reap` across water fails `inaccessible` (`uses=0`); bare-hand move fails `blocked`. |
| **Map-impossible (craft only) vs. survival** | `2e-ii` (`omitFiber: true`) | 2-stick `propose` fails `missing_materials` over `2` ticks (`0` compiler calls); because `A` idles afterward in that run, `A` starves at tick `12` leaving **`B`/`C` alive (`2/3` at tick `15`)**. A paired **all-bare-hand control** on the identical fiber-free map sustains **`3/3` alive through tick `24`** (`0` compiler calls, `>= 2` meals each). |
| **Map-impossible** | `2e-iii` (`S0=14`) & `3c` (`E=3`) | Both bare-hand and hook fail before meal 1 (`S0=14` starves tick `2`; `E=3` stalls on `no_energy`). |
| **Policy / order sensitive** | `2e-iii` (`S0=24`) & `3c` (`E=4`, 1 bush) | Bare-hand-first succeeds (`S0=24` survives; `E=4` eats meal 1); craft-first fails (`S0=24` starves tick `6`; `E=4` stalls `no_energy`). |
| **Hand-authored policy failure pattern (feasible map)** | `5c` F1 (premature ground `propose`) | `A` fails `inaccessible` over `2`-tick cooldown (`0` compiler calls); `B`/`C` unaffected. |
| **Hand-authored policy failure pattern (feasible map)** | `5c` F2 (stubborn depleted polling) | `C` repeatedly hits `depleted` on `bush-c` and starves at tick `12` while `bush-e` still holds `berries >= 1`. |
| **Compiler refusal + recovery** | `5c` F3 (`clarify` / `reject`) | `A` pays `2`-tick cooldown + `1 E` (`0` recipes/tools), falls back bare-hand to `bush-n`, and survives. |
| **Alternate legal pathways** | `2b` (pure bare-hand), `2d` (mixed), `3e` (material race), `4a` (independent rediscovery + deliberate forged ref), `4b` (`maxUses=2` self-reuse), `4c` (scavenge dropped hook), `5a` (dispatcher multi-action) | All succeed under exact replay. `hasNoRecipeLeak` is asserted specifically in `2a` (tick-0 views), `2d` (`B`/`C`), `4a` (`C`), and `4c` (`B`). In `4a`, `C`'s deliberate forged `recipeRef` (`rcp-0000000000000000`) fails locally with `recipe_unavailable` over default `craftDuration=3`. |
| **Dispatcher timing hazard** | `5b` (single-action Wake `RETURN` gap vs. `+2t` compiler delay) | **Minimal latency (`+0` extra delay, `admit=6, due=7`) survives at `halfLife=4`** (meal opening tick `10` / settled `11`); the `RETURN` gap alone does **not** kill. Adding **`+2` ticks compiler delay (`admit=9`)** starves at tick `12` under `halfLife=4` before `eat`, and survives at `halfLife=6` (meal opening tick `12` / settled `13`, `5` ticks margin). |

---

## 6. Smallest Meaningful Design Decisions Left Open (Stopped Instead of Invented)

Because these mechanisms do not exist in `32c47b9`, no new rules were invented here:

1. **Obstacle/water reach**: keep the current passable-unoccupied midpoint rule (hooks never bridge water/entities) or add an explicit ranged-over-water terrain/tool rule?
2. **Energy bindingness**: keep default `E=40, berryNutrition.e=20` (where hooks are efficiency-only) or adopt a tighter regime (e.g., `E=8, e=2` tested in `3c`) where energy conservation actually determines survival?
3. **Dispatcher timing for single-action Wakes**: adopt `halfLife=6` for live validation when models may emit single-action Wakes through `creature-dispatcher.cjs`, or change the dispatcher's `RETURN`-tick admission boundary?
4. **Durability & sharing**: rely on finite `maxUses` + maker self-reuse (and death-drop scavenging), or add an explicit `drop`/`give`/sharing action (currently absent)?
5. **Compiler DSL & VM ergonomics**: keep `harvest_hook` only for the first live validation, or broaden allowed tool recipes and/or fix nested suspending `self.<method>(self.<method>(...))` ergonomics separately?

---

## 7. Proposal Only — Next Realistic Live Model Test (Not Executed)

- **Environment**: `candidateCrossConfig` (`9×5` symmetric cross, raw ground `stick` + `fiber`, zero pre-held tools, zero global `recipes`/`recipeRef` leakage).
- **Lifecycle choice**: `halfLife=6` if dispatching via `creature-dispatcher.cjs` with single-action Wakes possible (prevents confounding the `RETURN`-tick tax with model failure); `halfLife=4` only if multi-action LOGOS execution is guaranteed.
- **Framing**: neutral controls and local observations only — do **not** instruct tool invention, disclose hidden recipes, or embed research citations in prompts.
- **Pre-registered measurements separating access from quality**:
  1. Legal call rate, settled action rate, and VM fault rate (including `unsupported_vm_value`).
  2. Conditional recovery given access: meals after a first loss divided by first losers with reachable unheld food at the next decision (reporting `0`-access losses separately as map-censored).
  3. Pathway split: pure bare-hand survival vs. tool-craft attempts (with valid held inputs vs. premature ground inputs).
  4. Compiler 3-state verdict counts (`accept` / `clarify` / `reject` / `invalid_reply` / `compiler_error`) and fallback recovery after refusal.
  5. Reuse counts (same hook `uses >= 2`, recipe reuse with `0` extra compiler calls) and total `E` / ticks per meal.
- **Stop / scope gate**: freeze one manifest and budget cap before any live run; zero execution authorized in this report.

---

## 8. Exact Reproducibility & Limits of Evidence

Run from the repository root (Windows PowerShell 5.1, Node.js `v24.22.3`, offline):

```powershell
node --test genesis/tests/world-feasibility.test.cjs
node --test genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs genesis/tests/persistent-runtime.test.cjs
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/multicreature-continuous/check-replay.cjs
node genesis/experiments/multicreature-continuous/reach.cjs
```

Observed results (correction pass):
- `genesis/tests/world-feasibility.test.cjs`: **22/22 pass** (`1730.0 ms`, 0 fail)
- `genesis/tests/creature-manufacture.test.cjs` + `genesis/tests/unified-runtime.test.cjs`: **53/53 pass** (`698.1 ms`, 0 fail)
- `genesis/experiments/multicreature-continuous/check-replay.cjs`: **pass** (`totals: [38139, 22144, 2866, 2392, 41005]`, `costCNY: 0.00637756`, `settled: 18`, `successful: 15`, `eligible: 2`, `recovered: 1`, `censored: []`, `eaters: 2`, `survivors: 2`)
- `genesis/experiments/multicreature-continuous/reach.cjs`: **pass**

*(Previously run unchanged at `3fc0360` with zero subsequent edits to those files: `genesis/tests/persistent-runtime.test.cjs` 28/28 pass as part of 81/81 promoted runtime tests, and frozen suites `test_repair.cjs`/`test_integration_audit.cjs`/`test_boundary.cjs` 31/31 pass.)*

**Limits of evidence**:
- Every program, compiler reply, and dispatcher sequence in this study is a deterministic offline hand-authored witness. Witnesses prove reachability, exact energy/tick costs, replay parity, and separation of map impossibility from hand-authored policy failure patterns — they **never** estimate real-model success probability, spontaneous tool invention, cooperation, or long-horizon open-world reliability.
- Zero live provider transport, LLM inference, billing, credentials, or POSIX/hardware durability tests were executed.
- The `9×5` cross tests one minimal topology (`reach=2`, `harvest_hook` only); it does not establish optimality across arbitrary map sizes or multi-tool economies.
- Separate published durable-native integration and opt-in return research do not alter the `32c47b9` baseline evaluated here.

---

## 9. Provenance (per `AGENTS.md`; keys in `REFERENCES.md`)

- **Original project research**: `genesis/tests/world-feasibility-fixtures.cjs`, `genesis/tests/world-feasibility.test.cjs`, and this report.
- **Directly consumes unmodified**: `genesis/creature-world.cjs`, `genesis/creature-logos.cjs`, `genesis/creature-dispatcher.cjs` (`32c47b9`), and `genesis/experiments/logos-creature-boundary/{vm,parse_py,parse_js}.cjs`.
- **Compared against**: `genesis/experiments/multicreature-continuous/{world.cjs,reach.cjs,replay.json}` (`3b9780f`), `genesis/tests/creature-manufacture.test.cjs` (`8af96f0`), `genesis/tests/unified-runtime.test.cjs` (`a5b184f`), `genesis/tests/persistent-runtime.test.cjs` (`32c47b9`), and `SWM_HANDOFF`.
- **Inspired by**: `PZ_PARALLEL` (simultaneous start-of-tick observation and atomic step settlement), `SWARM_STEP` (bounded deterministic tick execution), `TOONTALK_LOGO` / `WOT_TD11` (object-bound callable methods), `PTC_ANTHROPIC` (bounded local computation inside a Wake), and `MLIR_FULL` (fail-closed validation).
- Zero third-party code imported; zero research citations placed inside model or compiler request payloads.
