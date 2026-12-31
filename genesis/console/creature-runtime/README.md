# Genesis Multi-Creature Console Runtime Prototype

- **Branch:** `feature/genesis-creature-console-runtime-2026-12-31`
- **Base commits:**
  - Frontend/repair/audit base: `f63fd713e8e7454d7b9c19773f81bf3fd04b5253` (descendant of `0448b01` & `480c969`)
  - Integrated frozen 6-tick continuous real replay: `3b9780f91a2dea224006104b41f7d7d2ce344ed3` (`genesis/experiments/multicreature-continuous/{replay.json,RESULTS.md,check-replay.cjs}`, verbatim copy; LF/blob SHA-256 `99e3325f384fd3511d23a74558b0ec53a4ce155a9264306346c8069b8ea803cd`)
  - Retained frozen 4-frame real replay: `d2483ef0ad1e6941764b1e7f702d238a120389e8` (`genesis/experiments/multicreature-one-action/{replay.json,RESULTS.md,check-replay.cjs}`, verbatim copy; LF/blob SHA-256 `4a0176fbc8dc6d4075bf13347bbcc0b9a24d5c12ca5ad53cc89ea19e3fcfdeed`)
  - Zero edits to `demiurge/`, `genesis/{world,vm,session,worker}.js`, existing `genesis/experiments/{creature-bootstrap*,logos-creature-boundary,creature-logos-integration-audit,multicreature-one-action}/*`, or `main`.
- **Environment:** Windows 11, Node.js `v24.22.3`, Microsoft Edge/Chromium `159.0.4402.78`, `playwright-core` (cached), zero external runtime dependencies, zero model/Qwen calls.
- **Data contract:** [CONTRACT.md](CONTRACT.md)

---

## 1. Default Experience: Frozen Redacted 6-Tick Continuous Replay (NOT Live)

Opening `/` (or `genesis/index.html`) lands directly on `#creatures` displaying the verbatim **closed, redacted 6-tick continuous 3-Creature replay (`3b9780f`, `qwen3.7-flash`)** starting at **T1** (contention ①), one click from **T2** (contention ② + retargeting + full resource exhaustion), while retaining the previously accepted 4-frame replay (`d2483ef`) in the same preset selector via one unified adapter (`adaptFrozenModelReplay`) and unified SHA-256 verification (`loadFrozenReplay` / `build.cjs`):

- **Exact 8 public frames only (`real_continuous_replay`, `3b9780f`):** `T0 开局` → `T1 争抢①` → `T2 争抢②·耗尽` → `T3 进食` → `T4 移动` → `T5 进食·移动` → `T6 移动` → **`⏭ T13 终态`**.
  - **Two contentions & exhaustion visible at a glance:**
    - `T0→1`: `A/B/C` all target `plant0`; `A` harvests `wberry-0001`, `B/C` hit `depleted` (`2/3` berries left).
    - `T1→2`: `B` retargets `plant2` (`wberry-0003`), `A` & `C` collide on `plant1` (`A` harvests `wberry-0002`, `C` depleted a 2nd time) — **all 3 bushes exhausted (`0/3`)**.
    - `T2→6`: real `eat`, 4-direction `move` (`east`/`north`/`south`/`west`), and explicit model-selected `wait` calls.
    - `T6→13`: **no-model passive decay jump with NO T7–T12 intermediate frames** (`A` alive `E=37.5, S=25`, `B` alive `E≈15.91, S≈16.36`, `C` dead `E=0, S=10`).
  - **Public `E` and `S` only:** both `E` and `S` are displayed faithfully; unobserved fields (`C`, `L`, `inventory`, `load`, `capacity`, `grants`, `localObs`, death tick, raw model output) remain `null` and display **`未公开（脱敏回放不补造）`**.
- **Retained 4-frame replay (`real_one_action_replay`, `d2483ef`):** exact `[0, 1, 2, 13]` with `S: null` (`未公开`), `T2→13` passive jump (no T3–T12).
- **Explicit time-skip & provenance honesty:**
  - Slate-blue badge: `冻结脱敏回放 · qwen3.7-flash（非 live）` (distinct from amber `scripted/offline` probes and green `live_model_redacted`).
  - Discrete frame buttons replace the linear slider so passive jumps are never shown as continuous trajectories.
  - `+1 实算` is hidden on frozen replays; clicking `校验回放` shows the verified SHA-256 prefix and directs to `check-replay.cjs`.
- **Historical & offline paths preserved and clearly separated:**
  - Offline probes (`scripted/offline`, `autonomousCreature: false`): `exp4_logos_py`, `exp4_logos_js` (server), `bridge_contention` (live-steppable), `starvation_drop`, `exp4_policy_live`.
  - `#river` (5-frame storyboard, via **河岸脚本** icon button or `#river`) and `#workbench` (LOGOS/0 lamp/card console, via **工作台** or `#workbench`) remain intact.

---

## 2. Entry Points

1. **Offline single-file bundle:** open `genesis/index.html` directly (defaults to `#creatures` / `real_continuous_replay` at T1).
2. **Local loopback server:**
   ```sh
   node genesis/server.cjs
   # http://127.0.0.1:4380/           (defaults to #creatures 6-tick frozen replay)
   # http://127.0.0.1:4380/#river     (historical 5-frame script)
   # http://127.0.0.1:4380/#workbench (historical LOGOS/0 console)
   ```
