# Genesis Multi-Creature Console Runtime Prototype

- **Branch:** `feature/genesis-creature-console-runtime-2026-12-31`
- **Base commits:**
  - Frontend/repair/audit base: `f63fd713e8e7454d7b9c19773f81bf3fd04b5253` (descendant of `0448b01` & `480c969`)
  - Integrated frozen 3-Creature real replay: `d2483ef0ad1e6941764b1e7f702d238a120389e8` (`genesis/experiments/multicreature-one-action/{replay.json,RESULTS.md,check-replay.cjs}`, verbatim copy; blob SHA-256 `4a0176fbc8dc6d4075bf13347bbcc0b9a24d5c12ca5ad53cc89ea19e3fcfdeed`)
  - Zero edits to `demiurge/`, `genesis/{world,vm,session,worker}.js`, existing `genesis/experiments/{creature-bootstrap*,logos-creature-boundary,creature-logos-integration-audit}/*`, or `main`.
- **Environment:** Windows 11, Node.js `v24.22.3`, Microsoft Edge/Chromium `159.0.4402.78`, `playwright-core` (cached), zero external runtime dependencies, zero model/Qwen calls.
- **Data contract:** [CONTRACT.md](CONTRACT.md)

---

## 1. Default Experience: Frozen Redacted 3-Creature Replay (NOT Live)

Opening `/` (or `genesis/index.html`) lands directly on `#creatures` displaying the verbatim **closed, redacted 3-Creature replay (`d2483ef`, `qwen3.7-flash`)** starting at **T1** so the three-way berry contention is visible at a single glance:

- **Exact 4 public frames only:** `T0 开局` → `T1 模型·争抢` → `T2 模型·分化` → **`⏭ T13 衰减终态`**.
- **Explicit time-skip & provenance honesty:**
  - Slate-blue badge: `冻结脱敏回放 · qwen3.7-flash（非 live）` (distinct from amber `scripted/offline` probes and green `live_model_redacted`).
  - Discrete frame buttons replace the linear slider so `T2 → T13` is never presented as a continuous trajectory.
  - `T0→1` and `T1→2` are real native `tool_calls` (with target arrows on the map: green solid = harvested, red dashed = depleted refusal, golden ring = ate, dotted trail = `move east`); `T2→13` is a **no-model passive decay skip with no T3–T12 intermediate frames** (banner on canvas, no fake movement trail).
  - Unobserved fields (`S`, `C`, `L`, `inventory`, `grants`, `localObs`, death tick, raw model output) remain `null` and display **`未公开（脱敏回放不补造）`**.
  - `+1 实算` is hidden on the frozen replay; clicking `校验回放` directs to `check-replay.cjs` rather than attempting private replay recomputation.
- **Historical & offline paths preserved and clearly separated:**
  - Offline probes (`scripted/offline`, `autonomousCreature: false`): `exp4_logos_py`, `exp4_logos_js` (server), `bridge_contention` (live-steppable), `starvation_drop`, `exp4_policy_live`.
  - `#river` (5-frame storyboard, via **河岸脚本** icon button or `#river`) and `#workbench` (LOGOS/0 lamp/card console, via **工作台** or `#workbench`) remain intact.

---

## 2. Entry Points

1. **Offline single-file bundle:** open `genesis/index.html` directly (defaults to `#creatures` / `real_one_action_replay` at T1).
2. **Local loopback server:**
   ```sh
   node genesis/server.cjs
   # http://127.0.0.1:4380/           (defaults to #creatures frozen replay)
   # http://127.0.0.1:4380/#river     (historical 5-frame script)
   # http://127.0.0.1:4380/#workbench (historical LOGOS/0 console)
   ```
3. **Optional future snapshot watch:** `node genesis/server.cjs --witness path/to/live-snapshot.json` (zero-dep HTTP polling, no SSE/WebSocket).

---

## 3. Real Screenshots (Edge/Chromium `159.0.4402.78`)

