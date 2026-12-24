# K-OTP server client for PHP

Install the server client from [Packagist](https://packagist.org/packages/k-otp/sdk).

```sh
composer require k-otp/sdk
```

```php
require __DIR__ . '/vendor/autoload.php';

use KOtp\KotpClient;
$client = new KotpClient(getenv('K_OTP_SECRET_KEY'));
$balance = $client->balance();
```

This synchronous server client uses an `sk_` key. Responses use `stdClass` for
JSON objects and arrays for JSON lists, preserving empty objects. Methods:
`issue`, `verify`, `status`, `issues`, `issueDetail`, `creditLedger`, `balance`,
`templates`, `templateDetail`. Inputs are arrays with API JSON property names.
List filters accept `limit`, `cursor`, ISO 8601 `createdFrom`/`createdTo` and
`verificationStatus` or `entryType`. Phone numbers and codes remain strings.

Text and Once (since 0.3.0): `textIssue`, `textVerify`, `onceIssue`, `onceConfirm`. They need a live `sk_` key with
their own scopes and have no test mode. `textIssue` and `onceIssue` also require
`idempotencyKey`. See [Text and Once](../README.md#text-and-once).

Issue requires a trimmed nonempty ASCII `idempotencyKey` up to 128 characters;
the client sends the same key in header and body. Automatic retries are
disabled. `['retry503'=>true]` in issue options permits one retry following
an explicit HTTP 503 response. Other operations never automatically retry.
Options also accept `headers`; authentication and
idempotency headers cannot be replaced.

Catch `KotpApiError` for HTTP `status`, JSON `envelope`, `requestId`,
`retryAfterMs` and lowercase `headers`. `KotpTransportError.outcome` is
`'unknown'`; a timed-out issue may have reached the server. Reconcile with
the original idempotency key instead of starting a new operation.

The constructor accepts `baseUrl` and `timeoutMs` (default 10000). HTTPS and
loopback HTTP are supported. Redirects and requests to another origin are
rejected. This release requires PHP 8.2 or later; additional supported
versions and production network environments remain under evaluation.
