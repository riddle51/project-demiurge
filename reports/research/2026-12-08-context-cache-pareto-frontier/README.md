# Context–Cache Pareto Frontier, Stage 0

[Report](REPORT.md) · [Preregistration](PREREGISTRATION.md) · [Audit](AUDIT.md) · [Offline evidence](stage0-offline/) · [Reproduction bundle](repro-data.tar.gz)

[Stage 0 lifecycle addendum](STAGE0-ADDENDUM.md) · [Stage 1 operator handoff](stage1-cache-attribution/README.md)

The archive contains the Stage 0 research tools and results. It uses seven separately pinned patches from the previous SWI archive. Python 3.12 and standard shell tools suffice after the requisite Git objects are available locally.

## Reproduce

Run from this report directory. Set `REPO` to a local Git checkout that has both pinned objects `8e8648d93c87835a61c61f0d962a108f864a3fbc` and `4ca4181553bec359f72d11923603240cd4c5412a`. Set `NEW_WORK` to a new absolute path. The restore script applies only source patches to a new worktree. If the final candidate commit object is unavailable, the staged tree remains byte-for-byte equivalent and the script prints the staged differences.

```sh
STUDY_DIR="$PWD"
bash "$STUDY_DIR/restore-candidate.sh" "$REPO" "$NEW_WORK"
cd "$NEW_WORK/candidate"
export PYTHONPATH="$PWD" PYTHONDONTWRITEBYTECODE=1
python -m unittest discover -s tests -v
python -m tools.post_swm_swi --out "$NEW_WORK/prior-acceptance"
python "$STUDY_DIR/profile.py" --out "$NEW_WORK/stage0"
python "$STUDY_DIR/analyze.py" --bundles "$NEW_WORK/bundles" --out "$NEW_WORK/stage0"
python -m demiurge replay --input "$NEW_WORK/stage0/traces/42-C2-S2.json"
python -m demiurge inspect --input "$NEW_WORK/stage0/traces/42-C2-S2.json" --out "$NEW_WORK/inspect.html"
```

`stage0-offline/SHA256SUMS` covers the distributed evidence. Uncompress the JSON Lines files before comparing raw regenerated output. The raw historical live traces used for CLI replay were available in the authorized research workspace. Only SHA-256 and CLI verification receipts are published here. The included sample trace is synthetic. The archived ledgers remain separately pinned in the old research branch.
