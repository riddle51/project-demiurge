# Minimal LOGOS Behavior-Language Boundary for Multi-Creature Simulation

- **Branch**: `research/genesis-logos-creature-boundary-2026-12-30` (branched from `feature/genesis-console-experience` @ `0448b01ae424b55e92aefacd4f844f8a415e63c3`)
- **Reviewed baselines**: `genesis/vm.js`, `genesis/world.js`, `genesis/experiments/port-audit/TOOL-HISTORY-REVIEW.md`, `g4/AUDIT.md`, `g20/{README,RESULT,basin.py,rejected-inventions.json}`, `logos-link/{README,link.py}`, `770166c:reach-10/stage_b_result/RESULT.md`, `8b0615f` (`creature-bootstrap`), and `1ae4797c` (`creature-bootstrap-audit`).
- **Environment**: Windows 11, Node.js `v24.22.3`, offline, **zero paid LLM calls**, zero external dependencies.
- **Boundary**: Zero modifications to `demiurge/`, `genesis/vm.js`, `genesis/world.js`, `genesis/session.js`, `genesis/index.html`, `genesis/river.js`, `README.md`, `REFERENCES.md`, `main`, or the bootstrap/audit branches. **No formal schema commitment.**

---

## 1. Recommendation: Capability-Direct Resumable LOGOS

**Best candidate:** A single code-submission boundary running a bounded, direct-style, fuel-metered **Capability-Direct LOGOS** program over kernel-internal atomic settlements.

