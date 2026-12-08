# Stage 0 addendum — action opportunities and Dream amortization

Read alongside [the original report](REPORT.md). The data are the existing Stage 0 matrix for seeds 7 and 42. Each row pools two matched 72-tick trajectories. No matrix rerun was performed. These are fixture calculations under the original tariff and token proxies.

| Capacity/arm | Wake opportunities | Admitted fixture settlements* | Forced Sleep | Completed Dreams | Dreams/100 Wakes | Lifecycle CNY/Wake, zero / conservative / idealized | Dream CNY/Wake, zero | Dream CNY/Dream, zero |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| C1 S0 | 388 | 386 | 38 | 36 | 9.28 | 0.001671 / 0.001655 / 0.001008 | 0.000323 | 0.003486 |
| C1 S1 | 356 | 354 | 42 | 42 | 11.80 | 0.001926 / 0.001898 / 0.001370 | 0.000373 | 0.003159 |
| C1 S2 | 346 | 344 | 48 | 42 | 12.14 | 0.001926 / 0.001905 / 0.001373 | 0.000374 | 0.003082 |
| C2 S0 | 478 | 476 | 18 | 18 | 3.77 | 0.002412 / 0.002387 / 0.001052 | 0.000195 | 0.005187 |
| C2 S1 | 470 | 468 | 22 | 20 | 4.26 | 0.002692 / 0.002677 / 0.001383 | 0.000208 | 0.004898 |
| C2 S2 | 446 | 444 | 24 | 24 | 5.38 | 0.002658 / 0.002630 / 0.001411 | 0.000253 | 0.004702 |
| C4 S0 | 524 | 522 | 8 | 10 | 1.91 | 0.006084 / 0.006046 / 0.002100 | 0.000437 | 0.022920 |
| C4 S1 | 524 | 522 | 8 | 10 | 1.91 | 0.006336 / 0.006299 / 0.002475 | 0.000422 | 0.022088 |
| C4 S2 | 522 | 520 | 8 | 10 | 1.92 | 0.005945 / 0.005910 / 0.002343 | 0.000399 | 0.020830 |

\* The fixture settlement count includes legitimate waits. An opportunity is a recorded Wake at which the Creature was ready to choose an action. Forced Sleep consumes world time without such a decision. Neither opportunity nor settlement counts measure useful-task success or live action capability.

C1→C2 added **90/114/100** Wake opportunities and avoided **20/20/24** forced Sleeps in S0/S1/S2 respectively. Individual Dreams cost more at C2 under zero cache, while amortized Dream cost per Wake fell roughly **40%/44%/32%**. The original result still holds for equal world duration: all three specified cost scenarios rose with capacity, and modeled total lifecycle cost per Wake also rose. The measured cost per world tick can coexist with more decision opportunities. C2 stays a candidate because long-term semantic fidelity and strict action success were outside this fixture measurement and this cost result alone cannot establish Pareto dominance. C4 stays in offline evidence, with live lifecycle experiments deferred.

For each capacity/arm, sum the two runs' costs and counts before dividing. Lifecycle CNY/Wake divides total Wake and Dream cost by Wake opportunities. Dream amortization divides the Dream component alone by Wakes, while CNY/Dream divides that component by completed Dream requests. See [pinned per-run results](stage0-offline/matrix.json) and [tariff assumptions](stage0-offline/tariff-and-budget.json).
