# Staggered Wake recovery in the continuous scene

Run `python3 -B test.py` here on Linux with Node v24.24.0, Python 3.12.16
and SQLite 3.55.0. Two child SIGKILLs are expected. The temporary DB contains
local views and fixture histories. Only aggregate counts and action receipts
are printed. No service, model key, live runner or private ledger is needed.

## Frozen experiment and observed results

The unmodified continuous world audit rejects one action (requires three).
Its empty prefix remains at tick 0 with zero settlements. Three fixture takes
admit one tick. This tests batch admission directly. The continuous Python
execute loop collects all three replies before calling audit. We did not
run that live loop or measure latency.

In the same scene, issue A1, B1 and C1 at tick 0. Each mock picks its
first adjacent bush from its own projected view. Release B1 alone. B takes
the shared berry, then receives a second Wake using its actual prior tool
call and tick 1 receipt. Release A1 and B2, lose C1's reply, kill the owner.
Run the following commands as separate processes with the same fresh DB
path using `python3 -B wake.py DB COMMAND`.

| Command | Tick | Mock accepts | A / B / C | Settlements | Harvests | Meals |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| start (kill), status | 1 | 4 | ready / ready / sent | 1 | 1 | 0 |
| cut (kill before settlement commit), status | 1 | 4 | ready / ready / unknown | 1 | 1 | 0 |
| recover | 2 | 4 | done / done / unknown | 3 | 1 | 1 |
| recover twice more | 2 | 4 | done / done / unknown | 3 | 1 | 1 |

A1's originally valid take fails as depleted at tick 2. B2 eats it-1.
The test also advances the clock explicitly to 3 with zero ready actions
and unchanged totals. It checks each binding field independently, rejects
duplicate delivery and blocks resubmission for C.

## Design and limits

Original project experiment. Adapted from the seven-field binding and
per-actor Wake epoch in async-runtime-queue/queue.cjs at
96a822b6a119dbf822f601d71a6a9cdc7446e75e and the commit-before-accept
and atomic local settlement pattern in durable-dispatch/cli.cjs at
37b8ecee3a96577c9297d41d97743defe3983eb1. This small Python owner uses
a single SQLite head and a separately committed mock log. It reserves
conservatively as sent before mock acceptance. Recovery quarantines every
uncertain send without retry. Ready bindings are checked again before the
simulator resolves actor-local references and applies current rules.
Journal, histories, results and job transitions commit together. Replay
may recompute a transition after rollback. Only the local committed effect
is unique. No remote exactly-once guarantee, receipt authentication,
concurrent owners, disk corruption or power failure tests.

Compared against and directly reuses multicreature-continuous/world.cjs
and offline.py, creature-bootstrap-repair/sim.cjs and
creature-logos-integration-audit/adapter.cjs at
3b9780f91a2dea224006104b41f7d7d2ce344ed3 for scene, native mock requests
and decoding, physics, implicit waits, replay and LOGOS projection,
translation and receipt normalization. Internal in-place reuse under
repository terms, no third-party code copied. No worker runtime port,
VM execution or production scheduler. Reply release is scripted, only
take and eat are exercised, and the generation is fixed. The existing
offline.body requires consecutive tick receipts starting at 0. B meets
that constraint. A cannot continue directly after its delayed first
receipt at tick 2 without resolving how skipped ticks enter the protocol.
This slice stops before that boundary.
