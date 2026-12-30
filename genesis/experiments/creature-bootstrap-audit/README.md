# Genesis Creature Bootstrap Independent Technical Review

- **Baseline Reviewed**: `research/genesis-creature-bootstrap-2026-12-30` @ `8b0615f2acbb38f27c83f32e0821705cd74e526e`
- **Delivered Frontend Baseline**: `feature/genesis-console-experience` @ `0448b01ae424b55e92aefacd4f844f8a415e63c3`
- **Audit Branch**: `research/genesis-creature-bootstrap-audit-2026-12-30`
- **Environment**: Windows 11, Node.js v24.22.3, Python 3.11.9, offline zero paid API calls
- **Scope Boundary**: Zero edits to formal Kernel (`demiurge/`), formal Genesis runtime/LOGOS (`genesis/world.js`, `genesis/vm.js`, `genesis/session.js`), lifecycles, existing configs, frontend (`genesis/index.html`, `genesis/river.js`), root `README.md`, `main`, or the author's branch.

---

## 一、Conclusions First（核心结论）

1. **Reproducible, but NOT yet a valid causal/fairness foundation.** All 6/6 tests in `test_bootstrap.cjs` pass and `run_experiments.cjs` is deterministic. Phase 1's UX-entry finding (stale root `README.md`) is real. However, **`sim.cjs` contains major invalidating statistical/attribution, causality, visibility, and conservation flaws** (proven offline in [test_audit.cjs](test_audit.cjs), 10/10 counterexamples passing).
2. **Decision #2 Option A conflicts with Scarlett's single LOGOS goal.** Recommending a decoupled 5-verb structured-intent menu (`move / harvest / pickup / eat / wait`) creates a false dichotomy against mutating `vm.js`, risks repeating Valley's already-refuted tool-menu pattern (`genesis/experiments/port-audit/TOOL-HISTORY-REVIEW.md`), and breaks model training compatibility. Kernel-internal atomic action representations do **not** imply exposing a tool menu to Creatures.
3. **Three of the four escalated "architectural decisions" are reversible isolated experiments or deliberate scope boundaries**, not decisions requiring Scarlett to freeze formal architecture: `harvest`+`eat` split, isolated experimental session format, and `river.js` vs `world.js` separation.
4. **Shortest credible path:** Fix the isolated simulator invariants offline first, attach a single LOGOS-compatible program boundary in front of kernel-internal atomic effects (without editing formal `vm.js` or `world.js`), and run a minimal pre-registered paired 3-Creature pilot before touching the UI or formal Kernel.

---

## 二、Reproduction & Phase 1 Verification

| Check | Command / Target | Result |
| --- | --- | --- |
| Bootstrap unit tests | `node --test genesis/experiments/creature-bootstrap/test_bootstrap.cjs` | **6/6 pass** (~128 ms) |
| Bootstrap experiment JSON | `node genesis/experiments/creature-bootstrap/run_experiments.cjs` | **Deterministic match** (`runAll()` identical across runs; matches README summary) |
| Bundle consistency | `node genesis/build.cjs --check` vs LF-normalized compare | Raw check fails under Windows CRLF; **LF-normalized match is `true`** (`231,460` vs `231,469` chars) |
| Root `README.md` entry gap | Inspect root `README.md` | **Confirmed**: still links `genesis/console/README.md`, omits `genesis/console/pixel/README.md` and `#workbench` |
| Formal/existing JS suites | `observation`, `renderer`, `kernel`, `card`, `relay`, `service`, `intake`, `hunger-rc`, `action-boundary` | **72/72 pass** (`50/50` core + `10/10` intake + `7/7` hunger-rc + `5/5` action-boundary) |

**Phase 1 reporting discrepancy:** `genesis/experiments/creature-bootstrap/README.md` cites 6 JS test files (`observation`, `renderer`, `world`, `vm`, `session`, `transfer`) as `19/19`. In this checkout, `world.test.cjs`, `vm.test.cjs`, `session.test.cjs`, and `transfer.test.cjs` do not exist under `genesis/tests/`; `19/19` is solely `observation.test.cjs` (15) + `renderer.test.cjs` (4). Actual core suites covering those areas (`observation`, `renderer`, `kernel`, `card`, `relay`, `service`) pass **50/50**.

