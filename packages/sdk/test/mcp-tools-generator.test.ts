/**
 * The local MCP server's API tools are generated from the `x-mcp-tool`
 * extensions of `spec/openapi.json` (`scripts/lib/mcp-tools.ts`).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  deriveMcpApiTools,
  MCP_TOOL_EXTENSION,
  type McpToolSpec,
  renderMcpApiToolsModule,
} from "../../../scripts/lib/mcp-tools";
import { API_TOOL_DEFINITIONS } from "../src/mcp/generated/tools";
import { API_TOOL_CALLS, MCP_TOOLS } from "../src/mcp/tools";

const root = path.resolve(import.meta.dir, "../../..");
const spec = JSON.parse(
  readFileSync(path.join(root, "spec/openapi.json"), "utf8"),
) as {
  info: { version: string };
  paths: Record<string, Record<string, Record<string, unknown>>>;
};

const byText = (a: string, b: string): number => a.localeCompare(b);

const tool = (overrides: Partial<McpToolSpec> = {}): McpToolSpec => ({
  name: "get_thing",
  title: "Get a thing",
  description: "One thing.",
  annotations: { readOnlyHint: true, openWorldHint: false },
  arguments: { thingId: {} },
  ...overrides,
});

const pathParameter = {
  name: "thingId",
  in: "path",
  required: true,
  schema: { type: "string" },
};

const docWith = (
  operation: Record<string, unknown>,
  route = "/things/{thingId}",
) => ({
  paths: { [route]: { get: operation } },
  components: {
    schemas: {
      ThingId: { type: "string", format: "uuid", description: "Thing id." },
      Kind: {
        oneOf: [{ const: "a" }, { const: "b" }],
        description: "Kind\nof thing.",
      },
    },
  },
});

describe("MCP API tools from the OpenAPI document", () => {
  test("generated/tools.ts matches spec/openapi.json (run `bun run gen:types`)", () => {
    const committed = readFileSync(
      path.join(root, "packages/sdk/src/mcp/generated/tools.ts"),
      "utf8",
    );
    expect(committed).toBe(
      renderMcpApiToolsModule(deriveMcpApiTools(spec), spec.info.version),
    );
  });

  test("every x-mcp-tool operation is a tool, on the operation that declares it", () => {
    const declared = Object.values(spec.paths)
      .flatMap((pathItem) => Object.values(pathItem))
      .map(
        (operation) =>
          (operation[MCP_TOOL_EXTENSION] as McpToolSpec | undefined)?.name,
      )
      .filter((name): name is string => name !== undefined);
    expect(declared.length).toBeGreaterThan(0);
    expect(
      API_TOOL_DEFINITIONS.map((entry) => entry.name).sort(byText),
    ).toEqual(declared.sort(byText));
    for (const definition of API_TOOL_DEFINITIONS) {
      const operation =
        spec.paths[definition.route.path]?.[
          definition.route.method.toLowerCase()
        ];
      expect(
        (operation?.[MCP_TOOL_EXTENSION] as McpToolSpec | undefined)?.name,
      ).toBe(definition.name);
    }
  });

  test("every generated tool has a client call and every call a generated tool", () => {
    expect(Object.keys(API_TOOL_CALLS).sort(byText)).toEqual(
      API_TOOL_DEFINITIONS.map((entry) => entry.name).sort(byText),
    );
  });

  test("tool names are unique across the docs and API tools", () => {
    const names = MCP_TOOLS.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
  });

  test("issue_otp requires the body idempotency key and offers no deprecated fields", () => {
    const issue = API_TOOL_DEFINITIONS.find(
      (entry) => entry.name === "issue_otp",
    );
    const schema = issue?.inputSchema as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(schema.required).toEqual([
      "phoneNumber",
      "purpose",
      "idempotencyKey",
    ]);
    for (const field of [
      "cost",
      "messageType",
      "from",
      "channel",
      "metadata",
    ]) {
      expect(schema.properties[field]).toBeUndefined();
    }
  });

  test("inlines refs, keeps the parameter description, writes const unions as an enum", () => {
    const [derived] = deriveMcpApiTools(
      docWith({
        parameters: [
          {
            ...pathParameter,
            schema: { $ref: "#/components/schemas/ThingId" },
            description: "The thing.",
          },
          {
            name: "kind",
            in: "query",
            schema: { $ref: "#/components/schemas/Kind" },
          },
        ],
        [MCP_TOOL_EXTENSION]: tool({ arguments: { thingId: {}, kind: {} } }),
      }),
    );
    expect(derived?.inputSchema).toEqual({
      type: "object",
      properties: {
        thingId: { type: "string", format: "uuid", description: "The thing." },
        kind: {
          type: "string",
          enum: ["a", "b"],
          description: "Kind of thing.",
        },
      },
      required: ["thingId"],
      additionalProperties: false,
    });
    expect(derived?.route).toEqual({
      method: "GET",
      path: "/things/{thingId}",
      fields: ["kind"],
    });
  });

  test("fails for an argument the operation does not accept", () => {
    expect(() =>
      deriveMcpApiTools(
        docWith({
          parameters: [pathParameter],
          [MCP_TOOL_EXTENSION]: tool({ arguments: { thingId: {}, nope: {} } }),
        }),
      ),
    ).toThrow("`nope` is not an input");
  });

  test("fails when a path parameter is not offered or a required input is made optional", () => {
    expect(() =>
      deriveMcpApiTools(
        docWith({
          parameters: [pathParameter],
          [MCP_TOOL_EXTENSION]: tool({ arguments: {} }),
        }),
      ),
    ).toThrow("path parameter `thingId` must be an argument");
    expect(() =>
      deriveMcpApiTools(
        docWith({
          parameters: [pathParameter],
          [MCP_TOOL_EXTENSION]: tool({
            arguments: { thingId: { required: false } },
          }),
        }),
      ),
    ).toThrow("`thingId` is required by GET /things/{thingId}");
  });

  test("fails for inputs a tool call cannot send", () => {
    expect(() =>
      deriveMcpApiTools(
        docWith({
          parameters: [
            pathParameter,
            {
              name: "X-Token",
              in: "header",
              required: true,
              schema: { type: "string" },
            },
          ],
          [MCP_TOOL_EXTENSION]: tool(),
        }),
      ),
    ).toThrow("`X-Token` must be a path, query or body parameter");
    expect(() =>
      deriveMcpApiTools({
        paths: {
          "/things": {
            post: {
              parameters: [
                { name: "dryRun", in: "query", schema: { type: "boolean" } },
              ],
              [MCP_TOOL_EXTENSION]: tool({ arguments: { dryRun: {} } }),
            },
          },
        },
      }),
    ).toThrow("query parameter `dryRun` on POST /things");
  });

  test("fails on duplicate tool names", () => {
    const operation = {
      parameters: [pathParameter],
      [MCP_TOOL_EXTENSION]: tool(),
    };
    expect(() =>
      deriveMcpApiTools({
        paths: {
          "/a/{thingId}": { get: operation },
          "/b/{thingId}": { get: operation },
        },
      }),
    ).toThrow("Duplicate MCP tool name: get_thing");
  });
});
