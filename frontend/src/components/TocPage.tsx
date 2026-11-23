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

/** Layout numbers go to CSS as custom properties so globals.css holds no copies of them. */
const pageVariables = {
  "--toc-row-height": `${TOC_LAYOUT.rowHeight}px`,
  "--toc-page-column": `${TOC_LAYOUT.pageColumnWidth}px`,
  "--toc-sub-indent": `${TOC_LAYOUT.subRowIndent}px`,
  "--toc-number-width": `${TOC_LAYOUT.subRowNumberWidth}px`,
} as CSSProperties;

function TocRowView({ row, page }: { row: TocRow; page: string }) {
  return (
    <div className={`toc-row toc-row-${row.kind}`}>
      <div className="toc-label" title={row.label}>
        {row.kind === "section" && <span className="toc-number">{row.number}</span>}
        <span className="toc-text">{row.label}</span>
      </div>
      <div className="toc-page">{page}</div>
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
    <div className="toc-wrap">
      {pages.map((rows, pageIndex) => {
        const first = pageIndex === 0;
        return (
          <div
            key={pageIndex}
            className="a4-page toc-page"
            aria-label={`Table of contents, page ${pageIndex + 1} of ${pages.length}`}
            style={{
              ...pageVariables,
              position: "relative",
              width: TOC_LAYOUT.pageWidth,
              minWidth: TOC_LAYOUT.pageWidth,
              height: TOC_LAYOUT.pageHeight,
              minHeight: TOC_LAYOUT.pageHeight,
              flex: `0 0 ${TOC_LAYOUT.pageWidth}px`,
              background: "#fff",
              overflow: "hidden",
            }}
          >
            {first && (
              <div
                className="toc-title"
                style={{
                  position: "absolute",
                  left: TOC_LAYOUT.left,
                  width: TOC_LAYOUT.titleWidth,
                  top: TOC_LAYOUT.titleTop,
                  lineHeight: `${TOC_LAYOUT.titleHeight}px`,
                }}
              >
                {TOC_TITLE}
              </div>
            )}
            <div
              className="toc-rows"
              style={{
                position: "absolute",
                left: TOC_LAYOUT.left,
                width: TOC_LAYOUT.width,
                top: first ? TOC_LAYOUT.firstRowsTop : TOC_LAYOUT.continuationTop,
              }}
            >
              {first && (
                <div className="toc-row toc-row-head">
                  <div className="toc-label">{TOC_COLUMN_LABELS.description}</div>
                  <div className="toc-page">{TOC_COLUMN_LABELS.page}</div>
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
