/**
 * Builds the local MCP server's API tools from `spec/openapi.json`: every
 * operation with an `x-mcp-tool` extension becomes one tool. Arguments take
 * their schema and description from the operation's path/query parameters or
 * JSON body fields, adjusted by the extension.
 *
 * This mirrors the API's own derivation for its remote MCP server
 * (https://api.k-otp.dev/mcp), so both list the same tools for the same
 * document. Output is deterministic: the drift test regenerates it in memory
 * and compares it byte-for-byte with the committed module.
 */

export const MCP_TOOL_EXTENSION = "x-mcp-tool";

type JsonSchema = Record<string, unknown>;

/** The `x-mcp-tool` extension of an operation. */
export type McpToolSpec = {
  name: string;
  title: string;
  description: string;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint: boolean;
  };
  /** Offered fields, in order. */
  arguments: Record<
    string,
    { description?: string; required?: boolean; schema?: JsonSchema }
  >;
};

/** One generated API tool (the shape of `ApiToolDefinition` in `src/mcp/tools.ts`). */
export type GeneratedApiTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: { title: string } & McpToolSpec["annotations"];
  route: { method: "GET" | "POST"; path: string; fields: string[] };
};

type Document = {
  paths?: Record<string, Record<string, unknown>>;
  components?: { schemas?: Record<string, unknown> };
};

type InputField = {
  location: "path" | "query" | "body";
  schema: JsonSchema;
  required: boolean;
};

const SCHEMA_REF_PREFIX = "#/components/schemas/";

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Inlines `#/components/schemas` refs; sibling keywords of a `$ref` win over the target's. */
const inlineRefs = (
  value: unknown,
  schemas: Record<string, unknown>,
  seen: string[] = [],
): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => inlineRefs(item, schemas, seen));
  }
  if (!isPlainObject(value)) return value;
  const { $ref: ref, ...rest } = value;
  let base: Record<string, unknown> = {};
  if (typeof ref === "string") {
    if (!ref.startsWith(SCHEMA_REF_PREFIX)) {
      throw new Error(`Unsupported $ref in an MCP tool input: ${ref}`);
    }
    const name = ref.slice(SCHEMA_REF_PREFIX.length);
    if (seen.includes(name)) {
      throw new Error(`Recursive schema in an MCP tool input: ${name}`);
    }
    const target = schemas[name];
    if (!isPlainObject(target)) {
      throw new Error(`Unknown schema in an MCP tool input: ${name}`);
    }
    base = inlineRefs(target, schemas, [...seen, name]) as Record<
      string,
      unknown
    >;
  }
  const own: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(rest)) {
    own[key] = inlineRefs(child, schemas, seen);
  }
  return { ...base, ...own };
};

/** `oneOf` of string consts (how the API writes literal unions) as a plain `enum`. */
const simplifyConstUnion = (schema: JsonSchema): JsonSchema => {
  const { oneOf, ...rest } = schema;
  if (
    Array.isArray(oneOf) &&
    oneOf.length > 0 &&
    oneOf.every(
      (branch) => isPlainObject(branch) && typeof branch.const === "string",
    )
  ) {
    return {
      type: "string",
      enum: oneOf.map((branch) => (branch as { const: string }).const),
      ...rest,
    };
  }
  return schema;
};

const cleanFieldSchema = (schema: JsonSchema): JsonSchema => {
  const {
    example: _example,
    examples: _examples,
    ...rest
  } = simplifyConstUnion(schema);
  if (typeof rest.description === "string") {
    // Doc comments wrap at a fixed width; tool descriptions read better unwrapped.
    rest.description = rest.description.replace(/\s*\n\s*/g, " ");
  }
  return rest;
};

