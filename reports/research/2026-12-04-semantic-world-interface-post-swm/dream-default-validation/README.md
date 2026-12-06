# Single-profile Dream continuity check

This is a validation of one request profile, not a budget sweep. Dream omits both explicit thinking controls and uses **8,192 total completion tokens** as an API safety guard. Wake retains its previous bytes and controls, including 128 thinking tokens and 500 total completion tokens. The separate **1,024 B Dream** contract and **24,500 B hard / 18,500 B soft Context** are unchanged. No memory mechanism, rule favoring personality, Kernel/S2 logic, or main change is included. The versioned research source preserves the original profile for old replay. [MAAS reference](https://platform.qianwenai.com/docs/api-reference/chat/openai-chat) describes the guard as including thinking and final output.

Two frozen histories, Correction and Pending, were each compressed three times from the original inputs. No original Wake chain was used, and each continuation received only its predecessor and the frozen fresh events. **All 6 calls returned HTTP 200, finished normally, passed the 1,024 B strict JSON check and fit the current Context checks.** No retries, truncation or output-size failure. The study does not measure general rates beyond these fixtures.

| Card / round | Dream JSON string (B) | Prompt tokens | Completion tokens incl. thinking | Thinking tokens |
| --- | ---: | ---: | ---: | ---: |
| Correction 1 | 755 | 2,380 | 1,810 | 1,657 |
| Pending 1 | 561 | 2,384 | 2,049 | 1,910 |
| Correction 2 | 950 | 1,935 | 2,773 | 2,588 |
| Pending 2 | 928 | 1,916 | 2,601 | 2,381 |
| Correction 3 | 923 | 1,974 | 1,948 | 1,759 |
| Pending 3 | 783 | 1,999 | 2,318 | 2,128 |

Service-reported thinking ranged from 1,657 to 2,588 tokens, 12,423 in total across six requests. Economics were not a pass/fail criterion.

## Independent semantic gate: failed

The independent reviewer saw only the anonymized outputs, frozen evidence and rubric; grades were locked before joining metadata. Of 32 atoms, 17 were correct, 9 partial and 6 omitted; three action-changing details were flagged separately. The primary blocker is not a report about token cost or wording style:

- On the third Correction round, the output dropped the still-active old-route prohibition. It preserved the outbound-only direction but made Bo's return suspension effective at the moment of his tick-9 notice rather than the documented tick 10. An earlier round similarly made the guided bypass requirement effective immediately rather than from tick 7. These can change a subsequent decision.
- Pending still carried the intended recipient, exact words and unsent obligation after the third compression. The exact R1 recipient reference was lost in round 3. On a secondary round-2 instruction, the output changed setting aside a cracked cork into discarding it.
- The no-supplies atom has an ambiguity between the frozen old-trail criterion and the source utterance's “that trail.” It is reported separately and is not a critical gate atom. The reviewer marked descriptions beyond the supplied observations as unobservable, not proven lies.

No S2 live continuation was dispatched. The previous Stage 1 count remains **11/16**; the six calls above use a separate validation ledger. Offline recovery of the actual tick-8 boundary and genuine Sleep call/result passed; one mock Dream plus two mock Wakes passed, but mock results are not service evidence. This configuration is compatible with the service and mechanically valid on this sample; continuous semantic quality did not meet the frozen gate. The old S1 plain-text failure also remains separate. No Stage 2, tuning iteration, or merge.

Source candidate `4893c21e9dd5dbad0b6617da337f9c50da07d159`: 125 tests passed; historical v1/v2/v3 replay and the old SWI wire profile were retained. [Runbook and gate](RUNBOOK.md) · [Usage](telemetry.json) · [Independent semantic result](scored.json) · [Reproducible evidence](repro-data.tar.gz). Apply the study patch after the [recurrence study source patch](../dream-recurrence/). The archive stores bounded visible synthetic evidence only, without credentials, headers, raw service errors or hidden reasoning. No live rerun is required to reproduce scoring.
