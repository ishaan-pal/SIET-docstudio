import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { isOwnerlessDraft, runImport, validateDraftFile } from "../scripts/import-local-drafts.mjs";

const id = "12345678901234567890ab";
const existingId = "22345678901234567890ab";
const owner = "auth0|private-account-id";
const marker = "PRIVATE STUDENT CONTENT - DO NOT LOG";

function makeDraft(overrides = {}) {
  return {
    id,
    ownerId: owner,
    kind: "synopsis",
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T01:00:00.000Z",
    version: 7,
    metadata: {
      projectTitle: marker,
      documentLabel: "Project Synopsis",
      studentName: "private name",
      rollNumber: "private roll",
      supervisorName: "private supervisor",
      department: "Computing",
      batchYear: "2024-2028",
      certification: "off",
      certificatePage: "on",
    },
    contentMap: { chapter1: `<p>${marker}</p>` },
    chapterPageCounts: { chapter1: 1 },
    headingPages: { chapter1: { "1.1": 1 } },
    chapterLayout: "chapter-layout-v1",
    ...overrides,
  };
}

function makeSql({ existing = new Map(), conflictIds = new Set() } = {}) {
  const statements = [];
  const sql = async (strings, ...values) => {
    const query = strings.join("?").replace(/\s+/g, " ").trim();
    statements.push({ query, values });
    if (query === "SELECT 1") return [{ result: 1 }];
    if (query.startsWith("SELECT id FROM docstudio_drafts")) return existing.has(values[0]) ? [{ id: values[0] }] : [];
    if (query.startsWith("INSERT INTO docstudio_drafts")) {
      if (existing.has(values[0]) || conflictIds.has(values[0])) return [];
      existing.set(values[0], { ownerId: values[1], kind: values[2], payload: JSON.parse(values[3]), createdAt: values[4], updatedAt: values[5], version: values[6] });
      return [{ id: values[0] }];
    }
    throw new Error("Unexpected SQL");
  };
  return { sql, existing, statements };
}

function makeRoot() {
  return mkdtempSync(path.join(tmpdir(), "siet-draft-import-"));
}

function putDraft(root, filenameId, draft) {
  const filename = `${filenameId}.json`;
  const raw = JSON.stringify(draft);
  writeFileSync(path.join(root, filename), raw, "utf8");
  return { filename, raw };
}

test("validates draft identity, kind, timestamps, version, and BrowserDraft structure", () => {
  assert.equal(validateDraftFile(`${id}.json`, JSON.stringify(makeDraft())).ok, true);
  assert.equal(validateDraftFile(`${id}.json`, JSON.stringify(makeDraft({ id: "short" }))).reason, "invalid_id_or_filename_mismatch");
  assert.equal(validateDraftFile(`${id}.json`, JSON.stringify(makeDraft({ id: existingId }))).reason, "invalid_id_or_filename_mismatch");
  assert.equal(validateDraftFile(`${id}.json`, JSON.stringify(makeDraft({ kind: "unknown" }))).reason, "unsupported_kind");
  assert.equal(validateDraftFile(`${id}.json`, JSON.stringify(makeDraft({ createdAt: "no date" }))).reason, "invalid_timestamps");
  assert.equal(validateDraftFile(`${id}.json`, JSON.stringify(makeDraft({ updatedAt: "2026-02-31T00:00:00.000Z" }))).reason, "invalid_timestamps");
  assert.equal(validateDraftFile("not-a-document.json", JSON.stringify(makeDraft())).reason, "invalid_id_or_filename_mismatch");
  for (const version of [null, "1", 0, -1, 1.5]) {
    assert.equal(validateDraftFile(`${id}.json`, JSON.stringify(makeDraft({ version }))).reason, "invalid_version");
  }
  assert.equal(validateDraftFile(`${id}.json`, JSON.stringify(makeDraft({ metadata: { studentName: "partial" } }))).reason, "invalid_browser_draft_structure");
  assert.equal(validateDraftFile(`${id}.json`, "{").reason, "invalid_json");
});

test("accepts a legacy draft without version and normalizes a copy to version 1", () => {
  const legacy = makeDraft();
  delete legacy.version;
  const original = JSON.stringify(legacy);
  const result = validateDraftFile(`${id}.json`, original);
  assert.equal(result.ok, true);
  assert.equal(result.draft.version, 1);
  assert.equal(original, JSON.stringify(legacy));
  assert.equal(Object.hasOwn(legacy, "version"), false);
});

test("rejects ownerless drafts without assigning an owner", () => {
  const draft = makeDraft({ ownerId: "  " });
  assert.equal(isOwnerlessDraft(draft), true);
  const result = validateDraftFile(`${id}.json`, JSON.stringify(draft));
  assert.deepEqual({ ok: result.ok, ownerless: result.ownerless }, { ok: false, ownerless: true });
  assert.equal(Object.hasOwn(result, "draft"), false);
});

test("enforces the 4 MB payload limit", () => {
  const huge = makeDraft({ contentMap: { chapter1: "x".repeat(4 * 1024 * 1024) } });
  assert.equal(validateDraftFile(`${id}.json`, JSON.stringify(huge)).reason, "payload_over_4mb");
});

