import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test, { after, before } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const tempDir = mkdtempSync(path.join(tmpdir(), "siet-neon-store-"));
const source = readFileSync(new URL("../src/lib/mcp/draft-store.ts", import.meta.url), "utf8");
writeFileSync(path.join(tempDir, "draft-store.js"), ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText);

const rows = new Map();
async function fakeNeon(strings, ...values) {
  const query = strings.join("?").replace(/\s+/g, " ").trim();
  if (query.startsWith("INSERT INTO docstudio_drafts")) {
    if (rows.has(values[0])) return [];
    const payload = JSON.parse(values[3]);
    rows.set(values[0], { payload, owner_id: values[1], version: values[6] });
    return [{ id: values[0] }];
  }
  if (query.startsWith("SELECT payload")) {
    const row = rows.get(values[0]);
    return row ? [{ ...row }] : [];
  }
  if (query.startsWith("SELECT count(*)")) return [{ count: [...rows.values()].filter((row) => row.owner_id === values[0]).length }];
  if (query.startsWith("UPDATE docstudio_drafts")) {
    const row = rows.get(values[3]);
    if (!row || row.version !== values[4]) return [];
    rows.set(values[3], { ...row, payload: JSON.parse(values[0]), version: values[2] });
    return [{ id: values[3] }];
  }
  throw new Error(`Unhandled test SQL: ${query}`);
}
const Module = require("node:module");
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@neondatabase/serverless") return { neon: () => fakeNeon };
  return originalLoad.call(this, request, parent, isMain);
};
const storeModule = require(path.join(tempDir, "draft-store.js"));
Module._load = originalLoad;
const { NeonDraftStore, DatabaseConfigError, DraftConflictError } = storeModule;
const id = "12345678901234567890ab";
const anotherId = "22345678901234567890ab";
function draft(documentId = id, ownerId = "auth0|owner") {
  const stamp = "2026-12-12T00:00:00.000Z";
  return { id: documentId, ownerId, kind: "synopsis", createdAt: stamp, updatedAt: stamp, version: 1,
    metadata: { projectTitle: "", documentLabel: "Project Synopsis", studentName: "", rollNumber: "", supervisorName: "", department: "", batchYear: "", certification: "off", certificatePage: "on" },
    contentMap: {}, chapterPageCounts: {}, headingPages: {}, chapterLayout: "v1" };
}
const originalUrl = process.env.DATABASE_URL;
before(() => { process.env.DATABASE_URL = "postgresql://fake"; rows.clear(); });
after(() => { if (originalUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalUrl; rmSync(tempDir, { recursive: true, force: true }); });

test("creates and retrieves drafts; fresh store instances see the same persisted row", async () => {
  const first = new NeonDraftStore();
  await first.create(draft());
  assert.equal((await new NeonDraftStore().get(id)).metadata.documentLabel, "Project Synopsis");
});

test("counts documents by owner and isolates other users", async () => {
  const store = new NeonDraftStore();
  await store.create(draft(anotherId, "auth0|other"));
  assert.equal(await store.countByOwner("auth0|owner"), 1);
  assert.equal(await store.countByOwner("auth0|other"), 1);
  assert.equal(await store.get("12345678901234567890ac"), null);
});

test("updates data and advances the optimistic concurrency version", async () => {
  const result = await new NeonDraftStore().update(id, (current) => { current.metadata.projectTitle = "Changed"; });
  assert.equal(result.metadata.projectTitle, "Changed");
  assert.equal(result.version, 2);
});

test("concurrent callback updates retry instead of silently overwriting", async () => {
  const store = new NeonDraftStore();
  const values = await Promise.all([
    store.update(id, (current) => { current.metadata.studentName = "Student"; }),
    store.update(id, (current) => { current.metadata.department = "Computing"; }),
  ]);
  const current = await store.get(id);
  assert.equal(current.version, 4);
  assert.equal(current.metadata.studentName, "Student");
  assert.equal(current.metadata.department, "Computing");
  assert.ok(values.some((entry) => entry.version >= 3));
});

test("stale browser revisions return a conflict; ownerless records cannot be created", async () => {
  await assert.rejects(new NeonDraftStore().update(id, () => {}, 1), DraftConflictError);
  await assert.rejects(new NeonDraftStore().create(draft("32345678901234567890ab", "")), /owner/);
});

test("missing DATABASE_URL fails clearly and production code has no filesystem store", async () => {
  delete process.env.DATABASE_URL;
  await assert.rejects(new NeonDraftStore().get(id), DatabaseConfigError);
  process.env.DATABASE_URL = "postgresql://fake";
  const storeSource = readFileSync(new URL("../src/lib/mcp/draft-store.ts", import.meta.url), "utf8");
  assert.doesNotMatch(storeSource, /FileDraftStore|node:fs|DOCSTUDIO_DATA_DIR/);
});
