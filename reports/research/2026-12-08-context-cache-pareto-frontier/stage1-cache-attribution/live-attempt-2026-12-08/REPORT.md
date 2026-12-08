# Context–Cache Stage 1: halted at slot 1

The approved 36-slot cache-attribution campaign **stopped at the first formal Wake**. The pinned S0/R1 slot was reserved and the transport path invoked once. No HTTP status or service response was observed. The terminal ledger event is `send_outcome_uncertain`; it does not show whether the POST reached the service or whether it was billed. There was no calibration call, warm-up, retry, fallback or restart. The other 35 slots were not sent. No cache, latency or protocol-adherence inference can be drawn and no default change is recommended.

## Independent execution audit

- The unchanged deck is `ba5a345b298e75a18f34cdf81fdc901b881b8ccdd6e04ec66257ae9c4b5384bf`: 36 slots, 20 distinct exact bodies, and the still-frozen request controls. The first slot hash in the redacted ledger matched a fresh digest of the frozen bytes and its published manifest.
- The revised check applied the original byte gates plus the new risk screens; the maxima of byte length plus margin and the local lexical screen were 26,031 and 12,187 respectively. These are not provider counts. Rolling reservation was ¥1.8291456 under the approved ¥2.00 reference budget. Zero completed cost was entered before slot 1.
- The event sequence was exactly `campaign → reserved(1) → stopped(1)`. No headers or receipt event exists, and the offline analysis was recomputed byte-for-byte. The one pending slot remains reserved. There are no raw output records to redact beyond the safe ledger entries; no credentials, headers, private account identifiers or model reasoning were published.
- The patch affects only the research runner's dispatch and usage gates. It does not modify the deck, model, Wake/Dream controls, R1, the 15 actions, Kernel, or lifecycle. No Stage 2 or main update was performed.

## Cost reconciliation

This round has **no receipt-based estimated charge**: one possible charge is unknown, not established as zero. If slot 1 were processed within the intended low tier and documented 510-output envelope, the no-cache upper estimate for that slot would be ¥0.006808. That condition is not established. The modeled pending reserve is **¥1.8291456**, not a projected charge or an account hold. Context–Cache Stage 0 used zero paid calls, so the same unresolved slot is also the full Context–Cache cumulative amount.

For broader context, **¥0.04970808 in previously observable Post-SWM Qwen MaaS usage** comes from 69 of 71 historical attempts at public rates. The subtotals are ¥0.00681008 for SWI Stage 1 with the diagnosis and resume, ¥0.01342880 for SWI Stage 2, and ¥0.02946920 for the separate Dream studies. Two historical 400 responses lack usage; this current attempt also has no usage and is not included. This is not a project-wide or account invoice total. Effective invoiced rates, discounts, rounding and additional fees are unverified. [Official Qwen MaaS model rates](https://platform.qianwenai.com/docs/models/qwen3-7-flash).

Wait for review and billing reconciliation. Do not reuse the frozen order to start another campaign.

[Redacted ledger](ledger-redacted.jsonl) · [Audit manifest](audit.json) · [Recomputed analysis](independent-analysis.json) · [Gate-only patch](stage1-risk-screen.patch)
