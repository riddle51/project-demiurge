# Post-SWM Semantic World Interface independent Stage 0 audit

**Disposition: offline acceptance passed on the audited candidate.** S1 and S2 are suitable for a separately authorized service-compatibility gate. The standard CLI rejects ordinary external V3 transport in Stage 0. All checks used local recordings or in-process fixture transport, with 0 external HTTP attempts.

Frozen base `8e8648d93c87835a61c61f0d962a108f864a3fbc`. The tests ran against the candidate working tree. `candidate-source.sha256` records the source files reviewed before sign-off. The audit made no source edits.

## Reproduction and evidence

From the repository root, set `PYTHONDONTWRITEBYTECODE=1` and `OUT` to an independent output directory.

| Command or check | Result |
| --- | --- |
| `python -m unittest discover -s tests -v` | 101 passed, including configured V3 S2 through CLI run (injected fake transport), replay, and inspect. See `tests.log`. |
| `python -m tools.post_swm_swi --out "$OUT/study"` | 45 cases and serialized provider-free replays passed. Twelve fixed-tape scenarios each ran all three arms and matched objective hashes. The three seed runs at common normal budget ran all three arms without runtime pauses. See `study.log` and `study/summary.json`. |
| `python -m demiurge replay --input "$TRACE"` over V1/V2/V3 archive samples | All 25 archived traces replayed. CLI checkpoint and resume produced byte-identical V1/V2 archived tick-120 states and identical V3 resumed/continuous tick-120 states. See `legacy-cli.log`. |
| `python -m demiurge replay --input "$TRACE"` and `python -m demiurge inspect --input "$TRACE" --out "$OUT/CASE-inspect.html"` for new study output | All common-7 arms plus resource-7/S2 and normal-7/S2 replayed through the CLI. The two S2 research views embedded the verified requests without the fixture reasoning marker or headers. Cross-checked 904 resource and 339 normal history placements against each owner's Kernel settlement. Counts include re-rendering of already delivered history. See `new-cli.log`. |

A four-resident 16-tick cross-epoch probe accepted the same fixed actions in all arms, including a Kernel refusal, speech with verbatim Unicode and an R1 ref, and voluntary Sleep. The deliberately empty Dream failed at tick 8. A valid second Dream succeeded at tick 13. Each attempt saw the same canonical input in all three arms. The first post-Dream S2 Wake contained the pending Sleep pair, the pair was logically delivered once, and repeated call IDs across residents stayed isolated. The world SHA-256 matched across arms at `be81bb8feef0deb97b2cfeedccbeb7f6ff1dc7f368ae1bc3947da8bc0defb403`.

In-memory checkpoint attacks recalculated the outer digest and, where relevant, the pair binding. Restore rejected the wrong owner, wrong epoch, boolean epoch, boolean-to-integer result substitution, half pair, absent recording, and modified wire byte count. A valid saved pending pair recovered without a second fixture request or settlement. The replay packet validator rejected a reintroduced hidden reasoning field and a boolean token count.

## Capacity and cautions

- Fixed-tape headroom was 150,000/100,000 B hard/soft. Normal runs used 24,500/18,500 B, with 1,024 B Dream output allowance and 2,100 B configured decision reserve. The maximum Resident request sizes over normal runs were 20,216 B for S0, 19,308 B for S1, and 20,109 B for S2. S0 made 103 decisions and 9 Dream requests per seed. S1/S2 made 97 and 12 apiece. No agent paused. Default production V3 budget is unchanged. Native research at that budget fails initial-Wake preflight.
- A 1,022 B bounded Dream with 510 literal backslashes could exceed next-Wake wire capacity due to JSON escaping. Boundary probes showed that the runtime rejected it without advancing the epoch or losing the pending pair. A shorter retry succeeded and released the pair once.
- Checkpoint verification compares the serialized runtime and world to an offline replay of the saved detached recording. The checkpoint is a trusted local file. The digest cannot authenticate a coordinated rewrite of the entire record.
- This audit verifies offline implementation, fake transport, serialized replay, and HTML generation and embedded data. It does not establish service support for native history, live model behavior, external session recovery, token counts, or browser interactions.



## Frozen deck review

`python -m tools.post_swm_swi_deck --out "$OUT/deck"` reproduced all 24 fixture scores and 13 in-process protocol requests. The deck digest was `4ea68e69067626f86e1ffb9497e2c0e75e7895da0545b49e9817c8dd57e3231e`. An independent scan of every card and arm found the task exactly once in the intended Resident's scored Wake. No other Resident or Dream request carried that task. The task text supplied no expected target R1 identifier. The model still gets naturally authorized references from world observations. The actual serialized scored request digests matched the score preflight. See `deck.log` and `deck-prompt-audit.log`.

After the task renderer and viewer label changed, a full rerun passed 102 tests. The CLI replayed the nine-tick S2 protocol fixture and built its research view. The viewer JavaScript passed `node --check`. See `final-tests.log` and `deck-protocol-S2-inspect.html`.

The protocol fixture's responses are scheduled in-process. Its original 13-wire run validated continuity and request capacity with generic prompts. Any separate live briefing and frozen model controls must be verified in the exact, measured wire shape before sending authorized requests.



## Final frozen briefing retest

The final `python -m tools.post_swm_swi_deck --out "$OUT/deck-final"` run again passed 24 fixture scores and kept the same canonical deck digest. Independent decoding of the recorded request bodies found the S0 gather task at tick 1 and the same frozen sequence briefing in both S1 and S2 at Resident ticks 1, 2, 3, 8, and 9. Each body carried its task once. Neither tick-8 Dream request carried the briefing, and the two Dream bodies were byte-identical. Replay, serialized byte counts, SHA-256 digests and tool-role placement checks passed for all 13 fixture requests. Peak Resident request sizes were 4,879 B, 11,652 B, and 11,847 B for S0, S1, and S2 respectively. The Dream request was 5,566 B in both native arms. All bodies fit the common 24,500 B hard limit with the applicable reserve. The full suite again passed all 102 tests. See `deck-final.log`, `brief-tests.log` and the refreshed source hash manifest.

This final fixture closes the earlier generic-prompt limitation for the protocol briefing. The approved external service, model binding, and final sampling/control fields still require exact-render verification before any authorized send. This retest made 0 external HTTP attempts.