test("default dry-run checks Neon for duplicates and reports exclusive categories accurately", async () => {
  const root = makeRoot();
  try {
    putDraft(root, existingId, makeDraft({ id: existingId }));
    putDraft(root, id, makeDraft());
    putDraft(root, "32345678901234567890ab", makeDraft({ id: "32345678901234567890ab", ownerId: "" }));
    writeFileSync(path.join(root, "bad-name.json"), "not-json");
    const db = makeSql({ existing: new Map([[existingId, { sentinel: "unchanged" }]]) });
    const logs = [];
    const result = await runImport({ root, databaseUrl: "postgresql://private", sqlFactory: () => db.sql, logger: { log: (line) => logs.push(line) } });

    assert.deepEqual({ eligible: result.eligible, would_import: result.would_import, skipped_existing: result.skipped_existing, skipped_ownerless: result.skipped_ownerless, failed: result.failed }, {
      eligible: 2, would_import: 1, skipped_existing: 1, skipped_ownerless: 1, failed: 1,
    });
    assert.equal(db.statements[0].query, "SELECT 1");
    assert.equal(db.statements.filter((entry) => entry.query.startsWith("SELECT id FROM docstudio_drafts")).length, 2);
    assert.equal(db.statements.some((entry) => entry.query.startsWith("INSERT INTO")), false);
    assert.equal(logs.join("\n").includes(marker), false);
    assert.equal(logs.join("\n").includes(owner), false);
    assert.equal(logs.join("\n").includes("private name"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("dry-run requires DATABASE_URL so it cannot report duplicates without Neon", async () => {
  const root = makeRoot();
  try {
    await assert.rejects(runImport({ root, databaseUrl: "", sqlFactory: () => { throw new Error("must not connect"); }, logger: { log() {} } }), /DATABASE_URL is required/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("apply backs up every original JSON file, preserves sources, and never overwrites duplicates", async () => {
  const root = makeRoot();
  try {
    const original = putDraft(root, id, makeDraft());
    const duplicate = putDraft(root, existingId, makeDraft({ id: existingId, metadata: { ...makeDraft().metadata, projectTitle: "original existing" } }));
    const ownerless = putDraft(root, "32345678901234567890ab", makeDraft({ id: "32345678901234567890ab", ownerId: undefined }));
    const db = makeSql({ existing: new Map([[existingId, { payload: { sentinel: "must not change" } }]]) });
    const result = await runImport({
      root, databaseUrl: "postgresql://private", dryRun: false, sqlFactory: () => db.sql,
      now: () => new Date("2026-12-12T02:03:04.000Z"), logger: { log() {} },
    });

    assert.equal(result.eligible, 2);
    assert.equal(result.imported, 1);
    assert.equal(result.skipped_existing, 1);
    assert.equal(result.skipped_ownerless, 1);
    assert.equal(result.failed, 0);
    assert.equal(result.would_import, 0);
    assert.deepEqual(db.existing.get(id).payload, makeDraft());
    assert.deepEqual(db.existing.get(existingId), { payload: { sentinel: "must not change" } });
    assert.equal(db.statements.some((entry) => entry.query.includes("ON CONFLICT (id) DO NOTHING")), true);

    assert.equal(readFileSync(path.join(root, original.filename), "utf8"), original.raw);
    assert.equal(readFileSync(path.join(root, duplicate.filename), "utf8"), duplicate.raw);
    assert.equal(readFileSync(path.join(root, ownerless.filename), "utf8"), ownerless.raw);
    const backupFiles = readdirSync(result.backup).sort();
    assert.deepEqual(backupFiles, [duplicate.filename, original.filename, ownerless.filename].sort());
    assert.equal(readFileSync(path.join(result.backup, original.filename), "utf8"), original.raw);
    assert.equal(readFileSync(path.join(result.backup, ownerless.filename), "utf8"), ownerless.raw);
  } finally {
    rmSync(root, { recursive: true, force: true });
    for (const entry of readdirSync(tmpdir()).filter((name) => name.startsWith(`${path.basename(root)}-backup-`))) {
      rmSync(path.join(tmpdir(), entry), { recursive: true, force: true });
    }
  }
});

test("apply handles an ID that appears after the existence check as a skipped duplicate", async () => {
  const root = makeRoot();
  try {
    putDraft(root, id, makeDraft());
    const db = makeSql({ conflictIds: new Set([id]) });
    const result = await runImport({ root, databaseUrl: "postgresql://private", dryRun: false, sqlFactory: () => db.sql, logger: { log() {} } });
    assert.equal(result.imported, 0);
    assert.equal(result.skipped_existing, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
    for (const entry of readdirSync(tmpdir()).filter((name) => name.startsWith(`${path.basename(root)}-backup-`))) {
      rmSync(path.join(tmpdir(), entry), { recursive: true, force: true });
    }
  }
});

test("apply writes legacy version 1 consistently in the JSONB payload and version column, preserving source bytes", async () => {
  const root = makeRoot();
  try {
    const legacy = makeDraft();
    delete legacy.version;
    const source = putDraft(root, id, legacy);
    const db = makeSql();
    const result = await runImport({ root, databaseUrl: "postgresql://private", dryRun: false, sqlFactory: () => db.sql, logger: { log() {} } });

    assert.equal(result.imported, 1);
    const inserted = db.existing.get(id);
    assert.equal(inserted.version, 1);
    assert.equal(inserted.payload.version, 1);
    assert.equal(inserted.payload.id, id);
    assert.equal(inserted.payload.ownerId, owner);
    assert.deepEqual(inserted.payload.contentMap, legacy.contentMap);
    assert.equal(readFileSync(path.join(root, source.filename), "utf8"), source.raw);
  } finally {
    rmSync(root, { recursive: true, force: true });
    for (const entry of readdirSync(tmpdir()).filter((name) => name.startsWith(`${path.basename(root)}-backup-`))) {
      rmSync(path.join(tmpdir(), entry), { recursive: true, force: true });
    }
  }
});
