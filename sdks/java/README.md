# K-OTP server client for Java and Kotlin/JVM

Install the Java 17-compatible SDK from Maven Central. Add this dependency
to your application's `pom.xml`.

```xml
<dependency>
  <groupId>dev.k-otp</groupId>
  <artifactId>kotp-sdk</artifactId>
  <version>0.3.0</version>
</dependency>
```

```java
import dev.kotp.sdk.KotpClient;
try (KotpClient client = new KotpClient(System.getenv("K_OTP_SECRET_KEY"))) {
    var balance = client.balance();
}
```

Kotlin/JVM uses the same artifact. The [Kotlin guide](../kotlin/README.md)
includes the Gradle dependency.

```kotlin
import dev.kotp.sdk.KotpClient

KotpClient(System.getenv("K_OTP_SECRET_KEY")).use { client ->
    val balance = client.balance()
}
```

This synchronous server client uses `sk_` keys and returns Gson JSON values.
Methods: `issue`, `verify`, `status`, `issues`, `issueDetail`, `creditLedger`,
`balance`, `templates`, `templateDetail`. Issue/verify take a `JsonObject`.
List queries accept `limit`, `cursor`, ISO 8601 `createdFrom`/`createdTo`, and
`verificationStatus` or `entryType`. Phone numbers and codes are strings.

Text and Once (since 0.3.0): `textIssue`, `textVerify`, `onceIssue`, `onceConfirm`. They need a live `sk_` key with
their own scopes and have no test mode. `textIssue` and `onceIssue` also require
`idempotencyKey`. See [Text and Once](../README.md#text-and-once).

Issue requires a trimmed nonempty ASCII `idempotencyKey`, at most 128 characters.
The same key is sent in header and body. Automatic retries are disabled.
`new KotpClient.RequestOptions(headers, true)` allows one issue retry
after an explicit HTTP 503 response. Other operations never automatically retry.
Authentication and idempotency headers cannot be replaced.

`KotpClient.KotpApiException` exposes HTTP `status`, JSON `envelope`, `requestId`,
`retryAfterMs` and lowercase `headers`. `KotpTransportException.outcome` is
`"unknown"`; an issue may have reached the server before a timeout. Reconcile
using the original key instead of starting a new operation.

The constructor accepts `baseUrl` and `timeoutMs` (default 10000). HTTPS and
loopback HTTP are supported. Requests to another origin and redirects are
rejected. Close the client to release its connection pool. Kotlin callers
should schedule blocking I/O on a suitable dispatcher. This release
does not yet cover Android or Kotlin Multiplatform.
