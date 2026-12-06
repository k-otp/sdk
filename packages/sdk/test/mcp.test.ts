import { beforeEach, describe, expect, test } from "bun:test";
import {
  DOCS_FULL_TEXT_URL,
  parseDocsFullText,
  readDocsPage,
  resetDocsCache,
  searchDocs,
} from "../src/mcp/docs";
import { createMcpServer } from "../src/mcp/server";
import { MCP_TOOLS } from "../src/mcp/tools";
import { errorEnvelope, issueOutput, json, mockFetch } from "./helpers";

const BASE = "https://api.test/v1";

const DOCS_FIXTURE = [
  "# K-OTP Documentation",
  "",
  "# Language: en",
  "",
  "# Idempotency & retries",
  "",
  "URL: https://docs.k-otp.dev/guides/idempotency",
  "",
  "## An idempotency key is required [#an-idempotency-key-is-required]",
  "",
  "Retry with the same idempotency key.",
  "",
  "```bash",
  "## not a heading",
  "```",
  "",
  "# Language: ko",
  "",
  "# 멱등성과 재시도",
  "",
  "URL: https://docs.k-otp.dev/ko/guides/idempotency",
  "",
  "## 멱등 키는 필수입니다 [#멱등-키는-필수입니다]",
  "",
  "멱등 키 없이 발급할 수 없습니다.",
  "",
].join("\n");

type Message = Record<string, unknown>;

const call = (id: number, name: string, args: unknown): Message => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name, arguments: args },
});

// biome-ignore lint/suspicious/noExplicitAny: test access to JSON-RPC results
const resultOf = (response: unknown): any =>
  (response as { result: unknown }).result;

describe("local MCP server", () => {
  beforeEach(() => resetDocsCache());

  test("negotiates the protocol and lists the same tools as the remote server", async () => {
    const server = createMcpServer({ version: "9.9.9" });
    const init = resultOf(
      await server.handle({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05" },
      }),
    );
    expect(init.protocolVersion).toBe("2024-11-05");
    expect(init.serverInfo).toMatchObject({ name: "k-otp", version: "9.9.9" });

    expect(
      await server.handle({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    ).toBeNull();

    const list = resultOf(
      await server.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    );
    expect(list.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "search_docs",
      "read_docs",
      "issue_otp",
      "verify_otp",
      "get_issue_status",
      "get_issue",
      "list_issues",
      "get_balance",
      "list_credit_ledger",
      "list_templates",
      "get_template",
    ]);
    expect(list.tools[2]).not.toHaveProperty("call");
    expect(MCP_TOOLS).toHaveLength(11);
  });

  test("issues with the configured key and only the declared fields", async () => {
    const { fetch, calls } = mockFetch(() => json(200, issueOutput));
    const server = createMcpServer({
      apiKey: "sk_test_example",
      baseUrl: BASE,
      fetch,
    });
    const result = resultOf(
      await server.handle(
        call(3, "issue_otp", {
          phoneNumber: "010-0000-0000",
          purpose: "login",
          idempotencyKey: "mcp-test-1",
        }),
      ),
    );
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent.issueId).toBe(issueOutput.issueId);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.pathname).toBe("/v1/issue");
    expect(calls[0]?.headers.get("authorization")).toBe(
      "Bearer sk_test_example",
    );
    expect(calls[0]?.body).toEqual({
      phoneNumber: "010-0000-0000",
      purpose: "login",
      idempotencyKey: "mcp-test-1",
    });
  });

  test("reports missing keys, bad arguments and API errors as tool errors", async () => {
    const noKey = resultOf(
      await createMcpServer().handle(call(4, "get_balance", {})),
    );
    expect(noKey.isError).toBe(true);
    expect(noKey.content[0].text).toContain("K_OTP_API_KEY");

    const publicKey = resultOf(
      await createMcpServer({ apiKey: "pk_test_x" }).handle(
        call(5, "get_balance", {}),
      ),
    );
    expect(publicKey.isError).toBe(true);
    expect(publicKey.content[0].text).toContain("sk_");

    const { fetch, calls } = mockFetch(() =>
      errorEnvelope(402, "PAYMENT_REQUIRED", "Insufficient credit"),
    );
    const server = createMcpServer({
      apiKey: "sk_live_x",
      baseUrl: BASE,
      fetch,
    });
    const missing = resultOf(
      await server.handle(
        call(6, "issue_otp", { phoneNumber: "010", purpose: "login" }),
      ),
    );
    expect(missing.content[0].text).toContain("idempotencyKey");
    const extra = resultOf(
      await server.handle(call(7, "get_balance", { appId: "other" })),
    );
    expect(extra.content[0].text).toContain("`appId`");
    expect(calls).toHaveLength(0);

    const paymentRequired = resultOf(
      await server.handle(call(8, "get_balance", {})),
    );
    expect(paymentRequired.isError).toBe(true);
    expect(JSON.parse(paymentRequired.content[0].text)).toMatchObject({
      code: "PAYMENT_REQUIRED",
      status: 402,
    });

    const unknown = await server.handle(call(9, "send_sms", {}));
    expect(unknown).toMatchObject({ error: { code: -32602 } });
  });

  test("searches and reads the docs without a key", async () => {
    const { fetch, calls } = mockFetch(() => new Response(DOCS_FIXTURE));
    const server = createMcpServer({ fetch });
    const search = resultOf(
      await server.handle(
        call(10, "search_docs", { query: "멱등 키", language: "ko" }),
      ),
    );
    expect(search.structuredContent.results[0].url).toBe(
      "https://docs.k-otp.dev/ko/guides/idempotency#멱등-키는-필수입니다",
    );
    const read = resultOf(
      await server.handle(
        call(11, "read_docs", { url: "/guides/idempotency" }),
      ),
    );
    expect(read.content[0].text).toContain("# Idempotency & retries");
    expect(calls.map((request) => request.url.href)).toEqual([
      DOCS_FULL_TEXT_URL,
    ]);
  });
});

describe("docs parsing", () => {
  test("splits pages by language and ignores headings in code fences", () => {
    const pages = parseDocsFullText(DOCS_FIXTURE);
    expect(pages.map((page) => [page.path, page.language])).toEqual([
      ["/guides/idempotency", "en"],
      ["/ko/guides/idempotency", "ko"],
    ]);
    expect(pages[0]?.sections.map((section) => section.heading)).toEqual([
      "An idempotency key is required",
    ]);
    expect(pages[0]?.body).not.toContain("# Language: ko");
    expect(searchDocs(pages, { query: "retry" })[0]?.page).toBe(
      "Idempotency & retries",
    );
    expect(() => readDocsPage(pages, "https://example.com/x")).toThrow();
  });
});
