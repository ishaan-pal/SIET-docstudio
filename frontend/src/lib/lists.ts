import type { Editor } from "@tiptap/core";
import {
  TOC_LAYOUT,
  collectBreakerBottoms,
  lineMiddleAt,
  pageOfLine,
  plainText,
  safeCount,
  type TocPageSources,
  type TocSectionInfo,
} from "./toc";

/**
 * List of Figures / List of Tables model. Every image caption and table
 * heading in the chapters becomes one row: its number, the name given to it
 * (the caption text) as the title, and the page it is on. Pure functions (plus
 * one editor measurement helper), like the table of contents.
 */

/* ------------------------------------------------------------------------- */
/* Configuration                                                              */
/* ------------------------------------------------------------------------- */

export type ListKind = "figures" | "tables";

export const LIST_CONFIG = {
  figures: {
    sectionId: "figures",
    title: "LIST OF FIGURES",
    numberLabel: "FIGURE NO.",
    /** Row number text: "Fig 3.1". */
    rowPrefix: "Fig",
    /** Width of the number column (the title column starts after it). */
    numberColumnWidth: 138,
    /** Prefix of this kind's keys in the measured-pages map: "figure:3.1". */
    itemKeyPrefix: "figure",
    captionNodeName: "imageCaption",
    tokenNodeName: "figureNumberToken",
    captionMarker: "data-image-caption",
    tokenAttribute: "data-figure-number",
  },
  tables: {
    sectionId: "tables",
    title: "LIST OF TABLES",
    numberLabel: "TABLE NO.",
    rowPrefix: "Table",
    numberColumnWidth: 105,
    itemKeyPrefix: "table",
    captionNodeName: "tableCaption",
    tokenNodeName: "tableNumberToken",
    captionMarker: "data-table-caption",
    tokenAttribute: "data-table-number",
  },
} as const;

export const LIST_COLUMN_LABELS = { title: "TITLE", page: "PAGE NO." } as const;

/**
 * Same page, text block, title position and row pitch as the table of contents
 * (TOC_LAYOUT); the list pages only add the gap under the header row.
 */
export const LIST_LAYOUT = { ...TOC_LAYOUT, headerGap: 11 } as const;

/* ------------------------------------------------------------------------- */
/* Types                                                                      */
/* ------------------------------------------------------------------------- */

export type CaptionItem = { number: string; title: string };

export type ListRow = {
  key: string;
  /** Chapter the item is in. */
  sectionId: string;
  number: string;
  /** "Fig 3.1" / "Table 3.1". */
  label: string;
  /** The name given to the figure or table. */
  title: string;
  /** Key of this item in the measured-pages map ("figure:3.1"). */
  itemKey: string;
};

export type ListPageSources = Pick<TocPageSources, "chapterStarts" | "headingPages">;

/* ------------------------------------------------------------------------- */
/* Reading captions out of saved chapter HTML                                 */
/* ------------------------------------------------------------------------- */

function collectCaptions(html: string, kind: ListKind): CaptionItem[] {
  const config = LIST_CONFIG[kind];
  if (!html.includes(config.captionMarker)) return [];
  const captionPattern = new RegExp(`<p\\b[^>]*\\b${config.captionMarker}\\b[^>]*>([\\s\\S]*?)<\\/p>`, "gi");
  const numberPattern = new RegExp(`${config.tokenAttribute}\\s*=\\s*"([^"]*)"`, "i");
  const tokenPattern = new RegExp(`<span\\b[^>]*${config.tokenAttribute}[^>]*>[\\s\\S]*?<\\/span>`, "i");

  const items: CaptionItem[] = [];
  for (const match of html.matchAll(captionPattern)) {
    const inner = match[1];
    const number = numberPattern.exec(inner)?.[1]?.trim();
    if (!number) continue; // no chapter number yet: nothing to list
    const title = plainText(inner.replace(tokenPattern, ""));
    if (title) items.push({ number, title }); // an unnamed figure / table is not listed
  }
  return items;
}

type ChapterCaptions = Record<ListKind, CaptionItem[]>;

/** Per chapter, the last parsed HTML and its captions: unchanged chapters are not parsed again. */
const captionCache = new Map<string, { html: string; captions: ChapterCaptions }>();

