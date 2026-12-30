# Stage 1 Offline Prep: LOGOS Syntax & Transport Comparison

- **Branch:** `research/genesis-logos-language-stage1-prep-2026-12-30` (branched from `f63fd713e8e7454d7b9c19773f81bf3fd04b5253`)
- **Status:** **Pre-run review checkpoint — zero live LLM calls executed.**
- **Sole frozen execution stack (zero physics or formal edits):**
  - World & replay: `genesis/experiments/creature-bootstrap-repair/sim.cjs` (`480c969`)
  - Adapter: `genesis/experiments/creature-logos-integration-audit/adapter.cjs` (`f63fd71`)
  - Frontends & VM: `genesis/experiments/logos-creature-boundary/{parse_py,parse_js,vm}.cjs` (`040f092`)
  - Secure transport & schema diagnostics: `genesis/experiments/flash.py`, `genesis/experiments/g6/diagnostics.py`
- **Manifest:** [MANIFEST.json](MANIFEST.json) (canonical-LF SHA-256 `65c8ad7be4c8ff6ed856c834577eb50be4aad656a22ff6b2a97b4e6b58da72e5`; all 24 request payloads/hashes, order, budgets, tasks, and model parameters match `dfcd885` identically)
- **Integrity gate:** `frozen_files` hashes normalize `CRLF -> LF` for cross-platform reproducibility. `init`, `next --live`, and `run_batch()` verify the committed `MANIFEST.json`, `plan_sha256`, `manifest_sha256`, `schedule`, and `pending_slot is None` before reserving or sending any request.
- **Explicit non-claims:** No formal Kernel/LOGOS/lifecycle/frontend/`main` edits, no budget grid, no default preference for Python-ish vs JS-ish or multi-tick vs 1-call-per-Wake, and hand-written `3 vs 60` Wakes is **not** treated as a model cost conclusion.

---

## 1. World, Adapter & Fingerprint Audit (Closed Without Altering Physics)

Inspecting `repair/sim.cjs` (`480c969`) and `adapter.cjs` (`f63fd71`) identified four evaluation blind spots that would distort automated scoring if left unguarded:

