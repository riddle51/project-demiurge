# Genesis Creature World Repair vs LOGOS Boundary — Independent Integration Audit

- **Reviewed World Repair**: `research/genesis-creature-bootstrap-repair-2026-12-30` @ `480c969528af5bb0675ff53ecc731bef16c8a74a`
- **Reviewed LOGOS Prototype**: `research/genesis-logos-creature-boundary-2026-12-30` @ `040f092bd30b212e86d1be48236653fbd0a71558`
- **Prior Audit Baseline (Unchanged)**: `research/genesis-creature-bootstrap-audit-2026-12-30` @ `1ae4797c0381d9f97b7f963581cbeaac6c4be56e`
- **Integration Audit Branch**: `research/genesis-creature-logos-integration-audit-2026-12-30`
- **Environment**: Windows 11, Node.js v24.22.3, offline, zero external dependencies, zero paid API calls
- **Boundary**: Zero edits to formal Kernel (`demiurge/`), formal Genesis runtime/LOGOS (`genesis/world.js`, `genesis/vm.js`, `genesis/session.js`), lifecycles, configs, frontend, `main`, `creature-bootstrap*`, or `logos-creature-boundary/`. No third set of world physics rules introduced.

---

## 一、Conclusions First & Single Next Step

1. **Select ONE underlying world now: `creature-bootstrap-repair/sim.cjs` (`480c969`).** Both branches accidentally built independent worlds with **substantively different physics, energy, tie-breaking, authorization, and local-ref semantics**. `repair/sim.cjs` already provides deterministic `replay()`, explicit `grants` authorization, spatially ordered observer-local refs, non-leaking `blocked` blind-move receipts, per-body energy ledgers, and exact ID-set conservation.
2. **Reuse `logos-creature-boundary/{parse_py,parse_js,vm}.cjs` (`040f092`) through the thin stateless translator [adapter.cjs](adapter.cjs)** — zero physics added. Unmodified `FORAGER_PY`, `FORAGER_JS`, and `singleStepExpression` run directly on `repair/sim.cjs` with identical fingerprints (`1e39c8ce`), `replayMatch === true`, `6/6` ID-label permutation invariance (`c748e8b3`), `0 E` `unauthorized` refusal, and egocentric `(0, 0)` coordinates.
3. **Retire `logos-creature-boundary/world.cjs` from physics divergence.** Do not maintain two competing worlds or invent a third rule set. Keep its additive object-model concepts (`sources`, container `toolSpec`) as Slice-2 extensions on the single chosen world.
4. **Do NOT treat `3 vs 56 Wakes` as LLM token-savings evidence.** That ratio is an arithmetic execution bound (`ceil(totalActions / maxTicksPerWake)`) on a hand-written bug-free 20-tick loop; at `fuel=128`, multi-tick `FORAGER_PY` silently drops harvests `13 → 8` while 1-call-per-Wake stays `13`.
5. **Single Clear Next Step:** Freeze `repair/sim.cjs + adapter.cjs + logos/{parse_py,parse_js,vm}.cjs` as the sole offline stack, lock Scarlett's four formal world-law decisions (Section 五), and run the tiny pre-registered Stage 1 syntax/transport gate (~24 `Qwen3.7-Flash` calls) on that single stack.

---

## 二、Head-to-Head World Comparison (`480c969:sim.cjs` vs `040f092:world.cjs`)

| Dimension | `480c969:repair/sim.cjs` | `040f092:logos-boundary/world.cjs` | Impact |
| --- | --- | --- | --- |
| Tick phases & regen sign | Observe → Settle → Clock/Regen (`(tick + phase) % regenEvery === 0`, L664) | Regen → Observe → Settle (`(tick - phase) % regenEvery === 0`, L408) | **Diverges on identical config** (Diff 1) |
| `wait` energy cost | `0 E` (L447–L451) | `1 E` `sliceCost` (L465–L471) | **Idle bricking / starvation** (Diff 2) |
| Contention tie-break | Stateful per-target spatial `(z,x)` rotation (`orderContenders`, L392–L399) | Stateless `fnv1a32(seed:tick:key:pos)` hash (L427–L435) | **Seed-driven survival variance** (Diff 3) |
| Perception vs auth | Explicit `grants` (`0 E` refusal) + `tactileSense` + uniform `blocked` | No `grants`; `move` returns `conflict` vs `blocked` | **Rival presence leak at `vis=0`** (Diff 4) |
| Local refs & coords | Spatially sorted before lazy assignment; global `self.x/z` (L306–L361) | Unsorted Map-insertion assignment (dead `gen`); egocentric `(0,0)` (L254–L385) | **Creation-order ref leak** (Diff 5) |
| Conservation, replay & extensibility | `replay()` + per-body E + ID-set conservation; `fingerprint` omits held item types | Generic `sources` + container `toolSpec`; **no `replay()`**; `fingerprint` omits ground items | **Unreplayable + blind spots** (Diff 6) |