const collectInputFields = (
  operation: Record<string, unknown>,
  schemas: Record<string, unknown>,
): Map<string, InputField> => {
  const fields = new Map<string, InputField>();

  for (const parameter of (operation.parameters as unknown[] | undefined) ??
    []) {
    if (!isPlainObject(parameter)) continue;
    if (parameter.in !== "path" && parameter.in !== "query") {
      // Tool calls can only fill path, query and body inputs.
      if (parameter.required === true) {
        throw new Error(
          `MCP tool input \`${String(parameter.name)}\` must be a path, query or body parameter`,
        );
      }
      continue;
    }
    const schema = inlineRefs(parameter.schema ?? {}, schemas) as JsonSchema;
    const description = parameter.description ?? schema.description;
    fields.set(String(parameter.name), {
      location: parameter.in,
      schema: cleanFieldSchema(
        description === undefined ? schema : { ...schema, description },
      ),
      required: parameter.required === true,
    });
  }

  const requestBody = operation.requestBody as
    | { content?: { "application/json"?: { schema?: unknown } } }
    | undefined;
  const bodySchema = requestBody?.content?.["application/json"]?.schema;
  if (bodySchema !== undefined) {
    const body = inlineRefs(bodySchema, schemas) as {
      properties?: Record<string, JsonSchema>;
      required?: string[];
    };
    for (const [name, schema] of Object.entries(body.properties ?? {})) {
      fields.set(name, {
        location: "body",
        schema: cleanFieldSchema(schema),
        required: body.required?.includes(name) ?? false,
      });
    }
  }

  return fields;
};

const buildTool = (
  method: string,
  path: string,
  operation: Record<string, unknown>,
  spec: McpToolSpec,
  schemas: Record<string, unknown>,
): GeneratedApiTool => {
  const upperMethod = method.toUpperCase();
  if (upperMethod !== "GET" && upperMethod !== "POST") {
    throw new Error(`MCP tool ${spec.name}: unsupported method ${upperMethod}`);
  }
  const fields = collectInputFields(operation, schemas);

  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  const routeFields: string[] = [];
  for (const [name, argument] of Object.entries(spec.arguments)) {
    const field = fields.get(name);
    if (!field) {
      throw new Error(
        `MCP tool ${spec.name}: \`${name}\` is not an input of ${upperMethod} ${path}`,
      );
    }
    properties[name] = {
      ...field.schema,
      ...argument.schema,
      ...(argument.description === undefined
        ? {}
        : { description: argument.description }),
    };
    if (argument.required === false && field.required) {
      throw new Error(
        `MCP tool ${spec.name}: \`${name}\` is required by ${upperMethod} ${path}`,
      );
    }
    if (argument.required ?? field.required) required.push(name);
    if (field.location === "query" && upperMethod !== "GET") {
      throw new Error(
        `MCP tool ${spec.name}: query parameter \`${name}\` on ${upperMethod} ${path}`,
      );
    }
    if (field.location !== "path") routeFields.push(name);
  }

  for (const [name, field] of fields) {
    if (field.location === "path" && !(name in spec.arguments)) {
      throw new Error(
        `MCP tool ${spec.name}: path parameter \`${name}\` must be an argument`,
      );
    }
    if (field.required && !(name in spec.arguments)) {
      throw new Error(
        `MCP tool ${spec.name}: required input \`${name}\` must be an argument`,
      );
    }
  }

  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    inputSchema: {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    },
    annotations: { title: spec.title, ...spec.annotations },
    route: { method: upperMethod, path, fields: routeFields },
  };
};

export const deriveMcpApiTools = (document: object): GeneratedApiTool[] => {
  const doc = document as Document;
  const schemas = doc.components?.schemas ?? {};
  const tools: GeneratedApiTool[] = [];
  for (const [path, pathItem] of Object.entries(doc.paths ?? {})) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!isPlainObject(operation)) continue;
      const spec = operation[MCP_TOOL_EXTENSION] as McpToolSpec | undefined;
      if (spec) tools.push(buildTool(method, path, operation, spec, schemas));
    }
  }
  const names = new Set<string>();
  for (const tool of tools) {
    if (names.has(tool.name)) {
      throw new Error(`Duplicate MCP tool name: ${tool.name}`);
    }
    names.add(tool.name);
  }
  return tools;
};

/** Source of `packages/sdk/src/mcp/generated/tools.ts`. */
export const renderMcpApiToolsModule = (
  tools: readonly GeneratedApiTool[],
  apiVersion: string,
): string =>
  [
    "// This file is generated by `bun run gen:types` from the `x-mcp-tool`",
    "// extensions of spec/openapi.json. Do not edit by hand: the OpenAPI drift",
    "// test fails when it is stale.",
    `// Source: k-otp API ${apiVersion}`,
    "",
    'import type { ApiToolDefinition } from "../tools";',
    "",
    `export const API_TOOL_DEFINITIONS: readonly ApiToolDefinition[] = ${JSON.stringify(tools, null, 2)};`,
    "",
  ].join("\n");
