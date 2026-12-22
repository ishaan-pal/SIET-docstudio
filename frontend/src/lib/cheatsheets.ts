import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

export const CHEATSHEET_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CheatsheetSummary = {
  id: string;
  title: string;
  subject: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
};

export type CheatsheetFile = { fileName: string; data: Buffer };

type Sql = NeonQueryFunction<false, false>;

function database(): Sql {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required to read cheatsheets.");
  const global = globalThis as typeof globalThis & { __sietNeon?: { url: string; sql: Sql } };
  if (!global.__sietNeon || global.__sietNeon.url !== url) global.__sietNeon = { url, sql: neon(url) };
  return global.__sietNeon.sql;
}

export async function listCheatsheets(): Promise<CheatsheetSummary[]> {
  const rows = await database()`
    SELECT id, title, subject, file_name, size_bytes, created_at
    FROM docstudio_cheatsheets
    ORDER BY subject ASC, title ASC`;
  return rows.map((row) => ({
    id: String(row.id),
    title: String(row.title),
    subject: String(row.subject),
    fileName: String(row.file_name),
    sizeBytes: Number(row.size_bytes),
    createdAt: new Date(row.created_at as string).toISOString(),
  }));
}

export async function getCheatsheetFile(id: string): Promise<CheatsheetFile | null> {
  if (!CHEATSHEET_ID_PATTERN.test(id)) return null;
  const rows = await database()`
    SELECT file_name, encode(data, 'base64') AS data
    FROM docstudio_cheatsheets
    WHERE id = ${id}`;
  if (rows.length === 0) return null;
  return { fileName: String(rows[0].file_name), data: Buffer.from(String(rows[0].data), "base64") };
}
