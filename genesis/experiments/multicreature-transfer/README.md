# Three-Creature transfer pilot • 2026-12-31

Offline preparation only. No API probes or paid requests. Original project
design on 9eff8c16b1aca2648c0797d38346db5962b24d5e. Compared against its
behavior validation report (9/9 protocol, 6/9 objectives, four complete pairs
across three tasks, 4/4 cue vs 1/4 baseline). Zero user-function entries were
observed across those responses. Top-level actions suffice. Every new prompt
contains the same contract.

> Execution starts at the top level. No function is called automatically. If using an entry function, invoke it from the top level.

## Frozen question and outcomes

Can three separately generated programs survive together, and does the same
trio cope when the route to fallback food changes? Two cohorts, one per map.
Each member gets only its own projected initial view, the common objective
and API contract. One Wake each, py_fence for a single fixed interface.
No claim about language ranking, cue causality, savings or generalization.
No Dream. No program restarts, scripted opponents, repair or default program.
A failed envelope or compile stops collection and leaves the affected cohort
unscored. Report missing slots and failures alongside completed trials.

Open map is 9 by 9. Three spawns lie two steps north, west and east of the center.
One single-berry bush at the center and three at radius four on those axes.
Detour replaces the three radius-three direct paths with water. No regeneration.
Visibility 4, contact 1, starting S 80 and E 40, 13 ticks, 512 VM operations
per tick. A body that never eats dies on tick advance 12. The fixed spatial
offset 0 favors the north seat on a simultaneous first central contest.
Actor labels and seat remain paired in model trials. Spatial or prompt-label
effects cannot be excluded.

For each trio report its original map first, then its unchanged programs on
the other map with fresh world and VM state. These four episodes share six
programs. Cross-map results are paired observations with different sensed
terrain from the generation snapshot. Count each actor's goal only if moved,
harvested, ate and alive at end. Report all-three success separately.
Central competition is a distinct outcome. Count same-tick losers only when
another actor harvested that very bush. Report backupAfterLoss among central
losers with the denominator, leaving it undefined if no one lost. Direct
backup use can meet the survival goal without demonstrating recovery.
The inherited harvestConflicts counter also includes lone depletion failures.

Private records join slot, request digest, model and source digest to the
initial body, per-tick local view while alive, VM status and steps, intent,
world settlement, events, post-tick body and inventory even after death,
journal, final resources and ledger. Replay compares entire simulation state
including maps and item types. Explicit wait counts as submitted. Implicit
wait on completion, fault or preemption earns no successful call. Fault and
dead counts are ticks in those states. Harvest and eating use world events.

## Reproduction

Linux, Node 24.24.0, Python 3.12.16, standard libraries only. From repository root

```sh
cd genesis/experiments
node --test creature-*/test*.cjs logos-*/test*.cjs multicreature-transfer/offline.test.cjs
python3 -B logos-language-stage1-prep/test_stage1_prep.py
python3 -B logos-behavior-validation/smoke.py
cd multicreature-transfer
python3 -B smoke.py
python3 -B run.py verify
python3 -B run.py status
```

Offline witnesses passed both layouts × six ID permutations × three spatial
offsets. All three ate once and survived in each run, with two race losses,
three harvested, three consumed, one remaining. Winners moved once, losers
three times on open and five on detour. At each offset scores and per-seat
position, E, S, survival, mode and receipt traces matched across permutations.
Each tick runs repair invariants. These are hand-written reachability witnesses.
The CLI smoke harness uses synthetic replies and temporary ledgers exclusively.

Only the authorized operator after audit may run `python3 -B run.py live-once`
once on the designated account with the existing Flash transport configured.
Check verify and status first. The exclusive home directory
`~/.genesis-multicreature-20261231` spans checkouts on that account only.
Never delete, relocate, switch accounts or restart to bypass a lock. A crash
can strand untouched slots. Inspect status offline and count unresolved
reservations at cap. Preserve the whole directory privately. Publish only
reviewed scalar summaries. No raw replies, programs, diagnostics or credentials.

Qwen3.7-Flash Wake settings and hashes in MANIFEST.json. Estimated bounds at
inherited rates for 32k input and 2048 completion are ¥0.0080384 per request
and ¥0.0482304 for six. Usage checks occur after receipt, so these are planning
caps, not provider billing guarantees. Known prior ¥0.29170872, historical
¥3.6582912, flight ¥1.8291456 and two prior unresolved slots ¥0.0080384 each
remain separate. Conservative combined exposure ¥5.84345272. No old slot
is resumed. Live transport, real behavior and invoice remain unverified.

## Provenance

Adapted from this repository's creature-logos-integration-audit/adapter.cjs
(f63fd713e8e7454d7b9c19773f81bf3fd04b5253) to record one continuous VM
per actor. Imported unchanged creature-bootstrap-repair/sim.cjs
(480c969528af5bb0675ff53ecc731bef16c8a74a) for all physics and replay,
and logos-creature-boundary parser and VM for execution. The VM imports only
deepFreeze from its old world. Adapted from logos-behavior-validation/run.py
for persistence and Stage 1 for requests and parsing, reusing flash.py for
accounting and transport. Same-repository code only, no third-party code
or external assets. No formal world rule or language change.
