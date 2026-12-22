// Usage: node scripts/add-cheatsheet.mjs <file.pdf> "<Title>" ["<Subject>"]
// Reads DATABASE_URL from the environment (or .env.development.local) and inserts the PDF into docstudio_cheatsheets.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

if (!process.env.DATABASE_URL && existsSync(".env.development.local")) {
  const line = readFileSync(".env.development.local", "utf8").split("\n").find((entry) => entry.startsWith("DATABASE_URL="));
  if (line) process.env.DATABASE_URL = line.slice("DATABASE_URL=".length).replace(/^["']|["']$/g, "");
}

const [filePath, title, subject = "General"] = process.argv.slice(2);
if (!filePath || !title) {
  console.error('Usage: node scripts/add-cheatsheet.mjs <file.pdf> "<Title>" ["<Subject>"]');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const data = await readFile(filePath);
if (data.subarray(0, 5).toString() !== "%PDF-") {
  console.error("That file does not look like a PDF.");
  process.exit(1);
}

const sql = neon(process.env.DATABASE_URL);
const [row] = await sql`
  INSERT INTO docstudio_cheatsheets (title, subject, file_name, size_bytes, data)
  VALUES (${title.trim()}, ${subject.trim()}, ${basename(filePath)}, ${data.byteLength}, decode(${data.toString("base64")}, 'base64'))
  RETURNING id`;
console.log(`Added "${title}" (${row.id}).`);
