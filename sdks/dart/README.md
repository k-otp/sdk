# K-OTP server client for Dart

Extract the local `kotp-sdk-dart-0.3.0.tar.gz` archive and add its directory as
a Pub path dependency named `kotp_sdk` (version `0.3.0`).

```dart
import 'package:kotp_sdk/kotp_sdk.dart';
final client = KotpClient(secretKey);
try {
  final balance = await client.balance();
} finally {
  client.close();
}
```

This server client uses an `sk_` key. Responses are ordinary JSON values.
Methods: `issue`, `verify`, `status`, `issues`, `issueDetail`, `creditLedger`,
`balance`, `templates`, `templateDetail`. Input maps use API JSON names. List
queries accept `limit`, `cursor`, ISO 8601 `createdFrom`/`createdTo`, and
`verificationStatus` or `entryType`. Keep phone numbers and codes as strings.

Text and Once (since 0.3.0): `textIssue`, `textVerify`, `onceIssue`, `onceConfirm`. They need a live `sk_` key with
their own scopes and have no test mode. `textIssue` and `onceIssue` also require
`idempotencyKey`. See [Text and Once](../README.md#text-and-once).

Issue requires a trimmed nonempty ASCII `idempotencyKey` up to 128 characters.
The same key is sent in header and body. Automatic retries are disabled.
`RequestOptions(retry503:true)` permits one issue retry following an explicit
HTTP 503 response. Other operations never automatically retry. Options accept
custom `headers`; authentication and idempotency headers
cannot be replaced. List methods take options as their second positional
argument; other methods use the named `options` argument.

`KotpApiError` exposes HTTP `status`, JSON `envelope`, `requestId`,
`retryAfterMs` and lowercase `headers`. `KotpTransportError.outcome` is
`'unknown'`; a timed-out issue may have reached the server. Reconcile using the
original key instead of starting a new operation. Timeout does not prove that
the remote operation was cancelled.

`timeoutMs` defaults to 10000. `baseUrl` accepts HTTPS or loopback HTTP for local
tests. Redirects and requests to another origin are rejected. The client owns
its HTTP transport, including a supplied test transport; call `close()` when
finished. Supported runtime: Dart 3.9 on server IO.
