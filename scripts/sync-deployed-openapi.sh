#!/usr/bin/env bash
set -euo pipefail
[[ "$EXPECTED_SHA256" =~ ^[a-f0-9]{64}$ ]] || { echo 'Invalid deployment digest' >&2; exit 1; }
repo=k-otp/sdk
branch=automation/deployed-openapi
live=$(mktemp)
trap 'rm -f "$live"' EXIT
for attempt in {1..12}; do
  if curl -fsSL --retry 2 --max-time 15 'https://api.k-otp.dev/openapi/v1.json' -o "$live" &&
     digest=$(bun -e 'const d=await Bun.file(process.argv[1]).json(); console.log(new Bun.CryptoHasher("sha256").update(JSON.stringify(d)).digest("hex"))' "$live") &&
     [[ "$digest" == "$EXPECTED_SHA256" ]]; then
    break
  fi
  if (( attempt == 12 )); then echo 'Production does not serve the notified specification. Retry the latest deployment.' >&2; exit 1; fi
  sleep 10
done

bun run sync:openapi --from "$live"
pr=$(gh pr list --repo "$repo" --base main --head "$branch" --state open --json number --jq '.[0].number // empty')
if git diff --quiet -- spec/openapi.json; then
  if [[ -n "$pr" ]]; then gh pr close "$pr" --repo "$repo"; fi
  echo 'Production matches main.'
  exit 0
fi

bun install --frozen-lockfile
bun run gen:types
git add -- spec/openapi.json packages/sdk/src/core/generated/openapi.ts packages/sdk/src/mcp/generated/tools.ts
# This branch belongs to this workflow. Preserve manual edits on any other branch.
remote_sha=$(git ls-remote --heads origin "refs/heads/$branch" | cut -f1)
if [[ -n "$remote_sha" ]]; then git fetch --quiet origin "refs/heads/$branch"; fi
if [[ -z "$remote_sha" ]] || [[ "$(git write-tree)" != "$(git rev-parse "$remote_sha^{tree}")" ]]; then
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  git commit -m 'chore: synchronize the deployed public OpenAPI contract'
  git push --force-with-lease="refs/heads/$branch:$remote_sha" origin "HEAD:refs/heads/$branch"
fi
if [[ -z "$pr" ]]; then
  gh pr create --repo "$repo" --base main --head "$branch" \
    --title 'Synchronize the deployed public OpenAPI contract' \
    --body 'Refresh the public specification and generated SDK types from the production API. Review contract and client changes before merging.'
fi
# Bot-authored PRs do not reliably trigger pull_request workflows. Dispatch both on the exact bot branch.
for workflow in ci.yml kiota-poc.yml; do
  gh workflow run "$workflow" --repo "$repo" --ref "$branch"
done
