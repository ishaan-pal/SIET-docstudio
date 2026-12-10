import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { StoredDraft } from "./draft-model";

/** 128-bit random id (22 base64url characters). It is also the access capability of the draft until real auth exists (Phase 3). */
export const DRAFT_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const newDraftId = (): string => randomBytes(16).toString("base64url");

// Whole-draft hard cap. Image/chart blocks can be large (base64 SVG); tool-level guards catch oversize before save.
export const MAX_DRAFT_BYTES = 4 * 1024 * 1024;

export class DraftNotFoundError extends Error {}

export interface DraftStore {
  create(draft: StoredDraft): Promise<void>;
  get(id: string): Promise<StoredDraft | null>;
  countByOwner(ownerId: string): Promise<number>;
  /** Read-modify-write under a per-draft lock; `mutate` edits the draft in place (or throws to abort). */
  update(id: string, mutate: (draft: StoredDraft) => void): Promise<StoredDraft>;
}

/**
 * One JSON file per draft under DOCSTUDIO_DATA_DIR (default ./.data/drafts). Fine for one server process, local use or
 * a persistent disk. Serverless hosts have no durable disk: swap this class for a database one (same interface).
 */
export class FileDraftStore implements DraftStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly dir: string) {}

  private fileFor(id: string): string {
    if (!DRAFT_ID_PATTERN.test(id)) throw new DraftNotFoundError("Invalid document id.");
    return path.join(this.dir, `${id}.json`);
  }

  private async write(draft: StoredDraft): Promise<void> {
    const body = JSON.stringify(draft);
    if (Buffer.byteLength(body) > MAX_DRAFT_BYTES) throw new Error("This document is too large to store (limit 4 MB). Use fewer/smaller pictures or split content.");
    await fs.mkdir(this.dir, { recursive: true });
    const target = this.fileFor(draft.id);
    const temp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    await fs.writeFile(temp, body, "utf8");
    await fs.rename(temp, target); // atomic replace: a reader never sees a half-written draft
  }

  async create(draft: StoredDraft): Promise<void> {
    await this.write(draft);
  }

  async get(id: string): Promise<StoredDraft | null> {
    try {
      return JSON.parse(await fs.readFile(this.fileFor(id), "utf8")) as StoredDraft;
    } catch (error) {
      if (error instanceof DraftNotFoundError || (error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async countByOwner(ownerId: string): Promise<number> {
    let count = 0;
    try {
      for (const name of await fs.readdir(this.dir)) {
        if (!name.endsWith(".json")) continue;
        try {
          if ((JSON.parse(await fs.readFile(path.join(this.dir, name), "utf8")) as StoredDraft).ownerId === ownerId) count += 1;
        } catch { /* unreadable file: ignore */ }
      }
    } catch { /* directory not created yet */ }
    return count;
  }

  update(id: string, mutate: (draft: StoredDraft) => void): Promise<StoredDraft> {
    const previous = this.queues.get(id) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(async () => {
      const draft = await this.get(id);
      if (!draft) throw new DraftNotFoundError("No document with that id.");
      mutate(draft);
      draft.updatedAt = new Date().toISOString();
      await this.write(draft);
      return draft;
    });
    this.queues.set(id, run);
    void run.finally(() => { if (this.queues.get(id) === run) this.queues.delete(id); }).catch(() => undefined);
    return run;
  }
}

const globalForStore = globalThis as unknown as { __sietDraftStore?: DraftStore };

/** One store per server process (survives Next.js hot reloads). */
export function getDraftStore(): DraftStore {
  globalForStore.__sietDraftStore ??= new FileDraftStore(process.env.DOCSTUDIO_DATA_DIR ?? path.join(process.cwd(), ".data", "drafts"));
  return globalForStore.__sietDraftStore;
}
