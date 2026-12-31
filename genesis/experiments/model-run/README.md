# One native run on the promoted runtime

Offline candidate, base a5b184f3ffd5c6b198d9b3709e1bb040d876b0c5. Node v24.22.3, no dependencies.
From repository root run

    node --test genesis/experiments/model-run/bridge.test.cjs genesis/tests/unified-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs

## Evidence behind this choice

* [One action](../multicreature-one-action/RESULTS.md) saw 6/6 legal native calls.
  [Continuous](../multicreature-continuous/RESULTS.md) saw 18/18 legal, 15 accepted.
  These were individual decisions. They say little about writing a complete program.
* [Stage 1](../logos-language-stage1-prep/STAGE1_PARTIAL_REPORT.md) tested both familiar
  frontends. Its JSON arms used native run(code). All ten returned programs across arms
  parsed and replayed, five reached the goal. The five inactive sources are unavailable.
  At 9eff8c16b1aca2648c0797d38346db5962b24d5e see
  genesis/experiments/logos-behavior-validation/{RESULTS_REPORT.md,run.py}.
  Four complete selected pairs gave 1/4 baseline vs 4/4 explicit entry goals
  (exact p=.25). Two baseline definitions never entered. One active program failed too.
  Keep the short candidate cue “Execution starts at the top level. No function is
  called automatically. If using an entry function, invoke it from the top level.”
  No automatic invocation or ranking of Python-like vs JS-like LOGOS follows.
* [Transfer](../multicreature-transfer/STOP.md) and [short program](../multicreature-short-program/STOP.md)
  each stopped on the first fenced response, length, 2051 reported vs 2048 allowed,
  reasoning 256. Neither produced a behavior score. Native submission offers correlation,
  with no evidence it prevents truncation. [G18](../g18/RESULT.md) slot 10 was ordinary
  text, rejected as mixed_content. A JSON-looking string is still text.

## Host contract and frozen witnesses

The executable example is execute() in bridge.test.cjs. All choices are hand-authored.
A host can present tool alongside a single selected frontend and the actor's existing
projectView at observation time. The host owns the actual conversation, unique current
ticket, usage gates, admission and invalidation. Pass one selected choice to
receive(runtime, current, ticket, choice) once. Object identity is only an in-memory
stand-in for the host's current ticket check. A delay alone does not revoke a ticket.
For an accepted choice supply run.take as the actorPrograms callback for this actor
while admitted. Other actors belong to the caller. Call run.collect() after every
stepRuntime until it returns the assistant/tool pair. Append it once. No reasoning
or synthetic assistant messages. No calls, retries, fallback or new scheduler here.

* Frozen 7x7, visibility 2, actor (2,2), one berry bush, default fuel 512 and horizon 20.
  Wake label 7 observes tick 0. One elapsed step with null policy precedes installation
  at tick 1. One VM installation, two actions. The Python-like program explicitly
  returns the take and eat receipts delivered at ticks 2 and 3. Tool completion at
  tick 4 includes neither the initial idle tick nor the terminal engine wait as actions.
  Tests compare both values to normalized body settlements and replay the full journal.
* Shift bush from x=3 to 4 and the same code returns one failed take, skips eating.
  At x=6 it sees no bush and returns an empty list. Remove the top-level call and
  the VM finishes without acting. A JS-like move also executes. Separate fixtures
  cover horizon 1, fault, sentinel rejection and missed collection.
* No current ticket match, no external result, length, text, empty, multiple calls
  and duplicate arguments leave the runtime checkpoint unchanged. Only a well-formed
  call with bad source gets a paired compile_error before installation. Preflight
  repeats the same parser/compiler because stepRuntime increments wakes before parsing.

The result design is deliberately narrow. Only explicit return carries a value.
This can include observations or receipts selected by the program and can also
include invented data. Never use it as authoritative world evidence. Returning
a fresh view instead would disclose a later observation and could replace a real
action result with the terminal wait. Whether to supply a fresh view on the next
Wake remains a host decision. No intermediate perception stream is reconstructed.
An unfinished VM, including a suspended job or death before delivery, supplies no
terminal pair here. Cancellation, durable correlation, external uncertainty,
resource limits for arbitrary return data and provider validation remain outside
this fixture. No manufacturing inference or real model was run. No default changes.

## Terminal feedback and limits

Compile failures and VM faults retain the original call ID. The tool error contains
a fixed stage, an optional positive LOGOS line (up to six digits) and an optional
allowlisted reason. This object fits in 80 ASCII bytes. Unrecognized details are
omitted. No raw diagnostic text, stack, source excerpt, repair or retry is sent.
The assistant record still contains its original arguments. Failures supply no
program return value.

Known inherited exposure at this base: after self.move("west"), returning
self.sense() can expose absolute coordinates in self.last.from and self.last.to.
The projection belongs to the shared runtime and remains unchanged here. Do not
assume strict locality or treat these offline examples as tested model policies.
The host must maintain a unique live ticket per actor and consume it once.
Collect immediately after every step. Delaying can mislabel the completion tick
even before a subsequent installation trips the binding guard.

## Provenance

Original project integration. Adapted from same-repository flash.py (native
assistant projection, exact argument string and ID) and logos-language-stage1-prep/stage1.py
(run schema and envelope). This isolated example accepts a selected choice only,
rejects blank IDs and blank source, and uses CreatureWorld strict JSON.
Reuses the existing creature-logos.cjs, creature-world.cjs and logos-creature-boundary
parser/VM modules directly under existing project terms. No external code copied.
Model compliance with this combined contract and usefulness over successive Wakes
remain untested.