3. **Optional future snapshot watch:** `node genesis/server.cjs --witness path/to/live-snapshot.json` (zero-dep HTTP polling, no SSE/WebSocket).

---

## 3. Real Screenshots (Edge/Chromium `159.0.4402.78`)

### New 6-Tick Continuous Replay (`3b9780f`, `[0..6, 13]`)

| T2 Contention ② + Retarget + Exhaustion (`1440×920`, `0/3` berries) | T13 Passive Time Skip (`1440×920`, `T6→13`, public `E/S`, `未公开` fields) |
| --- | --- |
| [![T2 contention #2 on plant1, B retargets plant2, all 3 bushes 0/1](continuous-t2-retarget-exhausted-desktop.png)](continuous-t2-retarget-exhausted-desktop.png) | [![T13 T6->T13 time-skip banner and Creature C inspector with E/S and undisclosed fields](continuous-t13-timeskip-desktop.png)](continuous-t13-timeskip-desktop.png) |

| Mobile T2 (`390×844`, horizontal-scroll 8-step bar & unclipped badge) |
| --- |
| [<img alt="Mobile 390x844 T2 contention #2 and exhaustion view" src="continuous-t2-phone.png" width="235">](continuous-t2-phone.png) |

Previously accepted 4-frame (`d2483ef`) screenshots remain in this directory (`replay-*.png`).

---

## 4. Verification Results & Reproduction

```sh
node genesis/experiments/multicreature-continuous/check-replay.cjs
node genesis/experiments/multicreature-one-action/check-replay.cjs
node genesis/build.cjs
node genesis/build.cjs --check
node --test genesis/tests/creature-console.test.cjs genesis/tests/service.test.cjs genesis/tests/observation.test.cjs genesis/tests/renderer.test.cjs
```

With `CHROME_BIN="C:\Program Files (x86)\Microsoft\EdgeCore\159.0.4402.78\msedge.exe"`, `NODE_PATH` pointing to `playwright-core`, and `GENESIS_STATIC_HTTP=1`:

| Suite | Result |
| --- | --- |
| `multicreature-continuous/check-replay.cjs` | **PASS** (`totals: [38139, 22144, 2866, 2392, 41005]`, `costCNY: 0.00637756`, `settled: 18, successful: 15`) |
| `multicreature-one-action/check-replay.cjs` | **PASS** (`totals: [7141, 1792, 1341, 1163, 8482]`, `costCNY: 0.00221428`, `frames: [0, 1, 2, 13]`) |
| `genesis/build.cjs --check` | **PASS** (verifies LF SHA-256 of both replays during bundle build) |
| `creature-console` + `service` + `observation` + `renderer` | **29/29 PASS** (includes SHA-256 `99e3325f...` & `4a0176fb...`, `[0..6,13]` with public `E/S`, zero fabricated fields, T1/T2 contentions & exhaustion, T6→13 skip, server default & switching) |
| `creatures-browser.cjs` (`standalone` + `service`) | **PASS** (bare `/` → 6-tick T1, T2 contention ② + retarget + `0/3`, T3/T6/T13 + `E/S` & `未公开` inspector, retained 4-frame switch with `S` `未公开`, offline probe + live `+1` step, `#river`/`#workbench` non-regression, 5 viewports, mobile T2) |
| `browser.cjs` (`static` + `service`) | **PASS** |
| `river-browser.cjs`, `console-entry.cjs`, `console-browser.cjs` | **ENV BLOCKED → left for DSH/cloud** (host Kaspersky AV injects `POST http://me.kis.v2.scr.kaspersky-labs.com/.../wsm.*` into Edge; security software not disabled). |

---

## 5. Limits & Provenance (per `AGENTS.md`)

- **Frozen replay limits:** Public status only — no private execution state, no intermediate passive ticks (`7–12` in `3b9780f`, `3–12` in `d2483ef`), no death timestamps, no raw model outputs, and `check-replay.cjs` does not authenticate provider receipts.
- **Unverified here:** Clean-browser runs of `river-browser.cjs` / `console-entry.cjs` / `console-browser.cjs`, real mobile hardware / Safari / direct `file://` double-click, and `axe-core` audit.
- **Source artifacts (verbatim):**
  - `genesis/experiments/multicreature-continuous/{replay.json,RESULTS.md,check-replay.cjs}` from `3b9780f91a2dea224006104b41f7d7d2ce344ed3` (`99e3325f384fd3511d23a74558b0ec53a4ce155a9264306346c8069b8ea803cd`).
  - `genesis/experiments/multicreature-one-action/{replay.json,RESULTS.md,check-replay.cjs}` from `d2483ef0ad1e6941764b1e7f702d238a120389e8` (`4a0176fbc8dc6d4075bf13347bbcc0b9a24d5c12ca5ad53cc89ea19e3fcfdeed`).
- **Adapted from / Compared against:** `0448b01`, `480c969`, `f63fd71`, `040f092`.
- **Original work:** unified `adaptFrozenModelReplay()` adapter & `loadFrozenReplay()` SHA-256 verification, sparse discrete step bar, dynamic contention/exhaustion/time-skip summaries, compass-direction & model-wait cues, model action arrows, null-safe inspector, and tests. Zero third-party code added.
