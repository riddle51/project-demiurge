# Dream consistency after compaction: 128 / 256 / 512

Independent Qwen3.7-Flash study. Three frozen cases, 9 live Dream requests and 6 controlled live Text Wakes. All 15 attempts received HTTP 200; no retries. All 9 Dreams met the exact JSON and 1,024-byte contract. This was not the earlier Stage 1 campaign, did not run Stage 2 and made no production or main changes.

| Dream thinking budget | Accepted Dreams | Wakes with the intended Kernel effect | Dream completion tokens, total for 3 cases | Encoded Dream size range |
| ---: | ---: | ---: | ---: | ---: |
| 128 | 3/3 | 2/2 | 692 | 213–552 B |
| 256 | 3/3 | 1/2 | 1,162 | 497–554 B |
| 512 | 3/3 | 2/2 | 2,096 | 697–875 B |

All three Wakes gathered from the intended west node. On the pending reply case, the 128 and 512 Wakes used the right recipient and wording. The 256 Wake wrote the words on a note instead, a legal world mutation but not the requested reply. The three Dreams all omitted Bo's exact R1 ID on that case, even though two Wakes recovered the ID from the current observation and sent the reply correctly. Exact memory-string retention is therefore reported separately from downstream task success.

In the correction card (no live Wake), all budgets preserved the revocation and attributed it to Bo; 512 alone made the dusk prohibition explicit. 512 also falsely turned Cai's reserve instruction into a conflict against the west node on the reference card. The blind semantic ratings distinguish omissions, partial matches, contradictions and unsupported claims. These ratings are one blinded human-style review by the project assistant, not inter-rater validated. Paired effects are scored mechanically by the actual Kernel.

The baseline history and waking scene are the same within each card. Dream requests vary only the explicit thinking budget; Wake requests vary only their real Dream text. Waking uses fixed Text controls (128 thinking budget), and the two candidates on each action card are both reachable. Offline positive and wrong-target controls verified that a valid action can still fail the task. All three budgets have the same 1,024 completion-token cap and independent 1,024-byte Dream limit. Provider counters show exactly 128, 256 or 512 reasoning tokens per corresponding Dream. No native-role Wake or original Stage 1 continuation is included.

**Recommendation:** use 128 for the next small validation unless a richer case shows a concrete need for more. It matched 512 on both Wakes with about one-third of the Dream completion tokens. This is not an overall optimum: each budget has only one sample per card, two cards exercise real Wakes, and the correction card exposes a real semantic difference that those Wakes did not measure. Add a paired Wake that must honor the revocation, and replicate each budget across histories or seeds, before choosing a permanent default.

[Machine summary](summary.json) · [Freeze, rating and attempt evidence with source patch](repro-data.tar.gz). Frozen deck SHA-256 `d6fd2d896eac4dc844ef9f61dd0dd7e6e537b8c3dafc2228e21efcfa8e5ce42b`. The bundle includes the experimental source patch relative to the existing Stage 1 runner; use the published [Stage 0](../README.md) and [Stage 1](../stage1-qwen/README.md) patches in order first. The independent reapplication of this study patch passed 115 tests and fixture preflight at all 15 positions, with no external requests made during reapplication. Live responses are synthetic experiment data; the evidence contains no credential or hidden reasoning.
