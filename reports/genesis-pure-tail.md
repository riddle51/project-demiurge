# Pure computation after physical settlement · 2027-01-01

Keep the experiment opt-in. For a terminal computation that fits remaining fuel,
direct return, conditional arithmetic and nested helper calls now complete on
the same settlement. The new Wake can be dispatched after COMMIT. It can
execute only at the next legal opening. No scheduling loop was added.

## Mechanism and provenance

Original Genesis research on bc50b961246660b4b210d9eb00e75528185f5de0.
Compared against reports/genesis-return-boundary.md and its straight-line
candidate. The old report describes that commit. The same dispatcher.tick
option { finishReceiptTail: true } now selects the general candidate. The
caller specifies it every tick, including after recovery. Default remains off.
Implemented from the project's frozen logos-creature-boundary/vm.cjs
resume/deliver contract, verified against its instruction fetch, call,
preemption and return handling. Uses that VM directly. Adapted the kill
harness from genesis/tests/persistent-runtime.test.cjs to cut the actual
native tick on either side of COMMIT. All code reused is project-local,
with no separate license found. No changes to frozen files or dependencies.

1. The opening remains the sole policy and world action site. Record unused
   per-actor fuel by steps. A previously busy job gets its completion tick's
   unused fuel. Only real deliveries to ready survivors qualify. Horizon and
   preempted waits retain ordinary handling. No program runs on an idle Wake.
2. After normal settlement and sensing, the dispatcher privately projects
   the existing checkpoint and native limits. This confines overflow even
   when a subsequent return could erase large locals. No second DB write,
   world step, callback, delivery or history append is committed.
3. Run an isolated continuation with at most the remainder. Preserve aliases
   and frozen observations. In the private bytecode image a capability method
   has no instruction at its PC. The frozen VM stops there. Only a genuine
   HALT counts as done. Guest list.append and dict.get remain available.
   No sense host is present, invent stays disabled. Functions, loops, tests,
   indexing, expressions and builtins use the same interpreter. A new VM
   capability or method would require reviewing this boundary.
4. Publish only return, genuine completion or fault. Reject intent/preemption
   and discard the whole trial at an effect boundary. That includes any
   speculative list edits, target arguments and instruction counters. The
   next opening evaluates the original continuation with its own actual view.
   A trial can repeat local work next tick. Its CPU cost is bounded in VM
   operations by unused fuel, and discarded steps are absent from committed
   VM counters. This avoids persisting a partial self sentinel or queued intent.
5. Validate terminal data, bounding expansion of shared trees before copying.
   Reuse the existing exact aggregate capacity checks and fault containment.
   Only the final projection commits. VM fuel does not bound every host
   allocation or wall-clock cost. No claim of comprehensive memory isolation.

## Evidence

Windows, Node v24.22.3, SQLite native run(code), hand-authored local replies.
Same cross, halfLife 4, S 80, E 40, duration 3 and compiler completion p+5
as the earlier paired report. No provider, model, network inference or tuning.

| Condition | Default | General candidate |
|---|---|---|
| Separate calls, hook path | A dies at 12 before eat | meal and final pair at 9 |
| One program, hook path | meal 9, pair 10 | meal and pair 9 |
| Direct, conditional, nested wait return | receipt 1, pair 2 | receipt and pair 1 |
| Wait then read sense in existing control | view 3, pair 4 | view 3, pair 4 |
| Pure Wake / initial fault | one opening each | one opening each |

All four hook journals match replay. Proposal and craft completion remain
separate log entries for one action. A senses the tick-6 change while still
suspended. The prior pre-COMMIT craft exception tests still run. Separate
real SIGKILL tests stop a child in onBeforeCommit and a second child immediately
after the same recovered nested wait commits. First recovery matches the
entire prior head. Final recovery shows tick 1, one installation, one action,
one settlement, one acceptance, one matching tool pair and exact next history.
The real kills cover the nested native path, not every craft or stimulus phase.

The arithmetic program needs eight instructions. Fuel 8 completes at 1.
Fuel 7 leaves the original two-step receipt continuation, finishing at 2
with eight committed steps and one action. Fuel 2 and horizon 1 retain
the earlier witnesses. JS arithmetic, implicit HALT, Python aliases, a saved
older receipt, late target selection and a second move are exercised.
Division by zero, an unsupported self, large locals before return, large
terminal strings and a 26-level doubled list fault locally. Prior return 42
and B's independent receipt survive reopening with exact replay.

At the newly available boundary A sends another Wake after tick 1. B then
harvests. Strength 3 at tick 2 supersedes A's sent Wake. Recovery permits
one replacement. A second replacement and both stale replies fail. Only
the original and replacement execute for A. No extra same-tick execution,
automatic retry or new zero-action policy.

## Compatibility question before promotion

There is a pre-existing distinction between live guest data and checkpoint
JSON. Two native controls in the final test expose it. With the option off,
running one extra tick manually gave the following results on this machine.

| After a wait | Default after checkpoint | Candidate within fuel |
|---|---|---|
| a and b shared a list, append via b, return len(a) | 0 at 2 | 1 at 1 |
| Append to saved sense().nearby then return 0 | 0 at 2 | fault at 1 |

Checkpoint restore rebuilds each value independently and does not reconstruct
freeze flags. The candidate retains live VM semantics during local computation.
Fuel deferral or a later effect still crosses the original checkpoint. Thus
general value equivalence across those cuts remains unverified and these two
examples disprove it for mutable programs. Neither changes actual world data.
Preserving identity and immutability across all cuts would require a separate
checkpoint compatibility decision. Reproducing the old JSON loss inside every
tail would instead change live list behavior and thaw observations. No storage
format change was made. Before default promotion compare both witnesses on
either side of a fuel cut and process restart under the chosen data semantics.

## Reproduce from repository root

```powershell
node --test genesis/tests/return-boundary.test.cjs
node --test genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs genesis/tests/return-boundary.test.cjs
```

Combined regression 102/102 passed, including the prior 95 and seven new tests.