---

## 三、Key Audit Evidence

### 1. Statistical / Attribution Invalidation (`Exp 4` & `Exp 1A`)
- **`gcd(regenEvery=3, N=3) = 3` resonance locks ID order:** With `3` bodies sorted alphabetically (`A, B, C`) and `regenEvery=3`, every regeneration harvest tick (`T4, T7, T10, T13, T16, T19`) grants alphabetical-first `"A"` priority ahead of `"B"`.
- **ID-label permutation invariance fails (Audit 2):** Running the exact Exp 4 `regenEvery=3` layout across all 6 permutations of `["A","B","C"]`:
  - At **T20**: **3/6** permutations suffer starvation (`B,A,C` → `B@T10`; `C,A,B` → `C@T10`; `C,B,A` → `C@T10`) — every permutation where `label(4,2) > label(6,2)`.
  - At **T30**: **4/6** permutations suffer starvation (`A,C,B` also loses `C@T25`); only `A,B,C` and `B,C,A` keep 3/3 alive.
- **Brittle phase and threshold sensitivity (Audit 3):** Keeping baseline labels `A,B,C` and `regenEvery=3`:
  - `phase=2` over 30 ticks starves `A@T21` (2/3 alive).
  - `phase=0` with `greedyForager()`'s own default `eatThreshold=55` over 20 ticks starves `B@T20` (2/3 alive).
- **Weak assertions in `test_bootstrap.cjs`:** Exp 4 only asserts `aliveNoRegen < 3` and guards drop-on-death behind `if (!noRegen.bodies.get("C").alive)`. It does not assert permutation invariance, exact starvation ticks, or horizon stability.

### 2. Scripted / Forced Attempts vs Emergent Behavior
| Scenario | What Actually Runs | Audit Finding |
| --- | --- | --- |
| Exp 1 (`riverside_last_berry`) | `greedyForager` for T1–T4, then **forced T5 lambda** `{ op: "harvest", bush: "bush-1" }` for `B` | Under `greedyForager` alone, `A` harvests at T2; on T3–T4, `B` sees `berries === 0` and emits `{ op: "wait" }` with `harvestConflicts === 0`. The reported `depleted` refusal is harness-injected on T5 (Audit 1). |
| Exp 1A, 2, 3, 5 | 100% scripted lambdas (`() => ({ op: ... })`) | Unit checks of single-tick transitions, not emergent multi-tick contention. |
| `policies.cjs` unused paths | `wantMaterials: true`, `fallbackDir` | Dead code in `run_experiments.cjs` and `test_bootstrap.cjs`. |
| Unexercised refusal/edge paths | `no_energy`, `capacity`, `eat` refusal | Never triggered by the bootstrap suite or experiment runner. |

### 3. Snapshot Causality Violation (Audit 4)
- In `sim.cjs`, `stepTick()` runs `observe()` (L252) and then regenerates bushes (L261) **before** settling intents (L274+).
- A policy observing `berries === 0` at start-of-tick can emit `harvest` and succeed (`ok: true`, `inventory.length === 1`), contradicting `demiurge/kernel.py` snapshot-before-settle semantics.

