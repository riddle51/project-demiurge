# Post-SWM SWI Stage 1: live Qwen protocol gate

**The native S2 call/result round trip was accepted before Dream. The full Stage 1 gate did not pass.** This run used the frozen protocol, the Qianwen MAAS OpenAI-compatible endpoint and `qwen3.7-flash`. It sent **8** requests (7 HTTP 200, 1 HTTP 400) out of 13 planned under a 16-attempt design ceiling. No retries, unresolved sends, Stage 2 requests, or merge to main.

| Arm | Result |
| --- | --- |
| S0 · Text | The intended Resource ID was returned and Kernel gathered from it successfully. |
| S1 · Native call with canonical feedback | The first native call targeted the unreachable move and Kernel refused it as intended. Next it used a legal `observe` instead of `wait`. On the third request the service returned HTTP 200 with action-like plain text instead of a native call. The strict decoder marked the action invalid and stopped this arm before Dream. |
| S2 · Native call with native result | Global request 6 (tick 2) carried the actual earlier call ID and its immediately adjacent Kernel refusal. The service returned HTTP 200 without historical reasoning; the returned `wait` parsed and settled. At tick 3 it also accepted two pairs and returned `sleep`, which settled. |
| Dream and later Wakes | Global request 8 was S2's Text Dream at tick 8. It contained no assistant/tool pair and returned HTTP 400. The gate stopped; the two planned post-Dream Wakes were not sent. The provider error body was deliberately not retained, so the rejected field or reason is unknown. Do not attribute this 400 to S2 history or claim `reasoning_effort=low` took effect. |

The seven responses with usage reported 20,077 prompt tokens and 988 completion tokens (21,065 total); this is an accounting total, not billed cost or a valid matched efficiency comparison. The three stopped/completed traces replayed through ticks 1, 3 and 8 against the real recorded output. On the first S2 follow-up we independently verified the call ID binding, immediate adjacency and real `unreachable` result. Offline runner validation passed 109 tests and all 13 fixture requests.

Sources and controls: [Stage 0 archive](../README.md) · [runbook and frozen request controls](RUNBOOK.md) · [redacted attempt ledger](attempts-redacted.jsonl) · [outcomes](stage1.json). [MAAS endpoint reference](https://platform.qianwenai.com/docs/api-reference/chat/openai-chat) describes historical reasoning controls; reported HTTP status and outcomes above are from the experiment, not extrapolated from docs.

Public ledger omits authorization information, private identifiers, raw provider responses, raw prompts and provider-assigned call IDs. Exact byte lengths and request hashes are preserved along with the message role pattern, status, finish, chosen native function name and usage. [Reproduction bundle](repro-data.tar.gz) has the Stage 1 patch, to apply after Stage 0's `source.patch` on the frozen base, and the redacted evidence. Reproducibility commands are **offline only**; do not spend more with the original campaign ledger.

A separate diagnostic should isolate the exact Text Dream wire before changing S2. Retaining only a validated provider error code/parameter (not the raw error body) would make a future rejection diagnosable. S1's prompt-following and function-format deviations are separate from that diagnosis. Stage 2 remains gated.
