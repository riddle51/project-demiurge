# Post-SWM Semantic World Interface

Research candidate for the Valley V3 protocol, 2026-12-04. Offline validation uses the standard-library Python 3.12 runner. Base main is **8e8648d93c87835a61c61f0d962a108f864a3fbc**. The candidate is on **research/semantic-world-interface-post-swm-2026-12-04**. The recorded interface format is **post-swm-swi/1**. The world format remains **3**.

## Offline decision

| Candidate | Disposition | Evidence |
| --- | --- | --- |
| S1 Native Function Call with canonical feedback | Compatible offline, worth further exploration | Strict V3 decoding passed through configured Resident, Kernel, Dream and replay |
| S2 Native Function Call with native feedback | Compatible offline, worth further exploration | Adjacent result pairs matched settled Kernel results across actors, budget boundaries and Dream |
| Combined interface | Ready for live authorization | Offline engineering gates passed. Live role history acceptance and model continuity require live evidence |

All experiments in this report used in-process fixture transports. External HTTP attempts were **0**. S0 uses the versioned V3 Text adapter. S1 uses the same canonical history with a function schema. S2 replaces each delivered canonical pair in the Resident request with its adjacent assistant call and tool result. Canonical experiences remain the source for Dream and the settlement audit. Kernel continues to enforce existence, observation, access, rule validity, timing and material balances.

The two wire forms share all 15 canonical actions, bounds, action descriptions and examples. JSON Schema expresses bounds wherever portable. The common V3 validator also enforces unique item references, printable nonblank goals and strict integer types. Resident payloads are bounded to 4,096 UTF-8 bytes (Text action or native arguments). R1 references, type naming and action time rules remain those of V3. The fake transport's call IDs are synthetic fixture data.

## Verification and reproduction

Run from the candidate checkout. Place output outside the checkout.

~~~sh
python -m unittest discover -s tests -v
python -m tools.post_swm_swi --out /tmp/post-swm-swi-study
python -m tools.post_swm_swi_deck --out /tmp/post-swm-swi-deck
python -m demiurge replay --input /tmp/post-swm-swi-deck/protocol-S2.trace.json
python -m demiurge inspect --input /tmp/post-swm-swi-study/resource-7/S2/trace.json --out /tmp/post-swm-swi-inspect.html
~~~

The supported offline entry points above configure the same V3 adapters used by the application's "run" command. The test suite invokes that command with a binary request/response fixture and exercises its actual output, "replay" and "inspect". V3 configuration requires S0, S1 or S2, explicit Resident and Dream endpoints, FixtureDemiurgeProvider and one attempt. Stage 0 disables direct V3 HTTP. V1 preserves its existing configured behavior. Configured V2 and live V3 adjudication are unavailable.

The freeze uses the existing V3 scenario. Each test fixture records its scenario changes and seed. The production 8,192-byte context can hold an initial Text request in the Valley test, while the native schema, observation and reserve exceed that capacity. The V3 study preflights the first Wake and validates the actual escaped body after Dream. The study freezes one common normal budget of 24,500 hard, 18,500 soft, 1,024 Dream output and 2,100 reserve bytes. The reserve may increase for a larger observation. Fixed controls use 150,000 hard and 100,000 soft to separate settlement from capacity-induced lifecycle changes.

The frozen baseline passed 92 unit tests, 25 archived CLI replays and 6 newly generated and replayed V2/V3 demos. Archived V1/V2 tick-5 to tick-120 checkpoints matched byte for byte. V3 tick-10 to tick-120 resumed and continuous checkpoints matched, with state SHA-256 **33c6ce703994fbfd68fc876a5e3150c7c2e2d0afd0235d0ed97f8d8df25e82ec**. Resource-target fixtures, the natural gate, the research viewer generator and the existing naming-deck checksum reproduced. The new suite contains 102 tests.

The offline runner records 36 fixed cases (four tapes × three seeds × three arms) and nine normal-budget runs. Every fixed comparison matched its physical-world, event, timing, access and adjudication digest. Tapes exercised same-type resources and items, resource contention, depletion/regeneration, transfer, Unicode speech and notes, authorized reads, refused and invalid actions, fixture invention preflight and refusal, two invention targets, zero-adjudication known craft, job pins, delayed completion, balanced material accounts and starvation release. Each serialized trace replayed through the recorded journal. In normal-budget runs the interface is allowed to change when the budget triggers Dream. The JSON summary retains per-run events, hashes, call counts and rendered-byte peaks. Per-component byte estimates overlap because canonical user-role payloads can contain both schema and examples.

