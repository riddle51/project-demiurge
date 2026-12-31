# Three Creatures contested one bush. One ate and survived to tick 13.

**Final and permanently closed.** One shared episode, three actors, two
model decisions per actor. All six native calls passed validation. Four
actions succeeded in the world. Only A met the individual goal, so the
joint goal failed. The two earlier program studies also remain closed.

## Evidence

The coordinator supplied the redacted status after independent acceptance
by DSH. Frozen run commit `c7c36a8365a571a697e9a375a1d2ac975e873b8e`,
tree `c660cdd21c6bfebf42bc86d791cc597e50e1386f`.
See the [preregistration](README.md) and [manifest](MANIFEST.json).
Qwen3.7-Flash, temperature 0, seed 42, thinking budget 256, completion
limit 2,048. Fixed ABC seats, contention offset zero, no regrowth.
Each triple used a common pre-tick state. Serial collection gave no actor
access to the other two choices before simultaneous settlement.

| Slot | Decision tick | Actor | Legal | Target and settlement | CNY |
|---:|---:|:---:|:---:|---|---:|
| 1 | 0 | A | yes | take plant0 → harvested wberry-0001 | 0.00041500 |
| 2 | 0 | B | yes | take plant0 → depleted | 0.00041500 |
| 3 | 0 | C | yes | take plant0 → depleted | 0.00042320 |
| 4 | 1 | A | yes | eat wberry-0001 → ate | 0.00022004 |
| 5 | 1 | B | yes | move east → (5, 2) | 0.00036384 |
| 6 | 1 | C | yes | take plant1 → harvested wberry-0002 | 0.00037720 |

At tick 0, plant0 was the only bush in contact range of all three actors.
A and B each had one other reachable bush and C had two. Each selected
plant0. It held one berry, awarded to A by the engine. B and C received
valid depletion receipts. Both other bushes still held fruit at tick 1.
The data identify a shared target and contention. They do not establish
why the choices coincided or how a different presentation would change them.

After individual feedback A consumed its own berry. B moved from (4, 2)
to (5, 2). C acquired another berry, leaving no active decision to eat it.
One action per tick meant neither unsuccessful first-round harvester
could complete both acquisition and consumption after the collision.
Thus joint success was already impossible at tick 1. Conditional conversion
was 1/1 among **first-round** harvesters. Two actors harvested across both
rounds and only one ate. The two denominators answer different questions.

All three were alive at tick 2 with E of 58, 37 and 38 in ABC order.
Eleven passive advances followed without model choices. At tick 13 A was
alive with E ≈ 12.16, B and C were dead and plant2 still held one berry.
Survival here means reaching that fixed endpoint. The episode cannot
estimate sustained survival, demonstrate coordination or recovery, or
attribute differences from earlier truncated programs to language ability.
The earlier 54 joint successes in 216 offline witnesses describe reachability
only. They are excluded from the single observed episode.

## Usage and accounting

Six reservations, six recorded attempts, six HTTP 200 responses and six
legal tool calls. Both rounds were 3/3 legal. P 7,141 including H 1,792,
O 1,341 including R 1,163, total 8,482. At frozen rates the observed
¥0.00221428 brings known cumulative cost from ¥0.29553032 to ¥0.29774460.
The six-slot cap was ¥0.0482304. New unresolved allowance is zero.
Prior allowances remain separate and unchanged.

| Prior unresolved category | CNY |
|---|---:|
| Historical | 3.6582912 |
| Flight | 1.8291456 |
| Stage 1 slot 11 | 0.0080384 |
| Behavior slot 1 | 0.0080384 |

## AGY replay contract

[replay.json](replay.json) version 1 contains the supplied public status
under `status` plus provenance, actor order and an explicit transition list.
SHA-256 `4a0176fbc8dc6d4075bf13347bbcc0b9a24d5c12ca5ad53cc89ea19e3fcfdeed`.
Use `status.world.start` at tick 0. For each `timeline` entry with phase
`model`, join one-based slot numbers to `status.slots[].slot`. Use its
zero-based `roundIndex` in `status.world.rounds`, join settlements by actor,
and apply the whole triple together to display the supplied post-tick
`world`. Targets are resolved engine identifiers or a compass direction.
East increases x and south increases z. Index scores by `actorOrder`.

The `passive` entry spans tick 2 to 13 with zero calls. Display a labeled
time skip to `status.world.end`. No public frames exist for ticks 3–12.
Do not invent intermediate energies, death times, decisions or inventory.
This export contains no synthetic episodes. The coordinator status is the
only run evidence used here. The timeline and checker are original project
work. From this directory run `node check-replay.cjs` (Node 24.24.0) to
check public joins, gates, costs and outcome consistency offline. It does
not authenticate provider receipts or reproduce the private execution.

## Proposed next test, design only

Freeze an offline execution comparison on these six public actions. Use
the same initial world, offset, two triples and eleven passive advances.
Resolve public targets to unique actor-local references from the pre-tick
view. Stop as unscorable on any ambiguity. Compare native execution with
one equivalent LOGOS primitive per action on cloned states. Require equal
settlements, item provenance, public world frames and scores, including
the two depletion outcomes. Record the first divergence and stop without
substitution. No generation or new model calls. Agreement would support
execution equivalence on this trace alone. It would leave generation
quality and the cause of the shared first choice open.
