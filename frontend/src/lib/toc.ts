import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";

/**
 * Table-of-contents model: which rows the TOC shows, how they split across
 * pages, and which page number each row gets. Pure functions (plus one editor
 * measurement helper) so the TOC page component stays a dumb renderer.
 */

/* ------------------------------------------------------------------------- */
/* Configuration                                                              */
/* ------------------------------------------------------------------------- */

/**
 * Front-matter sections listed in the TOC. Their page labels are not tracked
 * from content: they come from the section numbering (TocPageSources.frontPages),
 * so the TOC can never disagree with the sidebar.
 */
export const TOC_FRONT_MATTER_IDS: readonly string[] = [
  "declaration",
  "certificate",
  "acknowledgements",
  "figures",
  "tables",
  "abbreviations",
];

/** Back-matter sections listed in the TOC. */
export const TOC_BACK_MATTER_IDS: readonly string[] = ["references"];

/** Row text that differs from the section title (compared in upper case). */
export const TOC_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  acknowledgements: "ACKNOWLEDGEMENT",
};

export const TOC_TITLE = "TABLE OF CONTENT";
export const TOC_COLUMN_LABELS = { description: "DESCRIPTION", page: "PAGE NO." } as const;

/**
 * Geometry in CSS px. The text block (left/width) and the title position are
 * the same numbers the Acknowledgement and Abstract pages use.
 */
export const TOC_LAYOUT = {
  pageWidth: 816,
  pageHeight: 1154,
  left: 105,
  width: 641,
  titleTop: 66.5,
  titleHeight: 24,
  /** Same box as the Acknowledgement / Abstract title (centred in it). */
  titleWidth: 666,
  /** First page: the header row starts where the Acknowledgement body starts. */
  firstRowsTop: 114.6,
  /** Later pages start at the top margin. */
  continuationTop: 66.5,
  bottomMargin: 96,
  rowHeight: 35,
  subRowHeight: 31,
  rowLineHeight: 16,
  pageColumnWidth: 96,
  subRowIndent: 16,
  subRowNumberWidth: 36,
} as const;

/* ------------------------------------------------------------------------- */
/* Types                                                                      */
/* ------------------------------------------------------------------------- */

/** The few fields of a document section the TOC needs. */
export type TocSectionInfo = { id: string; title: string; group: string; chapter?: string };

export type TocRowKind = "front" | "chapter" | "section" | "back";

export type TocRow = {
  key: string;
  kind: TocRowKind;
  /** The section the row points at (front/back/chapter) or belongs to (numbered heading). */
  sectionId: string;
  /** "1.2" for numbered headings. */
  number?: string;
  label: string;
};

/** chapter section id -> heading number ("1.2") -> page within that chapter (1-based). */
export type HeadingPages = Record<string, Record<string, number>>;

export type TocPageSources = {
  /** Front-matter section id -> its (first) roman page label. */
  frontPages: Readonly<Record<string, string>>;
  /** Chapter section id -> first page of the chapter. */
  chapterStarts: Readonly<Record<string, number>>;
  headingPages: HeadingPages;
  /** Back-matter section id -> page. */
  backPages: Readonly<Record<string, number>>;
};

/* ------------------------------------------------------------------------- */
/* Reading headings out of saved chapter HTML                                 */
/* ------------------------------------------------------------------------- */

const HEADING_PATTERN = /<h2\b[^>]*>([\s\S]*?)<\/h2>/gi;
const TOKEN_NUMBER = /data-section-number\s*=\s*"([^"]*)"/i;
const LEADING_NUMBER = /^\s*(\d+(?:\.\d+)+)\s*/;
/** Drafts saved before the locked number token have no token: only trust "1.2 Title" when it reads like a title. */
const TITLE_START = /^[\p{Lu}\p{N}(["'\u201C]/u;

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&");
}

export function plainText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, "")).replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
}

export type ChapterHeading = { number: string; title: string };

/**
 * The numbered section headings ("1.1 Information") of one chapter, in
 * document order. Headings without a number for this chapter, or without a
 * title yet, are skipped.
 */
export function extractChapterHeadings(html: string, chapterNumber: number): ChapterHeading[] {
  const numberPattern = new RegExp(`^${chapterNumber}\\.\\d+$`);
  const headings: ChapterHeading[] = [];
  for (const match of html.matchAll(HEADING_PATTERN)) {
    const inner = match[1];
    const text = plainText(inner);
    const tokenNumber = TOKEN_NUMBER.exec(inner)?.[1]?.trim() ?? "";
    const title = text.replace(LEADING_NUMBER, "").trim();
    const number = tokenNumber || (TITLE_START.test(title) ? (LEADING_NUMBER.exec(text)?.[1] ?? "") : "");
    if (!numberPattern.test(number)) continue;
    if (title) headings.push({ number, title });
  }
  return headings;
}

/* ------------------------------------------------------------------------- */
/* Rows                                                                       */
/* ------------------------------------------------------------------------- */

