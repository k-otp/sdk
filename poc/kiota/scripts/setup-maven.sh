#!/usr/bin/env bash
set -euo pipefail
destination="${RUNNER_TEMP:-.cache/kiota-tools}/kiota-maven"
mkdir -p "$destination"
version=3.10.2
filename="apache-maven-$version-bin.tar.gz"
archive="$destination/$filename"
download=(curl --fail --silent --show-error --location --retry 3 --max-time 45)
if ! "${download[@]}" "https://dlcdn.apache.org/maven/maven-3/$version/binaries/$filename" --output "$archive"; then
  "${download[@]}" "https://archive.apache.org/dist/maven/maven-3/$version/binaries/$filename" --output "$archive"
fi
expected="57d2db6b37e7582119137ade544557bba741b29e62109ef81539a2bdfd6d0e641fdd5d8edb014af1816d0510deac6fac8f347433b3a1aa36316ba85aa77b8119"
actual="$(shasum -a 512 "$archive" | cut -d ' ' -f 1)"
if [[ "$actual" != "$expected" ]]; then
  echo "Maven $version distribution checksum mismatch" >&2
  exit 1
fi
tar -xzf "$archive" -C "$destination"
if [[ -n "${GITHUB_PATH:-}" ]]; then
  echo "$destination/apache-maven-$version/bin" >> "$GITHUB_PATH"
fi
"$destination/apache-maven-$version/bin/mvn" --version
