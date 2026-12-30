# Check a number by text

The visitor sends you a short text, and the API checks which number it came
from. No code is sent to them. `@k-otp/sdk/text` does this in the page with a
`pk_` key (K-OTP API 2.7.0+), for forms on sites without a server of their own.

Use it to check the number on an inquiry, quote or booking form.

## Before you start

- **The result stays in the browser.** With a `pk_` key only the visitor's
  browser learns the result, and the visitor can change it. If an account, a
  coupon or anything else of value depends on the check, call `text` of
  [`@k-otp/sdk/server`](./reference/server.md#text-and-once) on your server.
- Do not use it to sign someone in, reset a password or approve a payment. It
  shows which number sent the text. It is not real-name verification.
- You need a live `pk_` key with the `otp:text:issue` and `otp:text:verify`
  scopes, the exact origin of the page in the key's allowed origins, and a prepaid
  Text and Once balance. The app needs no approved service name.
- There is no test mode: you need a real phone. The first successful check of a
  request uses one unit of the balance. A check that finds no text, a request
  that runs out and a repeated answer use none.
- The visitor's carrier may charge for the text.

## A finished screen

```ts
import { createTextClient, mountTextVerification } from "@k-otp/sdk/text";
import "@k-otp/sdk/ui/theme.css"; // optional

const form = document.querySelector<HTMLFormElement>("#inquiry")!;
const submitButton = form.querySelector<HTMLButtonElement>("[type=submit]")!;
submitButton.disabled = true; // until the number is checked

const check = mountTextVerification(document.querySelector("#number-check")!, {
  source: createTextClient({ apiKey: "pk_..." }),
  serviceName: "Acme", // the name visitors know you by
  purpose: "contact", // or "signup"
  phoneInput: form.elements.namedItem("phone") as HTMLInputElement, // your field; leave it out to get one
  onChange: (state) => {
    submitButton.disabled = state.phase !== "verified";
  },
});
```

On a computer it shows a QR code, on a phone a button that opens the messaging
app with the text filled in. The visitor sends the text and presses the check
button. Nothing is sent or checked on its own, and nothing polls. The QR code is
drawn in the page, so the number and the code go to no other service.

| Option | Default | |
| --- | --- | --- |
| `source` | required | `createTextClient(...)`, or [your own functions](#with-your-own-server) |
| `serviceName` | required | Shown with the purpose above the code. People check it before they send. |
| `purpose` | required | `"signup"` or `"contact"`. It only changes the wording. |
| `phoneInput` | a field of its own | The phone field of your form. Korean mobile numbers that start with 010. |
| `locale` | `"ko"` | `"ko"`, `"en"`, or `"auto"` to follow `<html lang>` |
| `messages` | | Your wording for any key of `TEXT_MESSAGES` |
| `onChange(state)` | | After every change, not for the first state (`idle`) |

It returns `getState()`, `reset()` (start over, for example after your form was
sent) and `destroy()`. When the number in the field changes after the check, also
by a reset of the form, the state goes back to `idle`. If your code sets the
field itself, compare `state.phoneNumber` with the value that you send.

The parts carry `data-k-otp` attributes and work without
[the theme](./ui.md#theme) too.

### In a static page

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@k-otp/sdk@2.8.0/dist/ui/theme.css" />
<div id="number-check"></div>
<script src="https://cdn.jsdelivr.net/npm/@k-otp/sdk@2.8.0/dist/k-otp-text.iife.min.js"></script>
<script>
  KOtpText.mountTextVerification(document.getElementById("number-check"), {
    source: KOtpText.createTextClient({ apiKey: "pk_..." }),
    serviceName: "Acme",
    purpose: "contact",
  });
</script>
```

Pin an exact version and add [Subresource Integrity](./security.md#cdn-usage).

### In React, Vue or Svelte

Mount it once the element exists and destroy it with the component. In React:

```tsx
useEffect(() => {
  const check = mountTextVerification(ref.current!, options);
  return () => check.destroy();
}, []);
```

Use `onMounted` / `onBeforeUnmount` in Vue and `onMount` in Svelte.

## With your own server

`source` can be two functions that call your server, which holds the `sk_` key
and keeps the API's `issueId`. The screen stays the same, and your server knows
the result.

```ts
const post = async (path: string, body: object) => {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
};

mountTextVerification(container, {
  serviceName: "Acme",
  purpose: "signup",
  source: {
    // Answer with receiveExpiresAt and action, exactly as the API returned them,
    // and with an issueId of your own for this attempt.
    issue: (input) => post("/api/number/start", input),
    // Gets that issueId back. Answer with { verified }, and with
    // { verified: false, expired: true } when the API says receive_expired,
    // confirm_expired or 404. Add senderMismatch: true when
    // isTextSenderMismatch(answer) of @k-otp/sdk/server is true.
    verify: ({ issueId }) => post("/api/number/check", { issueId }),
  },
});
```

On your server:

- Give every attempt a random ID and save it with the visitor's session, the
  number, the purpose and the API's `issueId`. A session with one saved attempt is
  not enough: with two tabs open, one tab would get the other's result.
- In `check`, look the ID up within the visitor's session only.
- `input.idempotencyKey` comes from the browser. Do not pass it on as it is: make
  the API's key from it together with the session, for example with an HMAC, so
  that nobody can repeat another visitor's request.
- After `verified: true`, save the number of that attempt in the session. Use that
  one, not the number in the submitted form, and use it once.

## A screen of your own

`createTextFlow(source)` holds the state without any DOM:

```ts
const flow = createTextFlow(createTextClient({ apiKey: "pk_..." }));
flow.subscribe(() => render(flow.getState()));

await flow.start({ phoneNumber: "01012345678", purpose: "contact" });
await flow.check(); // when the visitor says the text is sent
```

| State | |
| --- | --- |
| `phase` | `idle`, `starting`, `waiting`, `checking`, `verified`, `expired` |
| `phoneNumber` | the number being checked |
| `message` | `destination` and `body` of the text to send, until its time is up |
| `remainingMs` | time left to send it, 180 seconds at most; at `0` a text that was sent in time can still be checked |
| `pending` | the last check found no matching text yet |
| `senderMismatch` | the last check found that the code came from another number |
| `error` | `OtpApiError` of the last call |

When `senderMismatch` is `true`, say so instead of "not yet": "The text came from
another number. Send it from the phone whose number you entered." (Korean:
"다른 번호에서 문자가 왔어요. 입력한 번호의 휴대폰에서 보내 주세요.") While `phase` is
`waiting` the same text can still pass. Once it is `expired`, offer a new code. The
API never tells which number the text came from. Needs API 2.8.0; the finished
screen does this for you.

Actions resolve with the state and never reject for API errors. A `start()` after
a failure repeats the same request, so it never opens a second one. Show your
service name and the purpose next to the text, and tell people never to send a
code they received somewhere else.

## Limits

A `pk_` key has default limits per key, per IP address and per phone number. The
errors are the ones in the
[server reference](./reference/server.md#retries), with `perIp` and `perPhone`
as further reasons of a 429. The finished screen keeps its buttons off for as
long as the API asks for. On a screen of your own, wait `error.retryAfterMs`.
