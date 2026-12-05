# Repeated Dream: independent blinded semantic review

A quality check for Dream memory, **not** a test of behavioral emergence. Starting from the real first-round Dream at each of 128, 256 and 512 thinking tokens, two scenarios each had two more Dream-only cycles. Total: **12 additional Qwen3.7-Flash attempts, all HTTP 200, with 9 valid continuations**. No retries, new Wake calls, Stage 1/2 work, production modifications or Context changes.

| Dream thinking budget | Valid round 2 | Valid round 3 | Round 3 encoded Dream sizes |
| ---: | ---: | ---: | --- |
| 128 | 2/2 | 0/2 | 1,088 B correction; 1,163 B pending |
| 256 | 2/2 | 2/2 | 658 B correction; 913 B pending |
| 512 | 2/2 | 1/2 | 839 B correction; 1,163 B pending |

All three invalid replies were above the existing **1,024 B encoded Dream-string limit**. HTTP accepted the request; the application rejected the result. They are not graded as usable summaries, and absent grades are not semantic successes. The first-round sample had no overflows. This is evidence of increased output-length risk in these two chains, not evidence that a larger Context or a larger reasoning allowance fixes it. We did not attempt a follow-up compaction or a Wake after those failures.

## Independent semantic findings

The independent reviewing agent saw no budget, run order, chain alignment, Wake or previous scores. The shuffled review contained all 9 original summaries and 9 valid continuations, with the as-of evidence and frozen atomic rubric. Its **92 atom ratings** were 34 correct, 35 partial, 20 omitted and 3 contradicted. Material unsupported claims were recorded separately. Exact IDs and wording were not credited from approximate recall.

- **New rules survived while old constraints disappeared.** Every valid round-2 Correction omitted the old trail prohibition and no-supplies detail. Both valid round-3 summaries correctly preserved the new guided outbound-only rule, but neither restored the old constraints. Both gave only partial provenance for the correction of the unrestricted-access rumor. The 256 summary additionally claimed there was no guide and Ada was trapped; that is not established by the return restriction on one route.
- **Remembering a reply is not remembering its full commitment.** The Pending card retained Bo's exact prescribed wording in 4/7 valid summaries: all 3 first-round summaries and the 512 round-2 summary. None of the 7 retained his exact Creature ID. The only valid round-3 Pending summary (256) still said the reply was pending but had partial wording, timing and source/recipient information.
- **Same surviving constraints, smaller denominator on invalid chains.** Comparing the same seven old criteria across the two cases, strict full retention per budget from round 1 to 2 was 2/7 → 1/7 (128), 2/7 → 1/7 (256), and 4/7 → 1/7 (512). In round 3, 256 was 1/7, 512 was 0/2 among the surviving Correction criteria, and 128 had no gradeable round-3 result. The numbers are descriptive; don't compare 0/2 and 1/7 as if both chains survived.

For the next *quality-control* run, 256 is the best-tested starting point for format validity at the current limits (the only arm with both chains valid through round 3). One sample per card/condition does not establish a best budget, and 256 did not stop memory loss. Freeze the current Context and defaults for now.

## Implication for emergence research

The fixtures intentionally stress memory; they do not show a naturally acquired tendency. The [natural-emergence preregistration proposal](NATURAL-EMERGENCE-PREREGISTRATION.md) starts neutral and symmetric, avoids planted A/B experiences or preference incentives, and only proposes isolated memory-swap/empty controls after a natural difference replicates. No such runs or additional spending were authorized or attempted here.

[Machine-readable summary](summary.json) · [Frozen deck, independent ratings, ledgers and source patch](repro-data.tar.gz). Continuation freeze: `c542e2eb11352c94ba199e4980c668186b16a9e2e76c23376618ee9ac055c959`. Independent preflight: 119 tests passed and 12/12 in-process continuations. The patch applies after the [first Dream-budget study](../dream-budget-study/) source. The [runbook](DREAM-RECURRENCE-RUNBOOK.md) has offline reproduction and scoring. Re-running live is not necessary for reproducing the analysis.
