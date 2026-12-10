#!/usr/bin/env bash
# Called only from the main-branch, protected Maven Central publishing environment.
set -euo pipefail
root=${1:?Expected staged repository}
version=${2:?Expected version}
: "${CENTRAL_USERNAME:?Central Portal username is required}" "${CENTRAL_PASSWORD:?Central Portal password is required}" "${MAVEN_GPG_PRIVATE_KEY:?PGP signing key is required}"
gpg_dir=$(mktemp -d)
trap 'rm -rf "$gpg_dir"' EXIT
export GNUPGHOME="$gpg_dir"
printf '%s\n' "$MAVEN_GPG_PRIVATE_KEY" | gpg --batch --import >/dev/null
unset MAVEN_GPG_PRIVATE_KEY
for file in "$root/dev/k-otp/kotp-sdk/$version/"*.{jar,pom}; do
  printf '%s\n' "$MAVEN_GPG_PASSPHRASE" | gpg --batch --yes --pinentry-mode loopback --passphrase-fd 0 --armor --detach-sign "$file"
  gpg --batch --verify "$file.asc" "$file"
  for algorithm in md5 sha1 sha256 sha512; do
    "${algorithm}sum" "$file" | cut -d ' ' -f1 > "$file.$algorithm"
  done
done
(cd "$root" && zip -qr "$gpg_dir/bundle.zip" dev)
api=https://central.sonatype.com/api/v1/publisher
token=$(printf '%s:%s' "$CENTRAL_USERNAME" "$CENTRAL_PASSWORD" | base64 -w0)
# Keep the encoded authorization value out of command arguments and logs.
printf 'header = "Authorization: Bearer %s"\n' "$token" > "$gpg_dir/auth"
unset token CENTRAL_USERNAME CENTRAL_PASSWORD
id=$(curl -fsS --config "$gpg_dir/auth" --form "bundle=@$gpg_dir/bundle.zip;type=application/octet-stream" \
  "$api/upload?name=kotp-sdk-$version&publishingType=AUTOMATIC")
[[ "$id" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo 'No valid Central deployment ID returned.' >&2; exit 1; }
echo "Maven Central deployment: $id"
for (( attempt=1; attempt<=90; attempt++ )); do
  state=$(curl -fsS --retry 3 --config "$gpg_dir/auth" -X POST "$api/status?id=$id" | jq -er .deploymentState)
  case "$state" in
    PUBLISHED) exit 0 ;;
    FAILED) echo "Central rejected deployment $id. Inspect its validation report in the Portal." >&2; exit 1 ;;
    PENDING|VALIDATING|VALIDATED|PUBLISHING) sleep 20 ;;
    *) echo "Unexpected Central state: $state" >&2; exit 1 ;;
  esac
done
echo "Central deployment $id is still processing. Inspect it before replaying." >&2
exit 1
