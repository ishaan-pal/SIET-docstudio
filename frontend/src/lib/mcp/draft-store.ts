import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { randomBytes } from "node:crypto";
import type { StoredDraft } from "./draft-model";

/** 128-bit random id (22 base64url characters). Authentication and ownership are still required to access a draft. */
export const DRAFT_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const newDraftId = (): string => randomBytes(16).toString("base64url");
export const MAX_DRAFT_BYTES = 4 * 1024 * 1024;

export class DraftNotFoundError extends Error {}
export class DraftConflictError extends Error {
  constructor(message = "This document changed in another session. Reload the latest version before saving.") { super(message); }
}
export class DatabaseConfigError extends Error {
  constructor() { super("DATABASE_URL is required to use DocStudio's PostgreSQL draft store."); }
}

export interface DraftStore {
  create(draft: StoredDraft): Promise<void>;
  get(id: string): Promise<StoredDraft | null>;
  countByOwner(ownerId: string): Promise<number>;
  /** Read-modify-write; mutate edits the draft in place (or throws to abort). */
  update(id: string, mutate: (draft: StoredDraft) => void, expectedVersion?: number): Promise<StoredDraft>;
}

type DraftRow = { payload: StoredDraft; version: number; owner_id: string };
type Sql = NeonQueryFunction<false, false>;

/** Neon HTTP driver reuses a lightweight HTTP client and does not hold per-function TCP connections. */
function database(): Sql {
  const url = process.env.DATABASE_URL;
  if (!url) throw new DatabaseConfigError();
  const global = globalThis as typeof globalThis & { __sietNeon?: { url: string; sql: Sql } };
  if (!global.__sietNeon || global.__sietNeon.url !== url) global.__sietNeon = { url, sql: neon(url) };
  return global.__sietNeon.sql;
}

function fromRow(row: DraftRow): StoredDraft {
  const payload = row.payload;
  return { ...payload, ownerId: row.owner_id, version: Number(row.version) };
}

/** Central durable storage. The client is initialized only when a store method is called at request time. */
export class NeonDraftStore implements DraftStore {
  async create(draft: StoredDraft): Promise<void> {
    if (!draft.ownerId) throw new Error("Drafts require an authenticated owner.");
    if (!DRAFT_ID_PATTERN.test(draft.id)) throw new DraftNotFoundError("Invalid document id.");
    const body = JSON.stringify({ ...draft, version: draft.version ?? 1 });
    if (Buffer.byteLength(body) > MAX_DRAFT_BYTES) throw new Error("This document is too large to store (limit 4 MB). Use fewer/smaller pictures or split content.");
    const rows = await database()`
      INSERT INTO docstudio_drafts (id, owner_id, kind, payload, created_at, updated_at, version)
      VALUES (${draft.id}, ${draft.ownerId ?? null}, ${draft.kind}, ${body}::jsonb, ${draft.createdAt}, ${draft.updatedAt}, ${draft.version ?? 1})
      ON CONFLICT (id) DO NOTHING
      RETURNING id`;
    if (rows.length === 0) throw new DraftConflictError("A document with this ID already exists.");
  }

  async get(id: string): Promise<StoredDraft | null> {
    if (!DRAFT_ID_PATTERN.test(id)) return null;
    const rows = await database()`
      SELECT payload, owner_id, version FROM docstudio_drafts WHERE id = ${id} LIMIT 1` as DraftRow[];
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async countByOwner(ownerId: string): Promise<number> {
    const rows = await database()`
      SELECT count(*)::int AS count FROM docstudio_drafts WHERE owner_id = ${ownerId}` as Array<{ count: number }>;
    return Number(rows[0]?.count ?? 0);
  }

  async update(id: string, mutate: (draft: StoredDraft) => void, expectedVersion?: number): Promise<StoredDraft> {
    if (!DRAFT_ID_PATTERN.test(id)) throw new DraftNotFoundError("Invalid document id.");
    const maxAttempts = expectedVersion === undefined ? 5 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const current = await this.get(id);
      if (!current) throw new DraftNotFoundError("No document with that id.");
      if (expectedVersion !== undefined && current.version !== expectedVersion) throw new DraftConflictError();
      mutate(current);
      current.updatedAt = new Date().toISOString();
      current.version += 1;
      const body = JSON.stringify(current);
      if (Buffer.byteLength(body) > MAX_DRAFT_BYTES) throw new Error("This document is too large to store (limit 4 MB). Use fewer/smaller pictures or split content.");
      const rows = await database()`
        UPDATE docstudio_drafts
        SET payload = ${body}::jsonb, updated_at = ${current.updatedAt}, version = ${current.version}
        WHERE id = ${id} AND version = ${current.version - 1}
        RETURNING id`;
      if (rows.length) return current;
      if (expectedVersion !== undefined) throw new DraftConflictError();
    }
    throw new DraftConflictError("This document is being changed by another request. Please retry your update.");
  }
}

const globalForStore = globalThis as unknown as { __sietDraftStore?: DraftStore };

/** One store per server process; constructing the store does not read configuration or connect. */
export function getDraftStore(): DraftStore {
  globalForStore.__sietDraftStore ??= new NeonDraftStore();
  return globalForStore.__sietDraftStore;
}
