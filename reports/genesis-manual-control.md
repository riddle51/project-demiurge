# Manual control at durable Wake boundaries

Original Demiurge research candidate on cf6a3e355469fcdca9876c83c3c8f2d7560d638a.
Adapted from the same project's creature-dispatcher.cjs Wake reservation,
native-run.test.cjs child exits and persistent-runtime.test.cjs three-body
and held-material fixtures. Reuse under the same project terms. No external
code or new dependencies. The new choice is to persist only a request token
per actor and derive the boundary from existing scheduler state. This avoids
a second queue or clock. The source and mock budget live on the existing hold.

## Offline host contract

Use a fresh SQLite store with one trusted owner. Old stores keep their format
and reject control operations. Older dispatchers reject this experimental
format. No migration. Use native mock dispatch for Soul on these stores.
Legacy Wake reservations are disabled and compiler delivery verifies the
mock acceptance. Keep dispatch, compiler delivery, tick and database inspection
in the trusted host. The control token prevents stale commands, not unauthorized
access to an exposed server.

```js
const d = require("./genesis/creature-dispatcher.cjs");
d.initStore(file, scene, { manualControl: true }); // once
const db = d.openStore(file);
d.recover(db); // on reopen only after the prior owner exits
const pending = d.requestControl(db, "A");
// Continue normal ticks, peer dispatch and delivery of already issued replies.
const status = d.inspectControl(db, "A");
if (status.requested === "human" && status.waiting === null) {
  // UI uses status.view. Host submits the displayed actorId, token and tick.
  const key = d.submitHumanRun(db, status, { source: 'return self.move("east")', lang: "py" });
  d.tick(db); // regular scheduler step, key means admitted only
}
d.releaseControl(db, "A", pending.token);
```

A request is idempotent while held. Only schedule new ordinary native Wakes
for requested soul with waiting null. A release withdraws the request even
during a job. Neither direction interrupts a program. A stale tick or token
requires a new inspection. Do not silently retry the action. To pause the
whole simulation the host can stop stepping between transactions. Do not
pause B and C merely because A is waiting for input.

* wake_sent and wake_ready drain through ordinary delivery and installation.
  vm_active includes continuations after settlement. craft, cooldown and
  compiler_staged/sent/ready require the ordinary world and compiler loop.
* wake_unknown and compiler_unknown may wait indefinitely. No implicit
  reconciliation, timeout or resend. wake_superseded requires withdrawing
  control and an explicit existing Soul replacement decision. dead cannot act.
* Human input is an existing bounded LOGOS program (py or js), potentially
  multi-action. Same VM, local references, grants, fuel, horizon, Kernel and
  energy ledger. An invalid program rolls back admission. No human mock call,
  model messages, consumption of queued Soul edges or new memory field.
  Normal physical results remain observable. Program state and return values
  persist in the standard runtime and are not added to native message pairs.
* Use the returned key to find head.holds[key.idempotencyKey].source, or
  match actor and wakeEpoch in head.settledLog (human or mock_model).
  One program may have zero or many rows. The existing log is not exhaustive,
  especially at death. Use the Kernel journal for facts. replayControl(db)
  returns a read-only computation tagged history_replay, with original
  settlement sources and reconstructed world state. This is privileged
  analysis data, never a Creature view or live input.

## Reproduction and limits

Windows, Node v24.22.3, built-in SQLite. From repository root, offline mocks only.

```powershell
node --test genesis/tests/manual-control.test.cjs genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs
```

The new suite uses a 7x7 map, visibility 2, three bodies, manufacturing,
one contested berry and optional held stick and fiber. It compares full
replayed worlds and four refusal paths against native execution. A child
exits before and after commit. Reopening an uncertain compiler or Wake
never reissues it. The tests cover local process loss, not power failure,
concurrent owners, external database restoration, remote authentication,
live providers or long-run capacity. Existing storage limits apply.
Unresolved policies include uncertain-ticket reconciliation, whether to
allow interruption at finer boundaries, controller identity and future
Soul memory of human activity. No such policy is implemented here.

Observed 99/99 passing, including 11 new control cases and 88 existing tests.
