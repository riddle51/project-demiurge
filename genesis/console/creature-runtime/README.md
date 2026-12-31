# Genesis Multi-Creature Console Runtime Prototype

- **Branch:** `feature/genesis-creature-console-runtime-2026-12-31`
- **Base commit (uniting all three requested inputs):** `f63fd713e8e7454d7b9c19773f81bf3fd04b5253`
  - Verified ancestor `0448b01ae424b55e92aefacd4f844f8a415e63c3` (`feature/genesis-console-experience`) — exit 0
  - Verified ancestor `480c969528af5bb0675ff53ecc731bef16c8a74a` (`research/genesis-creature-bootstrap-repair-2026-12-30`) — exit 0
  - Zero edits to `demiurge/`, `genesis/{world,vm,session,worker}.js`, `genesis/experiments/*`, Astra's branches, or `main`.
- **Environment:** Windows 11, Node.js `v24.22.3`, Microsoft Edge/Chromium `159.0.4402.78`, `playwright-core` (cached), zero external runtime dependencies, zero model/Qwen API calls.
- **Data contract:** [CONTRACT.md](CONTRACT.md)

---

## 1. Connection Audit & Minimal Boundary

`0448b01` (Win98 pixel console) and `480c969` (hardened multi-Creature world `sim.cjs`) plus `f63fd71` (`adapter.cjs` connecting `parse_py`/`parse_js`/`vm.cjs` onto `sim.cjs`) connect cleanly with **zero changes to Kernel/LOGOS semantics**:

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
        ▼  (read-only observer + optional real Kernel stepping)
