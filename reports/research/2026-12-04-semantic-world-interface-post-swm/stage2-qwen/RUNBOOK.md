# SWI Stage 2 paired behavior runbook

This is the originally frozen eight-card deck in its existing per-card S0/S1/S2 order. The canonical deck SHA-256 is **4ea68e69067626f86e1ffb9497e2c0e75e7895da0545b49e9817c8dd57e3231e**. The runtime compares the existing deck artifact and the reconstructed deck to that digest before enabling the campaign. Admission uses the immutable closed live S2 loop and its three accepted requests. Stage 1 closed at 14/16. S1's tick-3 regular text outcome and the independent Dream semantic failure remain separate historical findings. Stage 2 cannot exceed 24 attempts, with a combined Stage 1 plus Stage 2 total of at most 38/48.

Each pair is independently initialized at the original scenario and seed. Only the designated Ada Wake on each card can send a paid request. Earlier Wakes, later Wakes, any Dream, and Demiurge are local fixtures. Every trace has request-sources.json identifying provenance. S2 can have fixture call-result history when a card requires a prelude. That history tests the representation on the scored request. It carries no claim of a real multi-Wake model loop. The live launcher reruns the entire exact-wire preflight and checks each scored body against its case digest before dispatch.

The endpoint and qwen3.7-flash profile are fixed. Wakes are nonstream with temperature 0, seed 42, thinking_budget 128 and max_completion_tokens 500. V3's 15 actions, R1 IDs, task text, scenario, and current Context are fixed. Any fixture Dream uses the default Dream profile with neither reasoning_effort nor thinking_budget, total completion cap 8192, and the existing 1024-byte Dream string limit.

## Execute

Run from the research checkout on Python 3.12. The fixed project workbench paths must contain the frozen Stage 0 deck and the accepted original and resumed Stage 1 artifacts. The pinned evidence files are verified before the operator's credential is read.

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.post_swm_swi_stage2 preflight --out ../swi-post-swm-stage2-preflight
PYTHONDONTWRITEBYTECODE=1 python -m tools.post_swm_swi_stage2 preflight \
  --out ../swi-post-swm-stage2-format-preflight --with-format-failures
~~~

For the authorized run, inject DEMIURGE_SWI_STAGE2_QWEN_API_KEY with the approved execution environment. Do not put it in command text, a file or an artifact.

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.post_swm_swi_stage2 live
~~~

Live output is exclusively created at ../swi-post-swm-stage2-live. ledger.jsonl durably reserves each attempt before dispatch and logs HTTP status before reading the body. There is no alternate route or retry. A repeated launch refuses an existing live ledger. Malformed provider answers on HTTP success consume a slot and are scored. No fallback, repair or textual inference creates an action. A wrong legal choice, a permitted but wrong settlement, an ordinary Kernel refusal and the expected D1 rejection are distinct observations. HTTP infrastructure failures, uncertain sends, unauthorized settlement, material imbalance or protocol integrity errors stop and leave the remaining slots unrun.

## Review and report

- **REPORT.md** is the generated human-readable summary for merge review. **result.json** lists all 24 planned slots in frozen order, actual receipts, arm scores, wire bytes, observed service usage and the state of each matched set. Read it together with rubric.json, which freezes the measures and denominators.
- **ledger.jsonl** retains request digests, bytes, endpoint status and sanitized visible response structure, safe parsed usage and error classes. It excludes request headers, credentials, raw error bodies and hidden thinking.
- **intent-review.json** supports checking intent against the frozen task, non-reference fields and accepted canonical action. An invalid proposal has no canonical action to review. Retain that distinction even if ordinary model text appears plausible.
- Each arm/card has **trace.json** and **request-sources.json**. The former includes exact replayable request bodies, Kernel results and public simulation events. Verify it with **python -m demiurge replay --input PATH**. Treat these as research review files and review visible world/model text before public archival.

Report correct, assessed, attempted, and eight planned slots per arm. An HTTP success with model format failure contributes a strict protocol failure and leaves entity, intent, and expected settlement unassessable. For a legal action, intent assesses the action kind and the specified non-reference requirements. Entity accuracy assesses the fields for the intended kind and is inapplicable to D1. A legal wrong-kind proposal can fail intent while leaving the item-specific reference fields unassessable. The settlement dimension uses the frozen Kernel outcome checks, including expected refusal, the adjudication count and material outcome. Report model truncation or malformed structure by finish reason and parser reason, and record infrastructure-blocked and unsent cases distinctly. Report bytes and known service usage with the available sample counts.

Compare within card before summarizing across arms. These are eight single-trial tasks per arm, with no controlled real follow-up on any card. Submit the full traces, reasons, metrics and limitations for merge review.
