import { stripManualReferenceNumbers } from "./reference-numbering";

/**
 * What each document type contains: its chapters, how its References /
 * Bibliography page is named, the default chapter coverage sentence of the
 * Abstract, and how drafts saved under an older chapter layout are carried over.
 */

export type Group = "Front matter" | "Main content" | "Back matter";
export type SectionDef = { id: string; label: string; title: string; group: Group; page: string; chapter?: string; guidance?: string };
export type DocumentKind = "project-report" | "seminar-report" | "synopsis" | "practical-file";

type ChapterDefinition = {
  label: string;
  title: string;
  guidance: string;
  /** Verb phrase for the Abstract's default coverage sentence: "Chapter 1 <coverage>". */
  coverage: string;
};

/* ------------------------------------------------------------------------- */
/* Chapters per document type                                                 */
/* ------------------------------------------------------------------------- */

const INTRODUCTION: ChapterDefinition = {
  label: "Introduction",
  title: "Introduction",
  guidance: "Introduce the project context, background, problem, objectives, scope and significance.",
  coverage: "introduces the project and its objectives",
};
const LITERATURE_REVIEW: ChapterDefinition = {
  label: "Literature review",
  title: "Literature Review",
  guidance: "Critically analyse relevant past work, including strengths, limitations, methods, findings and gaps.",
  coverage: "reviews related literature",
};
const PROPOSED_METHODOLOGY: ChapterDefinition = {
  label: "Proposed methodology",
  title: "Proposed Methodology",
  guidance: "Explain the approach, project design, data collection, analysis techniques, tools and limitations.",
  coverage: "presents the proposed methodology",
};

/** Project report and seminar report. */
const REPORT_CHAPTERS: readonly ChapterDefinition[] = [
  INTRODUCTION,
  LITERATURE_REVIEW,
  PROPOSED_METHODOLOGY,
  {
    label: "Implementation",
    title: "Implementation",
    guidance: "Describe how the proposed design was implemented: technologies and tools, modules, algorithms, code structure and key implementation decisions.",
    coverage: "describes the implementation",
  },
  {
    label: "System design",
    title: "System Design",
    guidance: "Present the system architecture and design: components, data flow, database and interface design, diagrams and the decisions behind them.",
    coverage: "presents the system design",
  },
  {
    label: "Results and discussion",
    title: "Results and Discussion",
    guidance: "Interpret results, compare with existing literature where applicable, and explain their implications.",
    coverage: "discusses the results",
  },
  {
    label: "Future scope and conclusion",
    title: "Future Scope and Conclusion",
    guidance: "Summarise key contributions, state the conclusion and propose realistic directions for future work.",
    coverage: "concludes the work and outlines future scope",
  },
];

/** Project synopsis. */
const SYNOPSIS_CHAPTERS: readonly ChapterDefinition[] = [
  { ...INTRODUCTION, coverage: "introduces the project" },
  LITERATURE_REVIEW,
  {
    label: "Objective",
    title: "Objective",
    guidance: "State the objectives of the project clearly and specifically, and connect each one to the problem described in the introduction.",
    coverage: "states the objectives",
  },
  {
    label: "Methodology",
    title: "Methodology",
    guidance: "Outline the planned methodology: approach, tools and techniques, data, work plan and the expected outcome.",
    coverage: "outlines the methodology",
  },
];

/** Practical file: unchanged five-chapter layout. */
const PRACTICAL_CHAPTERS: readonly ChapterDefinition[] = [
  INTRODUCTION,
  LITERATURE_REVIEW,
  PROPOSED_METHODOLOGY,
  {
    label: "Results & discussion",
    title: "Result Discussion/Analysis",
    guidance: "Interpret results, compare with existing literature where applicable, and explain their implications.",
    coverage: "discusses results and analysis",
  },
  {
    label: "Conclusions & future work",
    title: "Conclusions and Scope for Future Work",
    guidance: "Summarise key contributions and propose realistic directions for future work.",
    coverage: "concludes the work and outlines future scope",
  },
];

export const DOCUMENT_CHAPTERS: Readonly<Record<DocumentKind, readonly ChapterDefinition[]>> = {
  "project-report": REPORT_CHAPTERS,
  "seminar-report": REPORT_CHAPTERS,
  synopsis: SYNOPSIS_CHAPTERS,
  "practical-file": PRACTICAL_CHAPTERS,
};

/** Ids of a document's chapters, in order: chapter1, chapter2, ... */
export function chapterIdsFor(kind: DocumentKind): string[] {
  return DOCUMENT_CHAPTERS[kind].map((_, index) => `chapter${index + 1}`);
}

/** One page per chapter until each chapter reports its real length. */
export function initialChapterPageCounts(kind: DocumentKind): Record<string, number> {
  return Object.fromEntries(chapterIdsFor(kind).map((id) => [id, 1]));
}

/* ------------------------------------------------------------------------- */
/* Sections                                                                   */
/* ------------------------------------------------------------------------- */

const REFERENCES_GUIDANCE =
  "Add complete references for journal articles, books, DOI-based articles and internet material. Just press Enter for the next one: every entry is numbered automatically as [1], [2], [3] ...";

/** The References page; a synopsis calls it Bibliography. Owned here, so it never depends on the section list passed in. */
function referencesSection(kind: DocumentKind): SectionDef {
  const name = kind === "synopsis" ? "Bibliography" : "References";
  return { id: "references", label: name, title: name, group: "Back matter", page: "R", guidance: REFERENCES_GUIDANCE };
}