genesis/creatures.js + creatures.css  (#creatures view inside genesis/shell.html & index.html)
genesis/server.cjs                    (/creatures/state, /creatures/command, --witness)
```

Key design choices:
- **Zero physics duplicated:** Browser live-stepping wraps unmodified `repair/sim.cjs` and `policies.cjs` directly inside the existing 3rd `<script>` block via `build.cjs` (preserving `service.test.cjs`'s `scripts.length === 4` assertion untouched).
- **Honest provenance everywhere:** All built-in witnesses carry `sourceKind: "scripted_offline"` and `autonomousCreature: false`, rendered with a persistent amber badge (`离线见证 · scripted/offline（非自主 Creature）`). Future live redacted model snapshots switch to a mint badge (`live_model_redacted`).
- **World-first UI:** Keeps pixel/Win98 style, discrete chess-pawn tile stepping (teal A / ochre B / plum C / gray dead), river & bridge map, and existing terminology (`Creature` / `Soul` / `LOGOS` / `Kernel`). Both the right-side Inspector (`[I]`) and bottom Research Drawer (`[D]`) start collapsed.
- **Old paths preserved:** `#river` (5-frame storyboard) and `#workbench` (lamp/rover LOGOS/0 console) remain untouched and isolated.

---

## 2. Entry Points

1. **Offline single-file bundle:** open `genesis/index.html#creatures` directly in a modern browser (or click **模拟** in the header from `#river` / `#workbench`).
2. **Local loopback server (supports server-side `exp4_logos_py` / `exp4_logos_js` live stepping):**
   ```sh
   node genesis/server.cjs
   # open http://127.0.0.1:4380/#creatures
   ```
3. **Astra future live redacted snapshot watch mode:**
   ```sh
   node genesis/server.cjs --witness path/to/live-snapshot.json
   ```
   (Or set `GENESIS_CREATURE_WITNESS=path/to/live-snapshot.json`.)

---

## 3. Built-in Offline Witnesses (Real `repair/sim.cjs` Kernel)

| Witness File | Driver (`autonomousCreature: false`) | Ticks | Alive | Final FP (label-inv) | Replay | Key Real Events |
| --- | --- | ---: | ---: | --- | --- | --- |
| `creatures-exp4-logos-py.json` | `adapter.cjs` + `FORAGER_PY` (exact match to `adapter.runAdapted`) | 20 | 3 | `1e39c8ce` (`c748e8b3`) | ✓ | `moved` 3, `harvested` 14, `refused:depleted` 6, `ate` 12, `regenerated` 12, `wait` 25 |
| `creatures-bridge-contention.json` | `greedyForager (eat<55, wantMaterials)` | 16 | 2 | `84da694d` (`c731b080`) | ✓ | `moved` 21, `harvested` 10, `refused:depleted` 1, `picked_up` 3, `ate` 7, `regenerated` 9, `blocked:no_energy` 1, `starved` 1 (with `stick-bridge` drop & re-pickup at T14) |
| `creatures-starvation-drop.json` | `greedyForager (eat<55)` | 15 | 2 | `38cbbfa0` (`b2fb0ae7`) | ✓ | `starved` 1 (`C` at `S≤10`, drops `stick-C`), `harvested` 10, `refused:depleted` 4, `ate` 6, `regenerated` 10 |

Note: `bridge_contention` demonstrates natural `blocked: no_energy`, `refused: depleted`, `picked_up`, `starved`, drop-on-death, and re-pickup rather than a forced simultaneous tile-move collision.

---

## 4. Real Screenshots (`1440×920` desktop & `390×844` mobile, Edge/Chromium `159.0.4402.78`)

| Default World-First View (`T0`, inspector & drawer closed) | Contention Tick (`T1`, inspector + Manhattan visibility diamond) |
| --- | --- |
| [![Default 3-Creature river view](creatures-map-default.png)](creatures-map-default.png) | [![Contention T1 with Creature A inspector and vision diamond](creatures-contention-inspector.png)](creatures-contention-inspector.png) |
| **`Soul · LOGOS` Tab + Open Audit Drawer (`✓ 1e39c8ce`)** | **Live-Stepped `bridge_contention` (`T17`, dead pawn + carried items)** |
| [![Soul LOGOS tab and conservation replay audit drawer](creatures-logos-audit-drawer.png)](creatures-logos-audit-drawer.png) | [![Live stepped bridge contention at T17](creatures-bridge-live.png)](creatures-bridge-live.png) |

Mobile (`390×844`, `T1`, full-width timeline row): [<img alt="Mobile 390x844 view" src="creatures-phone.png" width="235">](creatures-phone.png)

---

## 5. Verification Results & Reproduction

### Commands Run
```sh
node genesis/creature-witness.cjs --write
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
| `creature-console.test.cjs` | **6/6 PASS** (witnesses, `1e39c8ce`/`c748e8b3`, all event kinds, anti-impersonation & redaction guards, synthetic Astra snapshot, loopback `/creatures/*` & `/session` isolation) |
| `repair` + `integration-audit` + `boundary` | **31/31 PASS** |
| Existing 9 Genesis JS suites (`observation`, `renderer`, `kernel`, `card`, `relay`, `service`, `intake`, `hunger-rc`, `action-boundary`) | **72/72 PASS** |
| `creatures-browser.cjs` (`standalone` + `service`, 5 viewports, 5 PNG captures) | **PASS** (0 console/page errors, 0 overflow/obstruction) |
| `browser.cjs` (`static` + `service`) | **PASS** |
| `console-layout.cjs` (`standalone` + `service`, 36 viewports × 3 layouts) | **PASS** |
| `console-limits.cjs` (`standalone` + `service`, 160 entities, T12000, 8 branches) | **PASS** |
| `river-browser.cjs`, `console-entry.cjs`, `console-browser.cjs` | **ENV BLOCKED** (host Kaspersky AV injects `POST http://me.kis.v2.scr.kaspersky-labs.com/.../wsm.*` into Edge, tripping those suites' global `POST` request listeners before completion — zero Genesis bugs; separate read-only diagnostic confirmed `#river` pawn diff `[7]`, `#glossary` regex, 30-viewport header/river layout audit, 0 loopback POSTs on `#river`, and exact 1 `session:view` POST on `#workbench`.) |

---

## 6. Unverified Items

- **Real live 3-Creature LLM/Qwen runs:** Awaiting Astra's redacted snapshot/receipt branch; no model/Qwen calls were executed here.
- **Clean-browser runs of `river-browser.cjs`, `console-entry.cjs`, `console-browser.cjs`:** Should be re-run in a clean Chromium environment without host AV script injection (e.g., independent DeepSeek verification).
- **Real mobile hardware / Safari / direct `file://` double-click:** Tested via Edge headless (`GENESIS_STATIC_HTTP=1`) and loopback server only.
- **`axe-core` automated accessibility scan:** Not installed in this workspace.
- **`projection.test.cjs` test 7:** Known Windows `python3` Store stub (`9009`) carried forward from `f63fd71`.
- **Windows `core.autocrlf=true` baseline note:** Fresh checkout before any edits showed a 9-byte CRLF vs LF difference in `build.cjs --check` (`LF-eq === true`). Rebuilding produces an exact match.
- **Inherited `repair/sim.cjs` fingerprint blind spot:** Held non-berry item type changes (e.g., `stick` vs `fiber`) are omitted from `repair/sim.cjs` `fingerprint()` as noted in `f63fd71`; left unmodified to preserve Kernel semantics.

---

## 7. Design Decisions Requiring Scarlett's Input

1. **Default landing route (`/`):** Keep `/` on the 5-frame `#river` storyboard (preserving old tests and documentation) or flip `/` to `#creatures` once reviewed?
2. **Formal world-law freeze decisions (from `f63fd71`):** Before coupling live 3-Creature models into formal `genesis/world.js`, lock (a) tick phase & regen sign, (b) `wait` 0 E vs 1 E energy cost, (c) canonical contention tie-break rule, and (d) single LOGOS surface.
3. **Live observation transport for Astra's runs:** Keep zero-dependency HTTP `--witness` polling (2s interval when `watchActive === true`) or upgrade to SSE/WebSocket push?
4. **Additional offline contention fixtures:** Keep `bridge_contention`'s natural policy trajectory (`blocked: no_energy`, `refused: depleted`, drop & re-pickup), or add a dedicated simultaneous tile-move collision witness fixture?

---

## 8. Provenance (per `AGENTS.md`)

- **Adapted from:**
  - `genesis/river.js`, `genesis/panels.js`, `genesis/art.js`, `genesis/style.css`, `genesis/shell.html`, `genesis/app.js`, `genesis/server.cjs`, `genesis/build.cjs` (`0448b01ae424b55e92aefacd4f844f8a415e63c3`)
  - `genesis/experiments/creature-bootstrap-repair/{sim,policies}.cjs` (`480c969528af5bb0675ff53ecc731bef16c8a74a`) — imported/wrapped unmodified
  - `genesis/experiments/creature-logos-integration-audit/adapter.cjs` (`f63fd713e8e7454d7b9c19773f81bf3fd04b5253`) — imported unmodified
  - `genesis/experiments/logos-creature-boundary/{parse_py,parse_js,vm,runner}.cjs` (`040f092bd30b212e86d1be48236653fbd0a71558`) — imported unmodified
- **Compared against:** `genesis/experiments/logos-behavior-validation/RESULTS_REDACTED.json` (`9eff8c16b1aca2648c0797d38346db5962b24d5e`) for redacted receipt metadata conventions.
- **Original work:** `genesis/creature-contract.js`, `genesis/creature-witness.cjs`, `genesis/creatures.js`, `genesis/creatures.css`, offline witness examples, `genesis/tests/creature-console.test.cjs`, `genesis/tests/creatures-browser.cjs`, screenshots, and documentation. Zero third-party code or external assets added.
