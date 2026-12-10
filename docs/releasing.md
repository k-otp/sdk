# Releasing

The repository publishes one npm package, **`@k-otp/sdk`** (`packages/sdk`).
Its subpaths (`/core`, `/headless`, `/contract`, `/testing`, `/server`, `/react`, `/vue`,
`/svelte`, `/ui`, `/ui/react`, `/ui/vue`, `/ui/svelte`, `/ui/theme.css`, the
IIFE bundle) are not separate packages and share its version.
[Sampo](https://github.com/bruits/sampo) is the single source of version
management (changesets -> version bump -> `CHANGELOG.md`), and the package is
published to npm with [Trusted Publishing](https://docs.npmjs.com/trusted-publishers)
(GitHub OIDC, no npm token in the repository).

## Adding a changeset

Every PR that changes what `@k-otp/sdk` users get (anything under
`packages/sdk/src`, its `package.json`, or the vendored spec when it changes
the generated types) adds a changeset. CI warns when one is missing.

```bash
sampo add                                              # interactive
sampo add -p npm/@k-otp/sdk -b patch -m "Fix ..."      # non-interactive
```

This writes a Markdown file under `.sampo/changesets/`; commit it with the
change. By hand, the same file looks like:

```md
---
npm/@k-otp/sdk: minor
---

Add `foo` to `@k-otp/sdk/react` ...
```

- The package id is always `npm/@k-otp/sdk`, whichever subpath changed;
  name the subpath in the text.
- Bump: `patch` for fixes, `minor` for backwards-compatible features, `major`
  for breaking changes to any public subpath (SemVer applies from 1.0.0).
- Write the text for users: it becomes the changelog entry.

Preview the next release locally (Sampo only releases from `main`; set
`SAMPO_RELEASE_BRANCH=main` to preview from a feature branch):

```bash
SAMPO_RELEASE_BRANCH=main sampo release --dry-run   # e.g. "@k-otp/sdk: 1.0.0 -> 1.1.0"
```

## Day-to-day flow

1. PRs add changesets (above).
2. After merge to `main`, the **Release** workflow
   (`.github/workflows/release.yml`) runs Sampo, which keeps a single
   `sampo/release` PR up to date: it consumes the pending changesets, bumps
   `packages/sdk/package.json` and writes `packages/sdk/CHANGELOG.md`.
   Sampo's lockfile refresh also moves every dependency (and the lockfile's
   copy of the catalog), which the frozen installs reject, so the workflow
   then runs `scripts/release-lockfile.sh`: it rebuilds the branch's
   `bun.lock` from `main`'s with `bun install --lockfile-only` and pushes a
   `chore(release): keep only the version bumps in bun.lock` commit, so the
   release PR changes nothing in `bun.lock` but the workspace versions.
3. Merging the release PR pushes the new version to `main`; the workflow sees
   an unpublished version and runs `scripts/publish-oidc.sh`, which builds,
   runs `check:pack` and `smoke:dist`, publishes the `bun pm pack` tarball
   with `npm publish <tarball>`, tags `vX.Y.Z`, and
   creates a GitHub Release.

## The first release: 1.0.0

`packages/sdk/package.json` keeps `"version": "0.0.0"`, the "never released"
placeholder that `publish-oidc.sh` never publishes. The pending changeset
`.sampo/changesets/initial-release.md` is a `major` bump for
`npm/@k-otp/sdk`, which Sampo turns into **1.0.0** (`0.0.0 -> 1.0.0`). It
replaces the earlier per-package changesets of the former `@k-otp/sdk-*`
packages, which were never published. Do not edit the `version` field by
hand; let the release PR set it.

## Recovering a half-finished release

`publish-oidc.sh --check` reports two separate outputs:

- `should_publish=true`: the package version is not on npm yet. The workflow
  publishes, and skips the Sampo step in that run (the release PR is updated
  again on the next push).
- `needs_finalize=true`: the version is on npm, but the release tag
  (`vX.Y.Z`) or the GitHub Release is missing (an
  earlier run failed after `npm publish`). The workflow re-runs the publish
  step, which skips the published package and only creates what is missing.
  This output does not gate the Sampo step, so a stuck recovery can never
  stop the release PR from being updated. Tag and Release lookups are
  retried; if they keep failing, `--check` warns and reports
  `needs_finalize=false` for that run instead of failing the job.

When tags must be created, recovery tags the commit that shipped the version,
not the current `HEAD`: npm's recorded `gitHead` when present, otherwise the
last commit that set `"version": "X.Y.Z"` in `packages/sdk/package.json`. If
neither is found the script fails and asks you to tag manually. When every
tag exists and only the GitHub Release is missing, no commit is resolved.

## Safe no-op until the owner enables publishing

Publishing only happens when the repository variable
`NPM_TRUSTED_PUBLISHING` is `true`. Without it, the workflow keeps the release
PR up to date and logs a warning instead of publishing.

## One-time owner setup

1. **GitHub repository** `k-otp/sdk` (public). In *Settings -> Actions ->
   General*, allow GitHub Actions to create and approve pull requests (needed
   for the release PR).
2. **npm organization.** Create the `k-otp` npm organization (scope
   `@k-otp`) and make sure you are an owner.
3. **Create the package on npm.** Trusted Publishing is configured per
   package. If npm does not let you configure it for a package that has never
   been published, bootstrap once from a trusted machine after merging the
   first release PR (version 1.0.0):
   ```bash
   bun install && bun run check
   cd packages/sdk && bun pm pack && npm publish k-otp-sdk-1.0.0.tgz --access public
   ```
   Always publish the `bun pm pack` tarball (it rewrites `catalog:` ranges to
   real versions), never `npm publish` inside the package directory. Then tag
   the release commit (`git tag v1.0.0 && git push origin v1.0.0`) and
   create the GitHub Release, or
   let the next workflow run finalize it (`needs_finalize`).
4. **Configure Trusted Publishing** for `@k-otp/sdk` on npmjs.com -> package
   -> *Settings -> Trusted publishing*:
   - Publisher: GitHub Actions
   - Organization or user: `k-otp`
   - Repository: `sdk` (i.e. `k-otp/sdk`)
   - Workflow filename: `release.yml`
   - Environment: leave empty (or add one and reference it in the workflow)
5. Optionally, in the package's npm settings, require two-factor
   authentication and disallow token publishing.
6. **Enable publishing:** *Settings -> Secrets and variables -> Actions ->
   Variables* -> add `NPM_TRUSTED_PUBLISHING` = `true`.
7. Protect `main` (require the CI checks) and the `v*` tags.

Trusted Publishing needs Node >= 22.14 and npm >= 11.5.1 on the runner (the
workflow uses Node 24). Packages published this way automatically get npm
provenance attestations.

## Adding a subpath

New public APIs are subpaths of `@k-otp/sdk`, not new packages:

1. Add the source under `packages/sdk/src/<name>/` and an entry in
   `packages/sdk/tsdown.config.ts` (both the ESM and, unless ESM-only, the
   CJS entry list). Import other parts of the SDK relatively, never through
   `@k-otp/sdk`.
2. Add the subpath to `exports` in `packages/sdk/package.json`, to
   `EXPECTED_EXPORTS` in `scripts/check-pack.ts`, and a source `paths` entry
   to `tsconfig.base.json`. A new framework peer goes to `peerDependencies` +
   `peerDependenciesMeta` (optional), `ALLOWED_DEPENDENCIES` / `FRAMEWORKS` in
   `scripts/check-pack.ts`, and the root `devDependencies`.
3. Add a size budget and tree-shaking check to `scripts/size-report.ts` and a
   smoke check to `scripts/smoke-dist.mjs`.
4. Document it in `packages/sdk/README.md` and add a changeset (`minor`).

CSS files are the only files with side effects (`"sideEffects":
["**/*.css"]`, checked by `scripts/check-pack.ts`). Use the `**/` form: a
bare `*.css` only matches the package root in Rolldown-based Vite, which then
drops `dist/ui/theme.css` from app builds. Files that tsdown does not build
(the `.svelte` sources of `ui/svelte`, the theme) are copied by the `copy`
option in `packages/sdk/tsdown.config.ts`.

## Manual checks

```bash
./scripts/publish-oidc.sh --check                  # should_publish / needs_finalize
SAMPO_RELEASE_BRANCH=main sampo release --dry-run  # planned version bump
./scripts/release-lockfile.sh                      # fix a drifted sampo/release lockfile (pushes)
bun run check                                      # full local gate
```

## Native server SDKs

`sdks/packages.json` owns the native coordinates and independent version
(currently 0.2.1). npm remains one Sampo package; its `/kiota` subpath shares
the existing npm version. Do not publish the raw or fixture-only packages.

1. Change wrappers under `sdks/` and add a Sampo changeset when `/kiota` changes.
2. Require the existing CI plus the complete Kiota SDK validation on the PR.
   `kiota-poc.yml` is manual only: run `gh workflow run kiota-poc.yml --ref <branch>`.
3. Merge, merge the Sampo release PR, and let `release.yml` publish npm via OIDC.
4. Dispatch `kiota-poc.yml` on main at the final release commit
   (`gh workflow run kiota-poc.yml --ref main`) and wait for it to succeed.
5. Dispatch `release-sdks.yml` on main with that validation run ID. It rejects
   stale, failed, PR or unrelated workflow evidence, validates all nine installed
   consumers and artifact hashes, then publishes `server-sdk-v0.2.1` with native
   packages, checksums and validation records. It never re-builds release assets.

Go needs committed source for module discovery. The release workflow adds the
exact verified module ZIP contents to a separate snapshot commit under
`sdks/go` and tags it `sdks/go/v0.2.1`. The main branch keeps generated code in
`.cache`. Go proxy installation must be verified after publishing the tag.
The release is created as a draft, uploaded completely, and then published.
An existing published release is never overwritten.

### Python on PyPI

Register a GitHub Trusted Publisher for `kotp-sdk` under the PyPI owning
account. Use owner `k-otp`, repository `sdk`, workflow `publish-pypi.yml`,
and GitHub environment `pypi`. For the first upload use the account's
[Pending Publishers page](https://pypi.org/manage/account/publishing/).

For each Python release, verify the published native release index, then pass
its tag and SHA-256 to the PyPI workflow:

```sh
gh workflow run publish-pypi.yml --ref main -f tag=server-sdk-v0.2.1 -f index_sha256="$INDEX_SHA256"
```

The workflow checks both distribution filenames and their hashes. On a rerun
it compares existing PyPI files and uploads only missing files. The original
0.2.0 release retains its pinned index digest.

### PHP on Packagist

Publishing a `server-sdk-vX.Y.Z` release starts the
[PHP distribution workflow](https://github.com/k-otp/sdk-php/actions/workflows/sync-release.yml)
after its assets are public. The release starts a separate dispatch run on
`main` so that its environment credentials are available. It waits for the
Composer installation check in the PHP repository. The PHP workflow
checks the archive against the release index, SHA256SUMS and PHP validation
report, then publishes the distribution commit and Composer tag together.

The `php-release-dispatch` environment on `main` holds
`PHP_DISPATCH_CLIENT_ID` (variable) and `PHP_DISPATCH_PRIVATE_KEY` (secret).
The release GitHub App is installed on `k-otp/sdk-php` with Actions write
permission. The destination workflow uses its own token to publish the tag.

To retry the handoff for an existing release:

```sh
gh workflow run dispatch-php.yml --repo k-otp/sdk --ref main -f tag=server-sdk-v0.2.1
```

A replay verifies the existing tag and installs it from public Packagist.
To reconcile all missing tags, run the PHP distribution workflow manually
with the version input empty.

After a native release, the workflow checks the English and Korean public server SDK
guides against the published tag. If a guide still links to an earlier version,
update and deploy the docs site, then rerun the failed guide check.

### Java and Kotlin on Maven Central

The Central coordinate for the organization's `k-otp.dev` domain is
`dev.k-otp:kotp-sdk`. Both languages import `dev.kotp.sdk.KotpClient`.
The downloadable 0.2.1 release uses the historical `dev.kotp` Maven group.
The Central workflow changes only the group of the published POM and signs
the same main, sources and Javadoc JARs as the verified release.

1. In Central Portal, verify `dev.k-otp` using the TXT value issued for
   `k-otp.dev`, and grant the publishing identity access in the organization.
   [Sonatype namespace registration](https://central.sonatype.org/register/namespace/)
2. Configure the `maven-central` GitHub environment for the main branch.
   Store the Portal token's username and password as `CENTRAL_USERNAME` and
   `CENTRAL_PASSWORD`. Store the ASCII-armored signing key and its passphrase
   as `MAVEN_GPG_PRIVATE_KEY` and `MAVEN_GPG_PASSPHRASE`. Upload the public
   key to `keys.openpgp.org` and `keyserver.ubuntu.com` and confirm lookup by
   the full signing fingerprint before the first upload with a new key.
   [Central signing requirements](https://central.sonatype.org/publish/requirements/gpg/)
3. Run the staging workflow for an existing native SDK tag. It verifies the
   GitHub release index and all JVM files, then builds fresh Maven and Gradle
   consumers. The default run only stages the artifacts.
4. After reviewing the coordinate and staging result, dispatch the publisher
   from main. It signs the bundle, waits for Central validation and publication,
   compares the public bytes, and verifies both consumers using Maven Central.

```sh
gh workflow run publish-maven.yml --ref main -f tag=server-sdk-v0.2.1
gh workflow run publish-maven.yml --ref main -f tag=server-sdk-v0.2.1 -f publish=true
```

For automatic publication after future native releases, set the SDK repository
variable `MAVEN_CENTRAL_PUBLISHING` to `true` after completing the first
successful public install check. If a submission times out, inspect the deployment
ID in Central Portal before replaying. A replay checks the published bytes first.

NuGet, RubyGems and pub.dev require publisher setup. Their release assets are
available directly from GitHub Releases.

## Production OpenAPI updates

After a successful production API deployment, the deployer dispatches `sync-openapi.yml` with the SHA-256 of the compact JSON snapshot. The SDK reads the specification from the public API, regenerates the types, and opens or updates the dedicated `automation/deployed-openapi` PR. CI and the multi-language suite run on the proposed change. Review and merge it through the normal release process. A matching specification leaves main untouched.