---

## 三、High-Discrimination Counterexamples & Attribution Warnings

All 10 new tests live in [test_integration_audit.cjs](test_integration_audit.cjs) (zero repetition of the original 10 counterexamples).

| Test | Measured Result | Why It Matters |
| --- | --- | --- |
| **Diff 1** (phase order & sign) | With `berries=0, max=1, regenEvery=3, phase=1`, observed counts steps 1..6: `sim.cjs [0,0,1,1,1,1]` vs `world.cjs [1,1,1,1,1,1]`. Step-1 harvest on `init=0, regenEvery=1, phase=0`: `depleted` vs `ok: true`. | Same config produces opposite resource availability and harvest outcomes. |
| **Diff 2** (`wait` cost) | Start `E=6, S=90, halfLife=4` holding 1 berry; after 6 `wait` ticks, step-7 `eat`: `sim.cjs` succeeds (`E>25, S>70`) vs `world.cjs` fails `no_energy` (`E=0`). | Charging `1 E` for `wait` bricks idle agents without Sleep/Rest recovery. |
| **Diff 3** (tie-break) | 6-tick repeated contention: `sim.cjs` is strictly `A,B,A,B,A,B`. `world.cjs` on `defaultScenario` across seeds `1..30`: `22` seeds at `2` alive vs `8` at `3` alive. On `Exp 4` (`T=30`), `world.cjs` starves on seeds `11` and `19`. | Stateless hash streaks turn survival outcomes into seed lottery noise unless multi-seed paired controls are enforced. |
| **Diff 4** (`vis=0` leak & `grants`) | At `vis=0`, `world.cjs` returns `blocked` on water vs `conflict` when losing a bridge race. `sim.cjs` returns `blocked` in both, rejects `grants.harvest=false` with `unauthorized` (`0 E`), and permits blind `harvest({ dir: "east" })`. | Distinguishing `conflict` vs `blocked` leaks an unseen rival's existence; explicit `grants` enforce authority independently of visibility. |
| **Diff 5** (ref order & coords) | Reversing two unseen sticks entering `A`'s view together flips `world.cjs` refs (`r2@(1,-1), r1@(2,0)` vs `r1@(1,-1), r2@(2,0)`). `sim.cjs` stays `it-1@(-1,0), it-2@(1,0)`. `world.cjs` gives `(0,0)` vs `sim.cjs` `(5,3)`. | Unsorted lazy refs leak off-screen creation order; `adapter.cjs` cleanly masks `sim.cjs` global coordinates. |
| **Diff 6** (replay & fingerprints) | `repairSim.replay` exists; `logosWorld.replay` is `undefined`. `world.cjs` fingerprint collides when a ground stick moves `(2,1) → (4,2)`. `sim.cjs` fingerprint collides when held `stick` changes to `fiber`. | Neither fingerprint is complete yet; `world.cjs` lacks a replay journal altogether. |
| **Diff 7** (`3 vs 56` & `fuel=128`) | `capability_direct_py`: `3` Wakes / `56` actions vs `single_call_per_wake`: `56` Wakes / `56` actions (same fingerprint). At `fuel=128`, `FORAGER_PY` drops harvests `13 → 8` while `single_call_per_wake` stays `13`. | `3 vs 56` is purely a constructed `maxTicksPerWake` bound on hand-written code, **not** proof of LLM token/cost savings; multi-tick loops add fuel-preemption risk (and `runner.cjs` spends 1 extra `wait` tick when a program `return`s). |

---

## 四、Minimal Adapter Feasibility (No Third Rule Set)

[adapter.cjs](adapter.cjs) only translates `sim.cjs` observations → egocentric deep-frozen views, VM intents → `sim.cjs` intents, and `sim.cjs` receipts → VM receipts (`vm.cjs` only imports `deepFreeze` from `./world.cjs`, never running `world.cjs` physics).

