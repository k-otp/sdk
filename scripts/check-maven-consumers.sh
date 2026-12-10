#!/usr/bin/env bash
# Optional second argument is a local Maven-layout repository; omitted for the public smoke.
set -euo pipefail
version=${1:?Expected a server SDK version}
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
central_settings="$PWD/poc/kiota/harness/maven-settings.xml"
repo=""
if [[ -n "${2:-}" ]]; then
  repo=$(python3 -c 'import pathlib,sys; print(pathlib.Path(sys.argv[1]).resolve().as_uri())' "$2")
fi
cp -R scripts/fixtures/maven-central/. "$scratch/"
(
  cd "$scratch"
  maven_args=(-B -q "-Dsdk.version=$version" "-Dmaven.repo.local=$scratch/m2")
  gradle_args=(--no-daemon --quiet "-PsdkVersion=$version")
  if [[ -n "$repo" ]]; then
    maven_args+=(--settings "$central_settings" "-Dsdk.repository=$repo")
    gradle_args+=("-PsdkRepository=$repo")
  fi
  mvn "${maven_args[@]}" org.apache.maven.plugins:maven-dependency-plugin:3.8.1:build-classpath -Dmdep.outputFile=classpath
  java --class-path "$(cat classpath)" src/main/java/Consumer.java
  GRADLE_USER_HOME="$scratch/gradle-home" gradle "${gradle_args[@]}" verifySdk
)
