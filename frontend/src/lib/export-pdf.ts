/**
 * Photographs each laid-out sheet of the off-screen export document and
 * downloads one PDF page per sheet. Pagination gaps are not part of a sheet.
 */

import { REPAGINATE_EVENT } from "./pagination-settle";

const LETTER = { height: 1056, mm: [215.9, 279.4] as const };
const CHAPTER_PAGE_HEIGHT = 1154;
const A4 = { height: 1123, mm: [210, 297] as const };
const SCALE = 2;
/** JPEG at this quality looks identical to PNG for text pages, and is far faster to encode. */
const JPEG_QUALITY = 0.85;
/** Browsers refuse canvases taller than ~16k px, so a chapter is photographed in chunks below this many device pixels. */
const MAX_CAPTURE_PX = 12000;
/**
 * Where a chapter's page number sits on an A4 sheet: Times 12 pt, centred, baseline 1073.4 px down (measured on the
 * chapter pages). Front-matter pages are given the same spot.
 */
const NUMBER_BASELINE_MM = (1073.4 * 210) / 794;

type Paper = "letter" | "a4";

type Sheet = {
  element: HTMLElement;
  paper: Paper;
  top: number;
  width: number;
  height: number;
  /** Pages of one chapter share a photograph that is cut into pages afterwards. */
  chunkable?: boolean;
  /** Roman page number drawn on the PDF page (Letter-size pages only; A4 pages print their own). */
  pageNumber?: string;
};