- **Adapter 1:** Unmodified `FORAGER_PY`, `FORAGER_JS` (`maxTicksPerWake=20`), and `singleStepExpression` (`maxTicksPerWake=1`) on `Exp 4` (`T=20, fuel=512`) all hit exact fingerprint `1e39c8ce`, `replayMatch === true`, `alive === 3`, `berriesHarvested === 14`, `berriesConsumed === 12`, `harvestConflicts === 6` (`3` vs `60` Wakes across `60` actions).
- **Adapter 2:** All `6/6` ID-label permutations of `["A","B","C"]` under adapted `FORAGER_PY` produce **1** identical label-invariant fingerprint (`c748e8b3`), `alive === 3`, `replayMatch === true`.
- **Adapter 3:** Preserves `grants.harvest=false` (`unauthorized`, `0 E` spent, returned into LOGOS), `vis=0` blind bridge race (`blocked`, zero `conflict` leak), egocentric `(0, 0)` projection, and clean `invalid_op` rejection of unsupported `invoke` without inventing container physics inside the adapter.

---

## 五、Reversible Offline Work vs Formal World Laws Requiring Scarlett

- **Reversible offline (can proceed without waiting):**
  - Keep `repair/sim.cjs + adapter.cjs + logos/{parse_py,parse_js,vm}.cjs` frozen as the single offline testbed.
  - Close the minor fingerprint blind spot (include held item types in `repair/sim.cjs` fingerprint) when next touching the testbed.
  - Prepare Stage 1 offline prompt, replay, and budget harnesses (zero paid calls).
- **Formal world laws that materially need Scarlett (4 decisions):**
  1. **Tick phase & regen law:** Pre-observation regen (`demiurge/kernel.py` / `world.cjs`) vs end-of-tick regen (`repair/sim.cjs`), and `+phase` vs `-phase` convention.
  2. **Idle / `wait` energy law:** `0 E` (`repair/sim.cjs`) vs `1 E` slice cost (`world.cjs`) — if `1 E`, decide whether Sleep/Rest recovery enters Slice 1 to prevent idle bricking.
  3. **Canonical contention tie-break law:** Balanced per-target spatial rotation (counterbalanced initial offset) vs stateless seeded hash (requiring multi-seed paired controls).
  4. **Single LOGOS surface & Stage 1 budget gate:** Confirm Capability-Direct `<carrier>.<method>` with implicit 1-tick suspension, keep containers in Slice 2, and authorize the ~24-call Stage 1 `Qwen3.7-Flash` syntax/transport gate (`Py-Fence` vs `JS-Fence` vs `Py-JSON`).

---

## 六、Reproduction, Limits & Provenance

### Reproduction Commands
Run from repository root (Node.js 22+, zero dependencies, zero API calls):

```sh
node --test genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs
node --test genesis/experiments/logos-creature-boundary/test_boundary.cjs
node --test genesis/experiments/creature-bootstrap-audit/test_audit.cjs
node --test genesis/experiments/creature-bootstrap/test_bootstrap.cjs
node --test genesis/tests/observation.test.cjs genesis/tests/renderer.test.cjs genesis/tests/kernel.test.cjs genesis/tests/card.test.cjs genesis/tests/relay.test.cjs genesis/tests/service.test.cjs genesis/tests/intake.test.cjs genesis/tests/hunger-rc.test.cjs genesis/tests/action-boundary.test.cjs
```

### What Could Not Be Verified
- Live model behavior (`Qwen3.7-Flash` / `GPT-6 Luna High`), voluntary loop adoption, real token cost, and Python-vs-JS syntax accuracy (no paid API calls permitted).
- Playwright browser acceptance suites (`playwright-core` not installed) and `projection.test.cjs` test 7 (Windows `python3` Store stub returns `9009`).
- Container/tool `invoke` execution on `repair/sim.cjs` (intentionally kept out of Slice 1 until containers are added to the single chosen world).

### Provenance (per `AGENTS.md`)
- **Compared against:** `genesis/experiments/creature-bootstrap-repair/` (`480c969528af5bb0675ff53ecc731bef16c8a74a`), `genesis/experiments/logos-creature-boundary/` (`040f092bd30b212e86d1be48236653fbd0a71558`), `genesis/experiments/creature-bootstrap-audit/` (`1ae4797c0381d9f97b7f963581cbeaac6c4be56e`), `demiurge/kernel.py`, `genesis/world.js`, `genesis/vm.js`.
- **Original work:** Stateless view/intent/receipt translator [adapter.cjs](adapter.cjs), 10-test integration/differential suite [test_integration_audit.cjs](test_integration_audit.cjs), and this report; no third-party code or external assets added.
