# When does a settled run finish? 2027-01-01

Keep the default pending a decision about when a new Wake may see a result. The
extra idle turn is reproducible and changes survival. Next-tick VM resumption
is deliberate. Charging a whole additional world step for a terminal opcode
is a consequence of scheduling. I found no separate physical cost for RETURN.

## Evidence and candidate

The project contract in genesis/experiments/logos-creature-boundary/README.md
(lines 17–18) specifies next-tick resumption with a real receipt and zero ticks
per pure operation within fuel. reports/genesis-persistent-runtime.md records
the extra tick explicitly. The existing native-run.test.cjs process-exit
witness requires observed/start/completion 0/0/2 and no history at tick 1.
That is observable compatibility behavior.

In creature-logos.cjs, stepRuntime calls resume once in the opening policy.
An action suspends the VM. Only after stepTick, for an alive ready body, does
deliver push the normalized receipt, advance ticksRun and leave the VM ready
(or at horizon). Ready still blocks dispatch via isVmActive. The next opening
can use that receipt to act immediately, or execute RETURN, emit idle and
advance the world including starvation. The Wake slot's settledAtTick marks
installation consumption. projectOutcomes closes the native pair only on a
terminal VM during finishTick. The dispatcher never issues an automatic Wake.

The experiment passes { finishReceiptTail: true } to dispatcher.tick on each
step, including after recovery. This caller option is off by default and is
not stored. After real delivery only, the adapter scans for a straight line
of POP/STORE/LOAD/PUSH ending in top-level RETURN/HALT within unused fuel.
A busy job has spent no VM fuel on its completion tick. The original VM executes
the proven suffix with serialization checks and existing fault containment.
No second policy, sense, action, preemption or delivery can occur there.
Horizon and preempted waits are excluded. Other suffixes, including arithmetic,
helper frames, branches and any calls, wait intact for normal resumption.
Equivalent programs can therefore still differ in timing. This deliberately
narrow test isolates the receipt boundary without a general new scheduler.

## Paired native SQLite runs

Windows, Node v24.22.3. Base cf6a3e355469fcdca9876c83c3c8f2d7560d638a.
Original project experiment. Compared against 3fc0360662a3a6e1a61746c1274f977228067127
report 5a/5b. Adapted from its in-repository world-feasibility-fixtures.cjs
(cross defaults, Python lookup helpers, hook reply) and world-feasibility.test.cjs
(5b programs) to hold the physical path fixed. Uses the existing project VM
and native dispatcher. No separate license found for project snippets, no
third-party code added. No changes to frozen experiments.

Unlike 5a's early compiler and three active loops, both modes use A only,
B and C physically idle, halfLife 4, initial S 80, E 40, duration 3,
proposal opening p, verified mock reply queued at p+4, completion p+5.
Each next native choice is ready at the first permitted opening. No model
time is simulated. At tick 5 B has a pending request to test strong stimulus
at the central bush regeneration. All runs use strength 3, thresholds 1/3.
A takes stick and fiber, proposes, reaps north and eats. Multi combines the
same statements into one program. Times are world boundaries.

| Program / scheduler | Action openings | Craft complete | Meal settled | Tool completedTick(s) | A at stop |
|---|---|---|---|---|---|
| Single / default | 0,2,4,10 | 9 | none | 2,4,10,12 | dead 12 |
| Single / candidate | 0,1,2,7,8 | 7 | 9 | 1,2,7,8,9 | alive 9 |
| Multi / default | 0,1,2,7,8 | 7 | 9 | 10 | alive 10 |
| Multi / candidate | 0,1,2,7,8 | 7 | 9 | 9 | alive 9 |

Four gaps delay admission of eat. Default single closes the fourth pair at
death with a real tick-11 receipt. A fifth call is never sent. In multi the
meal timestamp stays 9. Only completion moves. observedTick and startedTick
equal each program's first opening here. Each next single request includes
exact prior messages and tool IDs. The candidate offers earlier opportunities
to submit, so future stimulus exposure can change even with unchanged rules.

All four journals replay exactly. One craft completes per run. settledLog
records both compiling and completion, e.g. ticks 3 and 7, with only one
proposal action. At tick 6 A senses the change and stays suspended, B's sent
Wake is superseded. Both candidate runs throw before craft COMMIT, reopen,
recover the identical prior head and settle once. This is transactional
fault injection. The old process-kill witnesses still exercise default mode.

Compile rejection closes at delivery without a world step or completedTick.
Pure return and initial VM fault still each occupy one opening with no
settlement. Explicit wait then sense sees tick 3 and the real wait result,
closing at 4 in both runs. A failed take returned via a local has receipt
tick 5 and completion 6 or 5. An unsupported post-wait return faults while
preserving the wait. Fuel 2 defers RETURN and maxTicksPerWake 1 keeps horizon.

## Reproduction and decision

From repository root with local hand-written mock choices only

```powershell
node --test genesis/tests/return-boundary.test.cjs
node --test genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs genesis/tests/return-boundary.test.cjs
```

Combined 95/95 passed (88 existing plus 7 new). After adding log and
unsupported-return assertions, the focused suite passed again 7/7.

Before promotion, decide whether same-boundary re-admission is intended and
whether semantically equivalent pure tails must share a time. A broader rule
would need paired branch/helper and near-fuel tests, next-opening sensing,
process cuts and stimulus races at the newly available boundary. Zero-action
Wake scheduling is a separate decision requiring a progress bound. These
short traces establish neither long-term viability nor live model behavior.
No hunger tuning, new retries, memory, external provider or network inference.