/**
 * The sections of a document: the shared front matter, then this document
 * type's chapters, then its References / Bibliography page. `base` supplies the
 * front matter (and any other back-matter page); the References page itself is
 * always added here.
 */
export function buildDocumentSections(kind: DocumentKind, base: readonly SectionDef[]): SectionDef[] {
  const front = base.filter((section) => section.group === "Front matter");
  const otherBack = base.filter((section) => section.group === "Back matter" && section.id !== "references");
  const back = [referencesSection(kind), ...otherBack];
  const chapters: SectionDef[] = DOCUMENT_CHAPTERS[kind].map((chapter, index) => ({
    id: `chapter${index + 1}`,
    label: chapter.label,
    title: chapter.title,
    group: "Main content",
    page: String(index + 1),
    chapter: `Chapter ${index + 1}`,
    guidance: chapter.guidance,
  }));
  return [...front, ...chapters, ...back];
}

/** "Chapter 1 introduces ...; Chapter 2 reviews ...; and Chapter 7 concludes ..." */
export function chapterCoverageText(kind: DocumentKind): string {
  const parts = DOCUMENT_CHAPTERS[kind].map((chapter, index) => `Chapter ${index + 1} ${chapter.coverage}`);
  if (parts.length === 1) return `${parts[0]}.`;
  return `${parts.slice(0, -1).join("; ")}; and ${parts[parts.length - 1]}.`;
}

/* ------------------------------------------------------------------------- */
/* Drafts saved under an older layout                                         */
/* ------------------------------------------------------------------------- */

/** Stored with every draft; a draft without it was saved under the original five-chapter layout. */
export const CHAPTER_LAYOUT_VERSION = "chapters-v2";

type Moves = { /** [from, to] pairs, applied in order. */ moves: Array<[string, string]>; /** Old chapters with no place in the new layout: kept in the draft, out of sight. */ retired: string[] };

const LAYOUT_CHANGES: Partial<Record<DocumentKind, Moves>> = {
  // Old chapter 4 (results) and 5 (conclusion) are now chapters 6 and 7; 4 and 5 are new.
  "project-report": { moves: [["chapter5", "chapter7"], ["chapter4", "chapter6"]], retired: [] },
  "seminar-report": { moves: [["chapter5", "chapter7"], ["chapter4", "chapter6"]], retired: [] },
  // The synopsis lost its results and conclusion chapters; old chapter 3 (methodology) is now chapter 4.
  synopsis: { moves: [["chapter3", "chapter4"]], retired: ["chapter4", "chapter5"] },
};

/**
 * Rewrites the chapter number in the numbers of a moved chapter's section
 * headings ("4.1" -> "6.1") and in its figure / table numbers, so they match
 * the chapter's new place before it is ever opened.
 */
export function renumberChapterHtml(html: string, from: number, to: number): string {
  if (from === to) return html;
  const f = String(from);
  const t = String(to);
  return html
    // locked section-number tokens: the attribute and the text shown inside the token
    .replace(new RegExp(`(data-section-number\\s*=\\s*")${f}(\\.[\\d.]+")([^>]*>)${f}(\\.)`, "gi"), `$1${t}$2$3${t}$4`)
    .replace(new RegExp(`(data-section-number\\s*=\\s*")${f}(\\.[\\d.]+")`, "gi"), `$1${t}$2`)
    // headings from before the number token existed: "<h2>4.1 Title</h2>"
    .replace(new RegExp(`(<h2\\b[^>]*>\\s*)${f}(\\.\\d)`, "gi"), `$1${t}$2`)
    // figure captions and table headings keep their number in an attribute
    .replace(new RegExp(`(data-(?:figure|table)-number\\s*=\\s*")${f}(\\.)`, "gi"), `$1${t}$2`);
}

const chapterNumberOfId = (id: string): number => Number(/\d+/.exec(id)?.[0] ?? 0);

export type DraftChapterData = {
  contentMap: Record<string, string>;
  chapterPageCounts: Record<string, number>;
  headingPages: Record<string, Record<string, number>>;
};

/**
 * Carries a draft saved under the original five-chapter layout over to the
 * current layout, so no written text is lost: chapters move to their new
 * numbers, retired chapters are parked under "legacy:<id>", and hand-typed
 * "[n]" numbers on the References page are dropped (they are automatic now).
 * Measured heading pages of moved chapters are discarded: they are re-measured
 * the next time each chapter is opened.
 */
export function migrateDraftChapters(kind: DocumentKind, data: DraftChapterData): DraftChapterData {
  const contentMap = { ...data.contentMap };
  const chapterPageCounts = { ...data.chapterPageCounts };
  const headingPages = { ...data.headingPages };

  const change = LAYOUT_CHANGES[kind];
  if (change) {
    for (const id of change.retired) {
      if (contentMap[id] !== undefined) contentMap[`legacy:${id}`] = contentMap[id];
      delete contentMap[id];
      delete chapterPageCounts[id];
      delete headingPages[id];
    }
    for (const [from, to] of change.moves) {
      if (contentMap[from] !== undefined) contentMap[to] = renumberChapterHtml(contentMap[from], chapterNumberOfId(from), chapterNumberOfId(to));
      else delete contentMap[to];
      delete contentMap[from];
      if (chapterPageCounts[from] !== undefined) chapterPageCounts[to] = chapterPageCounts[from];
      else delete chapterPageCounts[to];
      delete chapterPageCounts[from];
      delete headingPages[from];
      delete headingPages[to];
    }
  }
  if (typeof contentMap.references === "string") contentMap.references = stripManualReferenceNumbers(contentMap.references);
  return { contentMap, chapterPageCounts, headingPages };
}
