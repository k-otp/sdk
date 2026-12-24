---
npm/@k-otp/sdk: minor
---

Targets K-OTP API 2.6.0 (`OPENAPI_VERSION` is now `2.6.0`) and adds Text and Once to `@k-otp/sdk/server` and `@k-otp/sdk/kiota`. The person texts you, and the API checks the sending number: `text.issue` / `text.verify` check a Korean mobile number at sign-up, and `once.issue` / `once.confirm` accept one entry per number in a campaign without asking for the number. Call them from your server with a live `sk_` key that has the new scopes (`otp:text:issue`, `otp:text:verify`, `otp:once:issue`, `otp:once:confirm`), for an app with an approved service name. They use a prepaid balance separate from credits and have no test mode, so `sk_test_` keys and `createMockTransport()` do not cover them. See the [server reference](https://github.com/k-otp/sdk/blob/main/docs/reference/server.md#text-and-once).
