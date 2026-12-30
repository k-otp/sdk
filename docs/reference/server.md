# `@k-otp/sdk/server` reference

Server-side client for the [K-OTP](https://api.k-otp.dev) Korean OTP API, in
the `server` subpath of [`@k-otp/sdk`](../../packages/sdk/README.md). Works in
Node.js (>= 20.19), Bun, Deno and edge runtimes (Cloudflare Workers, Vercel
Edge) with an **`sk_` secret key**.

Covers every public `/v1` operation: issue, verify, status, issue history,
credit ledger, balance, templates, and [Text and Once](#text-and-once). It shares the error model and transport
of the core client (`@k-otp/sdk`) and re-exports its common helpers.

## Install

```bash
npm install @k-otp/sdk
```

No framework is needed: React, Vue and Svelte are optional peer dependencies
of `@k-otp/sdk` and are never loaded by `@k-otp/sdk/server`.

### Server only: the `browser` export condition

`@k-otp/sdk/server` must never end up in a browser bundle (it needs an `sk_`
key). Bundlers that build for browsers (Vite, webpack, esbuild, Rollup,
Metro, ...) resolve it with the `browser` export condition, which maps to a
stub with the same exports: the constants are the plain public values, and
every function (including the `OtpApiError` constructor) throws an error
explaining that `@k-otp/sdk/server` was resolved for a browser. The bundle
still builds, but the server client is not in it, and the first call fails
loudly. (The stub has no load-time side effects, so the package can stay
`sideEffects: false` and the failure never depends on what a bundler drops.)

Server runtimes whose bundlers also set `browser` resolve the real client
because their own condition is matched first: `workerd` / `worker`
(Cloudflare Workers: wrangler, `@cloudflare/vite-plugin`), `edge-light`
(Vercel / Next.js Edge) and `deno`. Node.js, Bun, Deno and the default Node
SSR builds (Next.js server, Vite SSR, SvelteKit, Nuxt) do not set `browser`
and are unaffected.

If server code throws the "resolved with the `browser` export condition"
error, the build used browser conditions:

- **Vite SSR with `ssr.target: "webworker"`** (for example a Worker built
  with Vite but without the Cloudflare plugin) uses Vite's client
  conditions (`module`, `browser`, ...). Add a server condition:

  ```ts
  // vite.config.ts
  export default defineConfig({
    ssr: {
      target: "webworker",
      resolve: { conditions: ["workerd", "worker", "module", "browser"] },
    },
  });
  ```

  or build Workers with `@cloudflare/vite-plugin`, which sets `workerd` /
  `worker` itself.
- **Tests of server code in a DOM environment** (Jest or Vitest with
  jsdom/happy-dom) may resolve `browser` too: run them in a `node`
  environment, or set the export conditions (Jest:
  `testEnvironmentOptions: { customExportConditions: ["node"] }`; Vitest:
  `resolve.conditions: ["node"]`), and pass `dangerouslyAllowBrowser: true`
  if `window` and `document` exist.

## Quick start

```ts
import { createIdempotencyKey, createOtpServerClient, isOtpApiError } from "@k-otp/sdk/server";

const otp = createOtpServerClient({ apiKey: process.env.K_OTP_SECRET_KEY! });

// Persist this key with the pending sign-up and reuse it on retries.
const idempotencyKey = createIdempotencyKey("signup");

try {
  const { issueId } = await otp.issue({
    phoneNumber: "01012345678",
    purpose: "signup",
    templateId: "otp_signup_kr",
    idempotencyKey,
  });
  const status = await otp.getStatus({ issueId });
  console.log(status.overallStatus); // in_progress | delivered | delivery_failed | ...
} catch (error) {
  if (isOtpApiError(error) && error.code === "PAYMENT_REQUIRED") {
    // error.data.code: INSUFFICIENT_CREDIT | OVERDRAFT_LIMIT_EXCEEDED
  }
  throw error;
}
```

Cloudflare Workers:

```ts
export default {
  async fetch(request: Request, env: { K_OTP_SECRET_KEY: string }) {
    const otp = createOtpServerClient({ apiKey: env.K_OTP_SECRET_KEY });
    return Response.json(await otp.getBalance());
  },
};
```

## API

`createOtpServerClient(options)` accepts the same options as
`createOtpClient` (`@k-otp/sdk`) plus `dangerouslyAllowBrowser`:

| Option | Default | |
| --- | --- | --- |
| `apiKey` | required | `sk_...` secret key, or a (possibly async) function resolved before every request. |
| `baseUrl` | `https://api.k-otp.dev/v1` | Must include `/v1`. HTTPS only; plain HTTP just for loopback hosts (`localhost`, `*.localhost`, `127.0.0.0/8`, `::1`). |
| `allowInsecureHttp` | `false` | Development/test only: accept plain `http://` on any host (the key is sent unencrypted). A custom `fetch` does not lift the HTTPS rule. |
| `timeoutMs` | `10000` (10 s) | Per request; `0` disables. Override per call with `{ timeoutMs }`. |
| `fetch` | `globalThis.fetch` | Custom fetch (tests, proxies, instrumentation). |
| `headers` | | Extra headers; `authorization` cannot be overridden. |
| `hooks` | | Telemetry hooks, see [`@k-otp/sdk`](../../packages/sdk/README.md#telemetry). |
| `dangerouslyAllowBrowser` | `false` | See below. |

- The key must start with `sk_`. Anything else (a `pk_` public key, a key
  without a prefix, a `Bearer ...` string) is refused with a `TypeError`, at
  construction for string keys and before the request (no I/O) for lazily
  resolved keys. Surrounding whitespace is trimmed.
- Constructing the client where `window` and `document` exist throws, because
  an `sk_` key must never reach a browser. `dangerouslyAllowBrowser: true` is
  meant for jsdom-style tests only.

| Method | HTTP | Notes |
| --- | --- | --- |
| `issue(input)` | `POST /v1/issue` | `idempotencyKey` required (validated before the request). |
| `verify(input)` | `POST /v1/verify` | Wrong codes resolve with `verified: false` + `reasonCode`. |
| `getStatus({ issueId })` | `GET /v1/status` | `overallStatus`, delivery + verification state. Recently issued ids may report `pending_lookup` for up to 60 s. |
| `listIssues(query?)` | `GET /v1/issues` | One page (`items`, `nextCursor?`). Filters: `limit` (1-100), `cursor`, `verificationStatus`, `createdFrom`, `createdTo`. |
| `iterateIssues(query?, options?)` | `GET /v1/issues` | `AsyncGenerator` over all items, following `nextCursor`. |
| `getIssue({ issueId })` | `GET /v1/issues/{issueId}` | Billing status and attempt counters. |
| `listCreditLedger(query?)` | `GET /v1/credit-ledger` | One page of the wallet ledger. Filters: `limit`, `cursor`, `entryType`, `createdFrom`, `createdTo`. See [Credit wallet](#credit-wallet-organization-wide). |
| `iterateCreditLedger(query?, options?)` | `GET /v1/credit-ledger` | `AsyncGenerator` over all entries. |
| `getBalance()` | `GET /v1/balance` | Credit balance (`currency: "CREDIT"`) plus `walletId`, `walletScope`, `organizationId?`. See [Credit wallet](#credit-wallet-organization-wide). |
| `listTemplates()` | `GET /v1/templates` | Whitelisted templates + `defaultTemplateId`. `channelSupport` is `["alimtalk"]`, or `[]` while the template has no approved AlimTalk code (then `issue` rejects it with `TEMPLATE_NOT_AVAILABLE`). |
| `getTemplate({ templateId })` | `GET /v1/templates/{templateId}` | Includes the `variables` schema for `templateVariables`. |
| `text.issue(input)` | `POST /v1/text/issue` | Ask for a text from a mobile number. `idempotencyKey` required. See [Text and Once](#text-and-once). |
| `text.verify({ issueId })` | `POST /v1/text/verify` | `verified: false` while no matching text has arrived, with `senderMismatch: true` when the code came from another number. |
| `once.issue(input)` | `POST /v1/once/issue` | Start one campaign entry. `idempotencyKey` required. |
| `once.confirm({ issueId })` | `POST /v1/once/confirm` | `status`: `pending`, `accepted` (with `entryId`) or `duplicate`. |

Every method takes an optional last argument `{ signal?, timeoutMs? }`; the
iterators additionally accept `maxPages`.

### Pagination

```ts
for await (const issue of otp.iterateIssues({ verificationStatus: "verified", limit: 100 })) {
  console.log(issue.issueId, issue.billingStatus);
}

// Or page by page with the generic helpers:
import { paginatePages } from "@k-otp/sdk/server";
for await (const page of paginatePages((q) => otp.listCreditLedger(q), { entryType: "debit" })) {
  console.log(page.items.length);
}
```

Cursors are opaque and bound to the endpoint that issued them; keep the same
filters while paging (the helpers do this for you). Breaking out of a
`for await` loop stops fetching.

### Credit wallet (organization-wide)

From API 1.4.0 credit is held per **organization**, not per app: every app of
an organization spends from, and is topped up into, one shared wallet.

```ts
const wallet = await otp.getBalance();
wallet.balance;        // credits left in the wallet shared by all apps
wallet.currency;       // "CREDIT"
wallet.appId;          // the app of the key you called with (not the wallet owner)
wallet.walletScope;    // "organization" (shared) | "app" (legacy per-app wallet) | "test"
wallet.walletId;       // "org:<organizationId>" | "app:<appId>" | "test:<appId>"
wallet.organizationId; // set when walletScope is "organization"
```

- `balance` is the **whole organization's** balance, so it can drop between two
  calls because of another app's issues.
- `listCreditLedger` / `iterateCreditLedger` return the wallet's `credit` and
  `clawback` entries plus only **the calling app's** `debit` and `refund`
  entries. Other apps' debits are not listed, so `balanceAfter` (always the
  wallet balance) can change by more than `amountDelta` between two entries.
- A ledger entry's optional `appId` is its attribution: always the calling app
  for `debit` / `refund`, and on a `credit` / `clawback` only when the purchase
  was attributed to an app.
- `walletId`, `walletScope`, `promoBalance` and `promoNextExpiry` are always
  sent by the current API but stay typed optional in `GetBalanceResult` (an
  API older than 1.4.0 did not send the wallet fields) until the next major
  version of the SDK; `OtpBalanceOutput` from `@k-otp/sdk/contract` has them
  required.
- `PAYMENT_REQUIRED` (402) on `issue` now means the organization wallet is out
  of credit. No new error codes were added.
- With an `sk_test_` key (API 1.9.0+) the real wallet is never read:
  `getBalance()` returns a fixed simulated balance (`walletScope: "test"`,
  `walletId: "test:<appId>"`, `balance: 1000000`, `mode: "test"`) and
  `listCreditLedger()` an empty page. See [test mode](../test-mode.md).

### Text and Once

API 2.6.0+. The person texts you, and the API checks the sending number and the
message. No code is sent to them.

- **Text** (`otp.text`) checks a Korean mobile number at sign-up or on an inquiry.
- **Once** (`otp.once`) accepts one entry per mobile number in a campaign,
  without asking for the number.

What you need:

- A live `sk_` key with the operation's own scope: `otp:text:issue`,
  `otp:text:verify`, `otp:once:issue`, `otp:once:confirm`. Keys do not get these
  scopes by default. Never put an `sk_` key in a browser or app. A page without a
  server can check a number with a `pk_` key instead: see
  [Check a number by text](../text.md). Once is server only.
- Prepaid Text and Once balance. It is separate from the credit wallet, so
  `getBalance()` does not show it. One unit is used by the first successful
  `text.verify` or the first `accepted` entry, and by nothing else.

There is no test mode: `sk_test_` keys get 403 (`test_key_unsupported`), and
`createMockTransport()` does not simulate these operations.

#### Text

```ts
const { issueId, action } = await otp.text.issue({
  phoneNumber: "01012345678", // 010 and eight digits
  purpose: "signup",          // or "contact" (API 2.7.0+)
  idempotencyKey,             // persist it and reuse it on every retry
});
if (action?.type === "compose_text") {
  showInstructions(action.destination, action.body); // the person sends exactly this text
}

// When the person says the text is sent:
const { verified } = await otp.text.verify({ issueId });
```

- Save `issueId` on your server with the session that started it.
- The text must arrive within 180 seconds (`receiveExpiresAt`). Call
  `text.verify` within 600 seconds after it arrives.
- `verified: false` means that no matching text has arrived yet. Let the person
  check again; never poll.
- `senderMismatch: true` next to it (API 2.8.0+) means that the exact code arrived
  from another number than the one you asked for. Say so, for example "The text
  came from another number. Send it from the phone whose number you entered." The
  same `issueId` can still pass while its time lasts, and no unit is used. After that,
  409 `receive_expired` carries the same field in `error.data`.
  `isTextSenderMismatch(resultOrError)` reads both. The API never tells which number
  it was.
- Show your service name and the purpose next to the text, and tell people never
  to send a code they received somewhere else.
- Do not use it to sign someone in, reset a password or approve a payment. It shows which number sent the text. It is not real-name verification.

#### Once

```ts
const { issueId, action } = await otp.once.issue({
  campaignId: "winter-2027",         // set it on your server; same value for everyone
  endsAt: "2027-03-01T00:00:00Z",    // optional UTC deadline; same value on every issue
  idempotencyKey,
});

// On the final submission:
const result = await otp.once.confirm({ issueId });
if (result.status === "accepted") {
  await saveEntry(result.entryId); // unique key: give the benefit once per entryId
}
```

- `pending`: no matching text yet, nothing is recorded. `duplicate`: the number
  already has an entry in this campaign.
- With `endsAt`, a number can enter once until that time. Without it, once in a
  rolling 30 days from the accepted entry.
- Without `campaignId`, all entries of the app share one group.

#### Retries

- A replay with the same `idempotencyKey` returns the same answer, with `action`
  until `receiveExpiresAt` (API 2.7.0+; before, only until the text arrived). It
  does not tell whether the text arrived. Without `action` nobody should send a
  text any more, but one that was sent in time can still be checked.
- `text.verify` and `once.confirm` return the same final result for 24 hours,
  then 404.
- `action.type` can also be `"simulate"`, which is reserved. The live API never
  returns it; do not open a message app for it.

| Error | `getOtpErrorReason(error)` | What to do |
| --- | --- | --- |
| 403 `FORBIDDEN` | `test_key_unsupported` or none | Use a live `sk_` key with the scope. |
| 404 `NOT_FOUND` | none | The request is no longer available to this app. Start again with a new key. |
| 409 `CONFLICT` | `insufficient_balance` | Top up, then retry with the same key or `issueId`. |
| 409 `CONFLICT` | `receive_expired`, `confirm_expired` | The time is over. Start again with a new key. |
| 409 `CONFLICT` | `idempotency_conflict`, `campaign_conflict` | The same key or campaign was used with different input. Fix the request. |
| 409 `CONFLICT` | `campaign_closed` | The campaign's `endsAt` has passed. |
| 429 `TOO_MANY_REQUESTS` | the limit, such as `perApp`, `perKey` or `perIssue` | Wait `retryAfterMs`. |
| 503 `SERVICE_UNAVAILABLE` | `service_paused` or none | Wait `retryAfterMs`, then retry with the same key or `issueId`. With `service_paused` the call changed nothing; without it the outcome may be unknown. |

### Errors

Rejections are `OtpApiError` with the same codes, `status`, `requestId`,
`data` and `retryAfterMs` as the core client. `issue` and `verify` are rate-limited
per API key: an exceeded limit rejects with `TOO_MANY_REQUESTS` (429,
retryable), `retryAfterMs` and `data: { limit, policy, retryAfterMs }`
(`OtpRateLimitedData`). Test keys are also limited per day on every
operation (`perKeyDaily`) and by daily test issue budgets (`perOrgDaily`,
`testModeDaily`). A test key with a real phone number, or a live key with a
test number, rejects with `BAD_REQUEST` and `data.code`
(`getTestNumberErrorCode`). A request for direct SMS (`channel: "sms"`), a
template without an approved AlimTalk code or a `webOtp` option (the first and
the last are deprecated in the SDK types) rejects with
`BAD_REQUEST` and `data.code` `CHANNEL_NOT_SUPPORTED`,
`TEMPLATE_NOT_AVAILABLE` or `WEB_OTP_NOT_SUPPORTED`, and from API 2.3.0 a
Korean landline number with `PHONE_NUMBER_NOT_MOBILE`
(`getIssueRequestErrorCode`). `getOtpErrorReason(error)` returns the
specific reason of any error (`data.code` of a 4xx, `data.limit` of a 429,
`data.reason` of a Text or Once error).
See
[errors and retries](../errors-and-retries.md).

## Runtime notes

- **Node.js >= 20.19** is required. The SDK talks to the API through oRPC,
  whose packages are ESM-only; the CommonJS build (`require("@k-otp/sdk/server")`)
  therefore relies on `require()` of ES modules, which is enabled by default
  from Node.js 20.19 (and 22.12). ESM consumers (`import`) work on any
  supported Node.js version, Bun, Deno and edge runtimes.
- The default timeout is **10 seconds** per request (`DEFAULT_TIMEOUT_MS`).
  A timeout rejects with `TIMEOUT`; for `issue` that outcome is ambiguous, so
  retry with the same idempotency key. The budget includes resolving an async
  `apiKey`. Redirects are never followed and an unreadable success body
  rejects with `UNKNOWN`: also ambiguous for `issue`, see
  [errors and retries](../errors-and-retries.md#ambiguous-issue-outcomes).

## Scope

The client covers exactly the operations of the public OpenAPI document
(`spec/openapi.json`); nothing outside it is part of this SDK.

## License

MIT
