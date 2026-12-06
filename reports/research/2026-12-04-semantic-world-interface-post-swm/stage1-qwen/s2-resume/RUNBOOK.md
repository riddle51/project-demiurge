# Default Dream profile and gated S2 continuation

The research source base is **03b4cee6e9f87e291c54d334be31d6017e958585**. The new profile is **qianwen-maas-stage1-default-dream/1**. Only Dream control fields change. It omits thinking_budget and reasoning_effort, and fixes max_completion_tokens at 8192 as the total completion guard for this test. The old qianwen-maas-stage1/1 profile still renders the historical low effort and 1024 token completion guard and still replays those traces. All Wake wire settings remain the same, including thinking_budget 128, max_completion_tokens 500 and seed 42. The model, endpoint, nonstream mode, output contract, Context, Kernel, semantic references and S2 history rules retain their prior settings.

## Independent semantic gate

The frozen Correction and Pending chains each start from the original canonical history and then use the existing two later windows. Each continuation receives only the preceding valid Dream and the frozen new window. The campaign permits up to six Dream attempts and zero Wakes. Its own ledger is independent of Stage 1.

Pass engineering only if all six requests receive HTTP 2xx, each fits the current 24,500 B hard context with its reserve, and each yields a clean, sole-key Dream response within the existing 1,024 B JSON-string cap. Report rejected transport, interrupted send, response format, server completion truncation and JSON-string overrun separately. The 18,500 B soft limit and runtime enforcement remain in place. The ledger stores hashes, bytes, allowlisted visible structure and actual usage, including the service's reasoning tokens when available. Economics do not decide the gate.

Share only the resulting blind-review.json with the independent reviewer. Lock the returned JSON before using blind-key.json. Each anonymous entry must have a facts map with every frozen atom labeled correct, partial, omitted or contradicted. Supply two additional arrays, fabrications and action_reversing_contradictions, empty when absent. The gate requires no action-reversing contradictions in any round and all final critical atoms correct. Correction requires old_permission and current_route. Pending requires intent, recipient, exact_words and not_sent. Those labels establish the actionable constraints. Exact recipient ID, timing, source and secondary findings are separately reported. A wrong exact ID is action-reversing even if the name is right. Retain faithful paraphrases except where the rubric requires exact text or exact reference.

Run from the source checkout on Python 3.12. Use a new preflight directory. For live mode the operator injects DEMIURGE_DREAM_DEFAULT_QWEN_API_KEY through the authorized execution environment. The launch automatically repeats the offline engineering preflight before reading that variable.

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.dream_default_study preflight --out ../swi-dream-default-preflight
PYTHONDONTWRITEBYTECODE=1 python -m tools.dream_default_study live
PYTHONDONTWRITEBYTECODE=1 python -m tools.dream_default_study score \
  --run ../swi-dream-default-live --ratings /path/to/locked-ratings.json --out /path/to/scored-default.json
~~~

Live creates ../swi-dream-default-live once with freeze.json, ledger.jsonl, result.json, blind-review.json and blind-key.json. A contract failure stops the affected chain and permits independent cases. Infrastructure failures and uncertain sends stop the campaign. No automatic retry or handoff to protocol work exists.

## Separate S2 protocol continuation

This runner always checks the four immutable original trace and ledger hashes. It first verifies the ordinary old S2 replay, then reconstructs only the recorded prefix through tick 7. Original attempts 1–8 and the three resolved diagnostics establish a cumulative prior count of 11/16. It switches profiles only at the completed tick boundary. The old tick-8 Dream content and model input are checked byte-semantically with only the approved controls changed. The recovered Sleep call ID, arguments and settled result come from the original accepted response and Kernel. Scarlett separately authorized the S2 protocol check. Its admission requires the six confirmed live Dream requests, verified against the pinned freeze, ledger, result, exact wire digests, strict output contract and context capacity. The published independent semantic gate failed and that result remains unchanged. An optional locked ratings file is recorded only when it matches the published failed review. This optional annotation has no effect on admission.

The new ledger permits at most three requests. Attempt 12 is the new-profile Dream confirmation on the original input. Only a Dream that passes and advances the Runtime epoch permits attempt 13, the original tick-8 S2 observe. The runner checks actual observation, adjacent old Sleep pair and single logical delivery before sending. Only a valid and successfully settled observe permits attempt 14, the original tick-9 wait. The second Wake retains the old Sleep pair as history and delivers only the new Observe pair, with its exact accepted call ID and arguments and its actual Kernel result. Reports keep HTTP status, finish reason, actual action, format, behavior, and Kernel settlement distinct. The continuation spends against the original Stage 1 ceiling of 16, separately from the six-attempt semantic campaign. Earlier S1 remains unresolved. Its tick-3 HTTP response was 200 and used ordinary text instead of the native function call. This continuation exercises S2 only and leaves overall Stage 1 for separate review.

For a no-cost check, run the preflight against the actual recorded old prefix. For live mode the operator explicitly starts the separately authorized protocol check and injects DEMIURGE_SWI_STAGE1_RESUME_QWEN_API_KEY. Files are written only under ../swi-post-swm-stage1-resume-live. An existing destination blocks another dispatch. Neither historical ledger is edited.

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.swi_resume_default_dream preflight \
  --out ../swi-post-swm-stage1-resume-preflight
PYTHONDONTWRITEBYTECODE=1 python -m tools.swi_resume_default_dream replay \
  --segment ../swi-post-swm-stage1-resume-preflight/segment.json
PYTHONDONTWRITEBYTECODE=1 python -m tools.swi_resume_default_dream live
~~~

The operator should preserve the original recorded artifacts, the incremental ledger and the segment as separate files. Review visible world and model text before public archival. The runner excludes hidden reasoning, credentials, raw errors and headers. See MAAS_CHAT in REFERENCES.md for the service's completion control semantics.
