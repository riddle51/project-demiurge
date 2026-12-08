# Stage 1 offline preparation audit

Status on 2026-12-08 UTC is offline verified and live admission pending. Actual model requests, external credential lookup and external model spend were zero. No Stage 1 result or billed receipt is implied by this preparation. Scarlett retains the independent account/route and safety review and live execution.

## Verification evidence

| Check | Result |
|---|---|
| Prior matrix | The Stage 0 supplement used the existing two-seed, 18-trajectory data and no matrix rerun |
| Candidate source | Configured replay and renderer used `85cccf50b980c69dd2db70696b650518fdaac907` |
| Frozen source | Exact trace-file SHA-256 `64dd9beadfe2a304be774e00465ea82ddb19aa6af1625ee7579fadfe8de93460`, verified replay final state `971e70282fbc61eba6ca7f071732c67d42376086363f72327bf956e0b9efdeb3` |
| Freeze reproducibility | Two executions of `stage1-freeze.py` reproduced the digest, compressed deck and ordered manifest byte-for-byte |
| Slot and body checks | 36 Wake slots, 18 exact repeats + 18 growth, 20 distinct digests, matching semantics per triplet, all arm positions balanced within each growth sequence and complete across repeat permutations |
| `stage1.py check` | 36 slots, maximum 21,935 request bytes and 12,187 local token-screen units, live admission false |
| `stage1.py dry-run` | 36 reservations and redacted fixture receipts. Re-analysis through `stage1.py analyze` exactly matched the generated analysis |
| `stage1.py check --review review-template.json` and `run --review review-template.json` | Both rejected the unapproved review prior to credential lookup or campaign creation |
| [Socket-guarded gate tests](gate-validation.json) | Missing/unsafe per-body bounds, wrong route, wrong tier, mismatched digest, proxy-only counts and budget shortfalls were rejected. Timeout, response-read error, 429, missing usage and bound excess stopped after one reserved slot. An invalid protocol reply with complete usage was retained in all 36 fixtures. A second run into an existing campaign path was rejected. |

The source audit compares the prior metered SWI ledger's live route to Qwen AI Platform's own published pay-as-you-go endpoint, tariff and implicit-cache receipt field. The published cheapest input tier and default discount explain the reference arithmetic. Effective account pricing, exact region and serving snapshot, rounding/fees, provider-side token counts or guaranteed upper bounds and the independent reviewed spend limit are unresolved. They remain required for a live launch. The prior fixture tests verify strict protocol decoders. This stage uses the same decoders and frozen wire formatting and does not change the production configuration.

From the restored candidate, the audit can be rerun with `PYTHONPATH="$PWD:$STUDY_DIR" PYTHONDONTWRITEBYTECODE=1 python "$STUDY_DIR/stage1-cache-attribution/gate-offline-check.py"`. The fixture-only review constructed by that script represents synthetic evidence and is never written to disk.
