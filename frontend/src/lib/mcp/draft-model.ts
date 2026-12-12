import {
  CHAPTER_LAYOUT_VERSION,
  DOCUMENT_CHAPTERS,
  buildDocumentSections,
  chapterIdsFor,
  initialChapterPageCounts,
  type DocumentKind,
  type SectionDef,
} from "../document-structure";

/**
 * Server-side draft model. A StoredDraft is the browser draft the editor already understands
 * ({ metadata, contentMap, chapterPageCounts, headingPages, chapterLayout }, see page.tsx) plus an id and timestamps.
 */

export const DOCUMENT_KINDS = ["project-report", "seminar-report", "synopsis", "practical-file"] as const satisfies readonly DocumentKind[];

export const DOCUMENT_TITLES: Record<DocumentKind, string> = {
  "project-report": "Project Report",
  "seminar-report": "Seminar Report",
  synopsis: "Project Synopsis",
  "practical-file": "Practical File",
};

/** Mirrors `Metadata` / `defaultMetadata` in page.tsx. */
export type DraftMetadata = {
  projectTitle: string;
  documentLabel: string;
  studentName: string;
  rollNumber: string;
  supervisorName: string;
  department: string;
  batchYear: string;
  certification: string;
  certificatePage: string;
};

export const COVER_FIELDS = ["projectTitle", "studentName", "rollNumber", "supervisorName", "department", "batchYear"] as const;
export type CoverField = (typeof COVER_FIELDS)[number];

export type BrowserDraft = {
  metadata: DraftMetadata;
  contentMap: Record<string, string>;
  chapterPageCounts: Record<string, number>;
  headingPages: Record<string, Record<string, number>>;
  chapterLayout: string;
};

export type StoredDraft = BrowserDraft & {
  id: string;
  kind: DocumentKind;
  /** `sub` of the account that created the draft. Ownerless drafts are inaccessible. */
  ownerId?: string;
  createdAt: string;
  updatedAt: string;
  /** Database optimistic concurrency revision. */
  version: number;
};

export function newDraft(id: string, kind: DocumentKind, now: Date = new Date()): StoredDraft {
  const stamp = now.toISOString();
  return {
    id,
    kind,
    createdAt: stamp,
    updatedAt: stamp,
    version: 1,
    metadata: {
      projectTitle: "",
      documentLabel: DOCUMENT_TITLES[kind],
      studentName: "",
      rollNumber: "",
      supervisorName: "",
      department: "",
      batchYear: "",
      certification: "off",
      certificatePage: "on",
    },
    contentMap: {},
    chapterPageCounts: initialChapterPageCounts(kind),
    headingPages: {},
    chapterLayout: CHAPTER_LAYOUT_VERSION, // a draft without this is migrated as the OLD five-chapter layout
  };
}

/** Exactly the object the editor stores in localStorage. */
export function toBrowserDraft(draft: StoredDraft): BrowserDraft {
  const { metadata, contentMap, chapterPageCounts, headingPages, chapterLayout } = draft;
  return { metadata, contentMap, chapterPageCounts, headingPages, chapterLayout };
}

/** Front matter + other back matter. Mirrors `baseSections` in page.tsx (id / label / group / page only). KEEP IN SYNC. */
const BASE_SECTIONS: SectionDef[] = [
  { id: "cover", label: "Cover page", title: "Cover", group: "Front matter", page: "i" },
  { id: "declaration", label: "Candidate's declaration", title: "Candidate's Declaration", group: "Front matter", page: "ii" },
  { id: "certificate", label: "Certificate", title: "Certificate", group: "Front matter", page: "iii" },
  { id: "acknowledgements", label: "Acknowledgements", title: "Acknowledgements", group: "Front matter", page: "iii" },
  { id: "abstract", label: "Abstract", title: "Abstract", group: "Front matter", page: "iv" },
  { id: "toc", label: "Table of contents", title: "Table of Contents", group: "Front matter", page: "v" },
  { id: "figures", label: "List of figures", title: "List of Figures", group: "Front matter", page: "vi" },
  { id: "tables", label: "List of tables", title: "List of Tables", group: "Front matter", page: "vii" },
  { id: "abbreviations", label: "Abbreviations", title: "Abbreviations", group: "Front matter", page: "viii" },
];

export function sectionsFor(kind: DocumentKind): SectionDef[] {
  return buildDocumentSections(kind, BASE_SECTIONS);
}

export function chapterInfo(kind: DocumentKind) {
  return DOCUMENT_CHAPTERS[kind].map((chapter, index) => ({
    id: `chapter${index + 1}`,
    number: index + 1,
    title: chapter.title,
    guidance: chapter.guidance,
  }));
}

export { chapterIdsFor };

/** Same rule as certificationModeFor() in page.tsx. */
export function certificationModeFor(kind: DocumentKind): "required" | "hidden" | "optional" {
  if (kind === "project-report" || kind === "synopsis") return "required";
  if (kind === "seminar-report") return "hidden";
  return "optional";
}

/** Same rule as `certificateOn` in page.tsx: whether the Certificate page (a scanned image) is part of the document. */
export function certificatePageOn(draft: Pick<StoredDraft, "kind" | "metadata">): boolean {
  return draft.kind === "seminar-report" || (draft.kind === "practical-file" && draft.metadata.certificatePage !== "off");
}