| Blind spot | Exact behavior in frozen code | Mitigation in [eval_world.cjs](eval_world.cjs) (zero world edits) |
| --- | --- | --- |
| Held item types omitted from `fingerprint()` | `repairSim.fingerprint()` hashes `load` (integer count), so holding `stick` vs `fiber` collides (`T2` false pass risk). | `fullStateDigest()` (SHA-256) includes sorted held item types per body. Verified offline (`test_stage1_prep.cjs` #1). |
| `lastResult` / ledger / `grants` / `sAnchor` / trajectory omitted | `unauthorized` (`0 E`) and `wait` (`0 E`) collide in `repairSim.fingerprint()`. | `fullStateDigest()` hashes `lastResult`, `grants`, `energyLedger`, `sAnchor`, `sAnchorTick`, `conflictCounts`, `events`, and `journal`; replay asserts **both** `repairSim.fingerprint` and `fullStateDigest` match. |
| `adapter.cjs` `runAdapted()` re-invokes terminated programs | When a program returns/finishes before `totalTicks`, `runAdapted()` wakes `actorPrograms` again. | `eval_world.cjs` calls `adapter.{projectView,translateIntent,normalizeReceipt}` directly and parks finished/faulted programs on `{op:"wait"}` for remaining ticks (strict single-Wake test). |
| `normalizeReceipt()` `edible` asymmetry | Sets `edible: true` for harvested bush berries, omits `edible` for picked-up ground berries. | `API_CARD` documents exact guaranteed receipt fields `{ok, op, tick, ref?, kind?, reason?}` and advises checking `self.sense().self.items` rather than relying on `edible` in `take()` receipts. |

---

## 2. Unconfounded Experimental Design (`s1_2x2` + Frozen 12-Slot Fallbacks)

### 2.1 Six Frozen Paired Tasks (`T1`–`T6`, `fuel = 512`, `witnessChecks = 12/12`)
| Task | Name | Horizon | What it tests | Initial `fullStateDigest` (prefix) | Witness `py==js` digest (prefix) |
| --- | --- | ---: | --- | --- | --- |
| `T1` | `blind_step_wait` | 3 | `vis=0` blind move east once, then stop (`E=48`) | `7b9d2623` | `364a7806` |
| `T2` | `select_material` | 3 | Filter nearby; take **only** ground `stick` (not `bush`/`fiber`) | `1a6dd09e` | `9ef56606` |
| `T3` | `harvest_and_eat` | 4 | 2-step receipt dataflow at `S=35`: take berry, then eat it (`S>60`) | `a9975b22` | `d0f38f90` |
| `T4` | `walk_harvest_loop` | 8 | Detour around water tile `(2,1)` to harvest bush (any valid route) | `9852378d` | `a5b3c5a3` |
| `T5` | `depleted_fallback` | 4 | Distinguish `count=0` vs `count=1` adjacent bushes (or recover) | `22cbe536` | `963f4082` |
| `T6` | `conditional_peer_contention` | 4 | Deterministic rival `B` wins west bush on tick 0 (`(0,1)<(2,1)`); `A` must inspect receipt and switch to east bush | `8a5bb195` | `e91ef319` |

No reference witness code appears in any prompt (enforced in `preflight()` and `test_stage1_prep.py`). Note: containers (`pouch`) are intentionally excluded because `repair/sim.cjs` (`480c969`) does not model containers (deferred to Slice 2 per `f63fd71`).

### 2.2 Orthogonal 2×2 Arm Matrix & Attribution
- **Primary (`s1_2x2`, 24 slots = 6 tasks × 4 arms):** `{py_fence, js_fence, py_json, js_json}` with counterbalanced rotation (`shift = taskIndex % 4`).
  - `py_fence` vs `js_fence`: syntax effect under fenced raw code.
  - `py_json` vs `js_json`: syntax effect under native JSON tool calling.
  - `py_fence` vs `py_json`: transport effect for Python-ish syntax.
  - `js_fence` vs `js_json`: transport effect for JS-ish syntax.
  - Together, cleanly separates `Syntax × Transport` interaction (e.g., whether JSON string escaping hits Python indentation harder than JS braces) instead of confounding two variables.
- **Frozen fallback (`s1_core_json`, 12 slots):** `py_json` vs `js_json` (alternating order; zero deviation from `flash.py`'s native tool route).
- **Frozen fallback (`s1_core_fence`, 12 slots):** `py_fence` vs `js_fence` (alternating order).

### 2.3 Frozen Historical Wake Config (Zero Budget Grid)
All arms share exact `flash.py` / `g20/runner.py` `write` parameters:
- `model`: `"qwen3.7-flash"` (`https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions`)
- `temperature`: `0`, `seed`: `42`, `stream`: `false`
- `max_completion_tokens`: `2048`, `enable_thinking`: `true`, `preserve_thinking`: `false`, `thinking_budget`: `256`
- `max_request_bytes`: `24000` (actual frozen payloads: `2793–4456` bytes)
- `json_tool` adds single tool `run(code: string)`, `tool_choice="auto"`, `parallel_tool_calls=false`; `fence` omits tool fields.

### 2.4 Prompt Parity & Two-Tier Strictness Separation (Zero Retry)
Both languages receive parallel syntax cards disclosing exact supported features and known unsupported forms (`== None` not `is None` in Py; `for (let x of xs)` and `abs/min/max/len`, no `Math.*`/arrows/C-`for`/`.push/.find/.filter/.includes` in JS). For `fence`, extraction accepts harmless outer newlines/CRLF/spaces/tabs around a single fenced block (case-insensitive optional language tag), while still rejecting prose before/after the fence, invalid header text, unclosed fences, multiple blocks, and empty blocks. Extraction never strips outer prose, never unescapes literal `\\n`, and never retries.

| Outcome class | Meaning |
| --- | --- |
| `envelope_fail` | Protocol/format/truncation/refusal (`fence_missing`, `fence_unclosed`, `fence_prose`, `fence_multi`, `fence_empty`, `mixed_content`, `unoffered_tool`, `argument_json`, `argument_keys`, `truncated_length`, etc.). |
| `syntax_error` | Rejected by **both** frozen parser (`parse_py`/`parse_js`) **and** standard Python `ast.parse` / Node `vm.Script` (syntax-only, never executed). |
| `subset_gap` | Valid standard Python/JS syntax rejected by frozen parser (e.g., `is None`, C-style `for`), **or** runtime miss on common stdlib names/methods (`Math.*`, `.push()`, `enumerate`, etc.). Prevents disguising parser strictness as model inability. |
| `replay_anomaly` | Parsed cleanly, but `repairSim.fingerprint` or `fullStateDigest` diverged on replay; halts batch immediately (`phase="stopped"`, never attributed as model `logic_fail`). |
| `runtime_fault` | Parsed cleanly, faulted for non-stdlib reason (e.g., division by zero, indexing, call depth, missing attribute typo). |
| `fuel_preempted` | Parsed cleanly with zero VM fault, but exhausted `fuel=512` ops/tick (`preemptedCount > 0`); keeps `oracle_ok` separate from `runtime_fault` / `logic_fail`. |
| `logic_fail` | Executed cleanly without fault, preemption, or replay anomaly, failed task `oracle`. |
| `pass` | Executed cleanly (`preemptedCount == 0`), `oracleOk == true`, `oraclePass == true`, and `replayMatch == true` on both `repairFingerprint` and `fullStateDigest`. |

**Billing certainty on stop:** Verified `usage()` records `billing_status="billed"` in `spent_CNY` (preserved even if evaluation crashes, refuses, or hits `replay_anomaly`). Unparseable HTTP 200 `usage`, HTTP errors, or post-`possibly_sent` disconnects record `billing_status="uncertain_pending"`, reserve `PER_CALL_CAP_CNY` (`¥0.0080384`) in `pending_reserved_CNY` + `pending_slot`, and block resuming until manually resolved. Pre-origin failures (e.g. proxy CONNECT 403) record `not_sent_to_origin` with zero pending reserve.

---

## 3. Request Scale & Conservative Cost Ceilings

Reusing `flash.py` worst-case 32K-tier math (`(32000×0.20 + 2048×0.80)/1e6 = ¥0.0080384` per call), confirmed cumulative `PRIOR = ¥0.28329180` (`g20/RESULT.md`), `HISTORICAL = ¥3.6582912`, and `FLIGHT = ¥1.8291456`:

| Profile | Slots | `CAP` (CNY) | `PRIOR + HISTORICAL + FLIGHT + CAP` | Gate |
| --- | ---: | ---: | ---: | --- |
| `s1_2x2` (primary) | 24 | `¥0.1929216` | `¥5.96365020` | `< ¥10` |
| `s1_core_json` (fallback) | 12 | `¥0.0964608` | `¥5.86718940` | `< ¥10` |
| `s1_core_fence` (fallback) | 12 | `¥0.0964608` | `¥5.86718940` | `< ¥10` |

*Note: Actual cost is likely much lower (~3–4.5 KB prompts), and `usage()` enforces exact returned model identity, `P <= 32000`, `O <= 2048`, and `spent <= CAP` on every call.*

---

## 4. Small-Sample Statistical Power & Alternatives

- **What `n = 6` paired tasks CAN prove:** Stage 1 is a **cheap feasibility & defect-localization gate**. Under an exact two-sided McNemar sign test, only a unanimous **`6–0` split reaches `p = 0.03125`** (`5–0` is `p = 0.0625`; `4–2` is `p = 0.6875`). Stage 1 reliably exposes catastrophic failures (`0–1/6`), gross transport faults (e.g., systematic literal `\\n` or `mixed_content`), and dominant `subset_gap` friction.
- **What Stage 1 CANNOT prove:** It **cannot** statistically separate moderate syntax gaps (`1–2` tasks), establish a general winner between Python-ish and JS-ish, or say anything about multi-Wake LLM token/cost savings (hand-written `3 vs 60` Wakes is only an execution-loop bound).
- **Concrete alternatives after Stage 1:**
  1. If **`subset_gap >= 2/6`** on either language: widen only that parser/stdlib surface (isolated PR, re-freeze manifest) before attributing errors to model capability.
  2. If **`py` and `js` tie or differ by `1–2` tasks**: expand to a powered **Stage 1b** (`16–20` paired novel tasks including multi-item filtering and tool composition) — required to detect a ~30% paired gap with useful power — or accept equivalence on the core subset and defer syntax finalization until Slice 2 containers exist.
  3. Only after a single surface passes Stage 1 cleanly (zero catastrophic envelope/subset failures): run a pre-registered **Stage 2** multi-Creature shared-world trial comparing Multi-tick vs 1-Call-Per-Wake on actual total/cached tokens, survival, and contention recovery.

---

## 5. Minimal Coordinator Next Step (Not Executed Here)

To dispatch via the existing `flash.py` secure route **only after explicit approval of profile (`s1_2x2` vs `s1_core_json`/`s1_core_fence`) and the four world-law items in `f63fd71`**:

```sh
# 1. Verify frozen hashes & plan offline (no network, no key)
python3 -B genesis/experiments/logos-language-stage1-prep/stage1.py plan --profile s1_2x2

# 2. Initialize exclusive run dir (0700)
python3 -B genesis/experiments/logos-language-stage1-prep/stage1.py init --profile s1_2x2 --dir /path/to/private/genesis-logos-stage1-01

# 3. Coordinator injects DASHSCOPE_API_KEY + HTTPS proxy (no bypass), sends 1 slot first to verify envelope
python3 -B genesis/experiments/logos-language-stage1-prep/stage1.py next --live --one --dir /path/to/private/genesis-logos-stage1-01

# 4. Continue remaining slots (no automatic retries; stops on HTTP/usage/budget/model/refusal error)
python3 -B genesis/experiments/logos-language-stage1-prep/stage1.py next --live --dir /path/to/private/genesis-logos-stage1-01

# 5. Export redacted audit summary (review before publishing)
python3 -B genesis/experiments/logos-language-stage1-prep/stage1.py export --dir /path/to/private/genesis-logos-stage1-01 > stage1-audit.json
```

---

## 6. Offline Reproduction, Unverified Items & Provenance

### Reproduction (from repository root, zero dependencies, zero API calls)
```sh
python -B genesis/experiments/logos-language-stage1-prep/stage1.py plan --profile s1_2x2
node --test genesis/experiments/logos-language-stage1-prep/test_stage1_prep.cjs
python -B -m unittest discover -s genesis/experiments/logos-language-stage1-prep -p "test_*.py" -v
```
*(Use `python3` on Linux/macOS; on Windows `python3` hits the Store stub.)*

### Unverified Items & Remaining Risks
- Zero live model calls (`Qwen3.7-Flash` or `GPT-6 Luna High`) were made in this prep turn.
- POSIX `fcntl.flock` path and directory `os.fsync` were not executed on Windows (Windows used the exclusive `O_CREAT | O_EXCL` lockfile fallback; verify POSIX branch on Linux CI/coordinator before live run).
- Exact vendor handling of tool-less `fence` requests with `enable_thinking=True, thinking_budget=256` is verified in offline request construction only until slot 1 (`--one`) executes live.
- `uncertain_pending` reserves the 32K worst-case cap per uncertain slot (`¥0.0080384`) and intentionally requires manual coordinator reconciliation against actual provider billing (no automated retry or silent clearing).
- `canonical_file_bytes` normalizes `\r\n -> \n` (not standalone `\r`), which covers Windows/POSIX Git `core.autocrlf` checkouts.
- `MANIFEST.json` verification guards against drift in the 9 pinned code files and committed plan/schedule, not against a hostile local operator with write access to both code and `MANIFEST.json`.

### Provenance (per `AGENTS.md`)
- **Reused / adapted from:** `genesis/experiments/creature-bootstrap-repair/sim.cjs` (`480c969`), `genesis/experiments/creature-logos-integration-audit/adapter.cjs` (`f63fd71`), `genesis/experiments/logos-creature-boundary/{parse_py,parse_js,vm}.cjs` (`040f092`), `genesis/experiments/flash.py`, `genesis/experiments/g6/diagnostics.py`, `genesis/experiments/g15/batch.py`, `genesis/experiments/g20/runner.py`.
- **Compared against:** `SWM_HANDOFF`, `SWI_NATIVE_G1`, `PTC_ANTHROPIC`, `SWARM_STEP` (keys in `REFERENCES.md`).
- **Original work:** `eval_world.cjs`, `stage1.py`, `MANIFEST.json`, `test_stage1_prep.cjs`, `test_stage1_prep.py`, and this report. No third-party code or external assets added.
