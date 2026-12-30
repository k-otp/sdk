---
npm/@k-otp/sdk: minor
---

Text tells when the code came from another number than the one to check. `text.verify` resolves with `senderMismatch: true` next to `verified: false`, `isTextSenderMismatch(resultOrError)` (from `@k-otp/sdk/server` and `@k-otp/sdk/text`) also reads it from a `receive_expired` error, and `createTextFlow` has it in its state. `mountTextVerification` then asks for the right phone, with the new texts `mismatch` and `expiredMismatch`. A `source` of your own may answer with `senderMismatch`. Needs API 2.8.0; with an older API nothing changes.
