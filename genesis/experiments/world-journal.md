# World journal under sustained action

**Decision: stop at measurement.** In two active workloads a journal-only
split could remove at most 22–24% of the checkpoint near the observed
crossing. Events alone take about 41%. Retaining events, items and local
references still leaves linear snapshot growth and repeated full rewrites.
Even a free split fails within another 30% (sustained) or 40% (mixed) of
elapsed ticks. Idle would benefit greatly but is a poor proxy for a living
world. No new storage format, runtime policy or dispatcher change here.

Original project experiment against bdbbccc6ec640b1cbdc744f365c48f346807abbe.
Adapted from genesis/tests/unified-runtime.test.cjs (three positions,
workshop program and compiler acceptance to exercise busy ticks) and
genesis/experiments/storage-growth.cjs (meal loop, disposable SQLite and
reader checks to isolate runtime growth). Internal repository code only,
no external code or license added. Reproduce from root on Windows with
Node v24.22.3, built-in SQLite 3.54.1:

    node genesis/experiments/world-journal.cjs
    node --test genesis/tests/unified-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/persistent-runtime.test.cjs

## Workloads and scope

Same 7×7 world, radius 2, S=80, E=40, default metabolism and VM limits,
manufacturing enabled. Four single-berry bushes replenish every three
ticks. New A/B programs target the shared bush when tick modulo 9 is
0–2, their own otherwise. After a failed take the program ends without
eating. C crafts one hook (immediate offline acceptance, duration three),
then eats from its own bush. No interventions. In mixed, stop issuing C
programs at 4500. C starves at 4514 and drops the hook. In idle all
programs are null from the start and all three starve at 12.

Every tick runs stepRuntime with preserveIdle. The driver supplies fixed
LOGOS programs on eligible wakes, checks for VM faults every tick and
compares the entire terminal world with legacy replay of the JSON journal.
Harvest conflicts count depleted attempts including visits to an already
empty bush. A and B also directly contest the same single berry at tick 0.
There is no sustained recipe stream, tool use, provider, native request
generation, history, mock service, dispatcher holds or envelope here.
The program schedule can continue in memory past reader rejection. These
numbers isolate the runtime reader. Dispatcher admission, VM fault
containment, the 8 MiB envelope and model context can bind differently.
No synthetic head, inference or claim of thousands of dispatcher commits.

## Observed adjacent checkpoints

UTF-8 bytes. Tick is the clock after settlement. At the accepted sample
the harness restores the exact serialized runtime from disk, steps both
copies once and requires identical bytes and a strict 4194304-byte reader
rejection. Sparse samples establish adjacent crossings, not a proof of
the earliest transient overshoot. In mixed, tick 9488 fits again at
4193754 in memory. This does not authorize skipping 9487 or retrying it.
The previous 148315/148316 idle result used a different two-body setup.

|Mode|Tick|Runtime|Journal|Events|Items|Refs|Next runtime|
|---|---:|---:|---:|---:|---:|---:|---:|
|Sustained|7798|4193781|940920|1720676|956046|569706|4195802|
|Mixed|9486|4192445|986217|1710019|933849|556505|4194306|
|Idle|148257|4194290|4189124|213|235|1056|4194319|

The sustained sample has 6929 meals, 1301 depleted attempts and 4982,
4982, 5197 actions by A, B, C. Mixed has 6769 meals, 1581 depleted
attempts and 6061, 6060, 2999 actions. Each completed one craft.

Continue both actual trajectories in memory. At 10100 sustained the
serialized runtime is 5434947 bytes, at 13200 mixed it is 5525922.
Subtracting the journal array and adding two bytes for an empty array
leaves 4214990 and 4205337 respectively. This is an optimistic size
calculation only, with no cursor or verification overhead. Nothing is
removed from the running states. Full replay including journal JSON
round trip took 6140 and 6498 ms respectively, versus 436 ms for idle
through 148258. Equality checks excluded from timings.

## Per-tick costs

For each endpoint seed a fresh one-row SQLite file with the real checkpoint
three ticks earlier. Perform three consecutive real replacements in
DELETE/FULL mode, closing and reopening after each commit. The table gives
the final tick's logical bytes and file length, with component-wise median
milliseconds over those three ticks. The script prints all samples.
Append includes the array comma. UPDATE is the entire v1 runtime.
Encode includes digest construction. SQL includes BEGIN IMMEDIATE, UPDATE,
rollback file stat and COMMIT. Restore includes warm open, pragmas, SELECT
and loadRuntimeCheckpoint. Excludes close, reserialization for equality,
replay and dispatcher overhead. These are local observations subject to
cache, GC and competing test load.

|Mode/end|Append|UPDATE|DB length|Step ms|Encode ms|SQL ms|Restore ms|
|---|---:|---:|---:|---:|---:|---:|---:|
|Sustained 1000|106|538790|1081344|0.96|51.23|6.15|72.93|
|Sustained 4500|107|2417753|4845568|0.80|213.68|16.79|279.24|
|Sustained 7798|107|4193781|8396800|1.21|378.22|26.39|490.39|
|Mixed 9486|70|4192445|8396800|1.41|393.59|25.00|507.56|
|Idle 4500|27|126335|253952|0.03|12.18|3.97|18.61|
|Idle 148257|29|4194290|8400896|0.03|522.10|28.02|762.26|

The precommit SQLite rollback file lengths in each near-limit triplet
were 17944, 26136, 26136 bytes. File lengths include page allocation
effects and miss later commit work. Neither lengths nor logical parameter
sizes measure physical device writes. No WAL or cold-cache claim.

If longer active runs become necessary, evaluate events alongside journal
and account for consumed items and both reference maps before choosing
a format. Any later split would need a bounded verified cursor, ordered
gap-free records and atomic publication with the same dispatcher head,
independent of native-history layout. Crash recovery and corruption
handling for such a design remain untested.
