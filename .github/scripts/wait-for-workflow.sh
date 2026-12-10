#!/usr/bin/env bash
set -euo pipefail
repository=${1:?repository is required}
run_id=${2:?workflow run ID is required}
[[ "$run_id" =~ ^[0-9]+$ ]]
run_url="https://github.com/$repository/actions/runs/$run_id"
# A dispatched run can return 404 briefly before its status is visible.
attempts=0
while true; do
  if ! state=$(gh api "repos/$repository/actions/runs/$run_id" --jq '[.status, (.conclusion // "pending")] | @tsv'); then
    attempts=$((attempts + 1))
    if (( attempts >= 6 )); then
      echo "::error::Could not read the status of $run_url"
      exit 1
    fi
    sleep 10
    continue
  fi
  attempts=0
  read -r status conclusion <<< "$state"
  if [[ "$status" == completed ]]; then
    echo "Workflow $run_id: $conclusion"
    [[ "$conclusion" == success ]]
    break
  fi
  sleep 10
done
