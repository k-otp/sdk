---
npm/@k-otp/sdk: minor
---

The local MCP server (`npx @k-otp/sdk mcp`) now builds its API tools from the `x-mcp-tool` metadata of the K-OTP OpenAPI document, the same source as the remote server at `https://api.k-otp.dev/mcp`, so both always list the same tools. Read tools are listed in API order (`list_issues` before `get_issue`, `list_credit_ledger` before `get_balance`), and argument descriptions follow the API documentation; tool names, arguments and behaviour are unchanged.
