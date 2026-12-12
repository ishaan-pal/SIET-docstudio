import { copyFile, mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

export const MAX_DRAFT_BYTES = 4 * 1024 * 1024;
export const DOCUMENT_KINDS = new Set(["project-report", "seminar-report", "synopsis", "practical-file"]);
const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const METADATA_FIELDS = ["projectTitle", "documentLabel", "studentName", "rollNumber", "supervisorName", "department", "batchYear", "certification", "certificatePage"];

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTimestamp(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-](\d{2}):(\d{2}))$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  const calendarDate = new Date(0);
  calendarDate.setUTCHours(0, 0, 0, 0);
  calendarDate.setUTCFullYear(year, month - 1, day);
  const offsetValid = !offsetHourText || (Number(offsetHourText) <= 23 && Number(offsetMinuteText) <= 59);
  return calendarDate.getUTCFullYear() === year && calendarDate.getUTCMonth() === month - 1 && calendarDate.getUTCDate() === day &&
    Number(hourText) <= 23 && Number(minuteText) <= 59 && Number(secondText) <= 59 && offsetValid && Number.isFinite(Date.parse(value));
}

function isPositiveIntegerMap(value) {
  return isRecord(value) && Object.values(value).every((item) => Number.isInteger(item) && item > 0);
}

function isHeadingPages(value) {
  return isRecord(value) && Object.values(value).every(isPositiveIntegerMap);
}

export function isOwnerlessDraft(draft) {
  return isRecord(draft) && (typeof draft.ownerId !== "string" || draft.ownerId.trim().length === 0);
}

