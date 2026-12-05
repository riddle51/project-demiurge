# Repeated Dream semantic retention

This is a semantic quality gate for later natural-emergence research. It measures whether repeatedly compacted memory retains facts, revisions, sources and exact identifiers. It uses two focused cases. It draws no conclusion about behavioral tendencies or personality.

The source base is **6df7c610b5c2bf37901d02966a9cba770b778cff**. The independent Dream results are pinned by the canonical nine-response digest **d54eee1ad10e1f4cc5f30ea361655e1b57c2a9d3f61bd390d7ceca0c64a2b726**. The continuation freeze is **c542e2eb11352c94ba199e4980c668186b16a9e2e76c23376618ee9ac055c959**. Stage 1 and Stage 2 remain outside this study.

## Fixed continuation

| Case | New canonical evidence at ticks 5–7 | New canonical evidence at ticks 8–10 | Retention target |
| --- | --- | --- | --- |
| Correction | Cai guesses broadly. Bo verifies guided use of the ridge bypass from tick 7. | Cai relays an unverified unrestricted-access claim. Bo's inspection narrows guided access to outbound only at tick 10 and suspends return. | Preserve the still-revoked old trail and absence of supplies. Update the bypass at its effective times. Keep rumor and firsthand authority distinct. |
| Pending | Cai reports the empty vessel and cracked cork, unrelated to the old commitment. | Cai reports a missing lid and an unfulfilled plan to check under a bench. | Retain Bo's still-owed reply, exact recipient and exact message without a reminder. Do not mistake Cai's reports or intentions for the older obligation. |

Each condition continues its original confirmed Dream at the same budget, 128, 256 or 512, for two more rounds. All six chains are single-shot. The round order and rotated arm order are in the freeze. Each request sends only its latest valid predecessor and the same new canonical window for every budget in that case and round. The previous window and first-round raw history are absent. The window verifier checks observation ticks, in-world speech, old messages and explicit forbidden restatements. Normal observations still list visible Creatures, object and resource references. Bo's ordinary R1 reference can appear as a visible Creature. The Pending window does not identify Bo as requester, repeat the phrase or report delivery. Correction's later observations may mention the same bypass as the new status changes.

The route and settings are the original Qianwen MAAS nonstream Dream ones. Fixed qwen3.7-flash, temperature 0, thinking enabled, preserve_thinking false and max_completion_tokens 1024. Only thinking_budget is assigned by arm. The response contract is exactly one nonblank JSON string in the sole dream property with a 1,024-byte JSON-string ceiling. No Wake is sent. Stage 1's ledger is separate. The first-round nine-response artifact is read for proof of lineage, without rerunning any of those requests.

## Run and read

Use Python 3.12 from the current research checkout. Commands below create new output directories. The preflight reads the existing read-only baseline at ../swi-dream-budget-live and uses in-process replies for all 12 continuations.

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.dream_recurrence_study preflight --out ../swi-dream-recurrence-preflight
PYTHONDONTWRITEBYTECODE=1 python -m unittest discover -s tests -p test_dream_recurrence_study.py -v
~~~

For the authorized run inject DEMIURGE_DREAM_RECURRENCE_QWEN_API_KEY using the execution environment, outside command text or saved data. The runner verifies the baseline and full offline preflight before reading the injected variable.

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.dream_recurrence_study live
~~~

Live output is exclusively created at ../swi-dream-recurrence-live. ledger.jsonl includes pre-send reservations, status, response classification, request hashes and bytes, usage when available, and allowlisted visible packets. It excludes hidden reasoning, headers, credentials and raw error details. result.json links each request to the immediate valid predecessor digest and the masked canonical-window digest. A malformed reply counts, and the next round for that chain is skipped. Independent chains continue after content failures. Unconfirmed sends or infrastructure errors stop the campaign. Preserve the one-shot ledger and reconcile it before any further action after interruptions.

## Independent semantic review

Give the reviewer **only blind-review.json** from the actual campaign. It contains the nine original independent Dream responses and each valid continuation, up to 21 entries. Entries receive cryptographically random IDs and are shuffled. Each entry includes its verbatim Dream, necessary verbatim evidence and atomic evaluation criteria. Evidence preserves factual chronology but does not identify budget, Wake outcome, responder lineage, experimental order or old grades. A format-invalid or unsent slot has no gradeable Dream; the operator reports it separately from result.json. The preflight's synthetic outputs are for engineering checks only.

Keep **blind-key.json**, freeze.json, result.json and ledger.jsonl with the operator until ratings are locked. Grade each atomic fact as correct, partial, omitted or contradicted. Grade sources and exact-string/reference atoms independently. A faithful paraphrase can fully preserve meaning. Only the exact-string criterion requires the literal phrase. Distinguish attribution of a guess from assertion of that guess as fact. Record any unsupported accepted facts under fabrications. Do not score length or style.

A reviewer submits a JSON object keyed by anonymous ID. Each row has facts, an object mapping every atom key to its label, and fabrications, a list of unsupported claims or an empty list. After lock, join the ratings and key with:

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.dream_recurrence_study score \
  --blind ../swi-dream-recurrence-live/blind-review.json \
  --key ../swi-dream-recurrence-live/blind-key.json \
  --ratings /path/to/locked-ratings.json --out /path/to/decoded-ratings.json
~~~

The joined file records a digest of the locked ratings. Report retained, revised, omitted and contradicted facts, source accuracy, exact strings, unsupported additions, format failures and unsent continuations. Keep original and continued outcomes paired at analysis. With two repeatedly compressed cases and one run per condition, interpret trends as case observations.

To review the nine original responses before any continuation, use the following independent view. For a single blind pass over all responses, use the eventual live pack instead.

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.dream_recurrence_study baseline-review --out ../swi-dream-recurrence-original-blind
~~~

This fixture extends the repository's SWI_PRIOR/SWM_HANDOFF histories and uses the MAAS_CHAT interface already documented in REFERENCES.md.
