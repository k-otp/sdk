---
npm/@k-otp/sdk: patch
---

Adds the `k-otp` command with a local MCP server for AI agents: `npx -y @k-otp/sdk mcp` runs it over stdio. It offers the same tools as the remote server at `https://api.k-otp.dev/mcp`: docs search and reading without a key, and `issue_otp`, `verify_otp`, status, history, balance, ledger and template tools that call the public `/v1` operations with the key from `K_OTP_API_KEY`, `K_OTP_TEST_SECRET_KEY` or (with `--live`) `K_OTP_SECRET_KEY`. See `docs/mcp.md`. The library subpaths are unchanged.
