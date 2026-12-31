# Two decisions per Creature • offline proposal

The [short-program stop](../multicreature-short-program/STOP.md) ends the
program simplification series. This original design isolates a smaller
question. Can three separately prompted actors submit single native actions,
receive their own actual settlement and use the resulting inventory on the
next decision? There is no live runner or authorization here.

## Proposed experiment

One shared world. Three bodies and three single-berry bushes alternate on a
2 × 3 rectangle in a dry 7 × 7 grid. The two outside actors each reach two
bushes and the third reaches three. Fixed ABC seats and offset zero. Sight 2,
contact 1, S 80, E 40. No regrowth. No mandated choice of bush. Each actor
gets its own local observation and the same objective. Four native tools
expose the existing repair-world move, take (harvest or pickup), eat and
wait semantics. No source, function definition or automatic plan.

Collect A/B/C serially against the same snapshot without revealing siblings'
choices. Only a complete validated triple advances the world once. The
second Wake includes only that actor's previous user message, actual assistant
call and corresponding tool result, pairing the original call ID with the
updated local view and normalized receipt. A depleted receipt is valid
feedback. A missing receipt halts the cohort. Collect another full triple,
settle, then advance the unmodified world without active decisions through
tick 12. These eleven observation ticks never fill a missing active action.
No implicit eating, scripted actors, repair, resend, Dream or time extension.

Record request, HTTP, billing, envelope, schema and world acceptance separately.
Score each actor by actual harvest followed by eating the same item by
advance two and surviving advance 13. Joint success requires all three.
Report first-round simultaneous depletion separately. Conditional conversion
is actual matching meals / successful harvesters, undefined if none.
An initial collision makes joint success impossible here. It does not test
recovery. Missing trios leave final behavior unscored. Preserve any settled
first round as a partial observation.

## Evidence and limitations

Run from here using Node 24.24.0 and Python 3.12.16

    node reach.cjs
    python3 -B offline.py

Across six ID permutations and three offsets each of the twelve possible
joint first-round bush selections is followed by an offline witness that
consumes acquired fruit. Each setting has three perfect assignments, eight
with two eaters and one with one eater. All 216 replayed. No-action,
harvest-only and unavailable-item controls starved. This measures physical
reachability, with no estimate of the model's probability of choosing an
assignment. The synthetic protocol fixture includes one loser and two meals.
It rejects length, excess usage, prose, multiple calls, duplicate keys and
wrong types. Request sizes were 2,766–2,906 then 4,436–4,637 bytes for
this fixture. Second-round bytes depend on real replies and settlement.

## Decision and budget

Recommend one audited six-call pilot. Use the first three calls as the first
round of that same pilot, never a separate probe. Qwen3.7-Flash temperature 0,
seed 42, thinking enabled with 256, completion limit 2,048 including reasoning,
P ≤ 32,000, body ≤ 24,000 bytes. Under inherited rates each call plans for
¥0.0080384, three for ¥0.0241152 and six for ¥0.0482304. Including known
¥0.29553032 and prior unresolved allowances from STOP.md gives ¥5.84727432.
Illustration only, 2,000 uncached prompt and 350 completion tokens each
would total ¥0.00408 for six. No model invoice or tokenizer measurement.

Before live use, independently audit and freeze the actual runner, template,
world, first three exact body hashes and deterministic follow-up constructor.
Follow-up hashes cannot be frozen before receipts. Validate each derived
body against prior schedules and earlier slots, persist its exact hash before
sending in a new exclusive private ledger after local configuration checks.
Require transport response and HTTP 200, consistent model and complete usage
before another send. Persist billing before gates. Stop permanently on any
failure including 502, timeout, refusal, invalid envelope, missing settlement
or usage excess. Keep raw data and diagnostics private.

## Interpreting outcomes

* Length or comment spill even without code weakens the hypothesis that
  generating programs is required for the observed overrun. Stop on failure.
* Six valid calls with unsuccessful harvests or wrong inventory references
  locate errors after output formation. Separate contention, reference errors
  and inaction using real events. Valid tool syntax alone proves little.
* Valid calls and meals establish a viable feedback route. They cannot
  identify training causes, prove a VM defect, or isolate output format
  from replanning. Neither earlier truncated output reached the VM.
* If viable, first compare each recorded valid action offline against an
  equivalent single LOGOS primitive on the same state, checking settlement
  and world replay. Treat translation as an execution test only. A later
  separately budgeted paired generation study could hold observations,
  action set and decision cadence fixed and vary native calls versus one
  bounded LOGOS statement. Never score compiled translations as autonomous
  model decisions. Defer continuous programs until then.

## Provenance

Original experiment on frozen project tree 110a1f1fe5eacc825fb047a1f9af8bb1ab16e90d.
Adapted from flash.py for strict native parsing and tool history, using its
write profile to retain 256 thinking tokens. Reused creature-bootstrap-repair
simulation and creature-logos-integration-audit projection and receipts
unchanged for local references and simultaneous settlement. This is a
four-tool experimental interface, with no claim to reproduce historical S2
or its full action vocabulary. Same-repository code under existing project
terms only. No external code, live network calls or formal world changes.
