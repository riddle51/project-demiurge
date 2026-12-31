# Genesis Multi-Creature Witness & Snapshot Data Contract

- **Contract module:** [genesis/creature-contract.js](../../creature-contract.js) (`globalThis.Logos.CreatureContract` / CommonJS `require`)
- **Schema versions:**
  - Canonical full witness: `genesis.creature.witness.v1`
  - Minimal live snapshot import envelope (future Astra drop-in): `genesis.creature.live_snapshot.v1`
- **Dependencies:** Zero external dependencies. Runs identically in Node.js 22+/24+ and modern browsers.

---

## 1. Provenance & Anti-Impersonation Invariants

Every witness or snapshot must declare `provenance.sourceKind`:

| `sourceKind` | Required Fields | UI Badge | Meaning |
| --- | --- | --- | --- |
| `"frozen_model_replay"` | `redacted: true`, `live: false`, non-empty `model` | Slate-blue: `冻结脱敏回放 · <model>（非 live）` | Permanently closed redacted real model replay (e.g., `d2483ef` `multicreature-one-action/replay.json` with exact 4 frames `T0/T1/T2/T13` and passive `timeSkip`). Unobserved fields stay `null`. |
| `"scripted_offline"` | `autonomousCreature: false` (MUST be `false`; `true` throws) | Amber: `离线见证 · scripted/offline（非自主 Creature）` | Deterministic offline probe or script running on `repair/sim.cjs`. Never presented as an autonomous Creature. |
| `"live_model_redacted"` | `redacted: true`, non-empty string `model` | Mint: `真实模型脱敏回执 · live_model_redacted（<model>）` | Redacted snapshot + receipts from real model execution (e.g., future Astra 3-Creature run). |

Actor `soulKind` must match `provenance.sourceKind`:
- `frozen_model_replay`: `frozen_model_replay`.
- `scripted_offline`: `logos_offline_probe`, `policy_probe`, `scripted_offline`, `deterministic_policy`.
- `live_model_redacted`: `live_model_redacted`, `live_model`, `model_redacted`.

---

## 2. Redaction Guardrails (Forbidden Keys)

`scanForbiddenKeys()` recursively rejects any document containing the following keys (case-insensitive) at any nesting depth before rendering or accepting an import:

```
rawCode, generatedSource, generatedCode, rawReply, rawResponse,
promptText, systemPrompt, apiKey, authorization, cookie, secret,
privateLog, email, phone
```

Only redacted receipts, SHA-256 hashes (`programSha256`), VM status/wake/action counts, local observer references (`b-*`, `it-*`, `c-*`), world coordinates, energy/satiety ledgers, and event logs may cross the console boundary.

---

## 3. Canonical Witness Structure (`genesis.creature.witness.v1`)

```json
{
  "schemaVersion": "genesis.creature.witness.v1",
  "witnessId": "exp4_logos_py",
  "title": "Exp 4 · 河岸双丛争用（LOGOS Py 离线探针）",
  "description": "Optional summary",
  "provenance": {
    "sourceKind": "scripted_offline",
    "autonomousCreature": false,
    "redacted": true,
    "kernel": "creature-bootstrap-repair/sim.cjs@480c969",
    "adapter": "creature-logos-integration-audit/adapter.cjs@f63fd71",
    "vm": "logos-creature-boundary/parse_py+vm@040f092",
    "model": null,
    "programSha256": "<64-hex sha256 or null>"
  },
  "world": {
    "width": 11,
    "height": 7,
    "map": ["ggwgggggggg", "..."],
    "visibility": 4,
    "halfLife": 4,
    "berryNutrition": { "e": 25, "s": 50 },
    "replayConfig": { "...": "optional; required for bit-exact replay verification" }
  },
  "actors": [
    {
      "id": "A",
      "label": "Creature A",
      "palette": "ceramic",
      "soulKind": "logos_offline_probe",
      "driverLabel": "LOGOS/FORAGER_PY (offline probe)"
    }
  ],
  "frames": [
    {
      "tick": 0,
      "bodies": [
        {
          "id": "A",
          "x": 4,
          "z": 2,
          "alive": true,
          "E": 80,
          "C": 100,
          "S": 55,
          "L": 100,
          "load": 0,
          "capacity": 4,
          "visibility": 4,
          "grants": { "move": true, "harvest": true, "pickup": true, "eat": true },
          "inventory": [],
          "lastResult": null,
          "localObs": { "tick": 0, "visibility": 4, "egocentricSelf": {}, "nearby": [] },
          "logos": {
            "lang": "py",
            "wakes": 0,
            "actions": 0,
            "vmStatus": "idle",
            "intentOp": null,
            "receipt": null,
            "programSha256": "<64-hex or null>"
          }
        }
      ],
      "bushes": [{ "id": "bush-1", "x": 5, "z": 2, "berries": 1, "max": 2 }],
      "groundItems": [],
      "events": [],
      "stats": {
        "berriesHarvested": 0,
        "berriesConsumed": 0,
        "berriesRegenerated": 0,
        "moveConflicts": 0,
        "harvestConflicts": 0,
        "pickupConflicts": 0
      },
      "ledger": { "energyDelta": 0, "berryDelta": 0 },
      "fingerprint": "cacac795",
      "fingerprintLabelInv": "...",
      "invariantsOk": true
    }
  ],
  "journal": [],
  "summary": {
    "totalTicks": 20,
    "finalAlive": 3,
    "finalFingerprint": "1e39c8ce",
    "finalFingerprintLabelInv": "c748e8b3",
    "stats": {},
    "replayVerified": true
  }
}
```

