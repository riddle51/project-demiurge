# Proposal only • short recovery after a shared race

Original offline design compared against the frozen transfer experiment at
`e45e24c5f076d1bb97d0ee00b081194fa3e842ee`. Imports its episode recorder,
repair simulation, adapter and LOGOS VM unchanged. No third-party code,
new world rules, network path, new manifest or live authorization.

## What to simplify

Keep the 13-tick survival check and 512 operations per tick. Separate the
active task from the observation period. Three bodies start two cardinal
steps from a shared bush. Each also sees a separate backup next to spawn.
Manhattan visibility two excludes the other bodies initially. Radial places
backups behind each spawn. Turned rotates the spawns by 90 degrees and
puts each backup to the side. Both maps are dry. This tests orientation and
local recovery, leaving water detours for a later experiment.

Suggested task text alongside the existing capability, syntax and fence
contracts and each body's actual local view, without a code example

> Three Creatures act simultaneously. Compete for the single berry on the
> bush two steps away. If beaten, harvest from another bush. Eat a berry
> within five ticks (ticks 0 through 4), then finish.
> The world continues for 13 ticks. Sight 2, contact 1, no regrowth.
> Execution starts at the top level. No function is called automatically. If using an entry function, invoke it from the top level.

Use one continuous Wake per Creature. A split after the race would require
new feedback requests and context handling. The short branch below makes
that addition unnecessary for reachability. No evidence here establishes
that a real model will write short code or that a particular prompt helps.

## Offline measurements

Run `node candidate.cjs` in this directory with Node 24.24.0. All witnesses
are hand-written and share only local observations and their own receipts.
Each policy runs unchanged for all three seats across both layouts, six ID
permutations and three spatial offsets. Simulation invariants and full replay
are checked by the inherited recorder.

| Policy | UTF-8 bytes / lines | Clean goals per trio | Outcome |
|---|---|---|---|
| Race and eat on win | 180 / 7 | 1/3 | Two losers starve |
| Race plus local recovery | 360 / 13 | 3/3 | Two genuine losers recover |

The full witness made 3 calls for the winner and 5 for each loser, eating
on advances 3 and 5. At offset zero the measured VM totals were 57 and 93
operations respectively, peak 40 per tick on both maps. These are example
costs in the VM, unrelated to provider token accounting. All 36 full-policy
runs passed. No claim of minimal program length. An appended fault or fuel
loop preserved physical success while making all three clean goals false.
A fixed-south first move with the same fallback earned 3/3 clean goals on
radial and 2/3 on turned at offset zero, with zero same-tick race losers.
That control shows why survival alone is insufficient.

## Proposed decision rule for a fresh trial

Collect three independent Qwen3.7-Flash programs on radial only. Reuse
the unchanged trio on turned from fresh state, without new calls. Keep
the Wake parameters, strict gates, no retries and no Dream. Planning cap
¥0.0080384 per slot, ¥0.0241152 total at inherited rates. Require a new
audit, distinct request hashes and separate one-shot ledger before launch.
No scripts as substitutes. Missing cohort members leave behavior unscored.

Report envelope and parse first, then each actor's calls, receipts, actual
events, meal advance, survival, fuel and faults separately. Define clean
goal as moved, harvested, ate, survived, zero fuel preemptions and zero
fault ticks. For joint success require three clean goals, each eating by
advance five, one central winner and two same-tick central losers each
subsequently harvesting backup fruit. Score each map separately. Zero
losers leaves conditional recovery undefined. Cross-map replays are paired,
not independent samples. Neither cue nor language effects are estimated.