| Arm | Peak Resident request across normal-budget seeds (bytes) | Peak Dream request (bytes) | Dreams per seed | Forced Sleeps per seed |
| --- | ---: | ---: | ---: | ---: |
| S0 | 20,216 | 17,423 | 9 | 10 |
| S1 | 19,308 | 13,376 | 12 | 11 |
| S2 | 20,109 | 13,376 | 12 | 11 |

These are fixture request measurements. The study summary SHA-256 is cff2b36a152a2f9b62f2ad9c99cadd816ca169c6febdcd19fb7c5e56e1509572.

Recordings are scoped to their owner, origin tick and epoch. A complete settled pair may carry across a successful Dream until the next legal Wake. History repetition in later requests neither redelivers it logically nor executes it again. A failed Dream retains prior experience and pending feedback. Background completions and forced Sleep use existing canonical events and carry no fabricated tool ID. The request journal records the exact UTF-8 body and its SHA-256. It keeps bounded visible response fields and recognized usage counters without endpoints, headers or hidden reasoning. Browser interaction was outside the offline viewer gate. CLI generation and inspection were exercised.

V3 research checkpoints require an explicitly identified stateless test provider. Loading replays the recorded prefix without provider calls, then compares the complete state with the saved snapshot. Tests reject false owner and epoch, half pairs, type changes, mismatched interface state, mutated request summaries and incomplete ticks. Checkpoints are trusted local files. Digests and replay validate internal consistency; they do not authenticate an entirely rewritten recording. External model sessions and in-flight requests have no supported checkpoint recovery.

## Frozen live proposal

The 13-attempt protocol sequence and all eight behavior cards are checked offline through the configured adapters, with the exact task text included in the measured fixture requests. Each live stage starts only after its required approval. The final authorized provider binding, model snapshot, stream mode, token fields and exact rendered requests are verified before the first paid request. If the approved service accepts the historical configuration, the proposed parameters are Qwen3.7-Flash, temperature 0, thinking budget 128, maximum completion 500 and seed 42 only when supported. Dream stays standard Text with separately frozen settings. The target tokenizer and live usage, price, and latency are **NOT AVAILABLE** in this offline report.

Stage 1 uses one S0 V3 gather smoke, then the same sequence for S1 and S2. It requests a valid but unreachable move, wait, an explicit Sleep, one Dream and independent observe and wait decisions after Dream. The actual task briefing is in the protocol preflight. It has five Resident requests and one Dream per native arm, for 13 planned attempts and a proposed stage ceiling of 16 including failures. S2 requires service acceptance of the genuine bound call and tool-result history. Record outcome separately for malformed model decisions, unexpected legal choices, network errors and service rejection of a correct envelope. If the authorized service requires unavailable historical hidden reasoning, stop S2 and S2-dependent work and record the result.

Stage 2 uses the eight frozen paired cards in the specified arm order. The fixed card seeds and preparation actions establish the same semantic information for all arms. Only the designated scored Wake would go to the external model, with warmup and settlement follow-up through offline fixtures. The proposed budget is 24 attempts. Use the same authorization ledger across stages and cap all attempts at the lower of the approved budget and 48. Reduce the number of complete cards before execution if necessary. Do not automatically retry. Resolve an uncertain send first. The deck contains scoring answers for researchers. Creature requests receive only the short task and authorized world context. Eight cards × three arms passed the fixture scorer with canonical deck SHA-256 **4ea68e69067626f86e1ffb9497e2c0e75e7895da0545b49e9817c8dd57e3231e**.

Report actual protocol parsing, intent, exact references, settlement, time/material balance, feedback continuity and Dream separately. Fixture scores establish that the cases and rubric are reachable. Model capability, actual service compatibility, capacity under the chosen live sampling fields and live cost remain open. Record safe request/response evidence or an in-flight status for every approved attempt. Use the audience's authorization ledger before choosing any external transport.

## Source provenance and evidence

The implementation adapts SWI_NATIVE and SWI_PRIOR from the existing project research archives, indexed in the repository's root REFERENCES.md. It reuses the single-function parser pattern and complete assistant/tool role history with V3 authority and shared references. The fixtures extend the original SWM research tapes. The change adds no external dependencies and makes no changes to the project academic references. Independent audit evidence and the generated baseline, fixed/natural study and frozen deck are in the research handoff. Keep the case score oracle and raw research inspection output with that evidence.

## Public archive

[Independent audit](AUDIT.md) · [Offline study summary](summary.json) · [Reproduction bundle](repro-data.tar.gz)

This branch archives research only. The bundle includes the reviewed candidate source patch, protocol recordings for all three arms, the frozen deck, score preflight, audits and the fixture-study summary. Apply its `source.patch` to a clean checkout of the recorded base. The offline commands above regenerate the full 45-case corpus; those large derived traces are not duplicated in the public bundle. The frozen deck is for scoring and reproduction, not a model prompt. No live stage was run and no candidate code was merged into main.