const ROMAN: Array<[number, string]> = [[40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];

function toRoman(value: number): string {
  let rest = value;
  let out = "";
  for (const [size, symbol] of ROMAN) while (rest >= size) { out += symbol; rest -= size; }
  return out;
}

/** 0 when the text is not a roman numeral (for example "—" for the contents page, or "R"). */
function fromRoman(text: string): number {
  const value = text.trim().toLowerCase();
  if (!/^[ivxlc]+$/.test(value)) return 0;
  const digits: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  let total = 0;
  for (let i = 0; i < value.length; i += 1) {
    const here = digits[value[i]];
    const next = digits[value[i + 1]] ?? 0;
    total += here < next ? -here : here;
  }
  return total;
}

type DomToCanvas = typeof import("modern-screenshot").domToCanvas;

function paperOf(width: number): Paper {
  return width >= 800 ? "letter" : "a4";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function waitForImages(root: HTMLElement): Promise<void> {
  const images = [...root.querySelectorAll("img")];
  await Promise.all(images.map((img) => {
    if (img.complete) return Promise.resolve();
    return new Promise<void>((resolve) => {
      img.addEventListener("load", () => resolve(), { once: true });
      img.addEventListener("error", () => resolve(), { once: true });
    });
  }));
}

function layoutSignature(root: HTMLElement): string {
  return [...root.querySelectorAll<HTMLElement>("[data-export-section]")]
    .map((section) => {
      const start = section.getAttribute("data-page-start") ?? "";
      const breaks = section.querySelectorAll(".rm-page-break").length;
      return `${section.getAttribute("data-export-id")}:${start}:${breaks}:${section.scrollHeight}`;
    })
    .join("|");
}

/** Resolves once every section has its pages and the layout has stopped moving. */
export async function waitForExportReady(root: HTMLElement): Promise<void> {
  const deadline = Date.now() + 12000;
  let lastSignature = "";
  let stable = 0;
  await document.fonts.ready;

  while (Date.now() < deadline) {
    if (!root.isConnected) throw new Error("Export was cancelled.");
    const sections = [...root.querySelectorAll<HTMLElement>("[data-export-section]")];
    const pending = sections.length === 0 || sections.some((section) => {
      if (!section.querySelector(".a4-page")) return true;
      if (section.hasAttribute("data-export-editor") && !section.querySelector(".document-prose")) return true;
      if (section.hasAttribute("data-export-paginated") && section.querySelectorAll(".rm-page-break").length === 0) return true;
      return false;
    });
    await waitForImages(root);
    const signature = layoutSignature(root);
    if (!pending && signature === lastSignature && signature !== "") stable += 1;
    else stable = 0;
    lastSignature = signature;
    if (!pending && stable >= 2) {
      await document.fonts.ready;
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      return;
    }
    await delay(60);
  }
  throw new Error("The document was still laying out. Try the export again.");
}

function materializePageNumbers(shell: HTMLElement): void {
  const section = shell.closest<HTMLElement>("[data-export-section]");
  const start = Number(section?.getAttribute("data-page-start")) || 1;
  let number = start - 1;
  shell.querySelectorAll<HTMLElement>(".rm-page-break").forEach((pageBreak) => {
    number += 1;
    pageBreak.querySelectorAll<HTMLElement>(".rm-page-number").forEach((node) => {
      node.textContent = String(number);
      node.classList.add("pdf-page-number-text");
    });
  });
}

/** A chapter text that sits below its last page by more than this many px means the page count was too low. */
const OVERFLOW_TOLERANCE_PX = 16;

function visibleGaps(shell: HTMLElement): HTMLElement[] {
  return [...shell.querySelectorAll<HTMLElement>(".rm-pagination-gap")].filter((gap) => {
    const style = getComputedStyle(gap);
    return style.display !== "none" && gap.getBoundingClientRect().height > 1;
  });
}

function chapterSlices(shell: HTMLElement): Array<{ top: number; height: number }> {
  const origin = shell.getBoundingClientRect().top;
  const gaps = visibleGaps(shell);
  const slices: Array<{ top: number; height: number }> = [];
  let top = 0;
  for (const gap of gaps) {
    const rect = gap.getBoundingClientRect();
    const gapTop = rect.top - origin;
    const gapBottom = rect.bottom - origin;
    const height = Math.floor(gapTop - top) - 2;
    if (height > 20) slices.push({ top: Math.round(top), height });
    top = gapBottom;
  }
  const end = Math.max(shell.scrollHeight, shell.offsetHeight);
  const remaining = Math.round(end - top);
  if (remaining > 20) slices.push({ top: Math.round(top), height: Math.min(remaining, CHAPTER_PAGE_HEIGHT) });
  if (!slices.length) slices.push({ top: 0, height: Math.min(end || CHAPTER_PAGE_HEIGHT, CHAPTER_PAGE_HEIGHT) });
  return slices;
}

/** Pixels of chapter text below its last page. Above the tolerance, the last slice would be cut off in the PDF. */
function lastPageOverflow(shell: HTMLElement): number {
  const gaps = visibleGaps(shell);
  const top = gaps.length ? gaps[gaps.length - 1].getBoundingClientRect().bottom - shell.getBoundingClientRect().top : 0;
  const end = Math.max(shell.scrollHeight, shell.offsetHeight);
  return Math.max(0, Math.round(end - top - CHAPTER_PAGE_HEIGHT));
}

function collectSheets(root: HTMLElement): Sheet[] {
  const sheets: Sheet[] = [];
  for (const section of root.querySelectorAll<HTMLElement>("[data-export-section]")) {
    if (section.hasAttribute("data-export-paginated")) {
      const shell = section.querySelector<HTMLElement>(".siet-paginated-shell");
      if (!shell) continue;
      const width = Math.round(shell.offsetWidth) || 794;
      const startPage = Number(section.getAttribute("data-page-start")) || 1;
      let chapterPage = 0;
      for (const slice of chapterSlices(shell)) {
        sheets.push({
          element: shell,
          paper: "a4",
          top: slice.top,
          width,
          height: slice.height,
          chunkable: true,
          pageNumber: String(startPage + chapterPage),
        });
        chapterPage += 1;
      }
      continue;
    }
    // Roman numbers of this section's pages: "vi" then "vii" for a list that runs onto a second page.
    // The cover and the contents page carry no number.
    const firstNumber = section.getAttribute("data-export-id") === "cover" ? 0 : fromRoman((section.getAttribute("data-page-label") ?? "").split("–")[0]);
    const fixedNumber = Number(section.getAttribute("data-export-page-number")) || 0;
    let pageIndex = 0;
    for (const page of section.querySelectorAll<HTMLElement>(".a4-page")) {
      if (page.classList.contains("cert-page-off")) continue;
      const width = Math.round(page.offsetWidth) || 794;
      const paper = paperOf(width);
      const isListPage = page.classList.contains("toc-page") || page.classList.contains("list-page");
      const pageHeight = isListPage ? CHAPTER_PAGE_HEIGHT : paper === "letter" ? LETTER.height : A4.height;
      const height = Math.round(page.getBoundingClientRect().height);
      const numberFor = () => {
        if (paper !== "letter") return undefined;
        if (fixedNumber) return String(fixedNumber + pageIndex);
        return firstNumber ? toRoman(firstNumber + pageIndex) : undefined;
      };
      if (height <= pageHeight + 2) {
        sheets.push({ element: page, paper, top: 0, width, height: height || pageHeight, pageNumber: numberFor() });
        pageIndex += 1;
      } else {
        for (let top = 0; top < height; top += pageHeight) {
          sheets.push({
            element: page,
            paper,
            top,
            width,
            height: Math.min(pageHeight, height - top),
            pageNumber: numberFor(),
          });
          pageIndex += 1;
        }
      }
    }
  }
  return sheets;
}

function freezeFields(source: HTMLElement, clone: HTMLElement): void {
  const liveFields = [...source.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  const clonedFields = [...clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  liveFields.forEach((live, index) => {
    const copy = clonedFields[index];
    if (!copy) return;
    const computed = getComputedStyle(live);
    const replacement = document.createElement("div");
    replacement.textContent = live.value;
    replacement.style.boxSizing = "border-box";
    replacement.style.display = "block";
    replacement.style.overflow = "hidden";
    replacement.style.margin = "0";
    replacement.style.border = "0";
    replacement.style.background = "transparent";
    replacement.style.fontFamily = computed.fontFamily;
    replacement.style.fontSize = computed.fontSize;
    replacement.style.fontWeight = computed.fontWeight;
    replacement.style.fontStyle = computed.fontStyle;
    replacement.style.lineHeight = computed.lineHeight;
    replacement.style.letterSpacing = computed.letterSpacing;
    replacement.style.textIndent = computed.textIndent;
    replacement.style.wordSpacing = computed.wordSpacing;
    replacement.style.textAlign = computed.textAlign;
    replacement.style.textTransform = computed.textTransform;
    replacement.style.color = computed.color;
    replacement.style.padding = computed.padding;
    replacement.style.whiteSpace = live instanceof HTMLTextAreaElement ? "pre-wrap" : "nowrap";
    if (!(live instanceof HTMLTextAreaElement)) replacement.style.overflow = "visible";
    replacement.style.overflowWrap = "break-word";
    if (computed.position === "absolute" || computed.position === "fixed") {
      replacement.style.position = computed.position;
      replacement.style.left = computed.left;
      replacement.style.top = computed.top;
      replacement.style.width = computed.width;
      replacement.style.height = computed.height;
    } else {
      replacement.style.width = "100%";
      replacement.style.height = "100%";
    }
    copy.replaceWith(replacement);
  });
}

function cloneForCapture(source: HTMLElement, shiftY: number, hidePageNumber = false): HTMLElement {
  if (source.classList.contains("siet-paginated-shell")) materializePageNumbers(source);
  const clone = source.cloneNode(true) as HTMLElement;
  freezeFields(source, clone);
  clone.querySelectorAll<HTMLElement>("[contenteditable]").forEach((node) => node.removeAttribute("contenteditable"));
  clone.querySelectorAll<HTMLElement>("[spellcheck]").forEach((node) => node.setAttribute("spellcheck", "false"));
  if (hidePageNumber) {
    clone.querySelectorAll<HTMLElement>(".decl-pageno, .paper-page-number, .rm-page-footer").forEach((node) => { node.style.visibility = "hidden"; });
  }
  clone.style.margin = "0";
  clone.style.boxShadow = "none";
  clone.style.transform = `translateY(${-shiftY}px)`;
  clone.style.transformOrigin = "top left";
  return clone;
}

async function rasterize(sheet: Sheet, hostParent: HTMLElement, domToCanvas: DomToCanvas): Promise<HTMLCanvasElement> {
  const host = document.createElement("div");
  host.className = "pdf-raster-host";
  host.style.cssText = `width:${sheet.width}px;height:${sheet.height}px;overflow:hidden;background:#ffffff;position:relative;`;
  host.appendChild(cloneForCapture(sheet.element, sheet.top, Boolean(sheet.pageNumber)));
  hostParent.appendChild(host);
  try {
    return await domToCanvas(host, {
      width: sheet.width,
      height: sheet.height,
      scale: SCALE,
      backgroundColor: "#ffffff",
      font: false,
    });
  } finally {
    host.remove();
  }
}

/**
 * Returns a function that gives the canvas of sheet `index`. The pages of a chapter are photographed together
 * (as many as fit in one canvas) and cut into pages, instead of copying the whole chapter once per page.
 */
function chapterAwareCapture(sheets: Sheet[], root: HTMLElement, domToCanvas: DomToCanvas): (index: number) => Promise<HTMLCanvasElement> {
  let chunk: { element: HTMLElement; top: number; bottom: number; canvas: HTMLCanvasElement } | null = null;
  return async (index: number) => {
    const sheet = sheets[index];
    if (!sheet.chunkable) return rasterize(sheet, root, domToCanvas);

    if (!chunk || chunk.element !== sheet.element || sheet.top + sheet.height > chunk.bottom) {
      let bottom = sheet.top + sheet.height;
      for (let next = index + 1; next < sheets.length && sheets[next].element === sheet.element; next += 1) {
        const candidate = sheets[next].top + sheets[next].height;
        if ((candidate - sheet.top) * SCALE > MAX_CAPTURE_PX) break;
        bottom = candidate;
      }
      const canvas = await rasterize({ ...sheet, height: bottom - sheet.top }, root, domToCanvas);
      chunk = { element: sheet.element, top: sheet.top, bottom, canvas };
    }

    const page = document.createElement("canvas");
    page.width = Math.round(sheet.width * SCALE);
    page.height = Math.round(sheet.height * SCALE);
    const context = page.getContext("2d");
    if (!context) throw new Error("Could not prepare a page for the PDF.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, page.width, page.height);
    context.drawImage(chunk.canvas, 0, Math.round((sheet.top - chunk.top) * SCALE), page.width, page.height, 0, 0, page.width, page.height);
    return page;
  };
}

export function pdfFileName(documentTitle: string, projectTitle: string): string {
  const base = `${documentTitle} - ${projectTitle.trim() || "Untitled"}`
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${base || "Document"}.pdf`;
}

/** Waits for the layout, asks the chapter editors to paginate again while any chapter still overflows, and refuses to export a cut-off chapter. */
async function settleLayout(root: HTMLElement): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await waitForExportReady(root);
    const clipped = [...root.querySelectorAll<HTMLElement>("[data-export-paginated] .siet-paginated-shell")].filter((shell) => lastPageOverflow(shell) > OVERFLOW_TOLERANCE_PX);
    if (!clipped.length) return;
    window.dispatchEvent(new Event(REPAGINATE_EVENT));
    await delay(200);
  }
  throw new Error("A chapter's last page could not be laid out, so the PDF would cut off its end. Open that chapter, wait a moment, and export again.");
}

/** Waits for layout, then downloads a PDF of every sheet in `root`. */
export async function downloadDocumentPdf(root: HTMLElement, fileName: string, isCurrent: () => boolean = () => true): Promise<void> {
  await settleLayout(root);
  if (!isCurrent() || !root.isConnected) return;

  const sheets = collectSheets(root);
  if (!sheets.length) throw new Error("This document has no pages to export.");

  const [{ jsPDF }, { domToCanvas }] = await Promise.all([
    import("jspdf"),
    import("modern-screenshot"),
  ]);
  if (!isCurrent() || !root.isConnected) return;

  let doc: InstanceType<typeof jsPDF> | null = null;
  const capture = chapterAwareCapture(sheets, root, domToCanvas);
  for (let index = 0; index < sheets.length; index += 1) {
    const sheet = sheets[index];
    if (!isCurrent() || !root.isConnected) return;
    const canvas = await capture(index);
    // Every page of the PDF is A4. A4 sheets are placed 1:1; Letter sheets (816 px wide) are scaled down
    // evenly to fit the A4 width and centred, so nothing is cropped or stretched.
    const [mmWidth, mmHeight] = A4.mm;
    if (!doc) {
      doc = new jsPDF({ unit: "mm", format: [mmWidth, mmHeight], orientation: "portrait", compress: true });
    } else {
      doc.addPage([mmWidth, mmHeight], "portrait");
    }
    const mmPerPx = mmWidth / 794; // A4 is 794 px wide at 96 dpi
    const fit = Math.min(1, 794 / sheet.width, A4.height / sheet.height);
    const drawWidth = sheet.width * mmPerPx * fit;
    const drawHeight = sheet.height * mmPerPx * fit;
    const y = 0; // top-aligned, so a page's top margin is the editor's (Letter pages are only scaled to the A4 width)
    doc.addImage(canvas.toDataURL("image/jpeg", JPEG_QUALITY), "JPEG", (mmWidth - drawWidth) / 2, y, drawWidth, drawHeight, undefined, "FAST");
    if (sheet.pageNumber) {
      doc.setFont("times", "normal");
      doc.setFontSize(12);
      doc.setTextColor(0, 0, 0);
      doc.text(sheet.pageNumber, mmWidth / 2, NUMBER_BASELINE_MM, { align: "center" });
    }
  }
  if (!isCurrent() || !doc) return;
  doc.save(fileName);
}
