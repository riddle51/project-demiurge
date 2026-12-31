# Concurrent compiler and craft time in Genesis

Run from the repository root on Windows with Node v24.22.3.

```
node --test genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs
```

The focused run passed 32 manufacturing and 21 integration cases.
Parent e3196436adf8bab5c6cbb0d8e75d41eee9e22312 held proposals outside
the world until a reply. This revision implements Scarlett's overlap decision
in the promoted world and LOGOS runtime. The synchronous compiler remains
available. No transport, keys or external traces are required.

## Clock and ownership

For a valid proposal the world checks the make grant, charges one slice,
validates the declaration and pins exact material IDs, types and quantities.
The maker's VM stays suspended. Another Creature can act. Materials are
neither spent nor locked while waiting.

| Issue | Verdict available | Authoritative duration | World settlement and VM delivery |
| --- | --- | --- | --- |
| 0 | 0 | 3 | 3 |
| 0 | 1 | 3 | 3 |
| 0 | 4 | 3 | 4 |
| 0 | 2 | 5 | 5 |

The tick opening at T collects actions, applies interventions and issues
proposals. A synchronous answer is available at T. The world advances
physiology to T+1 and admits queued answers just before the existing
cooldown and craft settlement loops. Thus a reply in the step from 3 to 4
can settle at 4. If supplied after that step returns, its first eligible
boundary is 5. The one-tick mock appends its answer to the current step's
inbox during submission. This is deterministic scheduling, with no real
asynchronous I/O inside a JavaScript call.

The due boundary is the later of issue plus authoritative duration and
reply admission. Until then the job blocks readiness, with unknown
`busyUntil` represented by null during compilation. A late acceptance
can record craft start and completion at the same boundary. The job's
`startedAt` remains the issue tick. The VM receives the receipt there
and runs its next instruction on the next step. B harvested at boundary 2
in each timing row. Immediate admission matched the default world after
each step through completion.

## Opt-in interface

* `logos.stepRuntime(runtime, actorPrograms, options)` forwards
  `submitCompiler` and `compilerReplies` to `world.stepTick`. A null
  actor program means no new Wake reply this tick. Running VMs resume
  normally. Busy VMs remain suspended.
* `submitCompiler(request, { id, startedAt })` takes precedence over
  `compile`. Return the usual raw JSON string immediately or return
  undefined and retain the ticket. Dispatch synchronously without returning
  a Promise. A throw is a compiler error. Only the local dispatcher needs
  the ticket. The frozen request contains inputs, process and goal.
* Pass an array of `{ id, startedAt, raw }` or `{ id, startedAt, error: true }`
  in `compilerReplies` for a closing boundary. The first matching envelope
  consumes the pending job. A malformed raw result is a refusal. Duplicate,
  obsolete and dead makers' replies have no effect. Tickets are scoped to
  one trusted world timeline. No provider authentication is implied.
* The world journal records pending IDs on issue and normalized authoritative
  decisions with tickets on admission. Replay uses those decisions with no
  dispatch. The existing checkpoint round-trip preserves an outstanding
  proposal and VM. The caller still owns any external queue and tickets.

## Failure and limits

Rejection, illegal steps or function, malformed output and compiler errors
use the ordinary two-tick proposal duration from issue. A refusal available
at 4 settles at 4, without two extra ticks. Missing inputs fail locally by 2.
Failed synthesis registers no recipe, creates no tool and consumes no
materials. Transfer with a replacement and revocation fail final checks.
Starvation takes precedence over a same-boundary answer and drops inventory
normally. Simultaneous makers receive local recipe receipts with one global
registration. The bystander test checks disclosure only, not guessed IDs.

Test strengths 1 and 3 on a locally observed bush edge exercise queued
delivery and supersession of unanswered cognition respectively. No policy
for interruption of executing programs or physical jobs is inferred.
No timeout, provider recovery, process-kill durability, sleep, UI or live
model behavior was tested. Pending checkpoint data requires this revision.
A missing answer leaves the maker waiting while ordinary physiology continues.

## Provenance

Original project integration. Adapted the three-body configuration from
`genesis/experiments/multicreature-continuous/world.cjs` and the hook fixture
from `genesis/tests/creature-manufacture.test.cjs` at cbcd8d27 to preserve
the shared bush and isolate a held-input proposal. Adapted the project's
existing validation, job and settlement code in place. Compared against
`multicreature-durable-wake`, `passive-wake` and `interrupt-replacement`
at fd3fcc3021fd5ffe8218ebec11cf1e8f2f5cff61 for independent release, edge
detection and epoch replacement. These are internal repository sources
with no separate license identified. No external implementation imported.
