# VM value identity across Tick and process boundaries

Research candidate on a861876a6a527aa424dee6be2e29e6f62e2147c6.
The two counterexamples from reports/genesis-pure-tail.md are reproducible
on v1. The underlying problem occurs on every SQLite head reload. Separate
JSON trees lose sharing and Object.freeze state even without a process exit.

## Scope and use

Pass { preserveIdentity: true } at dispatcher.initStore or
logos.createCreatureRuntime for a new v2 runtime. Its format persists across
ticks, admission transactions and recoveries. The ordinary default still
creates v1. The per-tick finishReceiptTail option is independent. No changes
to the world, scheduling, service protocol, language, prompts or frozen files.

The reader keeps v1 readable and writes it back as v1. Its two empty lists
could be distinct or shared, and an ordinary dictionary may have the shape of
an observation. Lost identities and freeze flags cannot be inferred. No
automatic migration is attempted. Older readers reject v2 by format.
Start a new v2 run to obtain the guarantee from its first observation.

## Representation and checks

Original project design. Implemented from the project's live semantics in
genesis/experiments/logos-creature-boundary/vm.cjs (LOAD, STORE, CALL,
FOR_PUSH, append and deliver), its world.cjs deepFreeze and the adapter's
projectView. Compared against a861876's sanitizeVmValue, restoreVmValue,
saveRuntimeCheckpoint, loadRuntimeCheckpoint and dispatcher finishTick.
Tests adapt the project-local return-boundary harness and SIGKILL helper.
No external code or dependencies added. No separate project license found.

Keep every expanded v1 value. Add digest-covered per-actor integer sequences
for guest objects in locals, iterator items, stack slots, pending intent,
return value and retained runtime return. Traverse keys in sorted order.
First visits record 0 for mutable and -1 for frozen. Positive entries point
to a one-based first visit, skipping its already described subtree. Guest
keys never become metadata. No links to world objects, VM control containers,
compiled code, other actors or native history are made.

Restore the ordinary validated value trees first. References must target
completed earlier nodes with identical expanded JSON. Frozen parents require
frozen children. References to ancestors, dangling indices, unequal data,
missing or excess tokens, wrong actors and forbidden values are rejected.
Distinct equal objects stay distinct. The digest is a consistency check.
The original trusted local store assumption remains. Metadata cannot prove
historical identity if someone replaces both data and digest.

The byte limits remain 4 MiB for runtime and 8 MiB for the dispatcher head.
Metadata counts toward both and toward actor growth during fault confinement.
Sharing cannot compress a large expanded return past the old limit. V2 can
therefore reach capacity earlier than v1. In the two single-actor probes
below, after the first wait and before RETURN with default scheduling, runtime
bytes changed from 6401 to 6431 and 7640 to 7738 respectively. This is not a
general overhead estimate. Existing tree depth and unsupported-value limits
still apply. Cyclic guest values remain unsupported.

## Native evidence

Windows, Node v24.22.3. Local SQLite and handwritten native run(code) replies.
Same cross fixture and costs as the previous report. No external inference.

| Exact Python program in identityCases | v1 next tick | v2 live | v2 next tick | v2 SIGKILL after tick 1 |
|---|---|---|---|---|
| a = [], b = a, wait, append 1 via b, return len(a) | 0 | 1 | 1 | 1 |
| sense into v, wait, append 1 to v.nearby, return 0 | 0 | fault | fault | fault |

Live uses exactly 15 and 10 fuel respectively with receipt tails enabled.
Normal next-tick uses those same budgets and tails disabled. The two actual
child process kills use 14 and 9 with tails enabled, one instruction short.
Completion remains tick 1 live and tick 2 after deferral. Each recovery sees
the committed wait and frozen receipt, rejects stale delivery, and retains
B's successful move. Two actions, two settlements, two tool pairs and exact
world replay in each paired run. Separate fuel 4 and 3 tests exercise the
VM's ordinary implicit-wait preemption before the explicit wait.

A nested helper preserves a list across outer locals, call arguments, both
iterator items and the operand stack. Two appends yield [[7,7],[7,7],[]].
The first two references are identical after recovery, the third independent.
The returned graph is shared with the VM result. A v2 round trip is byte
stable for this witness. A four-way shared 512 KiB string/list return still
faults under aggregate storage limits while B moves. Malformed metadata is
tested with recomputed digests to reach the reader checks.

## Reproduction from the repository root

```powershell
node --test genesis/tests/return-boundary.test.cjs
node --test genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs genesis/tests/return-boundary.test.cjs
```

Focused 20/20 passed. Combined regression 108/108 passed, including the prior 102.

## Revision v2.1 · guest object kind

This section supersedes the v2 encoding description above. Earlier numbers
and byte counts describe edf600e1ca3e91f37fcb99d9b8fe66443b6caa4b.
The same preserveIdentity option now creates v2.1. The default is still v1.
The unpublished v2 tag is rejected because it cannot distinguish two JSON
objects with different live prototypes. No migration or shape inference.
Use a fresh candidate store. Legacy v1 retains its known limitations.

Original project fix. Compared against the frozen VM's makeDict, str builtin
and deliver implementation in genesis/experiments/logos-creature-boundary/vm.cjs
and the projectView output in creature-logos.cjs. The VM uses String(value)
for non-null values. The receipt and observation are ordinary frozen objects.
A guest dictionary has a null prototype. The old v2 reader reconstructed both
as null dictionaries, so both str examples faulted only after a reload.

For a first visit the tokens for mutable/frozen arrays are 0/-1, null
dictionaries -2/-3 and ordinary objects -4/-5. Positive references keep
the earlier node's kind. The writer checks the live prototype against these
three cases. The reader checks the token range and array shape after the
existing key and value checks. Only a record token causes a fresh plain
object copy. No prototype lookup from input, constructor invocation, world
reference resolution or guest language extension. As with identity, the
trusted writer supplies the kind. Expanded JSON alone cannot distinguish
a structurally valid but deliberately relabeled dictionary from a record.

### Native paired results

Windows, Node v24.22.3, same local cross fixture and costs. Each row below
ran through native dispatch with B moving east. The three columns give
A's result. All runs replayed exactly with one physical action per actor.

| Python statements in order | Live at 1 | Normal reload at 2 | Fuel cut and SIGKILL at 1, recovered result at 2 |
|---|---|---|---|
| r = self.wait() then return str(r) | [object Object] | [object Object] | [object Object] |
| v = self.sense() then self.wait() then return str(v) | [object Object] | [object Object] | [object Object] |
| v = {"ref":"self"} then self.wait() then return str(v) | fault line 3 | fault line 3 | fault line 3 |
| v = [1,2] then self.wait() then return str(v) | 1,2 | 1,2 | 1,2 |

Exact budgets were 7, 10, 10 and 11 instructions respectively. The kill
column used one less with tails enabled. All four children were killed
after COMMIT. The deferred programs checked kind, freeze state and byte
stable reserialization before resuming. Other controls reject unknown and
noninteger tags, array shape mismatches, forbidden keys, unsupported host
objects and the unversioned-kind predecessor. Reproduce using the two
commands above.
Focused 22/22 passed. Combined regression 110/110 passed, including the prior 108.
