"use client";

import type { CSSProperties } from "react";
import {
  TOC_COLUMN_LABELS,
  TOC_LAYOUT,
  TOC_TITLE,
  resolveTocPage,
  type TocPageSources,
  type TocRow,
} from "@/lib/toc";

/**
 * Every layout and typography rule lives here as inline style, so the page
 * looks right whether or not any stylesheet block for it is loaded. Only the
 * shared `.a4-page` look (background, shadow, print rules) comes from the
 * global stylesheet.
 */
const FONT: CSSProperties = {
  fontFamily: '"Times New Roman", Times, serif',
  color: "#000",
  fontSize: 16,
  lineHeight: 1.2,
  textAlign: "left",
};

const styles = {
  wrap: { display: "flex", flexDirection: "column", alignItems: "center", gap: 12 } satisfies CSSProperties,
  page: {
    ...FONT,
    position: "relative",
    width: TOC_LAYOUT.pageWidth,
    minWidth: TOC_LAYOUT.pageWidth,
    height: TOC_LAYOUT.pageHeight,
    minHeight: TOC_LAYOUT.pageHeight,
    flex: `0 0 ${TOC_LAYOUT.pageWidth}px`,
    background: "#fff",
    overflow: "hidden",
  } satisfies CSSProperties,
  title: {
    ...FONT,
    position: "absolute",
    left: TOC_LAYOUT.left,
    width: TOC_LAYOUT.titleWidth,
    top: TOC_LAYOUT.titleTop,
    lineHeight: `${TOC_LAYOUT.titleHeight}px`,
    fontSize: 21.333,
    fontWeight: 700,
    textAlign: "center",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  rows: { position: "absolute", left: TOC_LAYOUT.left, width: TOC_LAYOUT.width } satisfies CSSProperties,
  row: {
    ...FONT,
    display: "grid",
    gridTemplateColumns: `minmax(0, 1fr) ${TOC_LAYOUT.pageColumnWidth}px`,
    alignItems: "center",
    minHeight: TOC_LAYOUT.rowHeight,
    lineHeight: 1,
    fontWeight: 400,
  } satisfies CSSProperties,
  label: { display: "flex", alignItems: "baseline", minWidth: 0 } satisfies CSSProperties,
  number: { flex: `0 0 ${TOC_LAYOUT.subRowNumberWidth}px` } satisfies CSSProperties,
  text: { flex: "1 1 0", minWidth: 0, lineHeight: 1, overflowWrap: "anywhere", whiteSpace: "normal" } satisfies CSSProperties,
  pageNumber: { textAlign: "center" } satisfies CSSProperties,
} as const;

/** Bold rows: the header and each chapter (title and page number). Back matter: bold title, plain page number. */
function rowStyle(kind: TocRow["kind"] | "head"): CSSProperties {
  const row = kind === "section" ? { ...styles.row, minHeight: TOC_LAYOUT.subRowHeight } : styles.row;
  return kind === "head" || kind === "chapter" ? { ...row, fontWeight: 700 } : row;
}

function labelStyle(kind: TocRow["kind"] | "head"): CSSProperties {
  if (kind === "section") return { ...styles.label, paddingLeft: TOC_LAYOUT.subRowIndent };
  if (kind === "back") return { ...styles.label, fontWeight: 700 };
  return styles.label;
}

function TocRowView({ row, page }: { row: TocRow; page: string }) {
  return (
    <div className={`toc-row toc-row-${row.kind}`} style={rowStyle(row.kind)}>
      <div className="toc-label" style={labelStyle(row.kind)} title={row.label}>
        {row.kind === "section" && (
          <span className="toc-number" style={styles.number}>
            {row.number}
          </span>
        )}
        <span className="toc-text" style={styles.text}>
          {row.label}
        </span>
      </div>
      <div className="toc-page-number" style={styles.pageNumber}>
        {page}
      </div>
    </div>
  );
}

/**
 * The generated table of contents. `pages` is the row list already split into
 * pages (paginateToc); every page has the same text block and margins as the
 * Acknowledgement and Abstract pages. Read-only: it is rebuilt from the
 * document, never edited by hand.
 */
export function TocPage({ pages, sources }: { pages: TocRow[][]; sources: TocPageSources }) {
  return (
    <div className="toc-wrap" style={styles.wrap}>
      {pages.map((rows, pageIndex) => {
        const first = pageIndex === 0;
        return (
          <div
            key={pageIndex}
            className="a4-page toc-page"
            aria-label={`Table of contents, page ${pageIndex + 1} of ${pages.length}`}
            style={styles.page}
          >
            {first && (
              <div className="toc-title" style={styles.title}>
                {TOC_TITLE}
              </div>
            )}
            <div
              className="toc-rows"
              style={{ ...styles.rows, top: first ? TOC_LAYOUT.firstRowsTop : TOC_LAYOUT.continuationTop }}
            >
              {first && (
                <div className="toc-row toc-row-head" style={rowStyle("head")}>
                  <div className="toc-label" style={labelStyle("head")}>
                    {TOC_COLUMN_LABELS.description}
                  </div>
                  <div className="toc-page-number" style={styles.pageNumber}>
                    {TOC_COLUMN_LABELS.page}
                  </div>
                </div>
              )}
              {rows.map((row) => (
                <TocRowView key={row.key} row={row} page={resolveTocPage(row, sources)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
