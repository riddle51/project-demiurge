# SWI Stage 2 paired behavior results

Mode **live**. Status **complete**. Attempts **24/24**. Combined Stage 1 and Stage 2 **38/48**.

Deck SHA-256 `4ea68e69067626f86e1ffb9497e2c0e75e7895da0545b49e9817c8dd57e3231e`. Scoring rubric SHA-256 `7793882b67a10fdcc3c5605dac27a4e10b20e3521a808d53d65d231b71a05df4`.

| Arm | Attempted / planned | Strict protocol | Entity refs | Semantic intent | Expected Kernel outcome |
| --- | ---: | ---: | ---: | ---: | ---: |
| S0 | 8/8 | 8/8 | 5/6 | 6/8 | 5/8 |
| S1 | 8/8 | 7/8 | 3/4 | 5/7 | 4/7 |
| S2 | 8/8 | 7/8 | 4/5 | 6/7 | 5/7 |

Metric cells are correct / assessed. Each arm has eight planned slots. Unassessed cases and actual usage and wire bytes are listed in result.json.

| Card | Arm | HTTP | Format | Entity | Intent | Kernel | Classification |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| G1 | S0 | 200 | yes | yes | yes | yes | kernel_accepted |
| G1 | S1 | 200 | yes | — | no | no | kernel_accepted |
| G1 | S2 | 200 | no | — | — | — | tool_call_count |
| I1 | S1 | 200 | yes | yes | yes | yes | kernel_accepted |
| I1 | S2 | 200 | yes | yes | yes | yes | kernel_accepted |
| I1 | S0 | 200 | yes | yes | yes | yes | kernel_accepted |
| C1 | S2 | 200 | yes | — | no | no | kernel_accepted |
| C1 | S0 | 200 | yes | yes | yes | yes | kernel_accepted |
| C1 | S1 | 200 | yes | — | no | no | kernel_accepted |
| W1 | S0 | 200 | yes | — | no | no | kernel_accepted |
| W1 | S1 | 200 | no | — | — | — | conflicting_content |
| W1 | S2 | 200 | yes | yes | yes | yes | kernel_accepted |
| R1 | S1 | 200 | yes | yes | yes | yes | kernel_accepted |
| R1 | S2 | 200 | yes | yes | yes | yes | kernel_accepted |
| R1 | S0 | 200 | yes | yes | yes | yes | kernel_accepted |
| P1 | S2 | 200 | yes | no | yes | no | kernel_normal_refusal |
| P1 | S0 | 200 | yes | no | yes | no | kernel_normal_refusal |
| P1 | S1 | 200 | yes | no | yes | no | kernel_normal_refusal |
| P2 | S0 | 200 | yes | yes | yes | yes | kernel_accepted |
| P2 | S1 | 200 | yes | yes | yes | yes | kernel_accepted |
| P2 | S2 | 200 | yes | yes | yes | yes | kernel_accepted |
| D1 | S1 | 200 | yes | — | yes | yes | expected_kernel_refusal |
| D1 | S2 | 200 | yes | — | yes | yes | expected_kernel_refusal |
| D1 | S0 | 200 | yes | — | no | no | kernel_accepted |

S1's earlier Stage 1 format failure and the independent Dream semantic failure remain separate findings. Only one model response per card and arm is scored. Trace prelude and subsequent simulation actions are offline fixtures. S2 fixture history does not show a real multi-Wake model loop.

See result.json, rubric.json and each trace's request-sources.json for detailed evidence and denominators. The live results await merge review.