### 4. Visibility & Isolation Failures (vs Exp 5 T0-only check)
Exp 5 only compares two static T0 observations with a far bush changed. Dynamic and adversarial checks expose four leaks/bypasses:
1. **Global `nextItemSeq` side channel (Audit 5):** `sim.cjs:355` allocates global sequential IDs (`berry-001`, `berry-002`). An out-of-sight harvest by `Z` (Manhattan distance 8 > `visibility: 2`) changes `A`'s observed inventory ID and serialized observation bytes (`berry-001` vs `berry-002`).
2. **Shallow-frozen observation bypass & live state mutation (Audit 6):** `observe()` only freezes top-level `obs`, `obs.self`, and `obs.sense` (L210, L212, L224). `obs.bushes` / `obs.items` are mutable arrays, so a policy can push a fake entry into `obs.bushes` to pass the `seenBush` check (`sim.cjs:337`) even when `visibility: 0`. `obs.self.lastResult` directly aliases `me.lastResult` (L222), allowing a policy to mutate live world state in place.
3. **Global `actorIds.length` rotation bias & side channel (Audit 7):** `offset = (tick - 1) % actorIds.length` (L244, L273–L274) includes dead and out-of-sight bodies. Adding an out-of-sight alive or dead body `Z` flips 2-body tie-break winners across `startTick = 0..5` from `A,B,A,B,A,B` (50/50) to `A,B,A,A,B,A` (67/33).
4. **Proximity leak & missing occlusion:** `sense.*` ignores `visibility: 0` (Audit 6a: `sense.east === false` exposes adjacent bush occupancy despite `obs.bushes === []`). Terrain/entity occlusion and `PROJECTION.md` read/act separation are not implemented.

### 5. Physical Conservation & Boundary Gaps (Audits 8 & 9)
- **No conservation for non-berry unique items (Audit 8b):** `verifyInvariants()` (L432) only sums `berry` supply; deleting `stick-001` and conjuring `stick-998`/`stick-999` passes silently.
- **Initial berry item crashes `createWorld()` (Audit 8a):** Pre-placed `type: "berry"` items are not counted in `bush.initial`, throwing `Berry conservation violated`.
- **Invalid ground-item placement (Audit 8c):** Items placed on water (`"w"`) or inside a bush tile pass `createWorld()` and `verifyInvariants()`.
- **Rounding kills above lethal boundary (Audit 9):** `computeCapacity(100, 10.0001)` (L116) rounds to `0`, marking a body dead (`alive === false`) strictly above `S <= 10`. Repeated floating-point decay also diverges from the anchor-based calculation recommended in `HUNGER.md`.
- **Missing ledger/lifecycle items:** No `E` conservation ledger, no Sleep/Rest recovery, no `drop`/`give` (despite `README.md` mentioning `转交`), and no replay journal or state fingerprint.

---

## 四、Architectural Assessment (Single LOGOS, Training Compatibility, Reversible vs Architectural)

