"use client";

import type { CSSProperties } from "react";
import {
  LIST_COLUMN_LABELS,
  LIST_CONFIG,
  LIST_LAYOUT,
  resolveListPage,
  type ListKind,
  type ListPageSources,
  type ListRow,
} from "@/lib/lists";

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
    width: LIST_LAYOUT.pageWidth,
    minWidth: LIST_LAYOUT.pageWidth,
    height: LIST_LAYOUT.pageHeight,
    minHeight: LIST_LAYOUT.pageHeight,
    flex: `0 0 ${LIST_LAYOUT.pageWidth}px`,
    background: "#fff",
    overflow: "hidden",
  } satisfies CSSProperties,
  title: {
    ...FONT,
    position: "absolute",
    left: LIST_LAYOUT.left,
    width: LIST_LAYOUT.titleWidth,
    top: LIST_LAYOUT.titleTop,
    lineHeight: `${LIST_LAYOUT.titleHeight}px`,
    fontSize: 21.333,
    fontWeight: 700,
    textAlign: "center",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  rows: { position: "absolute", left: LIST_LAYOUT.left, width: LIST_LAYOUT.width } satisfies CSSProperties,
  titleCell: { minWidth: 0, textAlign: "left" } satisfies CSSProperties,
  text: { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } satisfies CSSProperties,
  pageNumber: { textAlign: "center" } satisfies CSSProperties,
  number: { whiteSpace: "nowrap" } satisfies CSSProperties,
} as const;

function rowStyle(numberColumnWidth: number, head: boolean): CSSProperties {
  return {
    ...FONT,
    display: "grid",
    gridTemplateColumns: `${numberColumnWidth}px minmax(0, 1fr) ${LIST_LAYOUT.pageColumnWidth}px`,
    alignItems: "center",
    height: LIST_LAYOUT.rowHeight,
    fontWeight: head ? 700 : 400,
    // The header row sits a little above the entries, as in the SIET reference lists.
    marginBottom: head ? LIST_LAYOUT.headerGap : 0,
  };
}

/**
 * The generated List of Figures / List of Tables. `pages` is the row list
 * already split into pages (paginateList). Same page, margins and title
 * position as the table of contents. Read-only: it is rebuilt from the
 * figures and tables in the chapters, never edited by hand.
 */
export function ListPage({ kind, pages, sources }: { kind: ListKind; pages: ListRow[][]; sources: ListPageSources }) {
  const config = LIST_CONFIG[kind];
  const entryRow = rowStyle(config.numberColumnWidth, false);
  const headRow = rowStyle(config.numberColumnWidth, true);

  return (
    <div className="list-wrap" style={styles.wrap}>
      {pages.map((rows, pageIndex) => {
        const first = pageIndex === 0;
        return (
          <div
            key={pageIndex}
            className="a4-page list-page"
            aria-label={`${config.title}, page ${pageIndex + 1} of ${pages.length}`}
            style={styles.page}
          >
            {first && (
              <div className="list-title" style={styles.title}>
                {config.title}
              </div>
            )}
            <div
              className="list-rows"
              style={{ ...styles.rows, top: first ? LIST_LAYOUT.firstRowsTop : LIST_LAYOUT.continuationTop }}
            >
              {first && (
                <div className="list-row list-row-head" style={headRow}>
                  <div className="list-number" style={styles.number}>
                    {config.numberLabel}
                  </div>
                  <div className="list-title-cell" style={{ ...styles.titleCell, textAlign: "center" }}>
                    {LIST_COLUMN_LABELS.title}
                  </div>
                  <div className="list-pageno" style={styles.pageNumber}>
                    {LIST_COLUMN_LABELS.page}
                  </div>
                </div>
              )}
              {rows.map((row) => (
                <div key={row.key} className="list-row" style={entryRow}>
                  <div className="list-number" style={styles.number}>
                    {row.label}
                  </div>
                  <div className="list-title-cell" style={styles.titleCell} title={row.title}>
                    <span className="list-text" style={styles.text}>
                      {row.title}
                    </span>
                  </div>
                  <div className="list-pageno" style={styles.pageNumber}>
                    {resolveListPage(row, sources)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}