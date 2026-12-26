---
npm/@k-otp/sdk: minor
---

Adds `@k-otp/sdk/text`: check a Korean mobile number by a text that the visitor sends, from a page with a `pk_` key (K-OTP API 2.7.0). `mountTextVerification()` is a finished screen for any site, with a QR code on computers, a link to the messaging app on phones, and Korean and English texts. `createTextClient()` and `createTextFlow()` are for a screen of your own, and `dist/k-otp-text.iife.min.js` (`window.KOtpText`) for static pages. With a `pk_` key only the visitor's browser learns the result, and the visitor can change it: if an account or a benefit depends on it, keep calling `text` of `@k-otp/sdk/server`, which can also drive the same screen. Text accepts the purpose `contact` next to `signup`. Once stays server only. See the [guide](https://github.com/k-otp/sdk/blob/main/docs/text.md).
