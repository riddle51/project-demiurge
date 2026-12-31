# Durable native run on the Creature dispatcher

Windows, Node v24.22.3 with built-in SQLite. Offline, one active owner.
Baseline `32c47b9ecb6d9dcdbdd18ac1f5d1c27cefa6fc3e`.
Adapted from this project's `genesis/experiments/model-run/bridge.cjs` at
`d227e0ba153f4ce9f9b9e824fca61afb2867392f`. Reused the run schema, choice
projection, strict arguments, bounded diagnostics and terminal result shape to
keep the existing wire example. Reused the held-material fixture pattern from
`persistent-runtime.test.cjs`. Same project terms, no external code copied.
Original project integration replaces the prototype's closures with SQLite
state so a process exit cannot separate a committed terminal step from its pair.

## Entry and evidence

Use `genesis/creature-dispatcher.cjs` with the existing initStore/openStore.
After the previous owner exits, recover before any delivery or scheduling.

```js
const receipt = d.dispatchNativeWake(db, "A", mockChoice, { lang: "py" });
const admission = d.deliverNativeWakeReply(db, receipt);
d.tick(db); // ordinary world step, possibly only the beginning of this program
const { head, runtime } = d.inspectStore(db);
```

The synchronous mock receives a frozen request and separate seven-field ticket.
It returns one selected choice. Only run(code) is exposed. The host selects
py or js. The request projects completed turns for this actor and the new local
view and sensed edges. This exact replay fixture tests persistence. No context
selection, compression, forgetting, or model memory policy is evaluated.
The dispatcher records the normalized response, excluding reasoning and raw
transport errors. Admission checks the live ticket, reservation, request digest
and mock record. Legacy program delivery cannot claim a native ticket.
A call ID must be unique within that actor's paired turns. The ticket still
distinguishes attempts, including superseded ones.

* Invalid format, truncation and duplicate IDs fail without a pair or installation.
  A valid call with invalid source closes with compile_error in admission.
  Null or thrown responses are uncertain. Recovery quarantines any remaining
  sent ticket even if a mock row exists. No automatic resend or reconciliation.
* Ready persists the exact call and program. Wake settled still means installed.
  Until terminal, the pending call follows the actor's VM installation across
  ticks and jobs. Only the terminal tick appends the original user observation,
  projected assistant with unchanged argument string and ID, and matching tool.
  Recovery never appends. A death without VM termination produces no completion.
* The prototype's return value can contain arbitrary claims. Use the Kernel
  journal and replay for world facts. No event stream, implicit success,
  or new interruption or timeout behavior. Existing VM value faults apply.

Run from the repository root with hand-authored choices only.

```powershell
node --test genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs
node genesis/experiments/multicreature-continuous/check-replay.cjs
```

Observed 85/85 passing (81 existing and four native), 31/31 frozen tests
passing, and the public replay check passing with 18 settled and 15 successful.
The replay figures describe the existing fixture only.

The new tests use a 7x7 manufacturing world with visibility 2 and two bodies.
They exercise child process exits after admission, after a harvest, inside and
after the terminal commit, and before admission. Other witnesses cover forged
and stale delivery, a self-authored success claim with no action, a parallel
actor moving during quarantine, and compiler rejection under strong sensing.

## Limits

No live provider, billing, async transport, adversarial database integrity,
power loss or long-run scaling validation. One trusted owner must serialize
dispatch and recovery. Restoring an older whole database can restore both a
ticket and its mock record and lose later turns. There is no independent fence.
The optional history field reads older v1 heads. Do not run older writers on
a native store. Arguments are capped at 64 KiB. History grows in the 8 MiB
head and replayed requests accumulate in the mock table. Oversize head writes
roll back. The existing nested checkpoint and parser limits still apply.

## Runtime storage isolation after 9450430

Original project change to the same dispatcher. Reuses the existing LOGOS
fault cleanup and native fault projection. No new tools, dependencies, model
calls or feedback fields. Reproduce with the first command above on Windows
and Node v24.22.3. To isolate the additions, run

```powershell
node --test --test-name-pattern=oversized genesis/tests/native-run.test.cjs
```

Before the fix the 24-doubling return rolled back the tick at the 8 MiB head
limit. The 22-doubling wait committed a nested runtime that failed the 4 MiB
reader on reopen. These failures reproduced on 9450430 with the new tests.

After world settlement, a VM whose strings alone exhaust the nested budget
can fault immediately without copying its result into the history. The
dispatcher checks the full runtime and prospective head sizes including
escaping and pending pairs. On aggregate overflow it considers only VMs
active or installed this tick, in descending order of positive serialized
VM and return growth, with stable iteration order for ties. This is a
deterministic attribution rule for shared limits, not proof of sole causation.
Only the storage projection repeats. A confined VM loses its unsavable state,
keeps the previous return cache if any and closes through the existing fault
path. Kernel actions and jobs already settled remain intact. Every head insert
and update passes the same decoder used on reopen before the SQL write.

Observed 88/88 passing, including all 85 prior tests.
The two exact regressions and a 21-doubling return (2 MiB duplicated in
the runtime) each check a real child exit after tick one, one fault without a
value, preserved wait count, a peer harvesting then eating and moving, and
exact world replay. An additional local check preserved a prior 1 MiB return
and its pair through a later 16 MiB fault.

This handles persisted VM capacity. It does not bound evaluator heap usage,
repair previously unreadable files or provide indefinite progress. The world
journal and other shared runtime data still count toward 4 MiB. Accumulated
history and the escaped checkpoint still count toward 8 MiB. When a valid
projection cannot fit, the transaction fails closed and the previous head
remains readable. No history is truncated or compacted.
