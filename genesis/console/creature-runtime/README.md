# Genesis Multi-Creature Console Runtime Prototype

- **Branch:** `feature/genesis-creature-console-runtime-2026-12-31`
- **Base commit (uniting all three requested inputs):** `f63fd713e8e7454d7b9c19773f81bf3fd04b5253`
  - Verified ancestor `0448b01ae424b55e92aefacd4f844f8a415e63c3` (`feature/genesis-console-experience`) — exit 0
  - Verified ancestor `480c969528af5bb0675ff53ecc731bef16c8a74a` (`research/genesis-creature-bootstrap-repair-2026-12-30`) — exit 0
  - Zero edits to `demiurge/`, `genesis/{world,vm,session,worker}.js`, `genesis/experiments/*`, Astra's branches, or `main`.
- **Environment:** Windows 11, Node.js `v24.22.3`, Microsoft Edge/Chromium `159.0.4402.78`, `playwright-core` (cached), zero external runtime dependencies, zero model/Qwen API calls.
- **Data contract:** [CONTRACT.md](CONTRACT.md)

---

## 1. Current Status & Default Entry Switch

- **Default landing route `/` now opens `#creatures`** (multi-Creature research workbench) directly, instead of the legacy 5-frame `#river` storyboard or lamp workbench.
- **Historical regression / optional scenes preserved intact:**
  - `#river`: click **河岸脚本** (`#creatureToRiver`, always visible as a compact icon on mobile) or open `#river`.
  - `#workbench`: click **工作台** (`#switchDesk`, LOGOS/0 lamp/battery/card console) or open `#workbench`.
- **Live 3-Creature Qwen status (honest boundary):** The real 3-Creature Qwen first slot stopped after exceeding its output cap and produced **zero real settled snapshots**. This branch contains **no fake `live_model_redacted` presets or data**, and keeps the zero-dependency HTTP polling/replay architecture (no SSE/WebSocket added) ready to ingest real redacted snapshots when they arrive.

---

## 2. Connection Audit & Minimal Boundary

`0448b01` (Win98 pixel console) + `480c969` (hardened multi-Creature world `sim.cjs`) + `f63fd71` (`adapter.cjs` connecting `parse_py`/`parse_js`/`vm.cjs` onto `sim.cjs`) connect cleanly with **zero changes to Kernel/LOGOS semantics**:

```text
Unmodified repair/sim.cjs (480c969) + policies.cjs
Unmodified adapter.cjs (f63fd71) + logos-creature-boundary/{parse_py,parse_js,vm,runner}.cjs (040f092)
        │
        ▼  (pure snapshot capture, validation, replay check)
genesis/creature-contract.js   (genesis.creature.witness.v1 / live_snapshot.v1)
genesis/creature-witness.cjs   (offline witness generator + loopback service + --witness watch)
        │
        ├── genesis/examples/creatures-exp4-logos-py.json     (T0..T20, FP 1e39c8ce / c748e8b3)
        ├── genesis/examples/creatures-bridge-contention.json (T0..T16, live-steppable in browser & server)
        └── genesis/examples/creatures-starvation-drop.json   (T0..T15, S<=10 drop-on-death)
        │
        ▼  (default / #creatures observer + optional real Kernel stepping)
genesis/creatures.js + creatures.css
genesis/server.cjs                    (/creatures/state, /creatures/command, --witness)
```

