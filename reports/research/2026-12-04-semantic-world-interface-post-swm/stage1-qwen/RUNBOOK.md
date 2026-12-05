# Post-SWM SWI Stage 1 runbook

The approved campaign is limited to Qianwen MAAS and the three frozen Stage 1 arms. Use the local research checkout based on Stage 0 source `325967bb966db4874a4cc6685bf5744130711010`. This runner uses the production-style Simulation, Kernel and V3 adapters. It replays each completed or stopped arm offline before writing its trace. Stage 2 has a separate gate.

## Offline entry

Run from the repository root using Python 3.12. Use a new output directory for each preflight.

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.post_swm_swi_stage1 preflight --out ../swi-post-swm-stage1-preflight
PYTHONDONTWRITEBYTECODE=1 python -m demiurge replay --input ../swi-post-swm-stage1-preflight/S2/trace.json
PYTHONDONTWRITEBYTECODE=1 python -m unittest discover -s tests -v
~~~

Preflight runs the full 13-request plan through an in-process transport. The outgoing request renderer and operating limits are the same as live. The fixture's IDs, responses and status codes are labeled as fixture evidence.

## Authorized live entry

Use the same checkout and an execution environment that securely injects `DEMIURGE_SWI_STAGE1_QWEN_API_KEY`. The runner uses this environment variable only in live mode. Supply the credential through the authorized environment mechanism. Keep it out of the command line, files, stdout and archive.

~~~sh
PYTHONDONTWRITEBYTECODE=1 python -m tools.post_swm_swi_stage1 live --limit 13
~~~

The output directory is fixed at `../swi-post-swm-stage1-live`. The runner rechecks the complete fixture wire before reading the injected credential. It creates the live directory with exclusive one-shot semantics. The three arms share one ledger. Each outbound attempt consumes one durable reservation before dispatch. A response header status is written immediately. Read failure, timeout without status, process interruption and incomplete records require reconciliation against the original ledger and service before any further action. Preserve the existing directory and ledger. The Stage 1 design plans 13 outbound attempts and sets an absolute limit of 16. The command above uses the narrower limit of 13 and provides no retry or resume.

## Wire freeze and interpretation

All requests use `https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions`, `qwen3.7-flash`, `temperature=0`, `stream=false`, `enable_thinking=true`, and `preserve_thinking=false`. The Resident uses `max_completion_tokens=500`, `thinking_budget=128` and `seed=42`. The same route's archived nonstream Native work sent seed 42 in single-Wake requests. Seed reproducibility is not guaranteed. The MAAS reference describes `max_completion_tokens` as including reasoning and lists Qwen3.5-Flash and later, whereas the historical `max_tokens` field had a different cap. Dream is Text with `max_completion_tokens=1024`, `reasoning_effort=low`, and no seed or thinking budget. The MAAS reference's Flash-specific controls do not establish whether that effort setting takes effect for this model. Preserve that uncertainty even when HTTP accepts the request. The byte ceiling is 24,500, with Dream and Resident reserves measured independently.

S2 pairs come from actual returned call IDs and the authorized Kernel result. Each S2 request's first genuine pair status appears in `ledger.jsonl` and `stage1.json` independently of the reply's parsing and the Creature's later behavior. A confirmed service refusal that explicitly requires historical `reasoning_content` stops S2. Request rendering omits that field. Rejected error bodies and hidden response reasoning are excluded from the persistent record. A successful HTTP status only establishes service acceptance at that boundary. Arm pass requires the frozen decisions, refusal and settlements, the Dream and two subsequent Wakes where applicable. Harmless legal mismatches may be observed on the remaining scheduled Wakes when timing permits and still fail the gate. Changed action timing, unexpected effects, invalid decisions and broken transport stop the affected chain. Global transport or ledger uncertainty stops the campaign.

## Evidence for review

- `ledger.jsonl` contains the exact serialized request body, hash and bytes, reservation and status events, allowlisted visible reply fields and usage, elapsed time, and finite failure categories. Raw non-success bodies and headers are excluded.
- `stage1.json` records arm decisions and settlements, the first S2 follow-up status, attempt counts, unresolved sends and unrun arms.
- `S0/`, `S1/` and `S2/` contain (for attempted arms) recorded traces, gate outcomes and standard viewer output. Use `python -m demiurge replay` for each trace. Review model-visible content and call IDs before external publication. The archive may keep the control fields, phase and aggregate usage even if raw model-visible strings need separate restricted storage.

The wire adapts SWI_NATIVE and SWI_PRIOR and follows the published MAAS_CHAT field definitions in the repository's research references.
