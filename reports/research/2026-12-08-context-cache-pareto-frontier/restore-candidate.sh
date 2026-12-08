#!/usr/bin/env bash
# Read only pinned Git objects, then reconstruct the candidate in a new worktree.
set -euo pipefail
if [[ $# -ne 2 ]]; then
  echo "usage: bash restore-candidate.sh LOCAL_REPOSITORY NEW_OUTPUT_DIRECTORY" >&2
  exit 2
fi
repo=$(realpath "$1")
out=$(realpath -m "$2")
basis=8e8648d93c87835a61c61f0d962a108f864a3fbc
archive=4ca4181553bec359f72d11923603240cd4c5412a
candidate=85cccf50b980c69dd2db70696b650518fdaac907
candidate_tree=ac9cd528cf40288e55733b9e602ab092a356b533
prefix=reports/research/2026-12-04-semantic-world-interface-post-swm
git -C "$repo" cat-file -e "$archive^{commit}"
git -C "$repo" cat-file -e "$basis^{commit}"
mkdir "$out"
git -C "$repo" worktree add --detach "$out/candidate" "$basis"
for name in base stage1-qwen dream-budget-study dream-recurrence dream-default-validation stage1-qwen/s2-resume stage2-qwen; do
  path="$prefix"
  patch=source.patch
  if [[ "$name" != base ]]; then path="$path/$name"; fi
  if [[ "$name" == stage1-qwen ]]; then patch=stage1.patch; fi
  bundle="$out/bundles/$name"
  mkdir -p "$bundle"
  git -C "$repo" show "$archive:$path/repro-data.tar.gz" | tar -xz -C "$bundle"
  (cd "$bundle" && sha256sum -c SHA256SUMS)
  git -C "$out/candidate" apply --index --check "$bundle/$patch"
  git -C "$out/candidate" apply --index "$bundle/$patch"
  git -C "$out/candidate" write-tree
done
test "$(git -C "$out/candidate" write-tree)" = "$candidate_tree"
if git -C "$repo" cat-file -e "$candidate^{commit}" 2>/dev/null; then
  git -C "$out/candidate" -c core.hooksPath=/dev/null reset --soft "$candidate"
fi
git -C "$out/candidate" status --short --branch