/** Returns a safe reason code; it never includes document content or identity values. */
export function validateDraftFile(filename, raw) {
  let draft;
  try {
    draft = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  if (!isRecord(draft)) return { ok: false, reason: "invalid_payload" };

  // Ownerless rows are categorized separately by the caller, never repaired or assigned an owner.
  if (isOwnerlessDraft(draft)) return { ok: false, ownerless: true, reason: "ownerless" };
  const filenameId = filename.endsWith(".json") ? filename.slice(0, -5) : "";
  if (!ID_PATTERN.test(filenameId) || !ID_PATTERN.test(draft.id) || filenameId !== draft.id) {
    return { ok: false, reason: "invalid_id_or_filename_mismatch" };
  }
  if (!DOCUMENT_KINDS.has(draft.kind)) return { ok: false, reason: "unsupported_kind" };
  if (!isTimestamp(draft.createdAt) || !isTimestamp(draft.updatedAt)) return { ok: false, reason: "invalid_timestamps" };
  const hasVersion = Object.hasOwn(draft, "version");
  if (hasVersion && (!Number.isInteger(draft.version) || draft.version < 1)) return { ok: false, reason: "invalid_version" };
  // Old FileDraftStore records predate concurrency versions. Normalize a copy; never mutate source data.
  const normalizedDraft = hasVersion ? draft : { ...draft, version: 1 };

  const metadata = normalizedDraft.metadata;
  const validMetadata = isRecord(metadata) && METADATA_FIELDS.every((field) => typeof metadata[field] === "string");
  const validContentMap = isRecord(normalizedDraft.contentMap) && Object.values(normalizedDraft.contentMap).every((value) => typeof value === "string");
  const validChapterLayout = typeof normalizedDraft.chapterLayout === "string" && normalizedDraft.chapterLayout.length > 0;
  if (!validMetadata || !validContentMap || !isPositiveIntegerMap(normalizedDraft.chapterPageCounts) || !isHeadingPages(normalizedDraft.headingPages) || !validChapterLayout) {
    return { ok: false, reason: "invalid_browser_draft_structure" };
  }

  let payloadBytes;
  try {
    payloadBytes = Buffer.byteLength(JSON.stringify(normalizedDraft), "utf8");
  } catch {
    return { ok: false, reason: "invalid_payload" };
  }
  if (payloadBytes > MAX_DRAFT_BYTES) return { ok: false, reason: "payload_over_4mb" };
  return { ok: true, draft: normalizedDraft, payloadBytes };
}

function backupDirectory(root, now) {
  const stamp = now().toISOString().replaceAll(/[:.]/g, "-");
  return `${root}-backup-${stamp}`;
}

async function preserveJsonFiles(root, filenames, now) {
  const backup = backupDirectory(root, now);
  await mkdir(backup, { recursive: false });
  for (const filename of filenames) await copyFile(path.join(root, filename), path.join(backup, filename));
  return backup;
}

function makeSummary({ dryRun, eligible, wouldImport, skippedExisting, skippedOwnerless, failed, imported }) {
  return {
    mode: dryRun ? "dry-run" : "apply",
    eligible,
    would_import: wouldImport,
    skipped_existing: skippedExisting,
    skipped_ownerless: skippedOwnerless,
    failed,
    ...(dryRun ? {} : { imported }),
  };
}

export async function runImport({
  root = process.env.DOCSTUDIO_DATA_DIR ?? path.join(process.cwd(), ".data", "drafts"),
  databaseUrl = process.env.DATABASE_URL,
  dryRun = true,
  sqlFactory = neon,
  now = () => new Date(),
  logger = console,
} = {}) {
  if (!databaseUrl) throw new Error("DATABASE_URL is required to check or import local drafts.");
  const filenames = (await readdir(root).catch((error) => {
    if (error?.code === "ENOENT") return [];
    throw error;
  })).filter((filename) => filename.endsWith(".json"));

  let backup = null;
  if (!dryRun) {
    // A complete backup is mandatory: if it cannot be made, the import does not start.
    backup = await preserveJsonFiles(root, filenames, now);
    logger.log(`Backup preserved in timestamped directory ${path.basename(backup)} (${filenames.length} JSON files).`);
  }

  const sql = sqlFactory(databaseUrl);
  // Force a real connection even for an empty directory; subsequent checks use this reusable Neon HTTP client.
  await sql`SELECT 1`;

  let eligible = 0;
  let wouldImport = 0;
  let skippedExisting = 0;
  let skippedOwnerless = 0;
  let failed = 0;
  let imported = 0;

  for (const filename of filenames) {
    let raw;
    try {
      raw = await readFile(path.join(root, filename), "utf8");
    } catch {
      failed += 1;
      continue;
    }

    const validation = validateDraftFile(filename, raw);
    if (!validation.ok) {
      if (validation.ownerless) skippedOwnerless += 1;
      else failed += 1;
      continue;
    }

    eligible += 1;
    const { draft } = validation;
    try {
      const existing = await sql`SELECT id FROM docstudio_drafts WHERE id = ${draft.id} LIMIT 1`;
      if (existing.length > 0) {
        skippedExisting += 1;
        continue;
      }
      if (dryRun) {
        wouldImport += 1;
        continue;
      }

      // Keep all validated StoredDraft values untouched and rely on the unique primary key for race-safe skips.
      const body = JSON.stringify(draft);
      const inserted = await sql`
        INSERT INTO docstudio_drafts (id, owner_id, kind, payload, created_at, updated_at, version)
        VALUES (${draft.id}, ${draft.ownerId}, ${draft.kind}, ${body}::jsonb, ${draft.createdAt}, ${draft.updatedAt}, ${draft.version})
        ON CONFLICT (id) DO NOTHING RETURNING id`;
      if (inserted.length > 0) imported += 1;
      else skippedExisting += 1;
    } catch {
      // Driver errors can contain SQL or input data. Only increment the count; never print them.
      failed += 1;
    }
  }

  const summary = makeSummary({ dryRun, eligible, wouldImport, skippedExisting, skippedOwnerless, failed, imported });
  logger.log(`${dryRun ? "Dry run" : "Import"} complete: ${Object.entries(summary).filter(([key]) => key !== "mode").map(([key, value]) => `${key}=${value}`).join(" ")}`);
  return { ...summary, backup };
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  const apply = process.argv.includes("--apply");
  const dryRun = !apply || process.argv.includes("--dry-run");
  try {
    const summary = await runImport({ dryRun });
    if (summary.failed > 0) process.exitCode = 1;
  } catch (error) {
    // Configuration and connection errors are safe to show; driver-specific details are intentionally omitted.
    loggerError(error);
    process.exitCode = 1;
  }
}

function loggerError(error) {
  if (error instanceof Error && error.message === "DATABASE_URL is required to check or import local drafts.") {
    console.error(error.message);
    return;
  }
  console.error("Draft import could not complete. Check the database connection and backup directory, then retry.");
}
