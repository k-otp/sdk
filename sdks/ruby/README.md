# K-OTP server client for Ruby

Install the release gem:

```sh
gem install --local kotp_sdk-0.2.0.gem
```

```ruby
require 'kotp_sdk'
client = KOtp::Client.new(ENV.fetch('K_OTP_SECRET_KEY'))
balance = client.balance
```

This server client uses an `sk_` key and returns JSON values as Hash/Array/scalars.
Methods: `issue`, `verify`, `status`, `issues`, `issue_detail`, `credit_ledger`,
`balance`, `templates`, `template_detail`. Input hashes use API JSON names;
symbol keys also work. List filters accept `limit`, `cursor`, ISO 8601
`createdFrom`/`createdTo`, and `verificationStatus` or `entryType`. Keep phone
numbers and codes as strings.

Issue requires a trimmed nonempty ASCII `idempotencyKey` up to 128 characters.
The same key is sent in header and body. Automatic retries are disabled.
`client.issue(input, retry503: true)` permits one retry following an explicit
HTTP 503 response. Other operations never automatically retry. Per-call
`headers` may be provided; authentication and idempotency
headers cannot be replaced.

`KOtp::ApiError` exposes HTTP `status`, JSON `envelope`, `request_id`,
`retry_after_ms` and lowercase `headers`. `TransportError#outcome` is `'unknown'`:
a timed-out issue may have reached the server. Reconcile with the original key
instead of starting a new operation.

`timeout_ms` defaults to 10000. `base_url` accepts HTTPS or loopback HTTP for
local tests. Redirect middleware is not installed and requests to another
origin are rejected. Ruby 3.3 or newer is required. Version 0.2.0 installs a process-wide
Kiota JSON compatibility hook. Use its pinned runtime versions when sharing a
process with other Kiota clients.
