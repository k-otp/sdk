# K-OTP server client for TypeScript

```sh
bun add @k-otp/sdk
```

Import the Kiota client from `@k-otp/sdk/kiota` on Node 20.19 or newer.
It shares the version of the main package and includes ESM and CommonJS output.

```ts
import { KotpClient, KotpApiError, KotpTransportError } from "@k-otp/sdk/kiota";

const client = new KotpClient({ apiKey: process.env.K_OTP_SECRET_KEY! });
const issue = await client.issue({ phoneNumber: "01000000000", purpose: "login", idempotencyKey: "example-send" });
const result = await client.verify({ issueId: issue.issueId, code: "000000" });
if (!result.verified) console.log(result.reasonCode, result.attemptsRemaining);
```

This server client accepts `sk_` keys. Keep keys in server environment variables.
Responses are ordinary JSON values. `issue` returns `Promise<IssueResult>` and
`verify` returns `Promise<VerifyResult>`. Both types are exported from
`@k-otp/sdk/kiota` and use the same contract as the core SDK. Timestamp fields
such as `expiresAt` and `verifiedAt` are RFC 3339 strings. The client provides `issue(input)`,
`verify(input)`, `status(issueId)`, `issues(query)`, `issueDetail(issueId)`,
`creditLedger(query)`, `balance()`, `templates()` and `templateDetail(templateId)`.
Pass the API's JSON property names in inputs and queries. Preserve phone numbers
and verification codes as strings. Cursor pages are requested with `issues({cursor})`.

Text and Once: `text.issue(input)`, `text.verify({issueId})`, `once.issue(input)`
and `once.confirm({issueId})`. They need a live `sk_` key with their own scopes and
have no test mode. Both `issue` methods also require `idempotencyKey`. See
[Text and Once](../README.md#text-and-once).

`issue` requires a nonempty ASCII `idempotencyKey` of up to 128 characters.
The client trims surrounding whitespace and sends the same key in body and
header. Reuse the key when checking an uncertain operation; do not invent a new
key merely because the first request timed out.

Automatic retries are disabled. To allow exactly one retry after an explicit
HTTP 503 response, pass `{retry503: true}` to `issue`. Verification is never
automatically retried. Optional request settings also accept custom
`headers`; authentication and idempotency headers are managed by the client.
The `origin` setting is deprecated (it only bound `webOtp`, which K-OTP API
2.x no longer offers) and is still sent as the `Origin` header of `issue`.

`KotpApiError` exposes `status`, `envelope` (`defined`, `code`, `status`, `message`,
`data`), `requestId`, `retryAfterMs` and lowercase `headers`. `KotpTransportError`
has `outcome: "unknown"`: the server may have processed the request. Other
configuration/programming errors retain their original type.

The default request timeout is 10 seconds. Set `timeoutMs` in the constructor.
An HTTPS `baseUrl` may be supplied; loopback HTTP is supported for local tests.
Redirects and requests to another origin are rejected before credentials leave
the configured origin. A supplied `fetch` implementation must honor the signal
and redirect settings. Supported runtimes: Node 20.19, 22, 24 and 26.
