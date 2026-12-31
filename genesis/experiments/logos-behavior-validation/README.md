# Creature entry and action • 2026-12-31

Original project experiment based on `82fcc0626f947172d1cdf7d934bfdf0f4bc8d187`.
Adapted from this repository's Stage 1 prompt builder, strict submission parser and
classifier, Flash sender and usage accounting, and diagnostics observer (same
project files imported unchanged, no third-party code copied). See the adjacent
Stage 1 partial report, no-action audit and diagnostics report. The older
reservation is slot 11 alone. It stays unresolved.

## Frozen question

In the five previously wait-only task/format combinations, do new programs
define functions without executing them? Compare a standalone episode instruction
with the same instruction plus an explicit top-level invocation rule (CUE in
run.py). Order alternates by pair. Both prompts are new. No T3 fence request.
Qwen3.7-Flash, thinking 256, completion cap 2048, seed 42, temperature 0.
Report each pair by manifest slot. First check the envelope and LOGOS parse,
then actual function entries, VM non-wait and explicit wait counts, settled
non-wait events and original goal independently. Missing evidence stays missing.
Static calls include wait. A function entry or a move attempt need not satisfy
the oracle. For valid parses compare all 16 baseline fields before reporting.
For parse failures compare only the four available syntax fields.

A definitions-only baseline followed by a cue-induced action would support
entry confusion in that pair. Executed waits or entered functions with no action
suggest other paths. The cue can change the whole solution. Selected cases,
one draw per prompt and missing old sources preclude attributing old failures,
ranking languages or formats, or inferring general effects.

## Single operator on Linux

The original cc162753 batch stopped during egress review. Slot 1 has a
durable reservation and neither receipt nor usage. It remains permanently
unresolved. Known new cost is zero so far. Slot 2 is descriptive only, leaving
at most four complete pairs. The additional ¥0.0080384 exposure for slot 1
is inside the original ten-slot cap, separate from Stage 1 slot 11 in prior
risk. Slots 2–10 have at most ¥0.0723456 remaining.

The only manifest change is the runner digest. The entry point checks the
original ledger byte-for-byte with the prior runner digest, the original
reservation fingerprint, owner, permissions and exact directory contents.
The original process was confirmed stopped before handoff. Verify requires
this specific untouched stop state. The exclusive slots-2-10.once file
consumes the continuation before any send. No further continuation is allowed,
including after policy denial. The offline smoke test uses temporary fixtures
and a mock sender. Only status is applicable after consuming the gate.

From this directory (tested Python 3.12.16, Node 24.24.0), check the pinned
checkout and run offline:

    python3 -B run.py verify
    python3 -B smoke.py
    python3 -B run.py status

Only Dot may execute the following **once**, on the original workspace, after
checking authorization, unchanged cost assumptions, existing environment
credential and required HTTPS proxy. Do not move or remove the ledger.

    python3 -B run.py continue-live

One serial batch. No retries or restart. Stop on first transport, billing,
model, refusal, parity, replay or processing exception. After interruption
use status only. A reserved slot without settlement retains its entire cap.
The single-start guard is local to the repository parent directory, not a
distributed lock. Never start on another workspace. The private sibling
`private-logos-behavior-20261231` is created exclusively (0700, files 0600,
create-only with fsync). Keep all of it private including replies, errors,
return values and identifiers. Source is the exact extracted program before
evaluation. Rejected envelopes retain the original decoded reply. A crash
before persistence can lose a response. Review only scalar summaries for
publication. Match slot to MANIFEST.json. Never publish private files.

Budget estimates from the frozen Flash rates, not invoices. Per slot
(32000 × 0.20 + 2048 × 0.80) / 1000000 = ¥0.0080384. Ten slots ¥0.080384.
Prior ¥0.28792780 + historical ¥3.6582912 + flight ¥1.8291456 + unresolved
¥0.0080384 gives ¥5.78340300. Total covered ¥5.86378700. Request bytes
limited to 24000, actual prompt and completion usage checked after receipt.
Provider tokenization and prices remain assumptions.
