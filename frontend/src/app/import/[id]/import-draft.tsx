"use client";

import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, FileText } from "lucide-react";
import type { DocumentKind } from "@/lib/document-structure";
import { draftStorageKey } from "@/lib/draft-storage";

type Payload = { kind: DocumentKind; title: string; updatedAt: string; version: number; draft: Record<string, unknown> };
type Phase =
  | { name: "loading" }
  | { name: "error"; message: string }
  | { name: "confirm"; payload: Payload; existing: string };

/** True when the browser already holds real work for this document type (not just an empty template). */
function hasRealContent(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { metadata?: Record<string, unknown>; contentMap?: Record<string, unknown> };
    const meta = parsed.metadata ?? {};
    if (["projectTitle", "studentName", "rollNumber", "supervisorName"].some((key) => typeof meta[key] === "string" && (meta[key] as string).trim())) return true;
    return Object.values(parsed.contentMap ?? {}).some((value) => typeof value === "string" && value.replace(/<[^>]*>/g, "").trim());
  } catch {
    return true; // unreadable but present: never overwrite it silently
  }
}

/**
 * Opens a server-side draft (created through the MCP connector) in the browser editor.
 * The editor keeps one local draft per document type, so an existing one is never replaced without asking.
 */
export default function ImportDraft() {
  const params = useParams<{ id: string }>();
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const started = useRef(false);

  const apply = (payload: Payload) => {
    try {
      localStorage.setItem(draftStorageKey(payload.kind), JSON.stringify(payload.draft));
      localStorage.setItem(`siet-docstudio-central-${payload.kind}`, JSON.stringify({ id: params.id, version: payload.version }));
    } catch {
      setPhase({ name: "error", message: "This browser could not store the draft (storage is full or blocked)." });
      return;
    }
    window.location.replace(`/?open=${payload.kind}&draft=${encodeURIComponent(params.id)}`);
  };

  useEffect(() => {
    if (started.current) return; // React strict mode runs effects twice in development
    started.current = true;
    (async () => {
      try {
        const response = await fetch(`/api/drafts/${encodeURIComponent(params.id)}`, { cache: "no-store" });
        if (response.status === 401) { window.location.assign(`/api/auth/login?next=${encodeURIComponent(window.location.pathname)}`); return; }
        if (!response.ok) throw new Error(response.status === 404 ? "This link is not valid, or the document no longer exists." : "The document could not be loaded.");
        const payload = (await response.json()) as Payload;
        const existing = localStorage.getItem(draftStorageKey(payload.kind));
        if (hasRealContent(existing)) setPhase({ name: "confirm", payload, existing: existing ?? "" });
        else apply(payload);
      } catch (error) {
        setPhase({ name: "error", message: error instanceof Error ? error.message : "The document could not be loaded." });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  const downloadBackup = (kind: DocumentKind, raw: string) => {
    const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `siet-docstudio-${kind}-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="document-home document-pending-home">
      <div className="document-home-inner">
        <section className="document-pending-card" aria-live="polite">
          <span className="document-choice-icon document-pending-icon"><FileText size={21} /></span>
          {phase.name === "loading" && (<><span className="document-home-eyebrow">OPENING DRAFT</span><h1>Loading your document…</h1></>)}
          {phase.name === "error" && (
            <>
              <span className="document-home-eyebrow">CANNOT OPEN</span>
              <h1>Something went wrong</h1>
              <p>{phase.message}</p>
              <a className="document-pending-action" href="/"><ArrowLeft size={15} /> Back to DocStudio</a>
            </>
          )}
          {phase.name === "confirm" && (
            <>
              <span className="document-home-eyebrow">REPLACE LOCAL DRAFT?</span>
              <h1>{phase.payload.title}</h1>
              <p>This browser already has a {phase.payload.title} draft. Opening the new document replaces it. Download a backup first if you may want it back.</p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 22 }}>
                <button type="button" className="document-home-back" onClick={() => downloadBackup(phase.payload.kind, phase.existing)}>Download backup of my current draft</button>
                <button type="button" className="document-pending-action" onClick={() => apply(phase.payload)}>Replace and open</button>
                <a className="document-home-back" href="/">Keep my draft</a>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
