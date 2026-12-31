# Storage growth in the single-owner mock dispatcher

Original project experiment against cf6a3e355469fcdca9876c83c3c8f2d7560d638a.
Adapted from this repository's genesis/tests/native-run.test.cjs (two bodies,
tool-call fixture and exact replay checks) to measure repeated legal turns and
idle time. Directly uses the unchanged dispatcher, LOGOS VM and world at that
revision. Internal reuse only, no external code or third-party packages.

From the repository root on Windows, Node v24.22.3 with SQLite 3.54.1:

    node genesis/experiments/storage-growth.cjs
    node --test genesis/tests/native-run.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs

The harness prints samples and asserts the boundaries in disposable databases.
One owner, manufacturing enabled, A then B, S=80, E=40, default metabolism,
default VM limits, fixed Python run calls, no real inference. Each round
reserves and delivers both calls before advancing the world. No fabricated
payload padding. All sizes below are bytes. Runtime includes world, world
includes journal, and head embeds runtime as an escaped string. Do not sum
nested columns. Recovery is one warm openStore + recover + inspectStore sample
after close (WAL closes and reopens in DELETE), excluding replay and assertion
work. It is machine-dependent and includes a head rewrite.

## Living baseline

7x7, visibility 2, one adjacent berry bush per actor replenishing every three
ticks. Each wake takes a berry and eats it, then returns the result. 24 rounds
reach tick 72 with 48 successful meals. No capacity failure in this window.

|Total turns|Head|Runtime|Journal|nativeHistory|All mock requests|Largest request|DELETE DB|WAL only|
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|0|3674|2812|2|2|0|0|20480|0|
|12|43586|10610|1539|23609|70453|10178|192512|1837552|
|24|81731|17441|3093|47369|265000|20534|479232|5421952|
|36|119945|24281|4653|71159|583891|30902|897024|10757352|
|48|158159|31121|6213|94949|1027162|41270|1429504|17814912|

At 48 turns, world 30092 includes events 10781 and refs 4133. VM procs
631, holds 16547, settledLog 7807. Archiving only the journal would leave
other growing facts. Recovery took 34 ms (38 ms after the WAL comparison).
The script checks byte-identical recovered head, full world replay, each
request's exact actor prefix, binding and tool pairing. A further accepted
but undelivered call is quarantined once across two recoveries, with no
automatic resend or extra history. These checks use separate temporary runs.

168 head updates submitted 13907768 envelope bytes, 90.0x net head growth.
Of that stream 7724310 bytes were serialized nativeHistory arrays (including
the first copy). Writing final history once instead would remove about 7.63 MB
of logical repetition before framing, indexing and references. This is a
counterfactual, not a measured physical saving. SQL UPDATE replaces one row.
The persistent mock table keeps adding each actor's entire request prefix.
Doubling turns from 24 to 48 cost 3.88x cumulative request bytes, already
72% of the final DB file. At fixed per-turn cost these prefixes grow as
the sum of squared per-actor turn counts, while head rewrites grow roughly
quadratically in total turns.

openStore uses DELETE/FULL. The sum of rollback file lengths sampled inside
each AFTER UPDATE was 2827488, a partial observation excluding mock inserts
and later commit work. For a separate comparison only, WAL autocheckpoint
was disabled after init. WAL length before close reached 12.6x the final
DB growth (1429504 - 20480). The DB itself stayed 20480 until checkpoint.
These are file sizes and logical writes, not OS or device write counters.

**Scale estimate only.** From 24 to 48 turns the slopes are 3184 head and
570 runtime bytes per total turn, and 1728 bytes per additional actor-local
request in the largest prefix. Holding these slopes fixed predicts head
pressure around 2630 total turns (about 3950 ticks), runtime near 7350,
and a single 8 MiB request near 9700 total turns if both actors stay balanced.
At 1315 calls each the triangular sum alone is roughly 3 GB of requests.
The envelope check can fail mid-round. Digit widths, observations, local
refs and settlements change. No multi-GB run or normal-model cost claim.
The request reader limit in listMockAcceptances is separate from reservation.
Aggregate request bytes have no 8 MiB cap.

## Two measured boundaries

* **Wake admission.** Wait only, 183x183 empty grid and radius 90, a geometric
  stress case. At tick 8 after eight turns head was 7764505 including
  7686575 history, runtime 71953, journal 505. Requests totaled 19210760,
  largest 3842219. DB 34803712, cumulative head writes 109420360, recovery
  2147 ms. Round five's A reservation exceeds 8388608 while adding the next
  view. B independently fails too, with unchanged head. Tick 9 still commits.
  This demonstrates blocked admissions, not a frozen clock.
* **Global tick.** Same wait program on the 7x7 grid at radius 2 without
  food. At tick 12 head 33027, runtime 4549, journal 759, history 21417,
  requests 63255, DB 163840, recovery 10 ms. After natural death even empty
  intents append a journal entry. At tick 1000 runtime 30151, journal 26359.
  Tick 148315 recovers with head 4815978, world 4193359, journal 4190494,
  runtime 4194288. In-place recover + inspect took 3551 ms. Tick 148316
  needs 4194317 runtime bytes, 13 over 4 MiB. The actual dispatcher throws
  storage capacity exhausted and preserves the exact previous envelope.
  No growing VM is available to fault. The world checkpoint is nested as an
  object, so the runtime reader binds before a standalone world string cap.

For the latter case the dispatcher runs through tick 14. Every subsequent
tick executes stepRuntime with the same null program and preserveIdle.
There are no living actors, pending work or stimuli. To avoid quadratic
SQLite and parsing costs, the harness installs the last fitting checkpoint
with its recomputed envelope digest into the same test DB, preserving the
rest of the head. It replays the full journal, compares the next serialized
runtime after restore, then exercises the failing d.tick transaction.
No claim about elapsed time or disk traffic for 148315 individual commits.

## Smallest next experiment

First store completed immutable native turns once in the same SQLite
transaction as settlement, with ordered per-actor keys, unique call binding
and a verified cursor/digest in head. Reconstruct exact existing histories
and request bytes on read, retaining sent/unknown state and holds. Test
old-head migration, crash rollback, missing/reordered rows, duplicate delivery
and quarantine before adoption. For mock storage, reference the exact prefix
plus frozen current user and tool schema/version and verify against the
existing request digest. Splitting history alone leaves quadratic mock rows.

Separately, the demonstrated idle stop needs append-only journal segments
with a verified snapshot cursor and exact replay. Preserve events, refs and
other facts and measure their growth separately. Avoid rebuilding an
oversized single JSON string on recovery. None of these storage changes
selects context, prunes history or changes policy. Actual model context
budgets would require a separate decision. No production change here.
