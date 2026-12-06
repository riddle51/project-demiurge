# S2 protocol restoration at the original Dream boundary

**S2's scoped live protocol continuation passed. Stage 1 overall is still awaiting review.** This work tests transport, binding and execution, not long-term semantic fidelity. The prior [independent semantic failure](../dream-default-validation/) was unchanged and recorded as an annotation; it is no longer a prerequisite for this engineering protocol test. The revised admission checks the six immutable real Dream engineering results, rejects modified or unqualified evidence, and reconstructs the end of tick 7 from the existing live journal without paying to replay those calls.

| Cumulative Stage 1 attempt | Phase | Verified outcome |
| ---: | --- | --- |
| 12 | Tick 8 Dream | HTTP 200, normal stop, strict JSON, 835 B; Runtime epoch advanced from 0 to 1. Service usage: 1,440 prompt and 1,486 completion tokens (1,306 thinking). |
| 13 | Tick 8 first live S2 Wake | HTTP 200. The original tick-3 Sleep call ID and actual Kernel result were adjacent and delivered logically once. The returned native `observe` decoded and settled successfully. |
| 14 | Tick 9 second live S2 Wake | HTTP 200. The Sleep pair was included only as history, and the new real Observe pair was delivered once. The returned native `wait` decoded and settled successfully. |

The exact captured continuation segment separately replayed offline, and independent reconciliation against the prior raw recording matched each call ID and settled result. The public ledger reports evidence, hashes and role layout rather than exposing provider-assigned IDs or raw request bodies. Only these three new requests were sent; cumulative **14 / 16**, no retries or unknown sends.

## S1 remains separate

In the original S1 trial, tick 3 returned HTTP 200 with ordinary action-like text rather than a native function envelope. That decision was rejected and the arm stopped before Dream. It was not rerun here, and S2 success does not clear it.

The accepted profile remains no explicit Dream thinking fields, total completion guard 8,192 tokens, independent 1,024 B Dream limit, original Context and Wake budgets. No budget sweep, new memory mechanism, Kernel changes, Stage 2 or merge to main. Candidate source `560b895c42241bb651c10f40e3d106ec90e90455` passed 128 tests and the three-step fixture. The [runbook](RUNBOOK.md) describes isolated continuation; the [patch and evidence](repro-data.tar.gz) build on the default-Dream validation candidate. Do not rebuild live by overriding the origin or reopening the spent ledger. [Redacted evidence](evidence.json).