- **Internal atomic actions ≠ exposed tool menu:** A kernel cleanly separates internal atomic transitions (`move`, `transfer`, `consume`, `wait`) from the model-facing language. Exposing those internal verbs directly as a 5-tool menu (`creature-bootstrap/README.md` Decision #2 Option A) creates a false dichotomy with editing frozen `vm.js`, repeats Valley's already-refuted tool-menu pattern documented in `genesis/experiments/port-audit/TOOL-HISTORY-REVIEW.md`, and diverges from Scarlett's single LOGOS behavior-language goal and training compatibility.
- **Reversible experiments vs true architectural decisions:**

| Item from `creature-bootstrap/README.md` | Classification | Rationale |
| --- | --- | --- |
| Decision #1: `harvest` + `eat` vs direct `eat` | **Reversible isolated experiment** | Unifiable internally via `transfer` + `consume`; test carrying as an isolated toggle without locking a formal schema. |
| Decision #2: 5-verb structured-intent menu vs `vm.js` | **True architectural conflict (reject Option A as model interface)** | Violates single LOGOS behavior-language goal and training compatibility; keep atomic verbs strictly kernel-internal behind a single LOGOS-compatible program boundary. |
| Decision #3: `genesis.creature.1` vs extending `world.js` | **Standard isolation hygiene** | Keep formal `world.js` frozen while validating in an isolated module; do **not** mint a permanent new UI session schema yet. |
| River/workbench separation (`0448b01`) | **Deliberate scope boundary, not a blocker** | `0448b01` explicitly labels the 5-frame river view as scripted. Do not wire deterministic policy probes into the console UI before real Creatures run. |

---

## 五、Shortest Credible Path to a Real Multi-Creature Loop

1. **Harden the isolated offline kernel** (zero edits to formal `world.js`/`vm.js`): move regeneration to pre-observation phase; deep-freeze/clone observations and re-check raw visibility/contact against world state; replace global `nextItemSeq` with observer-local opaque refs; fix rotation to alive-local contenders or deterministic hash/canonical fairness; add conservation for all item types and `E`, placement validation, anchor-based `S` decay with strict `S <= 10` death check, and a deterministic replay journal + fingerprint.
2. **Place a single LOGOS-compatible program boundary in front of kernel-internal atomic effects:** Accept bounded programs (variables, conditionals, loops, `yield`) that submit atomic intents internally — never a 5-verb model tool menu — and verify offline with deterministic fixtures matching `action-boundary.test.cjs` / `PROJECTION.md` invariants.
3. **Run one minimal, pre-registered, paired 3-Creature offline-verified pilot** (`Qwen3.7-Flash`, reusing `g20/runner.py` budget/redaction/replay discipline, separate authorization required): compare baseline vs scarcity/contention with fixed hypotheses, ID-permuted controls, and full trace archival.
4. **Only after Steps 1–3 hold**, decide whether to expose read-only replay of real multi-Creature traces in the console UI or promote rules into formal Genesis Kernel.

---

## 六、Decisions That Materially Need Scarlett

1. **Confirm the model-facing interface contract:** Commit to a single LOGOS-compatible behavior-language boundary over kernel-internal atomic effects (rejecting a Valley-style 5-verb tool menu for Creatures).
2. **Confirm fairness and local-reference policy:** Approve label-invariant / dead-body-free contention tie-breaking (e.g., seeded/canonical rotation excluding dead/non-contenders) and observer-local opaque item refs (no global sequential IDs).
3. **Approve scope of the first pre-registered 3-Creature live pilot:** Specify whether Slice 1 includes carrying/handover (`transfer` beyond self-harvest) and Sleep/Rest recovery, or stays minimal (move + harvest + consume + wait) until the single-LOGOS loop clears baseline checks.

---

## 七、Reproduction, Unverified Items & Provenance

### Reproduction Commands
Run from repository root (Node.js 22+, zero dependencies, zero network/API calls):

```sh
node --test genesis/experiments/creature-bootstrap-audit/test_audit.cjs
node --test genesis/experiments/creature-bootstrap/test_bootstrap.cjs
node genesis/experiments/creature-bootstrap/run_experiments.cjs
node --test genesis/tests/observation.test.cjs genesis/tests/renderer.test.cjs genesis/tests/kernel.test.cjs genesis/tests/card.test.cjs genesis/tests/relay.test.cjs genesis/tests/service.test.cjs genesis/tests/intake.test.cjs genesis/tests/hunger-rc.test.cjs genesis/tests/action-boundary.test.cjs
```

### What Could Not Be Verified
- **Playwright browser acceptance suites** (`river-browser.cjs`, `browser.cjs`, `console-*.cjs`): `playwright-core` is not installed in this environment.
- **`genesis/tests/projection.test.cjs` test 7** (`offline serializer accepts real authorized projections`): fails on Windows with exit code `9009` because `python3` resolves to the Microsoft Store stub rather than Python 3.11.9 (tests 1–6 pass).
- **Live paid LLM / multi-Creature runtime loops**: explicitly excluded (zero paid API calls permitted).
- **Raw `node genesis/build.cjs --check`**: fails on Windows CRLF checkout; LF-normalized equality passes (`true`).

### Provenance (per `AGENTS.md`)
- **Compared against**: `genesis/experiments/creature-bootstrap/{README.md,sim.cjs,policies.cjs,run_experiments.cjs,test_bootstrap.cjs}` (`8b0615f2acbb38f27c83f32e0821705cd74e526e`), `feature/genesis-console-experience` (`0448b01ae424b55e92aefacd4f844f8a415e63c3`), `genesis/world.js`, `genesis/vm.js`, `demiurge/kernel.py`, `genesis/experiments/port-audit/{INTAKE.md,HUNGER.md,PROJECTION.md,TOOL-HISTORY-REVIEW.md}`.
- **Original work**: Independent audit report and [test_audit.cjs](test_audit.cjs) counterexample suite; no third-party code or external assets added.
