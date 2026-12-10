# K-OTP server client for Kotlin/JVM

Java and Kotlin/JVM share the same Maven Central artifact. Add Maven Central
to your Gradle repositories and the SDK to your application's dependencies.

```kotlin
repositories { mavenCentral() }
dependencies { implementation("dev.k-otp:kotp-sdk:0.2.1") }
```

For Maven, follow the [Java installation guide](../java/README.md).

```kotlin
import dev.kotp.sdk.KotpClient

KotpClient(System.getenv("K_OTP_SECRET_KEY")).use { client ->
    val balance = client.balance()
}
```

Calls are synchronous and return Gson JSON values. Schedule blocking I/O on an
appropriate dispatcher. `KotpClient.KotpApiException` exposes `status`, `envelope`,
`requestId`, `retryAfterMs` and `headers`. `KotpTransportException.outcome` is
`"unknown"` after a transport failure; reconcile the original issue with the same
idempotency key. Automatic retries are disabled; the explicit issue retry option
allows one HTTP 503 retry with the same payload.

Validated with Kotlin 2.5.0 and JDK 21. Android and Kotlin Multiplatform are
outside this release's support scope. See the Java guide for all methods,
idempotency validation, options and connection lifetime.