function chapterNumberOf(section: TocSectionInfo): number {
  return Number(/\d+/.exec(section.chapter ?? "")?.[0] ?? 0);
}

/**
 * All TOC rows, in order: front matter, then each chapter followed by its
 * numbered sections, then back matter. Rows carry no page numbers; those are
 * resolved separately so the row count (and so the number of TOC pages) never
 * depends on page numbers.
 */
export function buildTocRows(input: {
  sections: readonly TocSectionInfo[];
  contentMap: Readonly<Record<string, string>>;
  certificateOn: boolean;
}): TocRow[] {
  const { sections, contentMap, certificateOn } = input;
  const rows: TocRow[] = [];

  for (const section of sections) {
    if (section.group !== "Front matter" || !TOC_FRONT_MATTER_IDS.includes(section.id)) continue;
    if (section.id === "certificate" && !certificateOn) continue;
    rows.push({
      key: `front:${section.id}`,
      kind: "front",
      sectionId: section.id,
      label: (TOC_LABEL_OVERRIDES[section.id] ?? section.title).toUpperCase(),
    });
  }

  for (const section of sections) {
    if (section.group !== "Main content" || !section.chapter) continue;
    rows.push({
      key: `chapter:${section.id}`,
      kind: "chapter",
      sectionId: section.id,
      label: `${section.chapter} ${section.title}`,
    });
    for (const heading of extractChapterHeadings(contentMap[section.id] ?? "", chapterNumberOf(section))) {
      rows.push({
        key: `section:${section.id}:${heading.number}`,
        kind: "section",
        sectionId: section.id,
        number: heading.number,
        label: heading.title,
      });
    }
  }

  for (const section of sections) {
    if (section.group !== "Back matter" || !TOC_BACK_MATTER_IDS.includes(section.id)) continue;
    rows.push({
      key: `back:${section.id}`,
      kind: "back",
      sectionId: section.id,
      label: (TOC_LABEL_OVERRIDES[section.id] ?? section.title).toUpperCase(),
    });
  }
  return rows;
}

/* ------------------------------------------------------------------------- */
/* Pagination of the TOC itself                                               */
/* ------------------------------------------------------------------------- */

function rowsThatFit(top: number): number {
  const { pageHeight, bottomMargin, rowHeight } = TOC_LAYOUT;
  return Math.max(2, Math.floor((pageHeight - bottomMargin - top) / rowHeight));
}

/** Entries per page: the first page loses one row to the DESCRIPTION / PAGE NO. header. */
export const TOC_CAPACITY = {
  first: rowsThatFit(TOC_LAYOUT.firstRowsTop) - 1,
  rest: rowsThatFit(TOC_LAYOUT.continuationTop),
} as const;

/**
 * Splits rows over TOC pages. A chapter row is never left as the last row of a
 * page: it moves to the next page with its sections. Always returns at least
 * one page.
 */
export function paginateToc(rows: readonly TocRow[]): TocRow[][] {
  const pages: TocRow[][] = [];
  let current: TocRow[] = [];
  let usedHeight = 0;
  let availableHeight = TOC_LAYOUT.pageHeight - TOC_LAYOUT.bottomMargin - TOC_LAYOUT.firstRowsTop - TOC_LAYOUT.rowHeight;
  const measure = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
  const flush = () => {
    pages.push(current);
    current = [];
    usedHeight = 0;
    availableHeight = TOC_LAYOUT.pageHeight - TOC_LAYOUT.bottomMargin - TOC_LAYOUT.continuationTop;
  };

  const rowHeight = (row: TocRow) => {
    const textWidth = TOC_LAYOUT.width - TOC_LAYOUT.pageColumnWidth - (row.kind === "section" ? TOC_LAYOUT.subRowIndent + TOC_LAYOUT.subRowNumberWidth : 0) - 8;
    const fontWeight = row.kind === "chapter" || row.kind === "back" ? 700 : 400;
    if (measure) measure.font = `${fontWeight} 16px "Times New Roman", Times, serif`;
    const textWidthOf = (text: string) => measure?.measureText(text).width ?? text.length * 8;
    let lines = 1;
    let lineWidth = 0;
    for (const word of row.label.trim().split(/\s+/).filter(Boolean)) {
      const wordWidth = textWidthOf(word);
      const separatorWidth = lineWidth ? textWidthOf(" ") : 0;
      if (lineWidth && lineWidth + separatorWidth + wordWidth > textWidth) {
        lines += 1;
        lineWidth = 0;
      }
      if (wordWidth > textWidth) {
        const wordLines = Math.ceil(wordWidth / textWidth);
        lines += wordLines - 1;
        lineWidth = wordWidth % textWidth;
      } else {
        lineWidth += (lineWidth ? textWidthOf(" ") : 0) + wordWidth;
      }
    }
    const minimumHeight = row.kind === "section" ? TOC_LAYOUT.subRowHeight : TOC_LAYOUT.rowHeight;
    return Math.max(minimumHeight, lines * TOC_LAYOUT.rowLineHeight);
  };

  rows.forEach((row, index) => {
    const hasFollowingRow = index < rows.length - 1;
    const height = rowHeight(row);
    const nextHeight = hasFollowingRow ? rowHeight(rows[index + 1]) : 0;
    if (current.length && usedHeight + height > availableHeight) flush();
    if (row.kind === "chapter" && hasFollowingRow && current.length > 0 && usedHeight + height + nextHeight > availableHeight) flush();
    current.push(row);
    usedHeight += height;
  });
  pages.push(current);
  return pages;
}