| Default `/` T1 Contention (`1440×920`, all 3 target `plant0`) | T2 Divergence (`1440×920`, `A` eats, `B` east, `C` `plant1`) |
| --- | --- |
| [![T1 three-way berry contention on plant0](replay-t1-contention-desktop.png)](replay-t1-contention-desktop.png) | [![T2 divergence: A eats, B moves east, C harvests plant1](replay-t2-divergence-desktop.png)](replay-t2-divergence-desktop.png) |

| T13 Passive Time Skip (`1440×920`, honest `未公开` inspector) | Default `/` Mobile T1 (`390×844`, discrete step bar) |
| --- | --- |
| [![T13 time-skip banner and honest null-safe Creature B inspector](replay-t13-timeskip-desktop.png)](replay-t13-timeskip-desktop.png) | [<img alt="Mobile 390x844 T1 contention view" src="replay-t1-phone.png" width="235">](replay-t1-phone.png) |

---

## 4. Verification Results & Reproduction

```sh
node genesis/experiments/multicreature-one-action/check-replay.cjs
node genesis/build.cjs
node genesis/build.cjs --check
node --test genesis/tests/creature-console.test.cjs
node --test genesis/tests/service.test.cjs genesis/tests/observation.test.cjs genesis/tests/renderer.test.cjs
```

With `CHROME_BIN="C:\Program Files (x86)\Microsoft\EdgeCore\159.0.4402.78\msedge.exe"`, `NODE_PATH` pointing to `playwright-core`, and `GENESIS_STATIC_HTTP=1`:

| Suite | Result |
| --- | --- |
| `check-replay.cjs` | **PASS** (`totals: [7141, 1792, 1341, 1163, 8482]`, `costCNY: 0.00221428`, `frames: [0, 1, 2, 13]`) |
| `genesis/build.cjs --check` | **PASS** (`Standalone bundle is current.`) |
| `creature-console.test.cjs` | **7/7 PASS** (includes verbatim SHA-256 `4a0176fb...`, exact 4 frames, zero fabricated fields, T1/T2/T13 checks, server default `frozen_replay`) |
| `service` + `observation` + `renderer` | **21/21 PASS** |
| `creatures-browser.cjs` (`standalone` + `service`, 4 new screenshots) | **PASS** (bare `/` → T1 contention, T2, T13 time-skip & null-safe inspector, `Soul·LOGOS` token usage, offline probe + live `+1` step, `#river`/`#workbench` non-regression, 5 viewports including `#creatureToRiver`, mobile T1) |
| `browser.cjs` (`static` + `service`) | **PASS** |
| `river-browser.cjs`, `console-entry.cjs`, `console-browser.cjs` | **ENV BLOCKED → left for DSH/cloud** (host Kaspersky AV injects `POST http://me.kis.v2.scr.kaspersky-labs.com/.../wsm.*` into Edge; security software not disabled). |

---

## 5. Limits & Provenance (per `AGENTS.md`)

- **Frozen replay limits:** Public status only — no private execution state, no ticks 3–12, no death timestamps, no intermediate energies, no raw model outputs, and `check-replay.cjs` does not authenticate provider receipts.
- **Unverified here:** Clean-browser runs of `river-browser.cjs` / `console-entry.cjs` / `console-browser.cjs`, real mobile hardware / Safari / direct `file://` double-click, and `axe-core` audit.
- **Source artifacts (verbatim):** `genesis/experiments/multicreature-one-action/{replay.json,RESULTS.md,check-replay.cjs}` from `d2483ef0ad1e6941764b1e7f702d238a120389e8`.
- **Adapted from / Compared against:** `0448b01`, `480c969`, `f63fd71`, `040f092`.
- **Original work:** `adaptFrozenOneActionReplay()` adapter, sparse discrete step bar, model action arrows, time-skip banner, null-safe inspector, and tests. Zero third-party code added.