/** Figure captions and table headings of one chapter, in document order. */
export function chapterCaptions(sectionId: string, html: string): ChapterCaptions {
  const cached = captionCache.get(sectionId);
  if (cached && cached.html === html) return cached.captions;
  const captions: ChapterCaptions = { figures: collectCaptions(html, "figures"), tables: collectCaptions(html, "tables") };
  captionCache.set(sectionId, { html, captions });
  return captions;
}

/* ------------------------------------------------------------------------- */
/* Rows and pagination                                                        */
/* ------------------------------------------------------------------------- */

/** One row per captioned figure / table, chapter by chapter in document order. */
export function buildListRows(
  kind: ListKind,
  input: { sections: readonly TocSectionInfo[]; contentMap: Readonly<Record<string, string>> },
): ListRow[] {
  const config = LIST_CONFIG[kind];
  const rows: ListRow[] = [];
  for (const section of input.sections) {
    if (section.group !== "Main content" || !section.chapter) continue;
    for (const item of chapterCaptions(section.id, input.contentMap[section.id] ?? "")[kind]) {
      rows.push({
        key: `${kind}:${section.id}:${item.number}`,
        sectionId: section.id,
        number: item.number,
        label: `${config.rowPrefix} ${item.number}`,
        title: item.title,
        itemKey: `${config.itemKeyPrefix}:${item.number}`,
      });
    }
  }
  return rows;
}

function rowsThatFit(top: number): number {
  const { pageHeight, bottomMargin, rowHeight } = LIST_LAYOUT;
  return Math.max(2, Math.floor((pageHeight - bottomMargin - top) / rowHeight));
}

/** Entries per page: the first page loses one row to the header row (and a small gap under it). */
export const LIST_CAPACITY = {
  first: rowsThatFit(LIST_LAYOUT.firstRowsTop + LIST_LAYOUT.headerGap) - 1,
  rest: rowsThatFit(LIST_LAYOUT.continuationTop),
} as const;

/** How many pages `rowCount` entries need (at least one: an empty list still has its page). */
export function listPageCount(rowCount: number): number {
  const remaining = Math.max(0, rowCount - LIST_CAPACITY.first);
  return 1 + Math.ceil(remaining / LIST_CAPACITY.rest);
}

/** Splits rows over the list's pages. Always returns at least one page. */
export function paginateList(rows: readonly ListRow[]): ListRow[][] {
  const pages: ListRow[][] = [rows.slice(0, LIST_CAPACITY.first)];
  for (let index = LIST_CAPACITY.first; index < rows.length; index += LIST_CAPACITY.rest) {
    pages.push(rows.slice(index, index + LIST_CAPACITY.rest));
  }
  return pages;
}

/** Row count of a list, for sizing it without building the pages. */
export function countListRows(
  kind: ListKind,
  sections: readonly TocSectionInfo[],
  contentMap: Readonly<Record<string, string>>,
): number {
  return buildListRows(kind, { sections, contentMap }).length;
}

/**
 * Page label of a row: the chapter's first page plus the item's measured page
 * within its chapter. An item whose page has not been measured yet (its
 * chapter was not opened since it was added) shows its chapter's first page.
 */
export function resolveListPage(row: ListRow, sources: ListPageSources): string {
  const start = sources.chapterStarts[row.sectionId];
  if (start === undefined) return "";
  return String(start + safeCount(sources.headingPages[row.sectionId]?.[row.itemKey]) - 1);
}

/* ------------------------------------------------------------------------- */
/* Measuring caption pages in a live chapter editor                           */
/* ------------------------------------------------------------------------- */

/**
 * Page (1-based, within the chapter) of every figure caption and table heading
 * of the open chapter, keyed like "figure:1.1" / "table:1.1". Uses the same
 * breaker comparison as the section headings.
 */
export function measureCaptionPages(editor: Editor): Record<string, number> {
  const { view } = editor;
  const breakerBottoms = collectBreakerBottoms(view);
  const configs = Object.values(LIST_CONFIG);
  const pages: Record<string, number> = {};

  view.state.doc.descendants((node, pos) => {
    const config = configs.find((candidate) => candidate.captionNodeName === node.type.name);
    if (!config) return true;
    const token = node.firstChild;
    const number = token?.type.name === config.tokenNodeName ? String(token.attrs.number ?? "").trim() : "";
    const lineMiddle = number ? lineMiddleAt(view, pos + 1) : null;
    if (lineMiddle !== null) pages[`${config.itemKeyPrefix}:${number}`] = pageOfLine(breakerBottoms, lineMiddle);
    return false;
  });
  return pages;
}