- **One model-facing entry, no tool menu:** Per Wake, the model emits one bounded program (preferring raw fenced code over JSON-escaped strings to avoid G20's literal `\\n` bug). Zero per-verb JSON function-tool menu.
- **Unified body & tool semantics (`<carrier>.<method>(args)`):** `self` is the Creature's body-tool organization (`self.sense()`, `self.move(dir)`, `self.take(target)`, `self.eat(item)`, `self.wait()`). World resources and crafted/held tools use the **exact same grammar** (`pouch.put(item)`, `pouch.take(item)`, future `axe.split(wood)`), so adding a new resource or tool requires **zero syntax changes and zero new model tools**.
- **Unified acquisition:** `self.take(target)` covers both harvesting 1 unit from an adjacent resource node (`bush`, `apple_tree`) and picking up an adjacent ground item (`stick`, `fiber`, `pouch`, dropped `berry`), accepting either a perceived handle object or its opaque local ref string.
- **Direct-style tick suspension (no manual `yield;` port boilerplate):** Every tangible capability call (`move`, `take`, `eat`, `wait`, or authorized tool method) automatically suspends the VM at the tick boundary, submits 1 atomic kernel intent (`move`, `acquire`, `consume`, `wait`, `invoke`), settles simultaneously with all Creatures, and resumes next tick with the real receipt (`{ok, reason, ...}`) as its return value.
- **Pure computation & PTC boundary:** `self.sense()`, filtering, helpers, and control flow run fuel-metered inside the tick (`0` tick cost per pure op; preempted to implicit `wait` on fuel exhaustion per `SWARM_STEP`). Only bounded `return`, completion, horizon, fault, or mandatory body interrupts return to model Context (`PTC_ANTHROPIC`).
- **Surface syntax kept empirically testable:** We recommend a **Python-like restricted subset** as the primary surface candidate (matching `TOOL-HISTORY-REVIEW.md`, `LOGOS-SEMANTIC-DRAFT.md`, `logos-link`, and `PTC_ANTHROPIC`), while compiling **both Python-like and JS-like frontends to the exact same bytecode IR** so syntax choice is tested rather than assumed.
- **Inert semantic-proposal boundary:** Any future `invent(..., process="...")` treats freeform process text strictly as inert string data and never AST-parses it as executable code (preventing G20's 6/6 `SyntaxError` failure).

Why this beats both **5-verb JSON tool menu** (`8b0615f` Decision #2A) and **flat explicit-`yield;` port assignment** (`genesis/vm.js`):
- A 5-verb tool menu reproduces the negative tool-convergence pattern documented in `TOOL-HISTORY-REVIEW.md` (no loops, variables, reuse, or multi-tick error adaptation) and conflicts with Scarlett's single-language goal.
- Flat `vm.js` ports (`self.dx = 1; yield;`, no functions/arrays/strings/for-loops, manual `let` + semicolons + explicit `yield`) cannot naturally name perceived/held objects or compose tool methods, and already hit real syntax friction (`G1` `++`, `G3` `else if`, `g4/AUDIT.md` 30/49 rejected common JS forms).

---

## 2. Frozen Example Contract (Experimental Only — Not Formal Schema)

### 2.1 Minimal Model-Facing Envelope
- **Input (Wake):** Bounded local perception snapshot (deep-frozen JSON), prior Wake stop reason (`init | return | done | horizon | fault | hunger_interrupt`), bounded previous return value/receipt, and compact capability surface doc.
- **Output (Action):** One bounded program block (≤4096 chars / ≤768 tokens in prototype), optionally preceded by zero tools.

### 2.2 Local Perception Snapshot (`self.sense()`)
```json
{
  "tick": 1,
  "self": {
    "x": 0, "z": 0, "E": 50, "C": 100, "S": 55, "L": 100, "alive": true,
    "bagUsed": 0, "bagLimit": 4,
    "items": [
      { "ref": "r3", "kind": "pouch", "edible": false, "methods": ["put", "take"], "capacity": 2, "stored": [] }
    ],
    "last": null
  },
  "tiles": [{ "dx": 0, "dz": 0, "terrain": ".", "walkable": false }],
  "nearby": [
    { "ref": "r1", "kind": "bush", "dx": 1, "dz": 0, "dist": 1, "resource": "berry", "edible": true, "count": 1, "takeable": true },
    { "ref": "r2", "kind": "stick", "dx": 0, "dz": 1, "dist": 1, "edible": false, "takeable": true }
  ]
}
```
- **Egocentric coordinates:** `(x, z)` is relative to spawn; never reveals global map bounds.
- **Per-observer opaque refs:** `r1, r2, ...` are lazily assigned per Creature per `(internalId, generation)`. Out-of-sight events never shift another Creature's refs, and stolen/guessed/stale refs resolve to `unavailable`.
- **No `sense.*` leak:** At `visibility: 0`, `tiles` holds only `(0, 0)` and `nearby` is `[]`, yet blind `self.move("east")` still legally executes and returns `{ok: false, reason: "blocked"}` or `{ok: true}`.

### 2.3 Capability Calls & Kernel-Internal Mapping
| Model-facing call | Tick cost | Kernel-internal atomic op | Receipt |
| --- | --- | --- | --- |
| `self.sense()` | `0` (pure, fuel-metered) | read deep-frozen local snapshot | `view` dict |
| `self.move(dir)` or `(dx, dz)` | `1` tick (`1 E` slice + `1 E` if moved) | `move` | `{ok, op:"move", dx, dz \| reason, tick}` |
| `self.take(target)` | `1` tick (`1 E` slice) | `acquire` (source harvest or ground pickup) | `{ok, op:"take", ref, kind, edible \| reason, tick}` |
| `self.eat(item)` | `1` tick (`1 E` slice) | `consume` (held edible only) | `{ok, op:"eat", kind, e, s \| reason, tick}` |
| `self.wait()` | `1` tick (`1 E` slice) | `wait` | `{ok:true, op:"wait", tick}` |
| `<carrier>.<method>(args)` | `1` tick (`1 E` slice) | `invoke` (e.g., `pouch.put(item)`, `pouch.take(item)`) | `{ok, op, ref, kind \| reason, tick}` |
| `invent(goal="...", process="...")` | `0` (inert record stub) | none (process string never AST-parsed) | `{ok, status:"inert_recorded", parsedAsCode:false}` |

### 2.4 Minimal Compositions (Both Valid in Prototype)
```python
# 1. Single atomic step (zero boilerplate)
self.move("east")

# 2. Acquire and consume with receipt check
for o in self.sense().nearby:
    if o.kind == "bush" and o.takeable:
        b = self.take(o)
        if b.ok:
            return self.eat(b)

# 3. Same syntax handles brand-new resource & tool (apple_tree + pouch)
p = self.take(pouch)
a = self.take(apple_tree)
if p.ok and a.ok:
    pouch.put(a)
```

---

## 3. Two High-Leverage Alternatives

1. **Alternative 1 (Syntax axis): Brace-delimited JS-like Capability-Direct LOGOS**
   - Same `<carrier>.<method>(args)` model, same bytecode IR, same implicit 1-tick suspension (`parse_js.cjs`).
   - **Tradeoff:** Keeps surface continuity with `genesis/vm.js` and avoids indentation fragility inside JSON or single-line wire formats; slightly noisier (`let`, braces) than Python-like pseudocode. Offline tests prove byte-identical execution traces (`ccc9a3855a0b9922`).
2. **Alternative 2 (Composition/temporal axis): Single-Call-Per-Wake Unified Capability Expression**
   - Same `<carrier>.<method>(args)` syntax, **no** multi-tick loops or local control flow (`maxTicksPerWake = 1`).
   - **Tradeoff:** Still avoids a fixed tool menu and handles open-world tools uniformly, but loses Wake amortization (`56` Wakes vs `3` Wakes in our 20-tick offline run). Serves as the cleanest **safe fallback and paired experimental control** for testing whether multi-tick autonomy actually helps a small live model under contention.

---

## 4. Proven vs. Hypothesis Ledger

### Proven by Prior Work
| Claim | Evidence |
| --- | --- |
| Shrinking 14–15 tools into fewer menu entries or native calls does not cut burden or boost reliability | `TOOL-HISTORY-REVIEW.md`: Hybrid 3-Creature `0` managed macro adoptions across 131 requests; Continue `0/4` (`+5.98%` tokens); A7/B8 bytes `+12.4%/+12.7%`; native N1 vs text T0 `16/18` vs `17/18` (`45,561` vs `20,232` tokens, 30,464 cached); G11 bytes `+24,320` + `write(target)` ambiguity. |
| Strict Python AST parsing over freeform crafting prose blocks autonomous invention | `g20/RESULT.md` & `rejected-inventions.json`: `6/6` Flash `invent` proposals failed `ast.parse` (`SyntaxError`, natural prose inside `def build(first, second):`, including 2 literal `\\n` escapes); Luna calls `0/12`, ¥0.01469756. |
| `vm.js` rejects many idiomatic constructs models naturally write | `STAGE.md`: G1 `tick++` and G3 `else if` failed frozen compilers (later fixed); `g4/AUDIT.md`: 30/49 standard JS snippets still rejected (`for/do/break/continue`, `const`, arrays/objects/functions/arbitrary calls). |
| JSON-wrapped native calls still leak formatting faults and spatial biases | `STAGE.md`: G1–G9 `43/44` valid, writes `13 -> 10 -> 7 -> 4`; `g14/README.md`: `switch` `mixed_content`, compile `0/1`, query `0/1`; `g15/RESULT.md`: perms `8/8` each but target `5/8` (`west/north 1/4` vs `west/south 4/4`). |
| Hand-crafted skeleton compilation ≠ open-world semantic reliability | `g21/RESULT.md`: `6/6` Luna High only when IR fixed almost the whole skeleton; `reach-10/stage_b_result/RESULT.md` (`770166c`): 3-state `7/12`, positives `4/6`, underspecified `0/3` clarified (`2/3` falsely landed), `release=false`. |
| `8b0615f` bootstrap sim had invalidating fairness, causality, visibility, and conservation bugs | `1ae4797c` (`test_audit.cjs`): 10/10 counterexamples passing (3/6 ID perms starve at T20, 4/6 at T30; pre-settle regen bug; `nextItemSeq` leak; shallow-freeze mutation; `vis=0` `sense.*` leak; `actorIds.length` rotation leak; non-berry/water bugs; `S=10.0001` rounding death). |

### Proven Offline by This Prototype (Deterministic — Zero Model Calls)
- **13/13 falsifiable tests pass** (`258.7 ms`, zero external deps):
  - Core abilities (`sense`, `move`, `take` bush + ground stick, `eat`, `wait`), multi-tick `def` + PTC return in 1 Wake.
  - Exact Py vs JS bytecode IR equivalence (`ccc9a3855a0b9922`).
  - Exact Multi-tick vs 1-Call-Per-Wake behavioral equivalence (`ccc9a3855a0b9922`): **3 Wakes vs 56 Wakes** (`18.67` vs `1.0` actions/Wake; 13 harvested, 9 consumed, 70 E spent, 2/3 alive under scarcity in both arms).
  - Closes every `1ae4797c` audit defect: pre-observation regeneration, deep-frozen snapshots, observer-local opaque refs + gen check, **all 6/6 `["A","B","C"]` label permutations identical**, dead/distant body immunity across `startTick=0..11`, `visibility=0` isolation with legal blind move, strict `S<=10` death (`10.0001` survives), full E & all-item conservation, water-placement rejection.
  - Fuel preemption (`SWARM_STEP`) and sandbox isolation (`__proto__`, `constructor`, unknown method, bounds, recursion depth, frozen-list mutation, self-containment cycle).
  - Open-world extensibility: brand-new `apple_tree`→`apple` and `pouch` (`put`/`take`) execute with zero syntax/tool changes; G20 crafting prose inside `invent(process=...)` passes as inert string data (`parsedAsCode: false`) while outer syntax errors report `L<line>:`.
- **New calibration finding surfaced offline:** `DEFAULT_FUEL = 128` bytecode ops preempts a pure-bytecode linear tile scan over a radius-4 diamond (`41` tiles), dropping harvests `13 → 8` in `runner.cjs`. Raising tick fuel to `512` eliminates spurious preemption and restores exact parity (`13` harvests) with 1-call-per-Wake while keeping infinite loops bounded.

### Still Hypotheses (NOT Proven Until Live Model Tests Run)
1. Whether `Qwen3.7-Flash` achieves higher first-try compile + task accuracy in **Python-like vs JS-like** Capability-Direct LOGOS.
2. Whether **raw fenced code** eliminates `mixed_content` / literal `\\n` escaping errors compared to JSON-wrapped code arguments.
3. Whether `Qwen3.7-Flash` **voluntarily writes multi-tick loops/error recovery** (rather than degenerating into 1-line calls or broken loops) and genuinely lowers total Wakes/tokens/cost per task in a 3-Creature world.
4. Whether direct-style implicit tick suspension causes fewer or more model misunderstandings than explicit `yield;`.
5. Whether `fuel = 512` vs a tighter fuel cap + built-in bounded helper (e.g., spatial lookup) gives better model ergonomics without hiding too much work.

---

## 5. Isolated, Cheap, Falsifiable Discriminating Experiment (Proposed — Not Run)

1. **Stage 1 — Syntax & Transport Gate (~¥0.015, 24 `Qwen3.7-Flash` calls, 0 Luna):**
   - 8 isolated micro-tasks (move, acquire bush, acquire+eat, blind move + blocked recovery, multi-tick forage loop, `pouch.put`/`take` zero-shot tool use, stale/depleted recovery, `invent(process=...)` inert prose) × 3 arms: `{Py-Fence, JS-Fence, Py-JSON}`.
   - **Pass/kill metrics:** First-try parse rate, literal-escape/indent fault rate, semantic task success on tick trace, zero-shot `pouch` adoption.
   - **Decision rule:** If `Py-Fence` beats or ties `JS-Fence` with zero indentation-corruption failures, keep Python-like + fenced transport; if indentation breaks ≥2/8 while `JS-Fence` holds, flip primary surface to `parse_js.cjs`.
2. **Stage 2 — 3-Creature Shared Resource Control (~¥0.05, ≤72–108 `Qwen3.7-Flash` calls, 0 Luna):**
   - Freeze the winning Stage 1 surface and compare **Multi-tick Capability-Direct LOGOS** (`maxTicksPerWake=10`) vs **Alternative 2 (1-Call-Per-Wake)** in the audit-hardened world across label permutations and scarcity contention.
   - **Metrics:** Alive count, harvested/consumed, Wakes/action, total & cached tokens/action, contention recovery after `blocked`/`depleted`, voluntary loop/helper adoption rate, replay fingerprint integrity.
   - **Kill criterion:** Any unauthorized cross-actor ref leak, conservation violation, or Multi-tick failing to beat 1-Call-Per-Wake on Wakes/action while losing ≥1 survival slot triggers rollback to Alternative 2 while diagnosing Wake/receipt wording.

---

## 6. Only Design Choices That Materially Need Scarlett

1. **Direct-style implicit suspension vs explicit `yield;`:** Confirm whether Creature programs should suspend automatically on tangible capability calls (`b = self.take(bush); if b.ok: self.eat(b)`), returning settled receipts directly — rather than keeping `vm.js`'s explicit `yield;` + flat port writes.
2. **Commit to `<carrier>.<method>(args)` + empirical syntax gate:** Reject a 5-verb model tool menu (`8b0615f` Decision #2A) and authorize the tiny Stage 1 paired test (~¥0.015) to settle Python-like vs JS-like surface syntax and fenced vs JSON transport on `Qwen3.7-Flash`.
3. **Multi-tick Wake/interrupt policy:** Confirm that a running Creature program wakes its Soul on `{return, done, max-tick horizon, fault, mandatory body interrupt}` — letting the program inspect `res.ok` and adapt locally — rather than auto-waking on every `blocked`/`depleted` failure.

*(All other details — `DEFAULT_FUEL`, `pouch` capacity, exact `S/E/C` constants, `r1` ref formatting, Python vs JS parser internals — remain reversible isolated parameters requiring no formal commitment.)*

---

## 7. Reproduction & Provenance

### Reproduction (from repository root, Node.js 22+, offline)
```sh
node --test genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/logos-creature-boundary/runner.cjs
node --test genesis/tests/kernel.test.cjs genesis/tests/action-boundary.test.cjs genesis/tests/intake.test.cjs genesis/tests/hunger-rc.test.cjs genesis/tests/function-body.test.cjs genesis/tests/mounted.test.cjs
```

### Measured Offline Runner Output (`runner.cjs`)
- `py_vs_js_exact_match: true` (`ccc9a3855a0b9922`)
- `multi_vs_single_exact_match: true` (`ccc9a3855a0b9922`)
- `fuel_sensitivity_py128_harvested: 8` (vs `13` at `fuel=512`)
- `capability_direct_py` / `capability_direct_js`: `alive=2`, `totalWakes=3`, `totalActions=56`, `actionsPerWake=18.67`, `harvested=13`, `consumed=9`, `spentE=70`, `acquireConflicts=1`
- `single_call_per_wake`: `alive=2`, `totalWakes=56`, `totalActions=56`, `actionsPerWake=1`, `harvested=13`, `consumed=9`, `spentE=70`, `acquireConflicts=1`

### Unverified Items
- Live LLM behavior (`Qwen3.7-Flash` or `GPT-6 Luna High`): explicitly excluded (zero paid API calls).
- Formal 3D voxel `genesis/world.js` / `genesis/vm.js` integration, Sleep/Dream/Compact hooks, and console UI replay: intentionally out of scope.
- Adversarial host-security hardening (e.g., side-channel timing, hostile multi-tenant sandboxing): prototype is a deterministic research harness, not a production sandbox.

### Provenance (per `AGENTS.md`, keys in `REFERENCES.md`)
- **Adapted from:** `genesis/vm.js`, `genesis/world.js`, `genesis/experiments/port-audit/{PROJECTION,INTAKE,HUNGER,ACTIONS,LOGOS-BLOCKS,LOGOS-SEMANTIC-DRAFT}.md`, `SWM_HANDOFF`.
- **Inspired by:** `SWARM_STEP` (fuel-metered execution and clean preemption to implicit `wait`), `TOONTALK_LOGO` (world-object capability carriers).
- **Compared against:** `SWI_PRIOR`, `SWI_NATIVE_G1`, `SWI_POST`, `PTC_ANTHROPIC`, `THOR`, `SS14_VERBS`, `WOT_TD11`, `PZ_PARALLEL`, `MLIR_FULL`, `genesis/experiments/creature-bootstrap/sim.cjs` (`8b0615f`), and `genesis/experiments/creature-bootstrap-audit/test_audit.cjs` (`1ae4797c`).
- **Original work:** Dual-surface (`parse_py.cjs`, `parse_js.cjs`) Capability-Direct LOGOS bytecode compiler/VM (`vm.cjs`), audit-hardened isolated world (`world.cjs`), runner (`runner.cjs`), and 13-test falsifiable suite (`test_boundary.cjs`). No third-party code or external assets added.
