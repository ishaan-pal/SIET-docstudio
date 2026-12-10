import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ExportError, runPdfExport, type Runner } from "./export-runner";
import { DRAFT_ID_PATTERN } from "./draft-store";
import type { StoredDraft } from "./draft-model";
import { INTERNAL_HEADER, internalToken } from "../auth/internal";

export type ExportState = "queued" | "running" | "done" | "failed";

export type ExportJob = {
  exportId: string;
  documentId: string;
  /** draft.updatedAt when the export was requested: a finished export is reused only while the draft is unchanged. */
  draftStamp: string;
  state: ExportState;
  createdAt: number;
  finishedAt?: number;
  fileName?: string;
  bytes?: number;
  error?: string;
};

export class ExportBusyError extends Error {}

export interface ExportService {
  request(draft: StoredDraft): ExportJob;
  latestFor(documentId: string): ExportJob | undefined;
  wouldStart(draft: StoredDraft): boolean;
  waitFor(job: ExportJob, ms: number): Promise<ExportJob>;
}

type Options = { dir: string; baseUrl: string; runner?: Runner; maxQueued?: number; jobTimeoutMs?: number; ttlMs?: number };

/** One export at a time (each one starts a Chromium), a short queue, results kept on disk for a day. */
export class ExportManager implements ExportService {
  private readonly jobs = new Map<string, ExportJob>();
  private readonly latest = new Map<string, string>();
  private readonly waiters = new Map<string, Promise<void>>();
  private readonly queue: string[] = [];
  private busy = false;
  private readonly runner: Runner;
  private readonly maxQueued: number;
  private readonly jobTimeoutMs: number;
  private readonly ttlMs: number;

  constructor(private readonly options: Options) {
    this.runner = options.runner ?? runPdfExport;
    this.maxQueued = options.maxQueued ?? 3;
    this.jobTimeoutMs = options.jobTimeoutMs ?? 150_000;
    this.ttlMs = options.ttlMs ?? 24 * 60 * 60 * 1000;
  }

  latestFor(documentId: string): ExportJob | undefined {
    const id = this.latest.get(documentId);
    return id ? this.jobs.get(id) : undefined;
  }

  wouldStart(draft: StoredDraft): boolean {
    const current = this.latestFor(draft.id);
    return !(current && (current.state === "queued" || current.state === "running" || (current.state === "done" && current.draftStamp === draft.updatedAt)));
  }

  request(draft: StoredDraft): ExportJob {
    const current = this.latestFor(draft.id);
    if (current && (current.state === "queued" || current.state === "running")) return current;
    if (current && current.state === "done" && current.draftStamp === draft.updatedAt) return current;
    if (this.queue.length >= this.maxQueued) throw new ExportBusyError("Too many PDF exports are waiting. Try again in a minute.");

    const job: ExportJob = { exportId: randomBytes(16).toString("base64url"), documentId: draft.id, draftStamp: draft.updatedAt, state: "queued", createdAt: Date.now() };
    this.jobs.set(job.exportId, job);
    this.latest.set(draft.id, job.exportId);
    let release!: () => void;
    this.waiters.set(job.exportId, new Promise<void>((resolve) => { release = resolve; }));
    (job as ExportJob & { release?: () => void }).release = release;
    this.queue.push(job.exportId);
    void this.cleanup();
    void this.pump();
    return job;
  }

  async waitFor(job: ExportJob, ms: number): Promise<ExportJob> {
    const waiter = this.waiters.get(job.exportId);
    if (waiter && (job.state === "queued" || job.state === "running")) {
      await Promise.race([waiter, new Promise((resolve) => setTimeout(resolve, ms))]);
    }
    return this.jobs.get(job.exportId) ?? job;
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    const exportId = this.queue.shift();
    if (!exportId) return;
    const job = this.jobs.get(exportId)!;
    this.busy = true;
    job.state = "running";
    try {
      await fs.mkdir(this.options.dir, { recursive: true });
      const target = path.join(this.options.dir, `${exportId}.pdf`);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ExportError("The export took too long and was stopped.")), this.jobTimeoutMs + 15_000); });
      const result = await Promise.race([this.runner({
        documentId: job.documentId,
        baseUrl: this.options.baseUrl,
        targetPath: target,
        timeoutMs: this.jobTimeoutMs,
        internalAuth: {
          origin: new URL(this.options.baseUrl).origin,
          allowedPath: `/api/drafts/${job.documentId}`,
          headers: { [INTERNAL_HEADER]: internalToken() },
        },
      }), timeout]).finally(() => clearTimeout(timer));
      await fs.writeFile(path.join(this.options.dir, `${exportId}.json`), JSON.stringify({ fileName: result.fileName, documentId: job.documentId }), "utf8");
      Object.assign(job, { state: "done" as const, fileName: result.fileName, bytes: result.bytes, finishedAt: Date.now() });
    } catch (error) {
      console.error("[export] failed", error);
      Object.assign(job, { state: "failed" as const, error: error instanceof ExportError ? error.message : "The PDF export failed unexpectedly.", finishedAt: Date.now() });
    } finally {
      this.busy = false;
      (job as ExportJob & { release?: () => void }).release?.();
      void this.pump();
    }
  }

  private async cleanup(): Promise<void> {
    try {
      const cutoff = Date.now() - this.ttlMs;
      for (const name of await fs.readdir(this.options.dir)) {
        const file = path.join(this.options.dir, name);
        if ((await fs.stat(file)).mtimeMs < cutoff) await fs.rm(file, { force: true });
      }
    } catch {
      /* directory not created yet */
    }
  }
}

/** The finished PDF of an export id, for the download route. */
export async function readExportFile(dir: string, exportId: string): Promise<{ bytes: Buffer; fileName: string } | null> {
  if (!DRAFT_ID_PATTERN.test(exportId)) return null;
  try {
    const meta = JSON.parse(await fs.readFile(path.join(dir, `${exportId}.json`), "utf8")) as { fileName?: string };
    const bytes = await fs.readFile(path.join(dir, `${exportId}.pdf`));
    return { bytes, fileName: (meta.fileName ?? "document.pdf").replace(/[^\w.\- ()]+/g, "_") };
  } catch {
    return null;
  }
}

const globalForExports = globalThis as unknown as { __sietExportManager?: ExportManager };

export function exportDir(): string {
  return process.env.DOCSTUDIO_EXPORT_DIR ?? path.join(process.cwd(), ".data", "exports");
}

/** Origin the headless browser uses to reach this app: set INTERNAL_BASE_URL if the server is not on localhost:3000. */
export function internalBaseUrl(): string {
  return (process.env.INTERNAL_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`).replace(/\/+$/, "");
}

export function getExportManager(): ExportManager {
  globalForExports.__sietExportManager ??= new ExportManager({ dir: exportDir(), baseUrl: internalBaseUrl() });
  return globalForExports.__sietExportManager;
}