/* ------------------------------------------------------------------------- */
/* Page numbers                                                               */
/* ------------------------------------------------------------------------- */

/** A page count / page index that is always a whole number >= 1. */
export function safeCount(value: number | undefined): number {
  return Math.max(1, Math.trunc(value ?? 1) || 1);
}

/** First page of every chapter; page numbering is continuous across chapters. */
export function chapterStartPages(
  chapterIds: readonly string[],
  pageCounts: Readonly<Record<string, number>>,
): Record<string, number> {
  const starts: Record<string, number> = {};
  let next = 1;
  for (const id of chapterIds) {
    starts[id] = next;
    next += safeCount(pageCounts[id]);
  }
  return starts;
}

/** Number of pages used by all chapters together. */
export function totalChapterPages(
  chapterIds: readonly string[],
  pageCounts: Readonly<Record<string, number>>,
): number {
  return chapterIds.reduce((sum, id) => sum + safeCount(pageCounts[id]), 0);
}

/** Back-matter sections follow the last chapter, one page each. */
export function backMatterPages(backIds: readonly string[], firstPage: number): Record<string, number> {
  const pages: Record<string, number> = {};
  backIds.forEach((id, index) => {
    pages[id] = firstPage + index;
  });
  return pages;
}

/**
 * The page label for a row. A numbered section whose page has not been
 * measured yet (its chapter was never opened since the heading was added)
 * falls back to the first page of its chapter.
 */
export function resolveTocPage(row: TocRow, sources: TocPageSources): string {
  switch (row.kind) {
    case "front":
      return sources.frontPages[row.sectionId] ?? "";
    case "chapter":
      return String(sources.chapterStarts[row.sectionId] ?? "");
    case "section": {
      const start = sources.chapterStarts[row.sectionId];
      if (start === undefined) return "";
      const relative = row.number ? sources.headingPages[row.sectionId]?.[row.number] : undefined;
      return String(start + safeCount(relative) - 1);
    }
    case "back":
      return String(sources.backPages[row.sectionId] ?? "");
  }
}

/* ------------------------------------------------------------------------- */
/* Measuring pages in a live chapter editor                                   */
/* ------------------------------------------------------------------------- */

/**
 * PaginationPlus lays pages out with floated `.breaker` blocks; this returns
 * the bottom edge of each, top to bottom.
 */
export function collectBreakerBottoms(view: EditorView): number[] {
  return Array.from(view.dom.querySelectorAll<HTMLElement>(".breaker"))
    .map((element) => element.getBoundingClientRect().bottom)
    .sort((a, b) => a - b);
}

/** 1-based page of a line whose vertical middle is `lineMiddle`: one more than the breakers above it. */
export function pageOfLine(breakerBottoms: readonly number[], lineMiddle: number): number {
  let page = 1;
  for (const bottom of breakerBottoms) {
    if (bottom <= lineMiddle) page += 1;
    else break;
  }
  return page;
}

/** Vertical middle of the line at a document position, or null when it is not rendered. */
export function lineMiddleAt(view: EditorView, pos: number): number | null {
  try {
    const rect = view.coordsAtPos(pos, 1);
    return (rect.top + rect.bottom) / 2;
  } catch {
    return null;
  }
}

/**
 * Page (1-based, within the chapter) of every numbered section heading of the
 * open chapter. A line belongs to page n + 1 when it sits below the n-th
 * breaker, so the heading's text line (not its block box, which page-break
 * floats do not move) is compared with the breakers.
 */
export function measureHeadingPages(editor: Editor, chapterNumber: number): Record<string, number> {
  const { view } = editor;
  const breakerBottoms = collectBreakerBottoms(view);
  const numberPattern = new RegExp(`^${chapterNumber}\\.\\d+$`);
  const pages: Record<string, number> = {};

  view.state.doc.descendants((node, pos) => {
    if (node.type.name !== "heading" || node.attrs.level !== 2) return true;
    const first = node.firstChild;
    const number =
      first?.type.name === "sectionNumberToken"
        ? String(first.attrs.number ?? "").trim()
        : (LEADING_NUMBER.exec(node.textContent)?.[1] ?? "");
    if (!numberPattern.test(number)) return false;

    const lineMiddle = lineMiddleAt(view, pos + 1); // null: not rendered yet, keep the saved page
    if (lineMiddle !== null) pages[number] = pageOfLine(breakerBottoms, lineMiddle);
    return false;
  });
  return pages;
}
