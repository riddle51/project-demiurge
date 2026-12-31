# Creature entry and action validation — 2026-12-31

**Conclusion:** The explicit top-level invocation rule improved goal attainment in this selected small test, and two new failed baseline programs really did define functions without ever entering them. Keep that instruction as a candidate clarification, not a formal language change or proof about all prior failures.

The frozen ten-slot plan remained unchanged. Slot 1 is unresolved (reservation, no receipt, no retry); slots 2–10 returned nine HTTP 200 receipts, all Qwen3.7-Flash. The other historical unresolved slot is separate. No further requests were made.

| Slot | Task | Arm | Cue | Observed action | Goal | Estimated CNY |
|---|---|---|---|---|---|---|
| 1 | T1 | py_fence | Baseline | unresolved_reserved | Unresolved | Reserved |
| 2 | T1 | py_fence | Explicit | non_wait_call_observed | Pass | 0.0003802 |
| 3 | T1 | js_json | Explicit | non_wait_call_observed | Pass | 0.0004548 |
| 4 | T1 | js_json | Baseline | entry_not_invoked_no_action | Fail | 0.0004574 |
| 5 | T2 | py_fence | Baseline | entry_not_invoked_no_action | Fail | 0.0004846 |
| 6 | T2 | py_fence | Explicit | non_wait_call_observed | Pass | 0.00036824 |
| 7 | T3 | py_json | Explicit | non_wait_call_observed | Pass | 0.0005608 |
| 8 | T3 | py_json | Baseline | non_wait_call_observed | Fail | 0.00031748 |
| 9 | T1 | js_fence | Baseline | non_wait_call_observed | Pass | 0.0003728 |
| 10 | T1 | js_fence | Explicit | non_wait_call_observed | Pass | 0.0003846 |

All nine responses pass envelope, LOGOS parsing, execution and replay; the independent observer matches original world/score fields. Six of nine attain objectives; seven produce non-wait world actions. The three failures comprise two entry-definition-only programs and one program that actually acted twice but failed its task. Actual function entries vs static call counts and wait behavior are separately recorded. No claim about the old five failures, because their source was not retained.

Five cue cases pass; four returned baselines yield one pass, two uncalled-entry failures, one action-producing failure. Slot 2 is an unpaired observation. On the **four complete pairs**, baseline 1/4 vs cue 4/4 goals (3 cue-only, 0 baseline-only, 1 both), exact McNemar p=0.25. Non-wait actions baseline 2/4 vs cue 4/4, two cue-only, two both. This is a practical signal on selected failures, not a generalized effect or syntax/format ranking. Different prompt lengths/cache hits and deterministic single draws are limitations; no performance/cost superiority inferred. Next: use a brief explicit entry contract in a new independent task sample, ideally multiple Creatures and real world interaction, not patch these cases further. No formal Kernel, LOGOS grammar or main changes.

Costs estimated at frozen public rates from validated API receipts, not invoices: new ¥0.00378092, known cumulative ¥0.29170872; prior historical unresolved ¥3.6582912, prior flight reserve ¥1.8291456, old slot11 and new slot1 each ¥0.0080384, separately. No new unresolved slots after slot1. All nine within input/output caps, reasoning budget 256 actual on each. Full frozen cap ¥0.080384.

[Redacted per-slot audit](RESULTS_REDACTED.json). Original generated code, raw replies, private diagnostics, error/return content and identifiers are not published. The direct-use instruction and exact frozen manifest are recorded in prep source at a95702914466810a71309d626c57b4d8db7d529a.
