# Stage 0 audit

## Verified provenance

The isolated source started with a clean detached checkout of main at `8e8648d93c87835a61c61f0d962a108f864a3fbc`. The archive reference was `4ca4181553bec359f72d11923603240cd4c5412a`. All seven embedded SHA256 manifests passed. Applying the patches in the following order with `git apply --index --check` and `git apply --index` produced the trees shown.

| Patch bundle | Resulting tree |
|---|---|
| Stage 0 base | `697f70d9bfa22d04117ad68508653323bf1fb34d` |
| Stage 1 Qwen | `3ff01556fd93da11d675b235a68f6af8f5f8b64a` |
| Dream budget study | `05183a402c98acea95511f8ac6d2a5fdf5299601` |
| Dream recurrence | `480b0b84d4bd9e921dbe3dd5fc1beb28ff48a889` |
| Dream default validation | `8f01b108142f048a830990fd2795f5873a006065` |
| S2 continuation | `71b4c8a2acde9c2d9c3dd37f51a6d1799e1701ad` |
| Stage 2 Qwen | `ac9cd528cf40288e55733b9e602ab092a356b533` |

The final Git tree is byte-for-byte source-equivalent to `85cccf50b980c69dd2db70696b650518fdaac907`. That local commit was available, so the candidate worktree was switched to its exact HEAD after verification and was clean. The report branch has pinned main as its parent and archives research files only. The old archive contains patch dependencies, receipts and reports and was used as an evidence ref.

## Verification commands and observed results

| Check | Result |
|---|---|
| `python -m unittest discover -s tests -v` on candidate, Python 3.12.16 | 133 passed |
| Independent repeat of candidate tests, and suite on pinned default main | 133 and 92 passed respectively |
| `python -m tools.post_swm_swi --out NEW_DIRECTORY` on candidate | 45 fixture cases including 36 fixed action tapes and 9 normal-capacity trajectories; serialized replay and the installed timing, resources, materials and permission assertions passed |
| `python -m demiurge replay --input TRACE` on 24 historical Stage 2 traces | 24 matched the archived trace digests and CLI final-state hashes; only digests were carried into this branch |
| `python profile.py --out NEW_DIRECTORY` against the restored candidate | 18 real runtime fixture trajectories across two seeds and 522 fixed-history projections; exact journal and provider-free replay checks passed |
| Actual configured `demiurge run`, `replay` and `inspect` commands via injectable local transport | 53 Wake/Dream fixture calls; replay matched configured trace; HTML exposed native role pair fields |
| Configured research checkpoint API and 13-tick resume suffix | Load sent zero fixture calls, uninterrupted/resumed states and wire suffixes matched, native voluntary Sleep delivered once at tick 11 after compaction, invalid Dream kept prior Dream, epoch, history and deferred feedback and incremented the failure counter |
| Over-base reserve probe | Legal gathers and drops expanded observation size and reserve with frozen limits and verified replay. See `entry-points.json` |
| `python analyze.py --bundles BUNDLES --out RESULTS` | Joined the 24 historical scored receipts to ledger balances and rebuilt attribution controls, metrics and sensitivity data |
| Zero external model execution | Explicit in-process fixture, no authorization header, blocked socket connect paths and zero observed connection attempts in the Stage 0 profiling run |

The main CLI's configured `run` exposes the default research envelope through an injectable transport. The frozen MaaS profile uses the same renderer path under `configured_providers(..., wire_profile=...)`. Configured research checkpoints use the public Python checkpoint API because the checkpoint/resume CLI accepts only the default fixture. The `inspect` check verified generated HTML on disk. Browser rendering was outside this check. See the checksums and machine-readable receipts in [stage0-offline/](stage0-offline/).

## Independent review

The independent reviewer reran the test suites, joined all 24 receipt entries and replayed all 24 historical recordings using their exact trace digests. It inspected the matrix and verified ordered predecessor links and byte partitions, exact S1/S2 equality for pair-free fixed histories, and owner-bound native feedback. It independently exercised the larger reserve with legal gather/drop actions and verified deferred Sleep feedback and unchanged continuity on invalid compaction.

Review prompted adjustments to the checkpoint case, causal interpretation of equal-body controls, strict comparison of native envelopes and Kernel results, and the conversion from wire prefix byte share to modeled cached units. A later tape check caught a V1-form food gather from a helper that needed its V3 flag. The final tape uses exact V3 resource references, and a fixture protocol failure now fails that run. Earlier working runs were discarded. No model or Astra review request was made.

Still open are any service-side chat template and tokenizer, exact account route/region and billing rounding, true cache interleaving, paid model adherence, semantic continuity, action capability and service latency. The old six-Dream semantic-gate failure remains recorded. C4 crossed the conservative tier screen. Stage 1–4 require separate review and authorization.


The restore script was rerun from scratch in a second isolated worktree. All eleven generated top-level JSON/JSONL files, including the research checkpoint, matched the first run byte-for-byte. The final matrix contained 4,266 Wake/Dream requests and each planned unreachable move was refused by the Kernel. The previous revision's intermediate counts have no role in the archived result.

The final independent data check found 4,054 protocol-valid Wakes and 212 Dreams. All 18 intentional unreachable actions were refused. Independent decimal summation matched every cost total and all 36 capacity contrasts. The distributed sample was replayed and inspected through the CLI after archive extraction.
