# LOGOS Stage 1 — interrupted live experiment (2026-12-30)

## Conclusion

The supported Python-like and JavaScript-like syntax and both submission mechanisms worked on all ten returned responses. Five programs met the world objective and five did not. Every failed program produced only wait events, despite passing the parser and VM. The important next investigation is the absence of effective action, not changing syntax on the basis of this small, incomplete sample.

The experiment stopped after slot 10. Slot 11 had a durable reservation but no response or usage record; the execution tool reported network access to the MaaS host blocked by policy. There is no evidence of an HTTP error from the model provider or a model failure for this slot. It is unresolved, not scored and not retried. Slots 12–24 were not reserved or sent. This is a partial run, not a completed 24-slot matrix.

## Frozen preparation

- Runner and world: [fd37d84](https://github.com/riddle51/project-demiurge/commit/fd37d843012ef3208d700b4f3adca09c44e51f5b). All 24 request hashes, order, budget, and model parameters remained unchanged from dfcd885.
- Canonical manifest SHA-256: `65c8ad7be4c8ff6ed856c834577eb50be4aad656a22ff6b2a97b4e6b58da72e5`.
- Independently reran JS 6/6 and Python 12/12 checks on Windows and Linux. No additional model probes.
- Model: qwen3.7-flash; Wake budget 256, 2048 output cap. Two languages × two submission forms; six matched tasks. The JSON-labelled arms are **one native run(code) tool submission**, not plain-text JSON.

## Observed outcomes

| Task | Python fence | JS fence | Python native | JS native |
|---|---|---|---|---|
| T1 blind step / wait | Fail | Fail | Pass | Fail |
| T2 select material | Fail | Pass | Pass | Pass |
| T3 harvest / eat | Unresolved slot 11 | Not sent | Fail | Pass |
| T4 walk / harvest loop | Not sent | Not sent | Not sent | Not sent |
| T5 depleted fallback | Not sent | Not sent | Not sent | Not sent |
| T6 peer contention | Not sent | Not sent | Not sent | Not sent |
| Returned / passed | 2 / 0 | 2 / 1 | 3 / 2 | 3 / 2 |

Ten HTTP 200 responses: 10/10 expected model, complete usage, format legal, supported syntax parsed, execution clean, deterministic replay matched; 5/10 objective passes. No envelope, syntax, subset, runtime, preemption or replay failures. All five failures had zero tangible actions, only waits. The result does not establish why: generated code was not retained in the redacted export, so whether the program declared but did not invoke an entry function, returned early, or chose no action is unknown.

Only T1 and T2 form complete four-arm pairs. Native submissions pass 3/4 vs fence 1/4 on those two tasks; the number of pairs is too small to claim a language or submission-form advantage. T3 is only a native-vs-native pair. Do not count absent or unresolved requests as failures. T5/T6 were not reached; even future passes on their frozen original scenarios would not demonstrate receipt-driven branching. Independently tested mirrored/shifted-rival controls may be preregistered in a later study; no added requests now.

## Costs and safety

Recomputed from ten API receipts using the frozen public price estimate (not account charges): 10,820 input tokens, 0 cached, 3,090 output tokens including 2,560 reasoning tokens, 13,910 total. All input/output caps respected; hashes, model and per-receipt formula verified. New estimated cost **¥0.0046360**; prior known **¥0.28329180**, known cumulative **¥0.28792780**.

Slot 11's exposure is conservatively reserved outside known cost at ¥0.0080384 (one capped slot). The persisted status shows `flash_reserved` and `pending_reserved_CNY=0` because the process ended before writing the response/exception settlement; this must not be read as zero risk. Its last durable entry is slot 11 reservation, 14:15:58 UTC. Do not edit the runner's state to clear it. Prior unresolved exposure ¥3.6582912 and prior flight reserve ¥1.8291456 separately retained. Known plus these three reserves = ¥5.78340300, **not spending**. Round cap was ¥0.1929216.

[Redacted export and audit metadata](STAGE1_PARTIAL_AUDIT.json) contains the frozen plan, ten scored receipts and reservation journal. No secrets or raw model-generated code are published. No automatic retry, no new probe, and no change to Kernel, LOGOS, lifecycle or main.

## Next decision

Retain this partial run and stop model traffic through the blocked path. A future authorized execution environment must be verified separately. Do not resend slot 11 or restart this matrix to hide missing data. Independently investigate the no-action outcome with offline interpreter fixtures and a future preregistered test that retains unmodified generated program text securely, separates entry invocation from parsing, and tests action/receipt behavior beyond one scenario. Avoid optimizing the current tiny sample or changing default syntax prematurely.
