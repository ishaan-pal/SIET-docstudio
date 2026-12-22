"use client";

import { useState } from "react";
import useSWR from "swr";
import { ArrowLeft, ChevronRight, Download, ExternalLink, FileText, NotebookPen, RefreshCw, ScrollText } from "lucide-react";
import type { CheatsheetSummary } from "@/lib/cheatsheets";

type Folder = "notes" | "cheatsheets";

const FOLDERS: { id: Folder; title: string; description: string; detail: string }[] = [
  { id: "notes", title: "Notes", description: "Subject-wise class notes, neatly organised unit by unit for quick revision.", detail: "Coming soon" },
  { id: "cheatsheets", title: "Cheatsheets", description: "One-page PDF references for formulas, syntax and key concepts before the exam.", detail: "PDF library" },
];

const fetchCheatsheets = async (url: string): Promise<CheatsheetSummary[]> => {
  const response = await fetch(url, { cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Could not load cheatsheets.");
  return body.cheatsheets;
};

const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);
const formatDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function LibraryHeader({ onBack, backLabel }: { onBack: () => void; backLabel: string }) {
  return (
    <header className="document-home-header">
      <div className="brand-lockup">
        <div className="brand-mark">S</div>
        <div><strong>SIET Studio</strong><span>NOTES · CHEATSHEETS</span></div>
      </div>
      <button type="button" className="document-home-back" onClick={onBack}><ArrowLeft size={15} /> {backLabel}</button>
    </header>
  );
}

function FolderArt({ kind }: { kind: Folder }) {
  return (
    <span className="nl-folder-art" aria-hidden="true">
      <span className="nl-folder-back" />
      <span className="nl-folder-sheet nl-folder-sheet-1" />
      <span className="nl-folder-sheet nl-folder-sheet-2" />
      <span className="nl-folder-front">{kind === "notes" ? <NotebookPen size={18} /> : <ScrollText size={18} />}</span>
    </span>
  );
}

function FolderPicker({ onOpen, onBack, count }: { onOpen: (folder: Folder) => void; onBack: () => void; count?: number }) {
  return (
    <>
      <LibraryHeader onBack={onBack} backLabel="All document types" />
      <section className="nl-intro">
        <span className="document-home-eyebrow">STUDY LIBRARY</span>
        <h1>Notes <span className="document-home-mark">/</span> Cheatsheets</h1>
        <p className="document-home-lede">Open a folder to browse study material shared for SIET students.</p>
      </section>
      <section className="document-choice-grid nl-folder-grid" aria-label="Choose a folder">
        {FOLDERS.map((folder, index) => (
          <button
            type="button"
            key={folder.id}
            className="document-choice-card document-choice-ready nl-folder-card"
            style={{ "--i": index } as React.CSSProperties}
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
              event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
            }}
            onClick={() => onOpen(folder.id)}
          >
            <span className="document-choice-top">
              <FolderArt kind={folder.id} />
              <span className="document-choice-key" aria-hidden="true">{index + 1}</span>
            </span>
            <span className="document-choice-title">{folder.title}</span>
            <span className="document-choice-description">{folder.description}</span>
            <span className="document-choice-meta">
              <span className={`document-choice-detail ${folder.id === "cheatsheets" ? "is-ready" : "is-planned"}`}>
                <span className="document-choice-status-dot" />
                <span>
                  <strong>{folder.id === "cheatsheets" ? (count === undefined ? "PDF files" : `${count} ${count === 1 ? "file" : "files"}`) : "Notes folder"}</strong>
                  <small>{folder.detail}</small>
                </span>
              </span>
              <span className="document-choice-go"><ChevronRight size={16} className="document-choice-arrow" aria-hidden="true" /></span>
            </span>
          </button>
        ))}
      </section>
    </>
  );
}

function NotesBuddy() {
  return (
    <svg className="pcs-buddy" viewBox="0 0 160 170" role="img" aria-labelledby="nl-buddy-title">
      <title id="nl-buddy-title">A cheerful notebook character holding a pencil</title>
      <g className="pcs-body">
        <path className="pcs-sheet" d="M28 22h84a8 8 0 0 1 8 8v118a8 8 0 0 1-8 8H28a8 8 0 0 1-8-8V30a8 8 0 0 1 8-8z" />
        <g className="nl-rings">
          <circle cx="40" cy="22" r="5" /><circle cx="60" cy="22" r="5" /><circle cx="80" cy="22" r="5" /><circle cx="100" cy="22" r="5" />
        </g>
        <line className="pcs-margin" x1="36" y1="34" x2="36" y2="148" />
        <g className="pcs-eyes">
          <ellipse cx="58" cy="80" rx="5" ry="6.5" />
          <ellipse cx="88" cy="80" rx="5" ry="6.5" />
        </g>
        <circle className="pcs-shine" cx="60" cy="77" r="1.7" />
        <circle className="pcs-shine" cx="90" cy="77" r="1.7" />
        <ellipse className="pcs-cheek" cx="48" cy="94" rx="6.5" ry="4" />
        <ellipse className="pcs-cheek" cx="98" cy="94" rx="6.5" ry="4" />
        <path className="pcs-smile" d="M64 94q9 9 18 0" />
        <line className="pcs-text" x1="46" y1="118" x2="104" y2="118" />
        <line className="pcs-text" x1="46" y1="130" x2="90" y2="130" />
        <line className="pcs-text nl-writing" x1="46" y1="142" x2="78" y2="142" />
      </g>
      <g className="nl-pencil">
        <path className="pcs-glass" d="M128 70l12 6-26 58-10 6 0-12z" />
        <path className="pcs-liquid" d="M128 70l12 6-4 8-12-6z" />
      </g>
    </svg>
  );
}

