#!/usr/bin/env bash
# Exercise PR creation and rollback against a local bare remote; no GitHub writes.
set -euo pipefail
script="$PWD/scripts/sync-deployed-openapi.sh"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/bin"
git init -q --bare "$scratch/origin"
git init -qb main "$scratch/sdk"
cd "$scratch/sdk"
git config user.name fixture
git config user.email fixture@example.invalid
mkdir -p spec packages/sdk/src/{core,mcp}/generated
printf '{"info":{"version":"1"}}\n' > spec/openapi.json
for path in packages/sdk/src/{core/generated/openapi,mcp/generated/tools}.ts; do echo baseline > "$path"; done
git add . && git commit -qm baseline
git remote add origin "$scratch/origin"
git push -q origin main

export REAL_BUN RESULTS LIVE PR
REAL_BUN=$(bun -e 'console.log(process.execPath)')
RESULTS="$scratch/requests"
LIVE="$scratch/live.json"
PR="$scratch/pr-number"
touch "$RESULTS" "$PR"
cat > "$scratch/bin/curl" <<'MOCK'
#!/usr/bin/env bash
cp "$LIVE" "${!#}"
MOCK
cat > "$scratch/bin/gh" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$1 $2" in
  'pr list') cat "$PR";;
  'pr create') echo 7 > "$PR"; echo create >> "$RESULTS";;
  'pr close') : > "$PR"; echo close >> "$RESULTS";;
  'workflow run') echo "$3" >> "$RESULTS";;
  *) exit 2;;
esac
MOCK
cat > "$scratch/bin/bun" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$1" in
  -e) exec "$REAL_BUN" "$@";;
  install) exit 0;;
  run)
    case "$2" in
      sync:openapi) cp "$4" spec/openapi.json;;
      gen:types) cp spec/openapi.json packages/sdk/src/core/generated/openapi.ts;;
      *) exit 2;;
    esac;;
  *) exit 2;;
esac
MOCK
chmod +x "$scratch/bin/"*
export PATH="$scratch/bin:$PATH"
sync_spec() {
  git switch --quiet --detach main
  git reset --hard --quiet main
  EXPECTED_SHA256=$("$REAL_BUN" -e 'console.log(new Bun.CryptoHasher("sha256").update(JSON.stringify(await Bun.file(process.argv[1]).json())).digest("hex"))' "$LIVE") bash "$script"
}
cp spec/openapi.json "$LIVE"
sync_spec
[[ ! -s "$RESULTS" ]]
echo '{"info":{"version":"2"}}' > "$LIVE"
sync_spec
[[ "$(cat "$RESULTS")" == $'create\nci.yml\nkiota-poc.yml' ]]
head=$(git ls-remote origin refs/heads/automation/deployed-openapi | cut -f1)
sync_spec
[[ "$head" == "$(git ls-remote origin refs/heads/automation/deployed-openapi | cut -f1)" ]]
git show main:spec/openapi.json > "$LIVE"
sync_spec
[[ "$(tail -1 "$RESULTS")" == close ]]
