# Minimal Formal Manufacturing Integration (2026-12-31)

- Branch: `research/genesis-manufacturing-integration-2026-12-31`
- Baseline commit: `1c7618317b968569cc12f9fee2a6d32b862701e8` (`research/genesis-next-structural-gaps-2026-12-31`)
- Runtime verified: Python `3.11.9`, Node `v24.22.3`, Git `2.48.1.windows.1`
- Execution mode: fully offline; no live model calls, no credentials, no edits to `main`, sibling repos, or `genesis/experiments/*`.

## Provenance

Adapted from this repository's `demiurge/kernel.py`, `demiurge/rules.py`, `demiurge/checkpoint.py`, `demiurge/runtime.py`, `demiurge/text_adapter.py`, and `genesis/experiments/structural-gaps/hook/atomic/kernel.patch` (commit `1c7618317b968569cc12f9fee2a6d32b862701e8`). The integration moves the verified deferred-commitment synthesis semantics directly into the existing formal `demiurge` pipeline behind an explicit opt-in scenario flag (`deferred_craft_settlement: bool`, default `False`, SWM v2/v3 only) instead of building another offline physics engine. Original project design; no third-party code added.

## Formal Entrypoint Mapping

- **Python formal synthesis entrypoint**: `demiurge/kernel.py` (`Kernel.settle` -> `do_craft`/`produce` & `do_invent` -> `start_craft` -> `begin_tick` -> `complete_job` -> `finish_craft`), wired with `demiurge/scenario.py`, `demiurge/rules.py`, `demiurge/checkpoint.py`, `demiurge/runtime.py`, and opt-in offline support in `demiurge/text_adapter.py`.
- **LOGOS status (factual)**: `genesis/world.js` has no crafting, inventory, or material-binding system. The existing `genesis/experiments/structural-gaps/hook/atomic/test.cjs` runs against an isolated patched copy of `genesis/experiments/creature-bootstrap-repair/sim.cjs`. No second JS physics engine was created and no frozen experiment file was modified.

## Exact Conflicts Requiring Opt-In Gating

Switching SWM v2/v3 unconditionally would break existing frozen contracts:

1. `start_craft` return payload: `tests/test_semantic_world_model.py` and `tests/test_resource_targeting.py` assert `"rule"` at start time; deferred settlement returns `{"ok": True, "due": due}` until completion.
2. Starvation `released` event: `test_starvation_releases_inputs_once_and_prevents_completion` expects minted replacement items; deferred settlement leaves original unconsumed items to drop naturally (`released=[]`) to prevent material duplication.
3. Capacity ground-fallback test: `test_finish_uses_ground_fallback_at_capacity` assumes inputs were pre-deducted at start time.
4. Checkpoint `Job.payload` schema & tamper test: existing tests pin `{"signature", "recipe_id", "recipe_version"}`; deferred in-progress jobs persist `{"signature", "candidate", "parts"}` because rules are not yet registered until completion.
5. Historical trace replay compatibility: `demiurge/experiment.py` `replay()` verifies exact `final_state_hash` and event order on existing v2/v3 traces.
6. Frozen patch guard: `genesis/experiments/structural-gaps/hook/atomic/test_kernel.py` checks a pre-integration SHA-256 (`01a06ee9...`) on `demiurge/kernel.py`; that frozen experiment file is intentionally untouched.

## What Is Wired vs. Explicitly Not Yet Wired

**Wired (opt-in `deferred_craft_settlement: true` on SWM v2/v3)**:
- `demiurge/scenario.py`: validates `deferred_craft_settlement` is a boolean and requires `world_model_version > 1`.
- `demiurge/rules.py`: adds `allow_clarify=False` opt-in parameter on `proposal_shape` and `validate_proposal`; accepts exact `{"schema_version": <v>, "decision": "clarify"}` and raises `RejectedRule("clarify")`.
- `demiurge/kernel.py`: unifies `do_craft`/`produce` and `do_invent` on deferred settlement (`compatible_rule`, no upfront deduction or rule registration, `released=[]` on starvation, strict `job_rule` validation on `{signature, candidate, parts}`, atomic completion check + consume + register + mint with no substitution and no double deduction, `rule_conflict` interruption on same-tick competing candidates, semantic-only `craft_outcomes` without raw internal IDs).
- `demiurge/checkpoint.py`: `read_job` decodes and DSL-validates deferred `candidate` (`RuleDefinition`) and `parts` (tuple of `(item_id, material, qty)`), rejecting tampered capabilities, durability, signature, duplicate/invalid parts, or extra payload keys even with a recomputed digest.
- `demiurge/runtime.py`: pushes living residents' `craft_outcomes` into `agent.deferred` as `{"kind": "feedback", "data": {"action": "craft_settlement", "result": ...}}` (budget-safe across compaction, persisted in checkpoints, no raw internal IDs; emits `craft_outcome_undelivered` if paused).
- `demiurge/text_adapter.py`: adds `schema_version` and `allow_clarify=False` opt-in parameters to `TextDemiurgeProvider` with clarify-aware instruction; `configured_providers()` keeps its `world_model_version > 1` guard unchanged.

**NOT yet wired (requires explicit architecture decision before default-on / `main`)**:
1. Default-on migration vs. introducing a new `world_model_version=4` to preserve old v2/v3 traces and checkpoints cleanly.
2. Enabling live model transport for SWM v2/v3 in `configured_providers()`.
3. Keeping `clarify` strictly code-only (`{"schema_version": 2, "decision": "clarify"}`) vs. adding a bounded structured missing-info field.
4. `demiurge/webui/app.js` line 564 copy (`"退回 "` displayed on `craft_interrupted` even when `released == []`).
5. Formal LOGOS manufacturing schema inside `genesis/world.js` (separate world architecture decision).

## Reproduction & Acceptance Path

```powershell
python -m unittest discover -s tests -p "test_*.py" -v
node --test genesis/experiments/structural-gaps/hook/atomic/test.cjs
```

### Verification Results (this run)

- `python -m unittest discover -s tests -p "test_*.py"` (Windows Python 3.11.9): 98 passed, 0 failed, 1 Windows-only import error (`test_r1_batch` imports POSIX `resource` in unmodified `demiurge/batch.py`). All 10 tests in `tests/test_deferred_craft_integration.py` passed (`0` failures, `0` errors).
- `node --test genesis/experiments/structural-gaps/hook/atomic/test.cjs` (Node `v24.22.3`, run with LF-checked-out `sim.cjs`, Git `patch.exe`, and a temp `python3.exe` alias pointing to Python 3.11.9): `4/4` passed (`0` failed). Afterward `sim.cjs` was restored to the exact checkout state and the temporary shim directory was deleted.

Test evidence limits: all checks are offline deterministic unit/integration tests using fixture/scripted providers and `FakeTransport`. No live model behavior, natural-language `clarify` quality, or `genesis/world.js` manufacturing was tested.
