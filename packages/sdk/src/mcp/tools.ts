/**
 * MCP tool catalogue of the local K-OTP MCP server (`npx @k-otp/sdk mcp`).
 *
 * Names, descriptions and input schemas match the remote MCP server at
 * https://api.k-otp.dev/mcp, so an agent sees the same tools either way.
 * API tools call the public `/v1` operations through `@k-otp/sdk/server`
 * with the configured `sk_` key; only the declared arguments are sent.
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

export type ApiTool = McpToolDefinition & {
  kind: "api";
  call: (
    client: OtpServerClient,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
};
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

const ISSUE_ID_SCHEMA = {
  type: "string",
  minLength: 1,
  maxLength: 128,
  description: "`issueId` returned by `issue_otp`.",
} as const;

const PAGE_LIMIT_SCHEMA = {
  type: "integer",
  minimum: 1,
  maximum: 100,
  description: "Page size: 1-100 items. Defaults to 50.",
} as const;

const CURSOR_SCHEMA = {
  type: "string",
  minLength: 1,
  maxLength: 512,
  pattern: "^[A-Za-z0-9_-]+$",
  description: "`nextCursor` from the previous page, unchanged.",
} as const;

const CREATED_FROM_SCHEMA = {
  type: "string",
  format: "date-time",
  description: "Inclusive lower bound on `createdAt` (ISO 8601).",
} as const;

const CREATED_TO_SCHEMA = {
  type: "string",
  format: "date-time",
  description:
    "Exclusive upper bound on `createdAt` (ISO 8601); must be later than `createdFrom`.",
} as const;

const READ_ONLY_API = (title: string): McpToolAnnotations => ({
  title,
  readOnlyHint: true,
  openWorldHint: false,
});

export const MCP_TOOLS: readonly McpTool[] = [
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
  {
    kind: "api",
    name: "issue_otp",
    title: "Send a verification code",
    description: [
      "Issue a 6-digit verification code and deliver it to a mobile number by KakaoTalk AlimTalk " +
        "(`POST /v1/issue`). With a live `sk_` key this sends a real message to a real person and " +
        "spends 1 credit; with an `sk_test_` key it accepts only magic test numbers " +
        "(`010-0000-0000` succeeds) and sends nothing.",
      "Call it only when the person who owns the number asked for a code, to the number they " +
        "entered, for verification. Never send unsolicited, repeated, bulk or marketing messages.",
      '`idempotencyKey` is required: create a new unique key per "send me a code" action and reuse ' +
        "the same key, unchanged, when retrying after a timeout, network error or 503. A new key " +
        "sends another message. When delivery is uncertain, check `get_issue_status`; issue again " +
        "with a new key only when the person asks to resend.",
      "Returns `issueId`, `expiresAt` and `attemptsRemaining`. The code itself is never returned.",
    ].join("\n\n"),
    inputSchema: {
      type: "object",
      properties: {
        phoneNumber: {
          type: "string",
          minLength: 1,
          maxLength: 32,
          description:
            "Recipient mobile number as the person entered it, for example `010-1234-5678` or " +
            "`+82 10 1234 5678`. Landline numbers are refused.",
        },
        purpose: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          description:
            "Purpose label such as `login` or `signup`. A new issue for the same number and purpose " +
            "replaces the previous active one.",
        },
        idempotencyKey: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          pattern: "^[!-~]+$",
          description:
            "Unique key for this send action (1-128 visible ASCII characters, no spaces), for example " +
            "`login-<uuid>`. Reuse it unchanged on retries.",
        },
        templateId: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          description:
            "Template id from `list_templates`. The default template is used when omitted.",
        },
        templateVariables: {
          type: "object",
          additionalProperties: { type: "string" },
          description:
            "Values for the template's declared variables (see `get_template`). Never include `code`.",
        },
        smsFallback: {
          type: "boolean",
          description:
            "`false` disables the messaging provider's SMS fallback when AlimTalk cannot be delivered. " +
            "Defaults to allowed.",
        },
        expiresInSec: {
          type: "integer",
          minimum: 30,
          maximum: 600,
          description: "Code lifetime in seconds. Defaults to 180.",
        },
        maxAttempts: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description: "Maximum verification attempts. Defaults to 5.",
        },
      },
      required: ["phoneNumber", "purpose", "idempotencyKey"],
      additionalProperties: false,
    },
    annotations: {
      title: "Send a verification code",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    call: (client, args) =>
      client.issue(
        pick(args, [
          "phoneNumber",
          "purpose",
          "idempotencyKey",
          "templateId",
          "templateVariables",
          "smsFallback",
          "expiresInSec",
          "maxAttempts",
        ]) as IssueInput,
      ),
  },
  {
    kind: "api",
    name: "verify_otp",
    title: "Verify a code",
    description: [
      "Check the code the person typed against an issue (`POST /v1/verify`). Use only a code the " +
        "person entered themselves; never guess codes. Free of charge.",
      "A wrong or expired code is not an error: read `verified` (and `reasonCode` when it is false). " +
        "Each wrong attempt uses up one of the attempts. A verified code shows the person received " +
        "the message sent to that number; it is not identity verification. Do not log or store codes.",
    ].join("\n\n"),
    inputSchema: {
      type: "object",
      properties: {
        issueId: ISSUE_ID_SCHEMA,
        code: {
          type: "string",
          pattern: "^[0-9]{6}$",
          description: "The 6-digit code the person received and typed.",
        },
      },
      required: ["issueId", "code"],
      additionalProperties: false,
    },
    annotations: {
      title: "Verify a code",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    call: (client, args) =>
      client.verify(pick(args, ["issueId", "code"]) as VerifyInput),
  },
  {
    kind: "api",
    name: "get_issue_status",
    title: "Get issue status",
    description:
      "Verification and delivery status of one issue (`GET /v1/status`), including " +
      "`providerOutcomeAmbiguous` when the delivery result is unknown.",
    inputSchema: {
      type: "object",
      properties: { issueId: ISSUE_ID_SCHEMA },
      required: ["issueId"],
      additionalProperties: false,
    },
    annotations: READ_ONLY_API("Get issue status"),
    call: (client, args) =>
      client.getStatus(pick(args, ["issueId"]) as GetStatusInput),
  },
  {
    kind: "api",
    name: "get_issue",
    title: "Get an issue",
    description:
      "One issue of the authenticated app with its delivery records (`GET /v1/issues/{issueId}`).",
    inputSchema: {
      type: "object",
      properties: { issueId: { ...ISSUE_ID_SCHEMA, format: "uuid" } },
      required: ["issueId"],
      additionalProperties: false,
    },
    annotations: READ_ONLY_API("Get an issue"),
    call: (client, args) =>
      client.getIssue(pick(args, ["issueId"]) as GetIssueInput),
  },
  {
    kind: "api",
    name: "list_issues",
    title: "List issues",
    description:
      "Issues of the authenticated app, newest first, with keyset pagination (`GET /v1/issues`).",
    inputSchema: {
      type: "object",
      properties: {
        limit: PAGE_LIMIT_SCHEMA,
        cursor: CURSOR_SCHEMA,
        verificationStatus: {
          type: "string",
          enum: ["expired", "issued", "max_attempts", "replaced", "verified"],
          description: "Filter by effective verification status.",
        },
        createdFrom: CREATED_FROM_SCHEMA,
        createdTo: CREATED_TO_SCHEMA,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_API("List issues"),
    call: (client, args) =>
      client.listIssues(
        pick(args, [
          "limit",
          "cursor",
          "verificationStatus",
          "createdFrom",
          "createdTo",
        ]) as ListIssuesInput,
      ),
  },
  {
    kind: "api",
    name: "get_balance",
    title: "Get credit balance",
    description:
      "Credit balance of the wallet the key spends from (`GET /v1/balance`). Out of credit, " +
      "`issue_otp` fails with 402 PAYMENT_REQUIRED: tell the person so they can add credits.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: READ_ONLY_API("Get credit balance"),
    call: (client) => client.getBalance(),
  },
  {
    kind: "api",
    name: "list_credit_ledger",
    title: "List credit ledger",
    description:
      "Credit ledger entries visible to the authenticated app, newest first (`GET /v1/credit-ledger`).",
    inputSchema: {
      type: "object",
      properties: {
        limit: PAGE_LIMIT_SCHEMA,
        cursor: CURSOR_SCHEMA,
        entryType: {
          type: "string",
          enum: [
            "clawback",
            "credit",
            "debit",
            "promo_credit",
            "promo_expire",
            "promo_revoke",
            "refund",
          ],
          description: "Filter by entry type.",
        },
        createdFrom: CREATED_FROM_SCHEMA,
        createdTo: CREATED_TO_SCHEMA,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_API("List credit ledger"),
    call: (client, args) =>
      client.listCreditLedger(
        pick(args, [
          "limit",
          "cursor",
          "entryType",
          "createdFrom",
          "createdTo",
        ]) as ListCreditLedgerInput,
      ),
  },
  {
    kind: "api",
    name: "list_templates",
    title: "List message templates",
    description:
      "Message templates the app can issue with (`GET /v1/templates`).",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: READ_ONLY_API("List message templates"),
    call: (client) => client.listTemplates(),
  },
  {
    kind: "api",
    name: "get_template",
    title: "Get a message template",
    description:
      "One template with its body and declared variables (`GET /v1/templates/{templateId}`).",
    inputSchema: {
      type: "object",
      properties: {
        templateId: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          description: "Template id from `list_templates`.",
        },
      },
      required: ["templateId"],
      additionalProperties: false,
    },
    annotations: READ_ONLY_API("Get a message template"),
    call: (client, args) =>
      client.getTemplate(pick(args, ["templateId"]) as GetTemplateInput),
  },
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
    const ok =
      type === "string"
        ? typeof value === "string"
        : type === "integer"
          ? Number.isInteger(value)
          : type === "boolean"
            ? typeof value === "boolean"
            : type === "object"
              ? isPlainObject(value)
              : true;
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
