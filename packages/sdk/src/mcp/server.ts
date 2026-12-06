/**
 * Transport-agnostic JSON-RPC handler of the local K-OTP MCP server. The
 * stdio entry point (`cli.ts`) feeds it one message at a time.
 */
import { isOtpApiError } from "../core/errors";
import { createOtpServerClient, type OtpServerClient } from "../server/client";
import {
  DOCS_ORIGIN,
  type DocsLanguage,
  DocsNotFoundError,
  DocsUnavailableError,
  loadDocsPages,
  readDocsPage,
  searchDocs,
} from "./docs";
import {
  type ApiTool,
  type DocsTool,
  findMcpTool,
  listMcpToolDefinitions,
  McpToolArgumentError,
  normalizeToolArguments,
} from "./tools";

/** Newest first; the first entry is offered when the client asks for an unknown version. */
export const MCP_SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];

const INSTRUCTIONS = [
  "K-OTP issues 6-digit verification codes, delivers them to a mobile number by KakaoTalk AlimTalk, and verifies them.",
  "Docs tools need no key. API tools use the K-OTP secret key this server was started with: an `sk_test_` key works only with magic test numbers and sends nothing; a live `sk_` key sends real messages and spends credits.",
  "Send a code only when the person who owns the number asked for it. Every `issue_otp` call needs an `idempotencyKey`: reuse it unchanged on retries, and use a new one only when the person asks to resend.",
  "A verified code shows the person received a message sent to that number; it is not identity verification.",
].join("\n");

const MISSING_KEY_MESSAGE =
  "This tool needs a K-OTP secret key. Start the server with K_OTP_API_KEY (or " +
  "K_OTP_TEST_SECRET_KEY for test mode, K_OTP_SECRET_KEY with --live) set to an " +
  "`sk_test_` or `sk_` key from the console (https://app.k-otp.dev) or a Creem " +
  "Agentic Marketplace purchase.";

type JsonRpcId = string | number;

export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId | null; result: unknown }
  | {
      jsonrpc: "2.0";
      id: JsonRpcId | null;
      error: { code: number; message: string };
    };

type ToolCallResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

export type McpServerOptions = {
  /** `sk_` or `sk_test_` key for the API tools. Docs tools work without one. */
  apiKey?: string | undefined;
  /** API base URL; defaults to `https://api.k-otp.dev/v1`. */
  baseUrl?: string | undefined;
  /** `fetch` used for the API and the docs (tests). */
  fetch?: typeof fetch | undefined;
  /** Version reported in `serverInfo`. */
  version?: string | undefined;
};

export type McpServer = {
  /** Handles one JSON-RPC message; `null` for notifications and client responses. */
  handle: (message: unknown) => Promise<JsonRpcResponse | null>;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isJsonRpcId = (value: unknown): value is JsonRpcId =>
  typeof value === "string" ||
  (typeof value === "number" && Number.isFinite(value));

const errorResponse = (
  id: JsonRpcId | null,
  code: number,
  message: string,
): JsonRpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });

const textResult = (text: string, isError = false): ToolCallResult => ({
  content: [{ type: "text", text }],
  ...(isError ? { isError: true } : {}),
});

const toStructured = (value: unknown): Record<string, unknown> =>
  isPlainObject(value) ? value : { result: value };

