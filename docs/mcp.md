# MCP server for AI agents

K-OTP has an MCP (Model Context Protocol) server, so an AI agent can read the
K-OTP docs and call the API as tools. There are two ways to connect, with the
same tools:

| Server | Use it when |
| --- | --- |
| Remote, `https://api.k-otp.dev/mcp` (Streamable HTTP) | Your client can send an `Authorization` header (Claude Code, Cursor, VS Code, most agent frameworks). |
| Local, `npx -y @k-otp/sdk mcp` (stdio) | Your client only runs local commands, or you keep keys in environment variables. |

The docs tools work without a key. The API tools use one K-OTP secret key:
start with an `sk_test_` key, which accepts only test phone numbers, sends
nothing and spends nothing ([test mode](./test-mode.md)). A live `sk_` key
sends real messages and spends credits.

## Tools

| Tool | What it does |
| --- | --- |
| `search_docs`, `read_docs` | Search the documentation and read a page as Markdown (no key) |
| `issue_otp` | `POST /v1/issue`: send a code. `idempotencyKey` is required |
| `verify_otp` | `POST /v1/verify`: check the code the person typed |
| `get_issue_status`, `get_issue`, `list_issues` | Issue status and history |
| `get_balance`, `list_credit_ledger` | Credit balance and ledger |
| `list_templates`, `get_template` | Message templates |

Only the listed arguments are accepted. The tools run the same `/v1`
operations as the SDK, with the same keys, scopes, rate limits, idempotency
and billing.

Both servers build the API tools from the `x-mcp-tool` extension that each
operation carries in the [OpenAPI document](https://api.k-otp.dev/openapi/v1.json):
the tool name, description, behaviour hints and arguments. A local server
from an SDK release lists the tools of the API version it was built from.

## Remote server

Claude Code:

```bash
claude mcp add --transport http k-otp https://api.k-otp.dev/mcp \
  --header "Authorization: Bearer $K_OTP_TEST_SECRET_KEY"
```

Other clients (`mcp.json` style; Claude Code expands `${VAR}` in `.mcp.json`, other clients may need the key written in):

```json
{
  "mcpServers": {
    "k-otp": {
      "type": "http",
      "url": "https://api.k-otp.dev/mcp",
      "headers": { "Authorization": "Bearer ${K_OTP_TEST_SECRET_KEY}" }
    }
  }
}
```

Leave the header out to use only the docs tools.

## Local server

```json
{
  "mcpServers": {
    "k-otp": {
      "command": "npx",
      "args": ["-y", "@k-otp/sdk", "mcp"],
      "env": { "K_OTP_TEST_SECRET_KEY": "sk_test_..." }
    }
  }
}
```

Requires Node.js 20.19 or later. The key comes from the environment:

| Variable | Used |
| --- | --- |
| `K_OTP_API_KEY` | First, when set (an `sk_` or `sk_test_` key) |
| `K_OTP_TEST_SECRET_KEY` | By default |
| `K_OTP_SECRET_KEY` | With `mcp --live`, or when no test key is set |
| `K_OTP_API_BASE_URL` | API base URL (default `https://api.k-otp.dev/v1`) |

These are also the names a Creem Agentic Marketplace purchase returns. The
server logs only to stderr and prints whether it runs with a test key, a live
key or no key.

## Rules the tools carry

The tool descriptions tell the agent to:

- send a code only when the person who owns the number asked for one, to the
  number they entered, and never send unsolicited, bulk or marketing messages;
- create one idempotency key per "send me a code" action and reuse it
  unchanged on retries; issue again with a new key only when the person asks
  to resend;
- verify only codes the person typed, and never log or store them;
- treat a verified code as proof the person received a message sent to that
  number, not as identity verification.

Your MCP client should still ask before running `issue_otp` with a live key.
`issue_otp` and `verify_otp` are marked as non-read-only tools, and
`issue_otp` as open-world, so most clients ask by default.