### World Validation Rules
- Terrain characters allowed in `world.map`: `g`, `.`, `w`, `b`.
- `frames[].tick` must be non-negative integers and strictly increasing.
- Alive bodies must stay in bounds, off water (`w`), off bushes, and never occupy the same `(x, z)` tile.
- Ground items must stay in bounds, off water (`w`), and off bushes.
- If `world.replayConfig` and `journal` are present, `verifyWitnessReplay(sim, witness)` replays from `T0` and checks both `fingerprint` and `fingerprintLabelInv`. Otherwise it returns `{ verifiable: false, reason: "snapshot_only_no_kernel_journal" }`.

---

## 4. Future Astra Drop-In Guide (`genesis.creature.live_snapshot.v1`)

Astra's live 3-Creature runner can connect **with zero code edits to this branch** using either path:

### Option A: One-off File Import
1. Export a redacted JSON snapshot matching `genesis.creature.live_snapshot.v1`:
   ```json
   {
     "schemaVersion": "genesis.creature.live_snapshot.v1",
     "provenance": {
       "sourceKind": "live_model_redacted",
       "redacted": true,
       "model": "qwen3.7-flash",
       "runId": "live-three-creature-001"
     },
     "world": {
       "map": ["ggwgggggggg", "ggbgggggggg", "ggwgggggggg"]
     },
     "actors": [
       { "id": "A" },
       { "id": "B" },
       { "id": "C" }
     ],
     "frames": [
       {
         "tick": 0,
         "bodies": [
           { "id": "A", "x": 1, "z": 1, "E": 80, "C": 100, "S": 60, "receipt": { "ok": true, "op": "move" } }
         ],
         "bushes": [{ "id": "bush-1", "x": 4, "z": 1, "berries": 1, "max": 2 }],
         "groundItems": [],
         "events": [{ "tick": 0, "kind": "moved", "actor": "A", "from": [0, 1], "to": [1, 1] }]
       }
     ]
   }
   ```
2. Open `#creatures` → click **导入见证** (`#creatureImport`) and select the JSON file.
3. The console calls `normalizeRedactedLiveBundle()`, switches the badge to green (`live_model_redacted`), and renders all ticks. If any forbidden key is present, import is rejected and the prior valid witness remains loaded.

### Option B: Live Local Watch Mode
Start the loopback server pointing at the file Astra updates atomically:

```sh
node genesis/server.cjs --witness path/to/live-snapshot.json
```

Or via environment variable:

```sh
GENESIS_CREATURE_WITNESS=path/to/live-snapshot.json node genesis/server.cjs 4380
```

When `#creatures` is open against `server.cjs`, the UI polls `POST /creatures/command` (`{ "type": "poll" }`) every 2 seconds only when `watchActive === true`. Whenever the file's `mtimeMs` changes, the server re-reads, validates, and serves the updated witness (keeping the prior valid state if a write is invalid or unredacted).

---

## 5. Provenance (per `AGENTS.md`)

- **Compared against:**
  - `genesis/experiments/creature-bootstrap-repair/sim.cjs` (`480c969528af5bb0675ff53ecc731bef16c8a74a`)
  - `genesis/experiments/creature-logos-integration-audit/adapter.cjs` (`f63fd713e8e7454d7b9c19773f81bf3fd04b5253`)
  - `genesis/experiments/logos-behavior-validation/RESULTS_REDACTED.json` (`9eff8c16b1aca2648c0797d38346db5962b24d5e`)
- **Original work:** Schema specification, redaction/anti-impersonation validator, snapshot normalization, and loopback watch boundary. Zero third-party code and zero raw model artifacts.
