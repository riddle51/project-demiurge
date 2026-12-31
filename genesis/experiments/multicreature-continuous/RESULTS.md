# Two actors retargeted after losing the same berry. One ate.

**Final and closed. Do not run or resume.** In one six-decision episode,
all 18 native calls were legal. The world settled all 18 and accepted 15.
Three successful harvests led to three meals across two actors. A and B
survived to state 13. C lost twice and had no accessible food by state 2.

The sole run evidence is the coordinator's [redacted status](replay.json).
The [design](README.md) and [manifest](MANIFEST.json) remain frozen at
commit `40edf67f0f4cdefae9da2e179cd4a474f1bc12f8`,
tree `a38192f9e486f1a5d9fd9a93a5e09aa30b841c61`.
The archived launch instructions applied before closure only.
Qwen3.7-Flash used temperature 0, seed 42, Wake thinking budget 256
and completion limit 2,048. The three seats and contention offset were fixed.
Each triple used one shared pre-decision world with actor-local feedback.

## What happened

Numbers after plant and berry refer to their public identifier suffixes.
Decision t settles into state t+1. Each row settles together.

| Decision | A | B | C | Fruit on bushes afterward |
|---:|---|---|---|---:|
| 0 | plant0 → berry 1 | plant0 depleted | plant0 depleted | 2 |
| 1 | plant1 → berry 2 | plant2 → berry 3 | plant1 depleted | 0 |
| 2 | ate 1 | ate 3 | wait | 0 |
| 3 | wait | east | wait | 0 |
| 4 | ate 2 | north | south | 0 |
| 5 | wait | west | south | 0 |

Both first losers changed targets immediately. B took the remaining fruit
at (4,3) and ate it two decision ticks after the first loss. C switched
to (2,3) while A, still holding berry 1, also took there and won. C's
second attempt was within reach and there was fruit at the start of that
decision. B took the alternative at (4,3) uncontested. Had C chosen that
bush instead, C would have faced B.
The trace cannot tell us who would have won it.

Recovery by subsequent harvest and matching meal was **1/2 eligible
first losers**. Neither first loss was late enough to censor by time.
C's second loss belongs to the same actor. There were three failed takes
among six attempts, three successful eats, five successful moves and four
successful model-selected waits. All three harvested items were eventually
eaten by their harvesters. Counting items alone hides the 2/3 eater coverage.

C still had four decisions after the second loss. At state 2 all three
berries were held by A and B. No ground fruit, regrowth or transfer action
provided another route to a meal during those decisions. This explains
why time eligibility overstates physical opportunity. C waited twice with
E steady at 38 while S fell from 56.57 to 40, then moved south twice to
(3,5). B moved east, north and west after eating, ending at (4,1).
A waited once between meals and again after the second. The waits are
explicit calls, distinct from the seven later advances with zero calls.

| Actor | E / S at state 6 | E / S at state 13 | Alive at 13 |
|---|---:|---:|---|
| A | 76 / 84.09 | 37.50 / 25 | yes |
| B | 51 / 55.04 | 15.91 / 16.36 | yes |
| C | 34 / 28.28 | 0 / 10 | no |

All were alive at state 6. The endpoint distinguishes their later
condition. No intermediate passive observations or exact death time
were supplied. The three finite berries cannot sustain continuing
satiety decay indefinitely.

## What the observations support

The prompt gave controls and scarcity information without a meal objective,
deadline or reward. Calling these actions spontaneous refers only to this
framing. Tool names and local observations still suggest options. No actor
saw sibling choices before settlement. The public global view reveals
where every berry went, while an actor's local view alone need not rule
out food elsewhere. Waiting and movement cannot establish whether an
actor was conserving energy, searching, or following another strategy.
Neither the allocation nor the trajectories establish personality, intent,
cooperation, learning or a general seat advantage.

The earlier two-decision episode used an explicit objective. Both the
prompt and window changed. This episode documents a recovery pathway
without identifying a causal effect of extra ticks. The 18 requests are
linked observations in one world, with no independent replication.
Survival at a fixed endpoint gives no estimate of sustained survival.

## Usage and ledger

There were 18 reservations, 18 recorded attempts, 18 HTTP 200 responses
and 18 tool-call finishes passing usage, envelope and schema checks.
Each decision was 3/3 legal. Successful settlements by decision were
1, 2, 3, 3, 3 and 3. Per-slot counts and costs appear in the replay.

| Prompt P | Cached within P | Completion O | Reasoning within O | Total P + O |
|---:|---:|---:|---:|---:|
| 38,139 | 22,144 | 2,866 | 2,392 | 41,005 |

Prompt lengths rose from 908–949 to 3,042–3,400 tokens per request.
At the frozen rates the 15,995 uncached prompt tokens cost ¥0.00319900,
cached tokens ¥0.00088576 and completions ¥0.00229280.
Total **¥0.00637756** against ¥0.1446912 reserved capacity brings known
cost from ¥0.29774460 to **¥0.30412216**. New unresolved allowance is zero.
Historical ¥3.6582912, flight ¥1.8291456, Stage 1 slot 11 ¥0.0080384 and
behavior slot 1 ¥0.0080384 remain separate.

## Console replay

Version 1 SHA-256 `99e3325f384fd3511d23a74558b0ec53a4ce155a9264306346c8069b8ea803cd`.
Start at status.world.start. Join each model timeline entry's one-based
slots to status.slots by slot and its zero-based roundIndex to
status.world.rounds. Match settlements by actor in actorOrder. Display
the entire triple and apply its world together. East increases x and
south increases z. Use item identifiers to link harvests and meals.
Render the last entry as a labeled seven-step passive jump from state 6
to status.world.end at 13. Leave states 7–12 absent. Show no invented
actions, frames, interpolated meters or death timestamp.

Run `node check-replay.cjs` here with Node 24.24.0 for offline checks of
joins, movements, item accounting, recovery, gates and billing arithmetic.
This original project report and checker use the existing one-action
timeline convention for console compatibility. They cannot authenticate
provider receipts or reconstruct private observations.

## Next decision

First run a zero-request feasibility audit on a separate copy of the
existing scenario. For each observed loss, hold the settled prefix fixed
and count reachable unheld food and minimum actions to a meal. Separate
access assuming no further rival takes from access under simultaneous
competition. Test how long even a favorable feasible allocation can keep
all three alive under the existing lifecycle. Report any search bound
and distinguish a feasible witness from a proven maximum.

Only if a later model test is warranted, first require an offline witness
that a loser can reach available food after competition and that repeated
feeding is physically possible over the proposed horizon. Keep neutral
instructions and measure actual meals conditional on access. Choose any
future supply assumptions separately after that audit. No world rule,
new spend or further execution is adopted here.
