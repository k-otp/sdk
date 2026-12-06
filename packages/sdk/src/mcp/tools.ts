/**
 * MCP tool catalogue of the local K-OTP MCP server (`npx @k-otp/sdk mcp`).
 *
 * The API tools are generated from the `x-mcp-tool` extensions of the vendored
 * `spec/openapi.json` (`generated/tools.ts`, written by `bun run gen:types`),
 * the same source the remote MCP server at https://api.k-otp.dev/mcp uses, so
 * an agent sees the same tools either way. Each one calls its public `/v1`
 * operation through `@k-otp/sdk/server` with the configured `sk_` key; only
 * the declared arguments are sent. The docs tools are declared here.
 */

import type {
  GetIssueInput,
  GetStatusInput,
  GetTemplateInput,
  IssueInput,
  ListCreditLedgerInput,
  ListIssuesInput,
  VerifyInput,
} from "../core/types";
import type { OtpServerClient } from "../server/client";
import { API_TOOL_DEFINITIONS } from "./generated/tools";

export type JsonSchema = Record<string, unknown>;

export type McpToolAnnotations = {
  title: string;
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
};

export type McpToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: McpToolAnnotations;
};

/** A generated API tool: its definition and the `/v1` operation it maps to. */
export type ApiToolDefinition = McpToolDefinition & {
  route: {
    method: "GET" | "POST";
    /** Path under `/v1`; `{name}` segments are arguments of the same name. */
    path: string;
    /** Arguments sent as query parameters (GET) or JSON body fields (POST). */
    fields: readonly string[];
  };
};

type ToolCall = (
  client: OtpServerClient,
  args: Record<string, unknown>,
) => Promise<unknown>;

export type ApiTool = ApiToolDefinition & { kind: "api"; call: ToolCall };
export type DocsTool = McpToolDefinition & { kind: "docs" };
export type McpTool = ApiTool | DocsTool;

const pick = (
  args: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> => {
  const picked: Record<string, unknown> = {};
  for (const field of fields) {
    const value = args[field];
    if (value !== undefined && value !== null) picked[field] = value;
  }
  return picked;
};

const DOCS_TOOLS: readonly DocsTool[] = [
  {
    kind: "docs",
    name: "search_docs",
    title: "Search K-OTP docs",
    description:
      "Search the K-OTP documentation (guides, API reference, SDKs, errors, test mode) and return " +
      "the best-matching sections with their URLs. Needs no API key.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description:
            'What to look for, for example "idempotency retry" or "402 PAYMENT_REQUIRED".',
        },
        language: {
          type: "string",
          enum: ["en", "ko"],
          description: "Documentation language. Defaults to `en`.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description: "Number of sections to return. Defaults to 5.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: {
      title: "Search K-OTP docs",
      readOnlyHint: true,
      openWorldHint: false,
    },
  },
  {
    kind: "docs",
    name: "read_docs",
    title: "Read a K-OTP docs page",
    description:
      "Return one K-OTP documentation page as Markdown, by its URL (as returned by `search_docs`, " +
      "for example https://docs.k-otp.dev/guides/idempotency) or its path (`/guides/idempotency`, " +
      "`/ko/guides/test-mode`). Needs no API key.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          minLength: 1,
          maxLength: 300,
          description: "Page URL on https://docs.k-otp.dev, or its path.",
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: {
      title: "Read a K-OTP docs page",
      readOnlyHint: true,
      openWorldHint: false,
    },
  },
];

/** The `@k-otp/sdk/server` method behind each generated API tool. */
export const API_TOOL_CALLS: Readonly<Record<string, ToolCall>> = {
  issue_otp: (client, args) => client.issue(args as IssueInput),
  verify_otp: (client, args) => client.verify(args as VerifyInput),
  get_issue_status: (client, args) => client.getStatus(args as GetStatusInput),
  get_issue: (client, args) => client.getIssue(args as GetIssueInput),
  list_issues: (client, args) => client.listIssues(args as ListIssuesInput),
  get_balance: (client) => client.getBalance(),
  list_credit_ledger: (client, args) =>
    client.listCreditLedger(args as ListCreditLedgerInput),
  list_templates: (client) => client.listTemplates(),
  get_template: (client, args) => client.getTemplate(args as GetTemplateInput),
};

const PATH_PARAMETER = /\{(\w+)\}/g;

/** Path parameters, then the route's query or body fields. */
const inputFields = (definition: ApiToolDefinition): string[] => [
  ...Array.from(
    definition.route.path.matchAll(PATH_PARAMETER),
    (match) => match[1] as string,
  ),
  ...definition.route.fields,
];

const toApiTool = (definition: ApiToolDefinition): ApiTool => {
  const call = API_TOOL_CALLS[definition.name];
  if (!call) {
    // `packages/sdk/test/mcp.test.ts` keeps the generated tools and the calls in step.
    throw new Error(`No client call for the MCP tool ${definition.name}`);
  }
  const fields = inputFields(definition);
  return {
    ...definition,
    kind: "api",
    call: (client, args) => call(client, pick(args, fields)),
  };
};

/** Docs tools first, then the API tools in document order. */
export const MCP_TOOLS: readonly McpTool[] = [
  ...DOCS_TOOLS,
  ...API_TOOL_DEFINITIONS.map(toApiTool),
];

const TOOLS_BY_NAME = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]));

export const findMcpTool = (name: string): McpTool | undefined =>
  TOOLS_BY_NAME.get(name);

/** The `tools/list` view: everything but the implementation. */
export const listMcpToolDefinitions = (): McpToolDefinition[] =>
  MCP_TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
    name,
    title,
    description,
    inputSchema,
    annotations,
  }));

export class McpToolArgumentError extends Error {
  override readonly name = "McpToolArgumentError";
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const TYPE_CHECKS: Readonly<Record<string, (value: unknown) => boolean>> = {
  string: (value) => typeof value === "string",
  integer: (value) => Number.isInteger(value),
  number: (value) => typeof value === "number" && Number.isFinite(value),
  boolean: (value) => typeof value === "boolean",
  object: isPlainObject,
};

/**
 * Required-argument and shape checks only. Value rules (lengths, ranges,
 * phone formats) are left to the API so the two can never disagree.
 */
export const normalizeToolArguments = (
  tool: McpTool,
  raw: unknown,
): Record<string, unknown> => {
  if (raw !== undefined && raw !== null && !isPlainObject(raw)) {
    throw new McpToolArgumentError("`arguments` must be an object");
  }
  const args = isPlainObject(raw) ? raw : {};
  const schema = tool.inputSchema as {
    required?: readonly string[];
    properties?: JsonSchema;
  };
  for (const name of schema.required ?? []) {
    const value = args[name];
    if (
      value === undefined ||
      value === null ||
      (typeof value === "string" && value.trim() === "")
    ) {
      throw new McpToolArgumentError(`\`${name}\` is required`);
    }
  }
  for (const [name, property] of Object.entries(schema.properties ?? {})) {
    const value = args[name];
    if (value === undefined || value === null) continue;
    const type = (property as { type?: string }).type;
    const ok = type === undefined || (TYPE_CHECKS[type]?.(value) ?? true);
    if (!ok) {
      throw new McpToolArgumentError(
        `\`${name}\` must be ${type === "integer" ? "an integer" : `a ${type}`}`,
      );
    }
  }
  const known = Object.keys(schema.properties ?? {});
  const unknown = Object.keys(args).filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw new McpToolArgumentError(
      `Unknown argument: ${unknown.map((name) => `\`${name}\``).join(", ")}`,
    );
  }
  return args;
};
