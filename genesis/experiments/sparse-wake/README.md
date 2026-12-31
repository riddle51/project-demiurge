# Sparse Wake candidate for review

Run `python3 -B test.py` here on Linux with Python 3.12.16 and Node v24.24.0.
The test starts and recovers the published offline CLI in a temporary
database, then submits and settles one additional mock Wake. No service,
credentials, default protocol changes or persistent operator data.

| A round | Origin | Settlement | Local outcome | Request bytes |
| --- | ---: | ---: | --- | ---: |
| 1 | 0 | 2 | take b-1 rejected as depleted | 2684 |
| 2 | 2 | 3 | take b-2 succeeded | 4275 |

The synchronous builder rejects the 0 to 2 history. The candidate adds
1591 UTF-8 bytes to the rebuilt initial request. No token, billing or
latency estimate. The three messages are the exact original user message,
the original decoded assistant call and its matching tool response with
the tick-2 local view and normalized receipt. No tick-1 view, inferred
culprit, implicit idle action or other actor's result enters the request.
C remains unknown with one mock acceptance. Total acceptances are five.

Original project experiment adapted from multicreature-continuous/offline.py
and multicreature-durable-wake/wake.py at
41aa73d69805a8e11c5ad694cb893399f4cb84f7. Reuses the repository's initial
request, native decode, simulator replay, SQLite owner and settlement
in place. No third-party code copied. Only A's first completed round is
reconstructed. Its origin is known from the fixed start schedule.
A2 starts immediately at settlement. This is not a general history loader.
The local DB and original dispatcher are trusted. Replay checks the two
authorized observations. The separate A2 fixture record checks pairing
even with a valid key. This does not authenticate external receipts.

The test rejects duplicate settlement, wrong chronology, noninteger tick,
wrong epoch, changed call ID, swapped binding, extra view data, wrong
target, stale delivery, reused or mispaired call ID, malformed function
and repeated delivery. Recovery after A2 leaves exactly four settlements.
The existing task wording is unchanged, including its synchronous framing.
No inference quality was evaluated.

Open for Scarlett's review: whether events actually perceived during an
in-flight Wake should later be surfaced, and how. This fixture supplies
only the two existing decision-boundary observations. It makes no general
choice about buffering, discarding or summarizing intervening perceptions.
