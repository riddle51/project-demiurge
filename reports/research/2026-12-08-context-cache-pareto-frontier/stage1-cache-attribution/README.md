# Stage 1 — cache attribution operator handoff

**Prepared offline. Live admission is pending independent account and Token verification.** This replaces the earlier optional pilot design in the Stage 0 report. Stage 1 admits at most 36 Wake requests. The operator executes this separate stage after independent review. C1 and C2 stay eligible as lifecycle candidates. C4 is deferred. A configuration or default decision and any Stage 2 work require a later review.

## Frozen deck

| Block | Fixture history | Exact slots |
|---|---|---:|
| R1 | Ada Wake 1, no native history | 6 |
| R2 | Bo Wake 7, established native history | 6 |
| R3 | Ada Wake 11, immediately after fixture Dream with the carried Sleep pair | 6 |
| G1 | Bo Wakes 6→7→8, strictly growing in one epoch | 9 |
| G2 | Ada Wakes 11→12→13, strictly growing in the post-Dream epoch | 9 |

The same semantic history in each triplet is rendered as S0, S1 and S2 with the unchanged candidate renderer. Each repeat arm sends identical bytes twice. Six repeat triplets cover all six arm permutations. Each growth sequence spans all three arm positions, and the two sequences alternate their order by round. Growth uses settled fixture history at every step. Future request bytes are independent of the prior live answer. R2/G1 and R3/G2 share six cross-group exact bodies by design, and pair-free R1 shares one S1/S2 body. Record prior same-hash slots and elapsed times and treat repeats in a shared service cache as dependent. Growth step order is fixed and the first observed body may already be warm. These contrasts can falsify a repeatable S2 advantage in this deck, with limited identification of order, history length and cache lifetime effects.

The source is the SHA-256-pinned synthetic `42-C2-S2.trace.json` in the Stage 0 reproduction bundle. The freeze utility replays that recorded journal, verifies the original final state and exact selected S2 request bodies, confirms ordered within-epoch growth, and re-renders S0/S1. Frozen Wake configuration uses model `qwen3.7-flash`, `thinking_budget=128`, `max_completion_tokens=500`, with the existing temperature, seed, nonstream and thinking flags. Existing Dream settings, R1 naming, 15 action definitions and lifecycle are unmodified. Stage 1 sends only Wake frames. The fixture hard checks include escaped Wake plus applicable reserve and the companion canonical Dream plus reserve and 1,024 B. All 36 fit both C1 and C2 hard bounds as fixed bodies. They are drawn from a recorded C2 trajectory.

[Ordered manifest](manifest.json) · [Immutable bodies](deck.json.gz) · [Offline audit](AUDIT.md)

## Public source check and live admission

- The historical sender and archived Stage 2 ledger identify `https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions` and the `qwen3.7-flash` alias. Qwen AI Platform lists this host for its pay-as-you-go API. Its Token Plan base URL is distinct. Confirm the operator's intended MAAS pay-as-you-go account, served region, and deployed snapshot before use. [Qwen AI Platform route guidance](https://platform.qianwenai.com/docs/token-plan/token-plan-faq) · [Qwen Flash model card](https://www.qianwenai.com/models/qwen3.7-flash)
- The Qwen AI Platform pay-as-you-go rate for qwen3.7-flash at ≤32K is CNY 0.20 input, 0.04 implicit cached input, and 0.80 output per million tokens. The output includes reasoning and answer once. The cache guide lists the 1,024-token eligibility floor, best-effort reuse, and `usage.prompt_tokens_details.cached_tokens` as a subset of `prompt_tokens`. The pricing guide defines K as 1,000 and applies the matched tier to the request. Confirm the account's actual rate, cache mapping, rounding/fees and approved budget. Public prices support the reference calculation. Account billing remains an independent check. [Qwen MAAS pricing](https://platform.qianwenai.com/pricing/api) · [tier and billing rules](https://platform.qianwenai.com/docs/developer-guides/getting-started/pricing) · [implicit cache rules](https://platform.qianwenai.com/docs/developer-guides/run-and-scale/context-cache)
- The peak exact body is 21,935 UTF-8 B and the local conservative proxy peaks at 12,187. The full provider-side serialization and exact input count were not verified. The operator must obtain a provider full-request count or a provider-confirmed full-request upper bound for each of the 20 SHA-256s, including the tool schema, wrappers and internal tokens. Fill in these bounds and the independent evidence in [review-template.json](review-template.json). Local byte counts, another stack's tokenizer, a billable probe, and first observed hit status do not satisfy this gate. If a nonbillable way to establish bounds is unavailable, leave the deck on hold. The template contains no secrets. Keep the completed review outside the repository if it contains account metadata.
- The admitted no-cache upper cost sums per-body bounds up to 32,000 input, 510 output and the account's verified worst per-request fees/rounding across all 36 slots. At published rates and full limits that is CNY 0.245088 before fees/rounding. The frozen request field stays at 500. The MAAS API documents output variance up to ten tokens, which the admission calculation covers. [MAAS Chat API](https://platform.qianwenai.com/docs/api-reference/chat/openai-chat) The operator supplies the approved total and confirmations. Actual account billing is reconciled separately from estimated token charges.

## Operator commands

Use the verified candidate worktree restored by the [Stage 0 runbook](../README.md). From that worktree set `STUDY_DIR` to the absolute path of this study's parent directory and set `REVIEW` to a reviewed filled copy of the template.

~~~sh
export PYTHONPATH="$PWD" PYTHONDONTWRITEBYTECODE=1
python "$STUDY_DIR/stage1.py" check
python "$STUDY_DIR/stage1.py" dry-run --out "$NEW_DRY_DIRECTORY"
python "$STUDY_DIR/stage1.py" check --review "$REVIEW"
~~~

Use the same reviewed file in a single durable operator-controlled directory for the actual campaign. Secure credential injection is the operator's responsibility. The runner reads its designated environment variable `DEMIURGE_CONTEXT_CACHE_STAGE1_QWEN_API_KEY` only after the review and output gates. The read-only commands above do not access it.

~~~sh
python "$STUDY_DIR/stage1.py" run --review "$REVIEW"
python "$STUDY_DIR/stage1.py" analyze --ledger "$LIVE_DIR/ledger-redacted.jsonl" --out "$NEW_ANALYSIS_JSON"
~~~

The live run creates `stage1-live-ba5a345b298e` next to the reviewed file. Preserve this directory. Each slot reserves its budget durably before dispatch, then logs response headers before reading. Exact request hash, elapsed gaps, latency, returned token counters, protocol and safe model identity are recorded; response text, provider IDs, credential material and hidden reasoning are omitted. There is no redirect, fallback, resumption or automatic retry. Ambiguous send/read failures, an unexpected status/model or missing/inconsistent/excess token usage halt the campaign. Ordinary protocol-invalid replies with complete valid usage stay scored. The operator should reconcile stopped slots and account charges before any new decision.

The analysis reports planned slots and observed coverage separately, per-stratum P/H/O and weighted cache hits, exact repeat deltas, within-sequence growth deltas and matched S0→S1→S2 contrasts. Make the independent live audit from that ledger and the marked case/sequence limitations. After this campaign, review the evidence before considering a lifecycle screen.
