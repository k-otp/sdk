---
npm/@k-otp/sdk: minor
---

`getOtpErrorReason(error)` also returns the `data.reason` of a 4xx or 503 error, such as `insufficient_balance` or `service_paused` from Text and Once. `OtpApiError` gains two optional fields: `defined` (the API envelope's own flag) and `retryAfterSeconds` (the `Retry-After` header as sent). Existing fields and results are unchanged.
