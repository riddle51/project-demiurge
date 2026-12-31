# One deliberate interruption with independent provider holds

Run `python3 -B test.py` here on Linux with Python 3.12.16 and Node v24.24.0.
The temporary SQLite fixture expects one child SIGKILL. No real transport.

At ff21d2f the single slot blocked A2. Here each reservation commits a
distinct key and one symbolic mock budget unit before fixture acceptance.
The separate holds are never released in this test. No capacity, currency,
billing, remote cancellation, retry or refund is simulated.

* B1 harvests at tick 1. The existing local sensing adapter supersedes A1
  on the strong edge. On restart C1 becomes unknown without supersession.
* Only deliberate supersession with its pending local edge admits replacement.
  The A2 reservation atomically transfers A1 to quarantine and consumes
  the edge. A2 carries the original A observation and one user message
  with the sensed count change and A's replayed tick-1 local projection.
  The implicit wait is suppressed. No A1 reply, fabricated tool result,
  other actor's action or global journal enters the payload.
* B2 eats at tick 2 while A2 is out. A2 selects another adjacent bush.
  Both swapped envelopes and a late A1 fail admission. The fixture service
  can compare exact receipts. It provides no real provider authentication.
* A process dies after writing A2 settlement before commit. Rollback leaves
  A2 ready. Recovery harvests at tick 3. Two further restarts leave the
  head identical. Five unique acceptances, five holds, one stimulus delivery,
  two harvests, one meal and three settlements. A's only result is epoch 2.
  A1 and C1 remain unknown. Neither can be resent.

Original project experiment adapted from passive-wake/passive.py,
multicreature-durable-wake/wake.py and sparse-wake/candidate.py at
ff21d2fbb1fc58d0fb8b8159d1129084b22034ef. Reuses the single-owner
transaction, passive transition, scene and native mock decoder in place
under project terms. The A2 path checks the active key and fixture record
at delivery and settlement because completed history length no longer
determines epoch. Only the specified ordering is exercised. No general
scheduler, multiple-interruption recovery or exactly-once external delivery.
A crash after reservation but before acceptance can strand the hold and
event. Recovery quarantines uncertain sends and never drains them.

## Decision before generalization

If A1 remains unresolved, one strong interruption admitting A2 leaves two
holds. A second admitting A3 before either resolves leaves three. After
n such interruptions the outstanding exposure is n+1 units for one actor.
A single quarantine slot would also overwrite A1 on the second replacement.
Recommendation for Scarlett: retain each unresolved identity separately
and require a fresh authorized budget reservation for every replacement.
The response when no reservation is available remains open. This fixture
implements only the A1 to A2 transition and sets no default limit.