function NotesComingSoon({ onBack }: { onBack: () => void }) {
  return (
    <>
      <LibraryHeader onBack={onBack} backLabel="All folders" />
      <section className="document-pending-card pcs-card" aria-labelledby="nl-notes-heading">
        <NotesBuddy />
        <div className="pcs-copy">
          <span className="pcs-badge"><NotebookPen size={14} aria-hidden="true" /> Coming soon</span>
          <h1 id="nl-notes-heading">Notes are still being written</h1>
          <p>
            We&apos;re collecting and tidying subject-wise notes so every unit is easy to revise. They&apos;ll land here shortly.
            Until then, the Cheatsheets folder is open for quick one-page references.
          </p>
          <button type="button" className="document-pending-action" onClick={onBack}><ArrowLeft size={15} /> Back to folders</button>
        </div>
      </section>
    </>
  );
}

function CheatsheetList({ onBack }: { onBack: () => void }) {
  const { data, error, isLoading, isValidating, mutate } = useSWR("/api/cheatsheets", fetchCheatsheets, {
    refreshInterval: 30000,
    revalidateOnFocus: true,
  });

  const groups = new Map<string, CheatsheetSummary[]>();
  for (const sheet of data ?? []) groups.set(sheet.subject, [...(groups.get(sheet.subject) ?? []), sheet]);

  return (
    <>
      <LibraryHeader onBack={onBack} backLabel="All folders" />
      <section className="nl-intro nl-intro-row">
        <div>
          <span className="document-home-eyebrow">FOLDER · CHEATSHEETS</span>
          <h1>Cheatsheets</h1>
          <p className="document-home-lede">
            {data ? `${data.length} ${data.length === 1 ? "PDF" : "PDFs"} across ${groups.size} ${groups.size === 1 ? "subject" : "subjects"}. New files appear here automatically.` : "One-page PDF references, grouped by subject."}
          </p>
        </div>
        <button type="button" className="document-home-back" onClick={() => mutate()} disabled={isValidating} aria-label="Refresh cheatsheets">
          <RefreshCw size={15} className={isValidating ? "nl-spin" : undefined} /> Refresh
        </button>
      </section>

      {isLoading && (
        <div className="nl-sheet-grid" aria-busy="true" aria-label="Loading cheatsheets">
          {[0, 1, 2].map((n) => <div key={n} className="nl-sheet-card nl-skeleton" />)}
        </div>
      )}

      {error && !data && (
        <div className="nl-empty" role="alert">
          <strong>Couldn&apos;t load cheatsheets.</strong>
          <span>{error.message}</span>
          <button type="button" className="document-pending-action" onClick={() => mutate()}><RefreshCw size={15} /> Try again</button>
        </div>
      )}

      {data && data.length === 0 && (
        <div className="nl-empty">
          <strong>This folder is empty for now.</strong>
          <span>Cheatsheets added to the library will show up here automatically.</span>
        </div>
      )}

      {[...groups.entries()].map(([subject, sheets], groupIndex) => (
        <section key={subject} className="nl-subject" aria-labelledby={`nl-subject-${groupIndex}`} style={{ "--i": groupIndex } as React.CSSProperties}>
          <h2 id={`nl-subject-${groupIndex}`}><span>{subject}</span><small>{sheets.length} {sheets.length === 1 ? "file" : "files"}</small></h2>
          <ul className="nl-sheet-grid">
            {sheets.map((sheet, index) => (
              <li key={sheet.id} className="nl-sheet-card" style={{ "--i": index } as React.CSSProperties}>
                <span className="nl-pdf-thumb" aria-hidden="true"><FileText size={20} /><span>PDF</span></span>
                <span className="nl-sheet-copy">
                  <strong className="nl-sheet-title">{sheet.title}</strong>
                  <span className="nl-sheet-file">{sheet.fileName}</span>
                  <span className="nl-sheet-meta">{formatSize(sheet.sizeBytes)} · Added {formatDate(sheet.createdAt)}</span>
                </span>
                <span className="nl-sheet-actions">
                  <a href={`/api/cheatsheets/${sheet.id}`} target="_blank" rel="noopener noreferrer" className="nl-action nl-action-primary">
                    <ExternalLink size={14} aria-hidden="true" /> Open<span className="sr-only"> {sheet.title} in a new tab</span>
                  </a>
                  <a href={`/api/cheatsheets/${sheet.id}?download=1`} download={sheet.fileName} className="nl-action" aria-label={`Download ${sheet.title}`}>
                    <Download size={14} aria-hidden="true" />
                  </a>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export function NotesLibrary({ onBack }: { onBack: () => void }) {
  const [folder, setFolder] = useState<Folder | null>(null);
  const { data } = useSWR("/api/cheatsheets", fetchCheatsheets, { revalidateOnFocus: false });

  return (
    <main className="document-home nl-home">
      <div className="document-home-inner">
        {folder === null && <FolderPicker onOpen={setFolder} onBack={onBack} count={data?.length} />}
        {folder === "notes" && <NotesComingSoon onBack={() => setFolder(null)} />}
        {folder === "cheatsheets" && <CheatsheetList onBack={() => setFolder(null)} />}
      </div>
    </main>
  );
}
