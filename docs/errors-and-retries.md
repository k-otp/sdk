# Errors, retries and idempotency

## Error shape

All SDK methods reject with `OtpApiError`:

| Field | Meaning |
| --- | --- |
| `code` | Normalized code (table below). |
| `status` | HTTP status, or `0` when no HTTP response was received (timeout, network, abort, opaque redirect). |
| `message` | Server message (whitespace collapsed, at most 300 characters; an HTML error page of a gateway or proxy is never used), or a descriptive client message. Meant for logs, not for end users: show your own text per `code` and reason (the UI components do). |
| `requestId` | `X-Request-Id` response header (sent on every API response, exposed to allowed browser origins), else `request-id` / `cf-ray`. Captured for every HTTP response, including error pages, empty bodies and malformed success bodies. Include it in support requests. |
| `data` | Error payload. For some 400s: `{ code: "TEST_NUMBER_REQUIRED" \| "TEST_NUMBER_IN_LIVE_MODE" \| "CHANNEL_NOT_SUPPORTED" \| "TEMPLATE_NOT_AVAILABLE" \| "WEB_OTP_NOT_SUPPORTED" \| "PHONE_NUMBER_NOT_MOBILE" }` (`OtpBadRequestData`). For 402: `{ code: "INSUFFICIENT_CREDIT" \| "OVERDRAFT_LIMIT_EXCEEDED" \| "TRIAL_DAILY_LIMIT_EXCEEDED", resetAt? }`. For 429: `{ limit: "perKey" \| "perIp" \| "perPhone" \| "perKeyDaily" \| "perOrgDaily" \| "testModeDaily", policy: "key" \| "platform", retryAfterMs }` (`OtpRateLimitedData`). A plain-text body without the API envelope (from a proxy) is kept here as a bounded string; an HTML page is dropped. |
| `retryAfterMs` | Wait before retrying, in ms: the body's `data.retryAfterMs` (exact), else the `Retry-After` header (seconds or HTTP date), else `data.retryAfter` (seconds). Set on every 429 and on 503 when the server sends a wait. |
| `retryAfterSeconds` | The `Retry-After` header as sent, when it is a number of seconds. |
| `defined` | The API envelope's `defined`: `true` for an error documented for the operation. `undefined` without an envelope. |
| `retryable` | `true` for the codes marked below. |
| `cause` | The underlying error (e.g. the fetch `TypeError`). |

