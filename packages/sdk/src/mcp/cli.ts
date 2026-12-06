/**
 * `k-otp` command of `@k-otp/sdk` (Node.js >= 20.19).
 *
 *   npx -y @k-otp/sdk mcp          local MCP server over stdio
 *
 * Key selection for the API tools: `K_OTP_API_KEY`, else (with `--live`)
 * `K_OTP_SECRET_KEY`, else `K_OTP_TEST_SECRET_KEY`, else `K_OTP_SECRET_KEY`.
 * Without a key only the docs tools work. Messages are newline-delimited
 * JSON-RPC on stdin/stdout; nothing else is ever written to stdout.
 */
import { createMcpServer, type JsonRpcResponse } from "./server";

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  stdin: AsyncIterable<string | Uint8Array> & {
    setEncoding(encoding: string): void;
  };
  stdout: { write(chunk: string): boolean };
  stderr: { write(chunk: string): boolean };
  exitCode: number | undefined;
};

declare const __K_OTP_SDK_VERSION__: string;

const VERSION =
  typeof __K_OTP_SDK_VERSION__ === "string" ? __K_OTP_SDK_VERSION__ : "0.0.0";

const USAGE = `Usage: k-otp mcp [--live]

Runs the K-OTP MCP server over stdio for AI agents.

Environment:
  K_OTP_API_KEY           sk_ or sk_test_ key (takes precedence)
  K_OTP_TEST_SECRET_KEY   sk_test_ key, used by default (test mode, sends nothing)
  K_OTP_SECRET_KEY        live sk_ key, used with --live or when no test key is set
  K_OTP_API_BASE_URL      API base URL (default https://api.k-otp.dev/v1)
`;

const pickApiKey = (live: boolean): string | undefined => {
  const env = process.env;
  const explicit = env.K_OTP_API_KEY?.trim();
  if (explicit) return explicit;
  const liveKey = env.K_OTP_SECRET_KEY?.trim();
  const testKey = env.K_OTP_TEST_SECRET_KEY?.trim();
  if (live) return liveKey || undefined;
  return testKey || liveKey || undefined;
};

const write = (response: JsonRpcResponse | JsonRpcResponse[]): void => {
  process.stdout.write(`${JSON.stringify(response)}\n`);
};

const runMcp = async (args: string[]): Promise<void> => {
  const live = args.includes("--live");
  const apiKey = pickApiKey(live);
  const server = createMcpServer({
    apiKey,
    baseUrl: process.env.K_OTP_API_BASE_URL?.trim() || undefined,
    version: VERSION,
  });
  process.stderr.write(
    `k-otp MCP server ${VERSION} on stdio (${
      apiKey
        ? apiKey.startsWith("sk_test_")
          ? "test key"
          : "live key: real messages, real credits"
        : "no key: docs tools only"
    })\n`,
  );

  const handleLine = async (line: string): Promise<void> => {
    if (line.trim() === "") return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      write({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }
    try {
      if (Array.isArray(message)) {
        const responses = (
          await Promise.all(message.map((item) => server.handle(item)))
        ).filter((response) => response !== null);
        if (responses.length > 0) write(responses);
        return;
      }
      const response = await server.handle(message);
      if (response) write(response);
    } catch (error) {
      const id =
        typeof message === "object" &&
        message !== null &&
        "id" in message &&
        (typeof message.id === "string" || typeof message.id === "number")
          ? message.id
          : null;
      process.stderr.write(
        `k-otp MCP: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      write({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: "Internal error" },
      });
    }
  };

  process.stdin.setEncoding("utf8");
  let buffer = "";
  const pending = new Set<Promise<void>>();
  for await (const chunk of process.stdin) {
    buffer +=
      typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      // Requests run concurrently (a slow API call must not block `ping`);
      // each response is written as soon as it is ready.
      const task = handleLine(line).finally(() => pending.delete(task));
      pending.add(task);
      newline = buffer.indexOf("\n");
    }
  }
  if (buffer.trim() !== "") await handleLine(buffer);
  await Promise.all(pending);
};

const main = async (): Promise<void> => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "mcp") {
    await runMcp(rest);
    return;
  }
  if (command === "--version" || command === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  process.stderr.write(USAGE);
  if (command !== "--help" && command !== "-h") process.exitCode = 1;
};

void main().catch((error: unknown) => {
  process.stderr.write(
    `k-otp: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
