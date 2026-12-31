# Passive sensing during an awake round

Run `python3 -B test.py` here with Python 3.12.16 and Node v24.24.0.
Original offline acceptance slice implementing Scarlett's two-threshold
decision. No change to the default protocol, sleep or physiology.

A receives a change only if the same east bush appears in consecutive
authorized local projections with a different count. B harvesting causes
a real transition from 1 to 0. A receives only tick 1, local ref b-1 and
count 0. No other actor, cause, global event log or intermediate view
enters the mock request. No repeated notification for a held level.
The same local count can also be visible independently at decision time.

The repaired scene has no calibrated stimulus intensity for this channel.
Tests vary the input strength of this one real edge against ordinal test
cuts 1 and 3. These numbers define no game values or sleep thresholds.

| First harvest | Strength | A1 | Event in A2 | Last tick | Harvests / meals | Mock accepts |
| --- | ---: | --- | --- | ---: | --- | ---: |
| B | 0 | depleted | 0 | 3 | 2 / 1 | 5 |
| B | 1 or 2 | depleted | 1 | 3 | 2 / 1 | 5 |
| B | 3 | superseded | A2 blocked | 2 | 1 / 1 | 4 |
| A | 3 | success retained | no A2 tested | 2 | 1 / 0 | 3 |

At 1 and 2, A1 remains eligible and settles at tick 2. The next mock
parses one event from a candidate-only user message appended after the
unaltered sparse tool pair. A2 harvests the remaining adjacent berry.
A second reservation is refused. At 3 the sent A1 becomes ineligible
atomically with the world transition. Late delivery fails admission.
B still eats at tick 2. C remains isolated after recovery in all cases.
A provider acceptance is never erased. No remote cancellation, refund,
automatic retry or external delivery guarantee follows from interruption.

Ordering assumption for review: the tick's ready cohort settles before
sampling its effects. A signal created by that commit cannot undo the
cohort. Only still-outstanding cognition can be interrupted at that edge.
The single-slot owner blocks a replacement while provider outcome is
unknown. Immediate replacement would require separating outstanding
provider accounting from eligibility for another Wake. This test does
not resolve that case. Strong signals remain pending in the blocked slot.

Adapted from multicreature-durable-wake/wake.py (transaction and tick),
sparse-wake/candidate.py (A2 reservation and request), and compared with
port-audit/mounted.cjs (local edge after transition) at
6f9f748a373acabc4b4ce6b5aeff4d7ff79c8874. Internal repository reuse under
project terms. No third-party code copied. One stationary observer, one
possible edge without regrowth, in-memory SQLite, single owner and manual
reply releases. Exactly one ordinary event delivery was checked in this
schedule. No process crash during handoff, multi-event retention policy,
sleep path, production sensory calibration or actual inference tested.