| Code | HTTP | Retryable | Typical cause |
| --- | --- | --- | --- |
| `BAD_REQUEST` | 400 (or 413, a body over the API's limit) | no | Invalid input, missing/invalid idempotency key (also raised client-side before any request), header/body key mismatch. A test key with a real number (`data.code: "TEST_NUMBER_REQUIRED"`) or a live key with a test number (`"TEST_NUMBER_IN_LIVE_MODE"`); see [test mode](./test-mode.md#errors-specific-to-test-mode). `channel: "sms"` (`"CHANNEL_NOT_SUPPORTED"`), a template without an approved AlimTalk code (`"TEMPLATE_NOT_AVAILABLE"`), a `webOtp` other than `false` (`"WEB_OTP_NOT_SUPPORTED"`) or, from API 2.3.0, a Korean landline `phoneNumber` (area code `02`, `031`-`033`, `041`-`044`, `051`-`055` or `061`-`064`, also as `+82`; from API 2.3.1 any `02`-`06x` number except `050x`, which adds unassigned area codes such as `039` and premium-rate `060`) that can receive neither KakaoTalk nor SMS (`"PHONE_NUMBER_NOT_MOBILE"`, also with test keys: it is checked before test mode; `070`, `050x`, `080` and `15xx`/`16xx`/`18xx` numbers are not rejected by this check); read it with `getIssueRequestErrorCode(error)`. |
| `UNAUTHORIZED` | 401 | no | Missing, malformed, revoked or unknown key. |
| `PAYMENT_REQUIRED` | 402 | no | Not enough credit in your wallet (`data.code`; from API 1.4.0 the wallet is shared by every app of your organization). Top up, then issue again. |
| `FORBIDDEN` | 403 | no | Missing scope, `pk_` key on a server-only operation, or `Origin` not in the key's allowlist. A test key on Text or Once (`data.reason: "test_key_unsupported"`). |
| `NOT_FOUND` | 404 | no | Unknown issue/template for this app. For Text and Once, the request is no longer available: start again with a new key. |
| `CONFLICT` | 409 | no | Idempotency key reused with a different payload, or the replayed issue was since replaced. For Text and Once, `data.reason` names the cause, such as `insufficient_balance` (top up, then retry the same request); see [the table](./reference/server.md#retries). |
| `TOO_MANY_REQUESTS` | 429 | yes | A rate limit of the API key on `issue`/`verify`, or for test keys also on reads and the daily test budgets (see [rate limits](#rate-limits-429)); honor `retryAfterMs`. |
| `INTERNAL_SERVER_ERROR` | 500, other 5xx | yes | Unexpected server error. |
| `SERVICE_UNAVAILABLE` | 502, 503, 504 | yes | Dependency or gateway unavailable, or an earlier attempt with the same idempotency key is still being resolved. |
| `TIMEOUT` | 0 (or 408) | yes | No response within `timeoutMs`. |
| `NETWORK_ERROR` | 0 | yes | DNS/TLS/connection failure, or a CORS rejection in browsers, most often a `pk_` key used from an origin that is not in its `allowedOrigins` (see below). |
| `ABORTED` | 0 | no | Your `AbortSignal` fired. |
| `UNKNOWN` | any | no | Anything else: an unexpected status, a redirect (3xx, never followed), or a success response that is empty, not JSON or lacks the documented fields. For `issue` this outcome is **ambiguous** when `status` is `0` or 2xx/3xx; see [ambiguous outcomes](#ambiguous-issue-outcomes). |

### The specific reason

`error.code` is the HTTP-level category; the API names the specific cause
in `data`. `getOtpErrorReason(error)` returns it for any error: `data.code`
of a 4xx (`PHONE_NUMBER_NOT_MOBILE`, `TEST_NUMBER_REQUIRED`,
`TEMPLATE_NOT_AVAILABLE`, `INSUFFICIENT_CREDIT`,
`TRIAL_DAILY_LIMIT_EXCEEDED`, ...), `data.limit` of a 429 (`perPhone`,
`perIp`, `perKey`, ...) or `data.reason` of a Text or Once error
(`insufficient_balance`, `service_paused`, ...), else `undefined`. A reason a newer API version adds
is returned as is (only identifier-like values count), so handle the ones
you know and fall back to `error.code`:

```ts
import { getOtpErrorReason, isOtpApiError } from "@k-otp/sdk";

if (isOtpApiError(error)) {
  switch (getOtpErrorReason(error)) {
    case "PHONE_NUMBER_NOT_MOBILE":
      return showPhoneError("Enter a mobile number (010-...).");
    case "perPhone":
      return showError("Too many codes to this number. Try again later.");
    default:
      log(error.code, getOtpErrorReason(error), error.requestId);
      return showError(messageFor(error.code));
  }
}
```

The UI components already do this (see
[UI: errors](./ui.md#errors)), and `describeOtpError` in `@k-otp/sdk/ui`
returns the same mapping for a custom UI.

Configuration mistakes (missing `apiKey`, a key without the `sk_` prefix in
`@k-otp/sdk/server`, an `sk_` key in a browser, no `fetch`, a `baseUrl` that is
not HTTPS, see [getting started](./getting-started.md#configuration-reference))
throw `TypeError` instead.

## `NETWORK_ERROR` in the browser, but the same call works with curl

That is almost always the `pk_` key's Origin allowlist. For a browser
`Origin` not listed in `allowedOrigins`, the API sends no CORS headers, the
browser blocks the response and the SDK can only report `NETWORK_ERROR`
(`status: 0`, no `requestId`; in browsers the message includes a hint). Add
the page origin to the key exactly: scheme + host + port, no path, no
trailing slash (`http://localhost:5173` differs from `http://127.0.0.1:5173`
and from `https://localhost:5173`). Details:
[security](./security.md#troubleshooting-network_error-in-the-browser-but-it-works-with-curl).

## Idempotency for `issue`

`issue` sends a real message (AlimTalk, or SMS as the fallback) and reserves credit, so it must be
safe to retry. The SDK requires an `idempotencyKey` on every call:

1. Create one key per logical "send a code" action with
   `createIdempotencyKey()` (or your own unique id, 1-128 visible ASCII
   characters).
2. **Persist it before calling `issue`** (component state, session, database
   row) together with the pending action.
3. On any retry of that action, send **the same key**. The API replays the
   original result without sending or charging again.
4. Mint a new key only when the user deliberately asks for a new code. Issuing
   again for the same phone number and purpose replaces the previous code
   (`verify` on the old `issueId` then returns `reasonCode: "REPLACED"`).

Why this matters: after a `TIMEOUT`, `NETWORK_ERROR` or `503`, the SDK cannot
know whether the message was sent. Retrying with a new key can deliver a second
message and debit twice. Retrying with the same key is always safe:

- same key + same payload -> the original response (or `503` while the first
  attempt is still being resolved; keep retrying with backoff),
- same key + different payload -> `409 CONFLICT` (a bug in your code: the key
  must identify exactly one request).

The SDK sends the key as both the `Idempotency-Key` header and the body
`idempotencyKey` field; the API requires them to match.

For the user-facing side (buttons, cooldowns, messages) see
[issue -> verify UX](./issue-verify-ux.md). The adapters' flow helpers apply
these idempotency rules automatically.

## Ambiguous `issue` outcomes

An `issue` call is **ambiguous** when the request may have reached the API but
you did not get a usable answer. Retry the same input with the **same
idempotency key**; the API replays the original result without sending or
charging again. An ambiguous outcome is any of:

- `TIMEOUT`, `NETWORK_ERROR`, `ABORTED`, or another `retryable` code (429, 5xx);
- `UNKNOWN` with `status` `0`, or with a 2xx/3xx `status`: the response was a
  redirect (the SDK never follows redirects, so the request may already have
  been processed), or a success whose body is empty (including 204), is not
  JSON, or lacks `issueId`.

Definitive failures (400, 401, 402, 403, 404, 409 and other 4xx) mean the
request was rejected: mint a new key for the next attempt.

`isAmbiguousIssueError(error)` (exported from `@k-otp/sdk`) applies exactly
this rule. The headless flow helpers use it to decide whether to keep the key,
and the UI shows `error.sendUncertain` for it; use it when you manage the key
yourself:

```ts
import { createIdempotencyKey, isAmbiguousIssueError, isOtpApiError } from "@k-otp/sdk";

let key = createIdempotencyKey("login");
try {
  await otp.issue({ phoneNumber, purpose: "login", idempotencyKey: key });
  key = createIdempotencyKey("login"); // success: the next send is a new attempt
} catch (error) {
  // Ambiguous: keep `key` and retry the same input. Otherwise mint a new key.
  if (!isOtpApiError(error) || !isAmbiguousIssueError(error)) key = createIdempotencyKey("login");
}
```

`UNKNOWN` is not `retryable`, so the generic recipe below does not retry it
by itself: for `issue`, check `isAmbiguousIssueError` instead of (or in
addition to) `error.retryable`. Note that `UNKNOWN` with `status` `0` also
covers some failures that happen before any request is sent; retrying them
with the same key is harmless.

## Retry recipe

The SDK does not retry automatically, so you stay in control of user-visible
side effects. A reasonable policy:

```ts
import { isAmbiguousIssueError, isOtpApiError } from "@k-otp/sdk";

async function issueWithRetry(otp, input, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await otp.issue(input); // same input.idempotencyKey every time
    } catch (error) {
      // For issue, `isAmbiguousIssueError` also covers UNKNOWN (redirects, unreadable success bodies).
      if (!isOtpApiError(error) || !isAmbiguousIssueError(error) || attempt >= attempts) throw error;
      const backoff = error.retryAfterMs ?? Math.min(8000, 500 * 2 ** attempt);
      await new Promise((r) => setTimeout(r, backoff + Math.random() * 250));
    }
  }
}
```

### Recovering a verification

Each incorrect `verify` submission uses an attempt. If a response is lost,
keep the challenge pending. On the backend, look up the `issueId` you saved
for this session, phone number and purpose when you issued the code. Use a
secret key with the `otp:status` scope to call `getStatus({ issueId })`.
Complete the pending challenge only when the returned issue and purpose match
and `verificationStatus === "verified"`. If the lookup fails or the status
is still outstanding, keep access pending and let the user check again or
request a new code.

`verified: false` with `ALREADY_VERIFIED` means the code has already been
consumed. That response alone cannot authorize a login. Once the backend has
recorded success for this challenge, return the stored result on repeat submits.

## Rate limits (429)

Since API 1.3.1, `issue` and `verify` enforce the API key's rate-limit
policy. `pk_` keys also get a platform default for the rules they do not set,
and every key is capped at a platform ceiling. An exceeded rule rejects with
`TOO_MANY_REQUESTS` (429), a `Retry-After` header (whole seconds, rounded up)
and this error data:

```ts
import { isOtpApiError, type OtpRateLimitedData } from "@k-otp/sdk";

if (isOtpApiError(error) && error.code === "TOO_MANY_REQUESTS") {
  const data = error.data as OtpRateLimitedData | undefined;
  data?.limit;        // "perKey" (issue and verify), "perIp" / "perPhone" (issue only),
                      // test keys: "perKeyDaily", "perOrgDaily" / "testModeDaily" (issue only)
  data?.policy;       // "key" (your key's own policy) or "platform" (default or ceiling)
  error.retryAfterMs; // data.retryAfterMs (exact ms), else Retry-After
}
```

- Wait `error.retryAfterMs` before retrying (the recipe above does). Fall
  back to a default only when it is missing, e.g. a 429 from a proxy in
  front of the API.
- Rejected requests do not count against the limit, and a rejected `verify`
  does not use up a verification attempt. Retry `issue` with the same
  idempotency key.
- Repeated `policy: "key"` rejections on legitimate traffic mean the key's
  own limits are too tight; `policy: "platform"` means a platform default
  or ceiling applied.
- Test keys (`pk_test_`/`sk_test_`) use a fixed platform policy instead:
  `perKey` 120/minute and `perKeyDaily` 5,000/day per operation (issue,
  verify and reads), plus daily test issue budgets per organization
  (`perOrgDaily`) and platform-wide (`testModeDaily`) that reset at 00:00 UTC.
  See [test mode](./test-mode.md#limits).
- The flow helpers turn the wait into a cooldown: on `send` the resend
  cooldown (`cooldownRemainingMs`), on `verify` a separate verify cooldown
  (`verifyCooldownRemainingMs`, `canVerify: false`). See
  [issue -> verify UX](./issue-verify-ux.md).

## Verification results are not errors

`verify` resolves (HTTP 200) with `verified: false` and one of:

| `reasonCode` | Meaning | Suggested UX |
| --- | --- | --- |
| `MISMATCH` | Wrong code; one attempt consumed. | Show `attemptsRemaining`. |
| `MAX_ATTEMPTS` | No attempts left. | Offer a new code (new idempotency key). |
| `EXPIRED` | Code expired (default 3 minutes). | Offer a new code. |
| `REPLACED` | A newer code was issued for this phone + purpose. | Ask for the latest code. |
| `ALREADY_VERIFIED` | The issue was already consumed. | Return a recorded success for this challenge, or recover a lost response as described above. |
| `NOT_FOUND` | Unknown `issueId` for this app. | Restart the flow. |

## Timeouts and cancellation

- `timeoutMs` (default 10 s) applies per request; override per call with
  `{ timeoutMs }`. The budget also covers resolving an asynchronous `apiKey`
  function: a resolver that is slower than the timeout rejects with `TIMEOUT`
  although no HTTP request was sent (for `issue` that is still treated as
  ambiguous, which is safe: retrying with the same key sends it once).
- Pass `{ signal }` to cancel (for example when a component unmounts); the
  promise rejects with `ABORTED`.
