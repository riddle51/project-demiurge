# Short program pilot • offline freeze • 2026-12-31

**Closed after slot 1. Never launch or resume.** See [final stop](STOP.md). The following is the pre-launch record.

The [six-slot transfer matrix](../multicreature-transfer/STOP.md) is permanently closed.
Its only response was billed, exceeded 2048 completion tokens and produced no
behavioral score. This separate experiment has **no model results**.

## Question and fixed decision rule

Can three separately generated programs contest one berry and recover in time?
Obtain one independent Wake request per seat A/B/C on radial, each with its own
initial local snapshot. No other answer, reference code or solution hints enter
the prompt. The same ordered trio runs from fresh state on radial and turned.
These are paired observations of one cohort. Identical generated texts could
occur. No claim of statistical independence, generalization or prompt effect.

The active objective ends at advance 5. The unmodified world and VM continue
through advance 13, including any later actions or faults. A physical goal
requires moving, harvesting, eating and surviving. A clean goal also requires
zero fault and fuel ticks. Meal advance 0 means no meal. Each map separately
requires three clean goals, all eating by advance 5, one central winner and
two same-tick central losers who subsequently harvest noncentral fruit.
Recovery is undefined with no losers. Record submitted calls, successful
receipts, actual events, survival and VM modes separately. A missing or
invalid program leaves both maps unscored. No repair, substitute or Dream.

## Offline reproduction

From this directory with Node 24.24.0 and Python 3.12.16 run

    python3 -B run.py verify
    python3 -B run.py status
    node offline.test.cjs
    python3 -B smoke.py

The original 13-line handwritten policy passed 36/36 settings (two layouts,
six ID orders, three offsets), winner eating on advance 3 and losers on 5.
An extra initial wait preserved clean goals but failed the deadline. Fuel
and fault controls preserved physical goals while failing clean goals.
The fixed direction control had no race losers. These checks establish
feasibility only. The CLI harness uses temporary ledgers and synthetic
responses, including 502, length, usage excess, malformed code and timeout.

## Budget and operations

The inherited usage calculation charges CNY 0.20 per million uncached prompt
tokens, 0.04 cached and 0.80 output within the 32,000 prompt gate. With 2,048
completion tokens the planning maximum is ¥0.0080384 each, ¥0.0241152 total.
The prior billed slot ¥0.0019524 is included in ¥0.29366112 known. Separate
unresolved allowances are historical ¥3.6582912, flight ¥1.8291456, stage 1
slot 11 ¥0.0080384 and behavior slot 1 ¥0.0080384. Combined exposure including
this plan is ¥5.82128992. Provider usage is checked after receipt. Actual
invoice, current tariff, credential validity and network remain unverified.

Only the coordinator after audit may launch. Use a direct checkout under the
same persistent private workspace. The exclusive sibling directory
`private-genesis-short-program-20261231` is the ledger across sibling
checkouts. Never move, clear or bypass it, including via another workspace.
The offline `python3 -B run.py preflight` checks existing credential and proxy
configuration and workspace access without probing or reserving. The new
`live-once` command repeats those checks before exclusive creation. Stop
permanently on any failure after creation, including 502 or interruption.
Never resume, retry or resend. Use status offline and reserve full liability
for any unresolved slot. Retain all diagnostics, source and raw data privately.
Publish only reviewed scalar receipts.

## Provenance

Original project study implemented from multicreature-transfer/CANDIDATE.md
at 305e1c405bccfb81ddf58aa9308ee45f63863ea1. Adapted from its candidate
geometry and run.py / smoke.py to reduce active planning and collect only one
cohort. Imported its episode recorder unchanged to preserve replay, simulation,
adapter, language and VM. Reused logos-language-stage1-prep and flash.py
unchanged for prompt contracts, envelope checks, accounting and transport.
The manifest freezes the dependencies and compares all earlier request
schedules in this revision including Stage 1 fallbacks. Only internal code
under existing repository terms, no third-party code or additional license.
