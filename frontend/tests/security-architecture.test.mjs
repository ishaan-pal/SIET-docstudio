import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

test("only the canonical OAuth MCP route exists and the eight tools remain registered", () => {
  assert.equal(existsSync(new URL("../src/app/api/mcp/[secret]/route.ts", import.meta.url)), false);
  const route = readFileSync(new URL("../src/app/api/mcp/route.ts", import.meta.url), "utf8");
  assert.match(route, /authenticateMcp\(request, config\)/);

  const tools = readFileSync(new URL("../src/lib/mcp/tools.ts", import.meta.url), "utf8");
  assert.equal((tools.match(/server\.registerTool\(/g) ?? []).length, 8);
  for (const name of [
    "list_document_types",
    "create_document",
    "set_cover_metadata",
    "set_front_matter",
    "set_chapter_content",
    "set_references",
    "get_document_status",
    "get_editor_link",
  ]) assert.match(tools, new RegExp(`\\"${name}\\"`));
});
