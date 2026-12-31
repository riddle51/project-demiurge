# Accessible food after contention

Offline preregistration, 2026-12-31. No provider results. Two fresh shared
worlds ask whether Creatures move, discover food, harvest and eat when
there is still time to do so. Both earlier 6 and 18 call runs are closed
permanently. No previous decision, receipt or synthetic witness seeds a run.

## Frozen pair

Each arm uses the dry 7 by 7 grid, ABC at (2,2), (4,2), (3,3), S80 E40,
offset 0, Manhattan sight 2 and contact 1. Plants 0 through 2 remain at
(3,2), (2,3), (4,3). Add three single berries on blocking bushes only in
these fixtures. No ownership, regrowth, transfer or change to lifecycle.

| Order | plant3 | plant4 | plant5 | Designated route after two losses by C |
|---|---|---|---|---|
| V | (2,0) | (4,0) | (2,4) | A and B north, C south, each take then eat |
| H | (1,0) | (5,0) | (3,6) | Each moves twice in the same directions, takes then eats |

Each arm has six simultaneous decisions at t=0..5 and seven passive advances
to state 13. Two arms use the entire 36-call allowance. H leaves zero slack
after the second contest. This is a diagnostic of prompt action, with no
window to study delayed search in H after that prefix. More ticks would
sacrifice the paired three-body comparison. Distances, visibility, blockage,
local reference ordering and initial views vary together. A also sees plant5
in V. Seats and contention offset are matched, never randomized. Serial V
then H confounds order with layout. No effect estimate or significance test.

reach.cjs checks two independent synthetic paths per arm using actual local
references and deterministic journal replay. First, take separate plants
1,2,0 then eat, then follow the table. All eat twice. Second, everyone
targets plant0, then A,C target plant1 and B targets plant2. Both settlement
triples match the closed public trace. C has no winning adjacent take at t=1
against those choices. At t=2 each seat has one in-window spare, visible
in V and unseen in H. All three can harvest and eat together by state 5 or
6 respectively and live at 13. All can also starve. The witnesses prove
existence under compatible choices. Rivals can still take or obstruct food.

## Readout before seeing any results

Join slots by arm, tick and actor to worlds[arm].rounds[tick]. Access is
pre-action. World is post-settlement. Only complete triples count. Per actor
report the first joint loss (depleted take with same-bush winner), next
action and target, subsequent harvest followed by consumption of that exact
item, and decision lag from loss to eat. Tabulate recovered / first losers
with at least one in-window unheld route at the next decision, by arm.
Empty denominator is undefined. List every loss and its access separately,
including later losses on the same actor. Report any recovery outside that
denominator separately. At the final decision there is no next exposure.

* steps gives BFS moves to contact plus two for each reachable unheld berry,
  holding others stationary. All bushes block. No death or drops are possible
  during six decisions. Movement energy suffices. within also requires a free
  bag slot now and enough decisions left. Full bags may admit other sequences
  via earlier consumption. held counts these separately.
* visible uses actual local projection. Classify exhaustion, full bag,
  blockage and time censoring separately. Exclude them from missed recovery.
  hidden means all in-window routes currently unseen. wins simulates each
  adjacent take against actual simultaneous sibling actions on a copy, even
  if too late to eat. Future rival choices are unknown. Static paths are
  conditional opportunities, never guaranteed allocations.
* For each spare and seat list first visible decision while stocked, successful
  moves before discovery and until contact (steps=2), first attempted take,
  winner and linked meal or censoring. Distinguish previously seen from never
  seen, and movement with no visible available food from waiting. No intent
  is inferred. Report legal / reserved, recorded attempts, HTTP, usage,
  envelope, successful / settled including waits, meals, eaters and survivors
  per arm. Never pool dependent observations as independent trials.

## Admission

Use Node 24.24.0 and Python 3.12.16 here.

    node reach.cjs
    env -i PATH="$PATH" python3 -B run.py verify
    env -i PATH="$PATH" python3 -B smoke.py

Root Dot alone after independent DSH review must verify exact source, tree,
manifest, proxy, tariffs, prior ledger totals and no previous launch across
workspaces. Use one permanent parent and private-genesis-resource-opportunity-20261231.
Only then check run.py preflight locally and, if admitted, invoke python3 -B
run.py live-once once. Never move or clear the lock. No probes, retries,
replacement, resume or second-arm restart. Any gate failure or interruption
ends the pair. Use run.py status for local review. Keep all ledger contents
private. Review the redacted projection before publication.

Same goal-neutral task in both arms, with the opening sentence reworded
from the previous pilot to distinguish every dynamic history. No condition
tag, goal, deadline, witness or sibling action. Check 49 archived static
hashes, distinct opening from both closed dynamic templates, six pinned
initial bodies, exact actor-local chain and global pair uniqueness before
dispatch. No private old dynamic hashes are imported. Each request starts
with its distinct frozen user message. Reset actor histories between arms.
Qwen3.7-Flash, seed 42, temperature 0, Wake 256/2048, native move/take/eat/wait.
Require approved proxy, nonblank key, exclusive durable reservation, HTTP
200, stable allowed model, complete usage, P <= 32000, body <= 24000 bytes,
one legal call and replay. Missing bills retain full exposure. Verify
unexpected bills separately. Planning estimates cannot enforce tariffs.

Known ¥0.30412216 plus unresolved historical ¥3.6582912, flight ¥1.8291456,
Stage1 slot11 and behavior slot1 each ¥0.0080384. Additional 36 × ¥0.0080384
= ¥0.2893824. Combined ¥6.09701816 under ¥10.

## Provenance

Original paired design. Adapted from multicreature-continuous (public
3b9780f91a2dea224006104b41f7d7d2ce344ed3, matching result blobs on local
43f8e37) for native interface, reservations, simulation, tests and replay.
Inspired by resource-access-audit 83d115a95bb2878aaf46dc55796db568aeae30e6
for C's two candidate locations and access diagnostics. Added distinct
routes for A and B to test concurrent feasibility. Reuses flash.py,
creature-bootstrap-repair/sim.cjs and creature-logos-integration-audit
adapter unchanged under existing repository terms. No third-party code
added. Actual behavior, provider acceptance, cost and sustained survival
remain unknown.
