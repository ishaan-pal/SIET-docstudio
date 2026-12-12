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
  assert.match(tools, /draft\.ownerId = ctx\.userId/);
  assert.match(tools, /await ctx\.store\.create\(draft\)/);
  assert.match(tools, /await ctx\.store\.update\(id,/);
});

test("the browser editor autosaves imported documents through an authenticated revisioned endpoint", () => {
  const editor = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
  assert.match(editor, /method: "PUT"/);
  assert.match(editor, /centralVersion\.current/);
  assert.match(editor, /Server save failed/);
  const route = readFileSync(new URL("../src/app/api/drafts/[id]/route.ts", import.meta.url), "utf8");
  assert.match(route, /export async function PUT/);
  assert.match(route, /authorizeDraft\(request, existing\)/);
  assert.match(route, /Number\(body\.version\)/);
  assert.match(route, /status: 409/);
});
