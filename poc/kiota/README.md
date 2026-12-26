# Kiota multi-language PoC

This evaluates the vendored public `/v1` OpenAPI with Kiota 1.39.0. All native
SDKs are unpublished fixtures outside the Bun/Sampo release workspace. See the
[adoption report](ADOPTION.md) for the measured scope and
remaining failures.

Public preview wrapper packages and their usage guides are under
[`preview/`](../../sdks/README.md). They include client setup, all 13 operations,
normalized API errors and K-OTP idempotency/retry policy in the installed artifact.
Internal build/CI evidence stays in this PoC directory.

## Run a target

Run from the repository root with Bun 1.4.5 and the native toolchain installed.
Use a new `POC_OUTPUT` directory when comparing commits; result collection
rejects another commit/run/spec/fixture's evidence.

```sh
bun install --frozen-lockfile
export KIOTA_BIN=/absolute/path/to/kiota
export POC_OUTPUT=.cache/kiota-poc/local-current

bun run poc/kiota/scripts/generate.ts Java raw
bun run poc/kiota/scripts/reproduce.ts Java raw
bun run poc/kiota/scripts/harness.ts Java raw

bun run poc/kiota/scripts/generate.ts Java overlay
bun run poc/kiota/scripts/reproduce.ts Java overlay
bun run poc/kiota/scripts/harness.ts Java overlay
bun run poc/kiota/scripts/preview.ts Java

bun run poc/kiota/scripts/report.ts
```

Both variants start from `overlays/describe.ts`, which states the types Kiota
needs without changing what the contract accepts; `raw` uses its result as is and
`overlay` adds the changes of `overlays/compat.ts`. `targets.json` pins the hash
of the vendored document and of the described one.

The strict `harness.ts` exits nonzero for compatibility gaps. Every raw and
overlay SDK must pass all 59 cases and cannot appear in
`fixtures/known-baseline-gaps.json`, which now lists only the HTTP writer's
diagnostics. `fixtures/nine-operation-gaps.json` keeps the reviewed raw failures
from before the described input, as test data for `ci-policy.ts`. `report.ts --gate`
requires complete raw and overlay generation/build/wire/package/regeneration evidence
for CSharp, Java, Kotlin, PHP, Go, Python, Ruby, Dart and TypeScript, plus Kotlin
interoperability and complete raw/HTTP/comparison evidence. Running only Java
does not satisfy that gate.

`targets.json` generates all raw/overlay matrix entries. Kotlin uses the Java
generator and a separate Kotlin JVM consumer; HTTP inspects request examples.
Swift is outside the generation matrix:

```sh
bun run poc/kiota/scripts/generate.ts Swift raw
bun run poc/kiota/scripts/compare-existing.ts
bun run poc/kiota/scripts/ci-target.ts ExistingTypeScript raw
bunx --no-install ttsc --noEmit -p poc/kiota/tsconfig.json
bun test poc/kiota/overlays poc/kiota/mock poc/kiota/scripts/evidence.test.ts poc/kiota/scripts/ci-policy.test.ts
bun run check
```

The existing SDK runs the same strict fixture and must pass every case.
`bun run check` remains its independent regression gate.

## Pinned environment

CI runs on `ubuntu-24.04` (actual OS/architecture/runner/tool output is recorded
in result JSON and logs). The action and CLI are separate pins:

- setup-kiota v0.6.1: `e023572cc0d02cfec035b17de6aac6f6bd5d2b9d`
- Release `v1.39.0`, action input `version: v1.39.0`
- Required full CLI build: `1.39.0+ba380a30ec1388a4f48111a7dff36a05d821de5e`
- OpenAPI `3.1.1`; service contract `2.7.0`
- Vendored and described SHA-256: `specSha256` and `describedSha256` in `targets.json`

| Target | Native toolchain | Main Kiota runtime pin |
| --- | --- | --- |
| CSharp | .NET SDK 8.0.428 | Bundle 2.2.0 + NuGet lock |
| Java / Kotlin | Amazon Corretto 21.0.13.1.2, Maven 3.10.2, Kotlin 2.5.0 | Java bundle/serializers 1.11.1; Jakarta annotations 3.0.0 |
| PHP | PHP 8.4.28, Composer 2.11.4 | Bundle 2.3.1 + Composer lock |
| Go | Go 1.27.5 | Abstractions 1.11.1, HTTP 1.5.7 + module sums |
| Python | Python 3.13.18 | Bundle 1.19.1 + exact hash-locked requirements |
| Ruby | Ruby 3.3.14, Bundler 4.1.2 | Abstractions, Faraday and serializers 0.27.0 + Gemfile lock |
| Dart | Dart 3.14.3 | Bundle 0.1.2 + Pub lock |
| TypeScript | Bun 1.4.5, ttsc 0.39.6, TypeScript 7.0.2 | Bundle 1.0.0-preview.116 + Bun lock |