export const createMcpServer = (options: McpServerOptions = {}): McpServer => {
  const fetcher = options.fetch;
  let client: OtpServerClient | undefined;
  let clientError: string | undefined;
  const apiKey = options.apiKey?.trim();
  if (apiKey) {
    try {
      client = createOtpServerClient({
        apiKey,
        ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
        ...(fetcher ? { fetch: fetcher } : {}),
      });
    } catch (error) {
      clientError = error instanceof Error ? error.message : String(error);
    }
  }

  const callDocsTool = async (
    tool: DocsTool,
    args: Record<string, unknown>,
  ): Promise<ToolCallResult> => {
    try {
      const pages = await loadDocsPages(fetcher);
      if (tool.name === "read_docs") {
        return textResult(readDocsPage(pages, String(args.url)));
      }
      const language: DocsLanguage = args.language === "ko" ? "ko" : "en";
      const results = searchDocs(pages, {
        query: String(args.query),
        language,
        ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
      });
      const text =
        results.length === 0
          ? `No matching sections. Try other words, or read ${DOCS_ORIGIN}/llms.txt for the page list.`
          : results
              .map(
                (hit) =>
                  `## ${hit.page}${hit.section ? ` > ${hit.section}` : ""}\n${hit.url}\n\n${hit.snippet}`,
              )
              .join("\n\n---\n\n");
      return {
        content: [{ type: "text", text }],
        structuredContent: { results },
      };
    } catch (error) {
      if (
        error instanceof DocsNotFoundError ||
        error instanceof DocsUnavailableError
      ) {
        return textResult(error.message, true);
      }
      throw error;
    }
  };

  const callApiTool = async (
    tool: ApiTool,
    args: Record<string, unknown>,
  ): Promise<ToolCallResult> => {
    if (!client) {
      return textResult(clientError ?? MISSING_KEY_MESSAGE, true);
    }
    try {
      const result = await tool.call(client, args);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: toStructured(result),
      };
    } catch (error) {
      if (isOtpApiError(error)) {
        return textResult(JSON.stringify(error.toJSON(), null, 2), true);
      }
      if (error instanceof TypeError) {
        // SDK argument checks (for example a malformed idempotency key).
        return textResult(error.message, true);
      }
      throw error;
    }
  };

  const callTool = async (
    params: Record<string, unknown>,
  ): Promise<ToolCallResult | { error: { code: number; message: string } }> => {
    const name = params.name;
    if (typeof name !== "string") {
      return { error: { code: -32602, message: "`name` must be a string" } };
    }
    const tool = findMcpTool(name);
    if (!tool) {
      return { error: { code: -32602, message: `Unknown tool: ${name}` } };
    }
    let args: Record<string, unknown>;
    try {
      args = normalizeToolArguments(tool, params.arguments);
    } catch (error) {
      if (error instanceof McpToolArgumentError) {
        return textResult(error.message, true);
      }
      throw error;
    }
    return tool.kind === "docs"
      ? callDocsTool(tool, args)
      : callApiTool(tool, args);
  };

  const handle = async (message: unknown): Promise<JsonRpcResponse | null> => {
    if (!isPlainObject(message) || message.jsonrpc !== "2.0") {
      return errorResponse(null, -32600, "Invalid JSON-RPC message");
    }
    if (typeof message.method !== "string") {
      return "result" in message || "error" in message
        ? null
        : errorResponse(
            isJsonRpcId(message.id) ? message.id : null,
            -32600,
            "Missing method",
          );
    }
    if (!("id" in message) || message.id === undefined) {
      return null;
    }
    if (!isJsonRpcId(message.id)) {
      return errorResponse(null, -32600, "Invalid id");
    }
    const id = message.id;
    const params = isPlainObject(message.params) ? message.params : {};

    switch (message.method) {
      case "initialize": {
        const requested = params.protocolVersion;
        const protocolVersion =
          typeof requested === "string" &&
          MCP_SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
            ? requested
            : MCP_SUPPORTED_PROTOCOL_VERSIONS[0];
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: {
              name: "k-otp",
              title: "K-OTP",
              version: options.version ?? "0.0.0",
              websiteUrl: "https://k-otp.dev",
            },
            instructions: INSTRUCTIONS,
          },
        };
      }
      case "ping":
        return { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return {
          jsonrpc: "2.0",
          id,
          result: { tools: listMcpToolDefinitions() },
        };
      case "tools/call": {
        const outcome = await callTool(params);
        return "error" in outcome
          ? errorResponse(id, outcome.error.code, outcome.error.message)
          : { jsonrpc: "2.0", id, result: outcome };
      }
      default:
        return errorResponse(id, -32601, `Method not found: ${message.method}`);
    }
  };

  return { handle };
};
