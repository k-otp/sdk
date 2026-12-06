#!/usr/bin/env bun
/**
 * Regenerates, from `spec/openapi.json`:
 * - `packages/sdk/src/core/generated/openapi.ts` (request/response types)
 * - `packages/sdk/src/mcp/generated/tools.ts` (local MCP server API tools,
 *   from the operations' `x-mcp-tool` extensions)
 *
 *   bun run gen:types          # write
 *   bun run gen:types --check  # exit 1 if a committed file is stale
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { deriveMcpApiTools, renderMcpApiToolsModule } from "./lib/mcp-tools";
import { type OpenApiDocument, renderOpenApiTypes } from "./lib/openapi-types";

const root = path.resolve(import.meta.dir, "..");
const specPath = path.join(root, "spec/openapi.json");

const spec = JSON.parse(await readFile(specPath, "utf8")) as OpenApiDocument;

// Render everything before writing, so a bad `x-mcp-tool` leaves both files as they were.
const outputs = [
  {
    file: path.join(root, "packages/sdk/src/core/generated/openapi.ts"),
    rendered: renderOpenApiTypes(spec),
  },
  {
    file: path.join(root, "packages/sdk/src/mcp/generated/tools.ts"),
    rendered: renderMcpApiToolsModule(
      deriveMcpApiTools(spec),
      spec.info.version,
    ),
  },
];

if (process.argv.includes("--check")) {
  const stale: string[] = [];
  for (const { file, rendered } of outputs) {
    const current = await readFile(file, "utf8").catch(() => "");
    if (current !== rendered) stale.push(path.relative(root, file));
  }
  if (stale.length > 0) {
    console.error(
      `${stale.join(", ")} ${stale.length === 1 ? "is" : "are"} stale. Run \`bun run gen:types\`.`,
    );
    process.exit(1);
  }
  console.log("Generated OpenAPI types and MCP tools are up to date.");
} else {
  for (const { file, rendered } of outputs) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, rendered);
    console.log(`Wrote ${path.relative(root, file)}`);
  }
}
