// Usage:
//   pnpm cheatsheets:add -- <file.pdf> "<Title>" ["<Subject>"]
//
// DATABASE_URL may be supplied by the shell or loaded from a local env file.
// The uploader writes PDF bytes and metadata to public.docstudio_cheatsheets.
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import { neon } from "@neondatabase/serverless";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ENV_FILES = [
  ".env.local",
  ".env.development.local",
  ".env.production.local",
  ".env",
];

function parseEnvValue(rawValue) {
  const value = rawValue.trim();

  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1);
    }
  }

  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1);
  }

  return value.replace(/\s+#.*$/, "").trim();
}

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  for (const envFile of ENV_FILES) {
    const path = resolve(process.cwd(), envFile);
    if (!existsSync(path)) continue;

    const contents = readFileSync(path, "utf8");
    for (const line of contents.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.*)\s*$/);
      if (!match) continue;

      const value = parseEnvValue(match[1]);
      if (value) return value;
    }
  }

  return undefined;
}

function validateMetadata(titleArg, subjectArg, fileName) {
  const title = titleArg?.trim();
  const subject = subjectArg === undefined ? "General" : subjectArg.trim();

  if (!title || title.length > 160) {
    throw new Error("Title is required and must be between 1 and 160 characters.");
  }
  if (!subject || subject.length > 80) {
    throw new Error("Subject must be between 1 and 80 characters.");
  }
  if (!fileName || fileName.length > 200 || extname(fileName).toLowerCase() !== ".pdf") {
    throw new Error("The file must have a .pdf extension and a filename of at most 200 characters.");
  }

  return { title, subject };
}

async function main() {
  // pnpm/npm may forward the conventional "--" separator to the script.
  const args = process.argv.slice(2);
  if (args[0] === "--") args.shift();

  const [filePath, titleArg, subjectArg] = args;

  if (!filePath || !titleArg) {
    console.error('Usage: pnpm cheatsheets:add -- <file.pdf> "<Title>" ["<Subject>"]');
    process.exitCode = 1;
    return;
  }

  const databaseUrl = loadDatabaseUrl();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is missing. Set it in your shell or in frontend/.env.local.");
  }

  const absolutePath = resolve(filePath);
  const fileName = basename(absolutePath);
  const { title, subject } = validateMetadata(titleArg, subjectArg, fileName);
  const data = await readFile(absolutePath);

  if (data.byteLength === 0 || data.byteLength > MAX_FILE_BYTES) {
    throw new Error(`PDF size must be between 1 byte and ${MAX_FILE_BYTES / (1024 * 1024)} MiB.`);
  }
  if (data.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("The selected file does not have a valid PDF header.");
  }

  const sql = neon(databaseUrl);
  const [row] = await sql`
    INSERT INTO docstudio_cheatsheets
      (title, subject, file_name, mime_type, size_bytes, data)
    VALUES
      (${title}, ${subject}, ${fileName}, 'application/pdf', ${data.byteLength},
       decode(${data.toString("base64")}, 'base64'))
    RETURNING id
  `;

  console.log(`Uploaded "${title}" under "${subject}" (id: ${row.id}, ${(data.byteLength / 1024).toFixed(1)} KB).`);
}

main().catch((error) => {
  console.error(`Cheatsheet upload failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