Key workbench capabilities:
- **Zero physics duplicated:** Browser live-stepping wraps unmodified `repair/sim.cjs` and `policies.cjs` directly inside the existing 3rd `<script>` block via `build.cjs` (preserving `service.test.cjs`'s `scripts.length === 4` assertion untouched).
- **Honest source attribution:** All built-in witnesses carry `sourceKind: "scripted_offline"` and `autonomousCreature: false`. Top bar shows `离线见证 · scripted/offline（非自主 Creature）`, HUD step badge explicitly states `（无模型）` (`本机内核步进（无模型）` / `离线内核步进（无模型）` / `离线见证回放（无模型）`), and each Creature Inspector displays `行为来源` + `本拍动作意图` directly above `lastResult`.
- **1-click event-to-Creature locating:** Clicking `T#` or actor button in **Kernel 事件与回执** jumps to that tick, selects/centers that Creature or bush on the map, and opens the Inspector. Clicking **筛选此对象事件** filters the event drawer back to that actor. Clicking the bottom settlement bar highlights the priority event actor on that tick.
- **Mobile mutual exclusion (no occlusion):** On compact viewports (`≤720px` width or `≤600px` height), opening the Inspector auto-closes the Research Drawer and vice versa, keeping the map canvas visible and controls unobstructed.

---

## 3. Entry Points

1. **Offline single-file bundle:** open `genesis/index.html` directly (defaults to `#creatures`; `#river` and `#workbench` accessible by header/bar buttons or hash).
2. **Local loopback server:**
   ```sh
   node genesis/server.cjs
   # open http://127.0.0.1:4380/   (defaults to #creatures)
   # optional: http://127.0.0.1:4380/#river or http://127.0.0.1:4380/#workbench
   ```
3. **Future redacted live snapshot watch mode:**
   ```sh
   node genesis/server.cjs --witness path/to/live-snapshot.json
   ```
   (Or set `GENESIS_CREATURE_WITNESS=path/to/live-snapshot.json`.)

---

## 4. Built-in Offline Witnesses (Real `repair/sim.cjs` Kernel)

| Witness File | Driver (`autonomousCreature: false`) | Ticks | Alive | Final FP (label-inv) | Replay | Key Real Events |
| --- | --- | ---: | ---: | --- | --- | --- |
| `creatures-exp4-logos-py.json` | `adapter.cjs` + `FORAGER_PY` (exact match to `adapter.runAdapted`) | 20 | 3 | `1e39c8ce` (`c748e8b3`) | ✓ | `moved` 3, `harvested` 14, `refused:depleted` 6, `ate` 12, `regenerated` 12, `wait` 25 |
| `creatures-bridge-contention.json` | `greedyForager (eat<55, wantMaterials)` | 16 | 2 | `84da694d` (`c731b080`) | ✓ | `moved` 21, `harvested` 10, `refused:depleted` 1, `picked_up` 3, `ate` 7, `regenerated` 9, `blocked:no_energy` 1, `starved` 1 (with `stick-bridge` drop & re-pickup at T14) |
| `creatures-starvation-drop.json` | `greedyForager (eat<55)` | 15 | 2 | `38cbbfa0` (`b2fb0ae7`) | ✓ | `starved` 1 (`C` at `S≤10`, drops `stick-C`), `harvested` 10, `refused:depleted` 4, `ate` 6, `regenerated` 10 |

---

## 5. Real Default-Entry Screenshots (Edge/Chromium `159.0.4402.78`)

| Default `/` Desktop (`1440×920`, inspector & drawer closed) | Research Workbench (`1440×920`, event-located B, `局部感知` + audit drawer) |
| --- | --- |
| [![Default desktop landing directly on #creatures](creatures-default-desktop.png)](creatures-default-desktop.png) | [![Research workbench locating Creature B with visibility diamond and replay audit](creatures-workbench-research.png)](creatures-workbench-research.png) |

| Default `/` Mobile (`390×844`, `#river` button & full-width timeline) | Mobile Inspector (`390×844`, Creature A attribution, drawer auto-closed) |
| --- | --- |
| [<img alt="Default mobile landing on #creatures" src="creatures-default-phone.png" width="235">](creatures-default-phone.png) | [<img alt="Mobile inspector showing behavior attribution without occlusion" src="creatures-phone-inspector.png" width="235">](creatures-phone-inspector.png) |

---

## 6. Verification Results & Reproduction

```sh
node genesis/build.cjs
node genesis/build.cjs --check
node --test genesis/tests/creature-console.test.cjs
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs
node --test genesis/tests/observation.test.cjs genesis/tests/renderer.test.cjs genesis/tests/kernel.test.cjs genesis/tests/card.test.cjs genesis/tests/relay.test.cjs genesis/tests/service.test.cjs genesis/tests/intake.test.cjs genesis/tests/hunger-rc.test.cjs genesis/tests/action-boundary.test.cjs
```

With `CHROME_BIN="C:\Program Files (x86)\Microsoft\EdgeCore\159.0.4402.78\msedge.exe"`, `NODE_PATH` pointing to `playwright-core`, and `GENESIS_STATIC_HTTP=1`:

| Suite | Result |
| --- | --- |
| `genesis/build.cjs --check` | **PASS** (`Standalone bundle is current.`) |
| `creature-console.test.cjs` | **6/6 PASS** |
| Existing 9 Genesis JS suites | **72/72 PASS** |
| `repair` + `integration-audit` + `boundary` | **31/31 PASS** (verified earlier on this branch; untouched) |
| `creatures-browser.cjs` (`standalone` + `service`, 4 new screenshots) | **PASS** (default `/` → `#creatures`, event locate, attribution, replay verify, live `+1` step, import/redaction guard, `#river`/`#workbench` non-regression, 5 viewports including `#creatureToRiver`, mobile mutual exclusion) |
| `browser.cjs` (`static` + `service`) | **PASS** |
| `console-layout.cjs` (`standalone` + `service`, 36 viewports × 3 layouts) | **PASS** |
| `console-limits.cjs` (`standalone` + `service`, 160 entities, T12000, 8 branches) | **PASS** |
| `#river` read-only diagnostic (`url + "#river"`) | **PASS** (pawn diff `[7]`, `#glossary` regex, 30 viewports audit, 0 local POSTs on `#river`, `#workbench <-> #river` isolation) |
| `river-browser.cjs`, `console-entry.cjs`, `console-browser.cjs` | **ENV BLOCKED → left for DSH/cloud** (host Kaspersky AV injects `POST http://me.kis.v2.scr.kaspersky-labs.com/.../wsm.*` into Edge, tripping global `POST` listeners; security software not disabled). `river-browser.cjs` updated minimally to navigate explicitly to `url + "#river"`. |

---

## 7. Unverified Items & Open Boundaries

- **Real live 3-Creature model snapshots:** Awaiting a live run that settles cleanly (current Qwen first slot exceeded output cap with zero real snapshots).
- **Clean-browser runs of `river-browser.cjs`, `console-entry.cjs`, `console-browser.cjs`:** Deferred to DSH/cloud verification without host AV script injection.
- **Real mobile hardware / Safari / direct `file://` double-click / `axe-core` scan:** Not tested in this Windows headless Edge workspace.
- **Inherited from `f63fd71`:** `projection.test.cjs` test 7 (Windows `python3` Store stub) and `repair/sim.cjs` `fingerprint()` omitting held non-berry item types.
- **Formal world-law decisions (unchanged):** Tick phase/regen order, `wait` 0 E vs 1 E cost, canonical contention tie-break rule, and single LOGOS surface remain unfrozen pending Scarlett's decision before touching formal `genesis/world.js`.

---

## 8. Provenance (per `AGENTS.md`)

- **Adapted from:**
  - `genesis/river.js`, `genesis/panels.js`, `genesis/art.js`, `genesis/style.css`, `genesis/shell.html`, `genesis/app.js`, `genesis/server.cjs`, `genesis/build.cjs` (`0448b01ae424b55e92aefacd4f844f8a415e63c3`)
  - `genesis/experiments/creature-bootstrap-repair/{sim,policies}.cjs` (`480c969528af5bb0675ff53ecc731bef16c8a74a`) — imported/wrapped unmodified
  - `genesis/experiments/creature-logos-integration-audit/adapter.cjs` (`f63fd713e8e7454d7b9c19773f81bf3fd04b5253`) — imported unmodified
  - `genesis/experiments/logos-creature-boundary/{parse_py,parse_js,vm,runner}.cjs` (`040f092bd30b212e86d1be48236653fbd0a71558`) — imported unmodified
- **Compared against:** `genesis/experiments/logos-behavior-validation/RESULTS_REDACTED.json` (`9eff8c16b1aca2648c0797d38346db5962b24d5e`).
- **Original work:** `genesis/creature-contract.js`, `genesis/creature-witness.cjs`, `genesis/creatures.js`, `genesis/creatures.css`, offline witness examples, `genesis/tests/creature-console.test.cjs`, `genesis/tests/creatures-browser.cjs`, screenshots, and documentation. Zero third-party code or external assets added.
