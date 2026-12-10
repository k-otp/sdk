#!/usr/bin/env bash
set -euo pipefail
destination="${RUNNER_TEMP:-.cache/kiota-tools}/kiota-maven"
mkdir -p "$destination"
archive="$destination/apache-maven-3.10.2-bin.tar.gz"
curl --fail --silent --show-error --location \
  https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.10.2/apache-maven-3.10.2-bin.tar.gz \
  --output "$archive"
expected="57d2db6b37e7582119137ade544557bba741b29e62109ef81539a2bdfd6d0e641fdd5d8edb014af1816d0510deac6fac8f347433b3a1aa36316ba85aa77b8119"
actual="$(shasum -a 512 "$archive" | cut -d ' ' -f 1)"
if [[ "$actual" != "$expected" ]]; then
  echo "Maven 3.10.2 distribution checksum mismatch" >&2
  exit 1
fi
tar -xzf "$archive" -C "$destination"
if [[ -n "${GITHUB_PATH:-}" ]]; then
  echo "$destination/apache-maven-3.10.2/bin" >> "$GITHUB_PATH"
fi
"$destination/apache-maven-3.10.2/bin/mvn" --version
