# K-OTP server SDKs

Choose your language to install the K-OTP server client. All clients require an
`sk_` secret key and support every public API operation: issue, verify,
status, issue lists/detail, credit ledger, balance, templates/list detail, and
[Text and Once](#text-and-once).
Keep secret keys on your server, and phone numbers and verification codes as strings.

| Language | Package | Guide | Tested runtime |
| --- | --- | --- | --- |
| C# | `KOtp.Sdk` | [.NET](dotnet/README.md) | .NET 8 |
| Java | `dev.k-otp:kotp-sdk` | [Java](java/README.md) | JDK 21 |
| Kotlin/JVM | same Java JAR | [Kotlin/JVM](kotlin/README.md) | Kotlin 2.5.0 / JDK 21 |
| PHP | `k-otp/sdk` | [PHP](php/README.md) | PHP 8.4 |
| Go | `github.com/k-otp/sdk/sdks/go` | [Go](go/README.md) | Go 1.27 |
| Python | `kotp-sdk` | [Python](python/README.md) | Python 3.13 |
| Ruby | `kotp_sdk` | [Ruby](ruby/README.md) | Ruby 3.3 |
| Dart | `kotp_sdk` | [Dart](dart/README.md) | Dart 3.14, server IO |
| TypeScript | `@k-otp/sdk/kiota` | [TypeScript](typescript/README.md) | Node 20.19 / 22 / 24 / 26 |

Native SDKs have independent versions from npm (`0.3.0` requires K-OTP API
2.0.0 or later, see below). TypeScript shares the version of `@k-otp/sdk`.
Install the PHP SDK with `composer require k-otp/sdk` from
[Packagist](https://packagist.org/packages/k-otp/sdk) and the Python SDK with `python -m pip install kotp-sdk` from
[PyPI](https://pypi.org/project/kotp-sdk/). Go is installed from its version tag.
Java and Kotlin/JVM share [one Maven Central artifact](https://central.sonatype.com/artifact/dev.k-otp/kotp-sdk).
You can also download native packages and verify them against `SHA256SUMS` from
[GitHub Releases](https://github.com/k-otp/sdk/releases/tag/server-sdk-v0.3.0).

Responses are native JSON values. Issue requires a trimmed, nonempty ASCII
`idempotencyKey` of at most 128 characters; the same value is sent in header
and body. Automatic retries are disabled. The explicit issue retry option
allows one retry after HTTP 503 using the same body and key. Verification is
never automatically retried. A timeout has an unknown outcome; reconcile the
original issue rather than starting one with a new key.

API errors expose HTTP status, the `defined`, `code`, `status`, `message`, `data`
envelope, request ID and retry delay in milliseconds. List methods accept cursor
pages and ISO 8601 date/status/type filters. Each guide describes the native
method names, options and connection lifetime.

These clients are for servers. For browser/public-key, framework and UI
integrations, use the [JavaScript SDK](../packages/sdk/README.md). Kotlin/JVM
uses the Java API; Android and Kotlin Multiplatform are not covered by this release.

## Text and Once

New in `0.3.0`, which is generated from K-OTP API 2.6.0. The person texts you, and the API checks the sending number:
**Text** at sign-up for a number you already asked for, **Once** for one entry per
number in a campaign without asking for the number.

| Operation | Java, Kotlin, PHP, Dart | C# | Go | Python, Ruby | TypeScript |
| --- | --- | --- | --- | --- | --- |
| `POST /v1/text/issue` | `textIssue` | `TextIssueAsync` | `TextIssue` | `text_issue` | `text.issue` |
| `POST /v1/text/verify` | `textVerify` | `TextVerifyAsync` | `TextVerify` | `text_verify` | `text.verify` |
| `POST /v1/once/issue` | `onceIssue` | `OnceIssueAsync` | `OnceIssue` | `once_issue` | `once.issue` |
| `POST /v1/once/confirm` | `onceConfirm` | `OnceConfirmAsync` | `OnceConfirm` | `once_confirm` | `once.confirm` |

- Use a live `sk_` key with the scopes `otp:text:issue`, `otp:text:verify`,
  `otp:once:issue` and `otp:once:confirm` as needed, for an app with an approved
  service name. Test keys are refused with 403.
- Inputs use the API's JSON names: `phoneNumber`, `purpose` (`"signup"`) and
  `idempotencyKey` for Text; optional `campaignId`, `endsAt` and `idempotencyKey`
  for Once; `issueId` for `text/verify` and `once/confirm`.
- Show `action.destination` and `action.body` to the person, who sends that text.
  Check the result when they say it is sent. Never poll.
- The explicit 503 retry option covers `issue` only. To retry these operations,
  send the same `idempotencyKey` or `issueId` again.
- The reason of a 409 or 503 is in the envelope's `data.reason`.

The meaning of each result and error is the same in every language: see the
[server reference](../docs/reference/server.md#text-and-once).

## Migrating from 0.1.x

Version `0.2.0` and later require K-OTP API 2.0.0 or later:

- `channel` accepts only `"alimtalk"` (also the default). Leave it out; an
  explicit `"sms"` is rejected with a 400 whose `data.code` is
  `CHANNEL_NOT_SUPPORTED`. SMS remains only as the automatic fallback of a
  failed AlimTalk delivery (`smsFallback`), and issue lists can still report
  `sms` as the delivered channel after a fallback.
- `webOtp` is gone from requests and responses. A request that still sets it
  to anything but `false` is rejected with 400 `WEB_OTP_NOT_SUPPORTED`.
- A template without an approved AlimTalk code cannot be issued: 400
  `TEMPLATE_NOT_AVAILABLE`; its `channelSupport` is empty. Templates that can be
  issued report `["alimtalk"]`.
- `messageType` is deprecated and ignored.
- The per-call `origin` request option is removed from every native client
  (it only bound `webOtp`): drop it from issue options, or from
  `RequestOptions` in Java/Kotlin (constructor is now
  `RequestOptions(headers, retry503)`), C# (`new RequestOptions(headers,
  retry503)`) and Go. TypeScript (`@k-otp/sdk/kiota`) follows the npm
  package's version, so its `origin` option stays, deprecated, until the next
  major version of `@k-otp/sdk`.

These codes arrive in the `data` of the API error each client exposes, as
described in its guide.