Optional `MAVEN_BIN`, `GO_BIN`, `RUBY_BIN`, `DART_BIN` select absolute executables
locally. Other native executables must be on `PATH`. The JVM emits Java 17
bytecode; Android and Kotlin Multiplatform are untested.

## What the harness proves

`generate.ts` saves `--version`, `generate --help`, `info`, per-language runtime
recommendations, warning categories, source hashes, public declarations and
operation inventory. It performs two clean generations and compares every code
file byte for byte; no source normalization or generated edits are used.

`harness.ts` compiles/loads all generated files with the real runtimes. It then
creates a local NuGet package, Java JAR, wheel, Composer ZIP, Go module ZIP,
gem, Dart source archive or Bun tarball and uses a separate consumer. Consumers
reference the installed artifact, not the original generated source workspace.
Package hashes and dependency metadata are retained. HTTP has no SDK package.

`wire.ts` starts a guarded loopback HTTP server. Real generated request builders,
serializers and adapters process 59 shared contract cases covering all 13
operations. A separate observation records the runtime's default retry chain;
it is not counted as a successful K-OTP contract case. The PoC usage policy
disables automatic retries, validates issue idempotency before transport, and
allows one explicit 503 retry with the same key/body. Timeouts remain unknown.

The described input turns choices of string constants into enums and names the
fields of a choice between objects, keeping the original choice in `allOf`. The
overlay is generated by `overlays/compat.ts`, with every change and its reason
saved. The common error view deliberately loses branch-specific const/typed-data validation. The raw
spec stays intact. Ruby's overlay adds float format annotations to select the
official numeric parser, retaining all numeric constraints. Dart's optional
unconstrained error `data` uses `additionalProperties` to preserve the JSON tree
through the official additional-data path.

Ruby uses Kiota's JSON parser and serializer directly. Its native tests cover
enum arrays, nested additional data and parser errors. The Dart and TypeScript
wrappers adapt enum query values and null responses where required. The wire
tests exercise these wrappers and the K-OTP retry policy through installed
packages.

`reproduce.ts Java` confirms the smallest oneOf error-mapping
failure/fix; `reproduce.ts Go` confirms the nil optional-date panic in 1.9.3 and
its absence in the selected 1.11.1 runtime.

## Evidence and CI

For each target/variant, `.cache/kiota-poc/runs/<Target>-<variant>/` contains:

- `generated/`, `regenerated/`: original generator output, ignored by Git.
- `logs/`: commands and native tool output, separate from clean-output paths.
- `reports/result.json`: six independent stage statuses and provenance.
- `reports/source-manifest.json`, `public-api.txt`, `operations.json`,
  `regeneration-diff.json`: reproducibility and API review evidence.
- `reports/wire-cases.json`, `http-requests.json`, `consumer-observations.json`,
  `default-retry.json`: actual wire behavior; keys/OTP/phone numbers masked.
- `reports/ci-verdict.json`: CI validation separate from SDK compatibility.
- `packages/`, `repros/`: local artifacts and minimal regressions when applicable.

`<Target>-preview/` contains the separately built preview package and a consumer
that imports only its public client. `preview.ts` validates all 59 contracts,
public `requestId`/`retryAfterMs`, package hashes and current source/run identity.
It uses the corresponding clean overlay generation as input. All nine preview
consumers are mandatory CI checks, including Kotlin's consumption of the Java JAR.
Artifacts include a usage README and MIT license. Native pre-release versions
and public entry points are listed in `../../sdks/packages.json`; no registry publish
or existing SDK version change is involved.

CI uploads evidence even when a native stage fails, then writes JSON/Markdown
and Job Summary from this run only. Missing or mismatched artifacts never
satisfy the gate. All eight SDK languages and the Kotlin/JVM overlay consumer
are required positive tests, as is the existing SDK. The HTTP target asserts the
exact reviewed writer diagnostics, and `kiota-http.ts` sends one runnable request
per operation to the loopback mock. Changed diagnostics, crashes,
dependency/build/package failures and missing cases fail CI. The
inventory is never automatically refreshed. CLI/spec/fixture
changes require baseline review. There is no `continue-on-error` suppression.

No production OTP requests, remote spec replacement, package publication,
release/tag/mirror creation, main merge or SDK version change is performed.
