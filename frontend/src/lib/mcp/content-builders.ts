/**
 * Turns structured tool input into the exact storage formats the editor uses. Nothing here accepts raw HTML:
 * all text is escaped, so tool input can never inject markup into a draft.
 *
 *   chapterN                 HTML:  <h2><span data-section-number="1.1">1.1 </span>Title</h2><p>..</p><ul><li><p>..</p></li></ul>
 *   references               HTML:  <p>entry</p> per entry (the editor adds the boxed [n] numbers itself)
 *   abbreviations            HTML:  <p>WWW: World Wide Web</p> per entry
 *   abstract                 JSON string: {"body": "...", "keywords": "a, b, c"}
 *   acknowledgements         plain text (paragraphs separated by a blank line)
 */

import type { ChartSpec } from "./charts";
import type { DiagramSpec } from "./diagram";

export class ContentError extends Error {}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Control characters and zero-width characters are dropped; line breaks inside one paragraph become spaces. */
export function cleanLine(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200d\ufeff]/g, "").replace(/\s*[\r\n]+\s*/g, " ").trim();
}

/** Escaped text with **bold** and *italic* as the only markup. */
export function inlineToHtml(text: string): string {
  let out = escapeHtml(cleanLine(text));
  out = out.replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*\s](?:[^*]*?[^*\s])?)\*(?!\*)/g, "$1<em>$2</em>");
  return out;
}

export function htmlToPlainText(html: string): string {
  return html
    .replace(/<\/(p|li|h\d)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Rough size of a chapter in pages until the editor measures it (about 350 words per SIET page). */
export function estimatePages(html: string): number {
  return Math.max(1, Math.ceil(wordCount(htmlToPlainText(html)) / 350));
}

const DIAGRAM_ID = /^[A-Za-z][A-Za-z0-9_-]{0,23}$/;

/** Validates a diagram block payload before the draft is locked for append; the actual SVG is rendered later. */
export function validateDiagramBlock(block: BlockInput, where: string): void {
  const spec = block.diagram;
  if (!spec) throw new ContentError(`${where}: a "diagram" block needs a "diagram" object (direction, nodes, edges).`);
  if (spec.direction && spec.direction !== "TB" && spec.direction !== "LR") throw new ContentError(`${where}: diagram.direction must be "TB" or "LR".`);
  if (!Array.isArray(spec.nodes) || spec.nodes.length < 2 || spec.nodes.length > 20) throw new ContentError(`${where}: diagram.nodes needs 2 to 20 nodes.`);
  if (!Array.isArray(spec.edges) || spec.edges.length < 1 || spec.edges.length > 40) throw new ContentError(`${where}: diagram.edges needs 1 to 40 edges.`);
  const ids = new Set<string>();
  for (const node of spec.nodes) {
    if (!DIAGRAM_ID.test(node.id)) throw new ContentError(`${where}: diagram node id "${node.id}" is invalid (start with a letter, then letters/digits/-/_).`);
    if (ids.has(node.id)) throw new ContentError(`${where}: diagram node id "${node.id}" is used twice.`);
    ids.add(node.id);
    if (!cleanLine(node.label)) throw new ContentError(`${where}: diagram node "${node.id}" needs a label.`);
  }
  for (const edge of spec.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) throw new ContentError(`${where}: diagram edge ${edge.from} -> ${edge.to} uses an unknown node id.`);
    if (edge.from === edge.to) throw new ContentError(`${where}: diagram edge ${edge.from} -> ${edge.to} connects a node to itself.`);
  }
}

/* ----------------------------------- chapters ----------------------------------- */

export type BlockType = "paragraph" | "bullets" | "numbered" | "table" | "chart" | "diagram" | "figure_placeholder";

export type BlockInput = {
  type: BlockType;
  text?: string;
  items?: string[];
  /** Optional short id (table / chart / diagram / placeholder): paragraphs can cite it as {{ref:id}} and get "Table 2.1" / "Figure 2.3". */
  id?: string;
  caption?: string;
  header?: string[];
  rows?: string[][];
  chart?: ChartSpec;
  diagram?: DiagramSpec;
  note?: string;
};
export type SectionInput = { title: string; blocks: BlockInput[] };

/** A picture ready to embed (rendered before the draft is locked and edited). */
export type RenderedImage = { src: string; alt: string; width: string };

export type AssignedCaption = { kind: "table" | "figure"; number: string; label: string; caption: string; id?: string };

export type BuildOptions = {
  /** Sections already in the chapter (append mode): the next section index is startIndex + 1. */
  startIndex?: number;
  startTable?: number;
  startFigure?: number;
  images?: WeakMap<BlockInput, RenderedImage>;
};

const LEADING_NUMBER = /^\s*\d+(?:\.\d+)*[.)]?\s+/;
const LEADING_CAPTION_LABEL = /^\s*(?:table|figure|fig\.?)\s*\d+(?:\.\d+)*\s*[:.\-\u2013]\s*/i;
const REF = /\{\{ref:([a-z][a-z0-9_-]{0,30})\}\}/g;
const ID_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/;
const MAX_TITLE = 200;
const MAX_TEXT = 8000;
const MAX_CAPTION = 200;
const MEDIA_TYPES: readonly BlockType[] = ["table", "chart", "diagram", "figure_placeholder"];

export const isMediaBlock = (block: BlockInput): boolean => MEDIA_TYPES.includes(block.type);

function resolveRefs(text: string, refs: ReadonlyMap<string, string>, where: string): string {
  return text.replace(REF, (_match, id: string) => {
    const label = refs.get(id);
    if (!label) {
      const known = [...refs.keys()];
      throw new ContentError(`${where}: {{ref:${id}}} does not match any table/figure "id" in this call${known.length ? ` (known ids: ${known.join(", ")})` : ""}. Give the block an "id", or write the number from an earlier result.`);
    }
    return label;
  });
}

function captionText(block: BlockInput, where: string, warnings: string[]): string {
  let caption = cleanLine(block.caption ?? "");
  if (LEADING_CAPTION_LABEL.test(caption)) {
    caption = caption.replace(LEADING_CAPTION_LABEL, "");
    warnings.push(`${where}: removed the "Table/Figure n:" label typed in the caption; numbering is automatic.`);
  }
  if (!caption) throw new ContentError(`${where}: a "${block.type}" block needs a non-empty "caption".`);
  if (caption.length > MAX_CAPTION) throw new ContentError(`${where}: "caption" is longer than ${MAX_CAPTION} characters.`);
  return caption;
}

function tableToHtml(block: BlockInput, number: string, where: string, warnings: string[]): string {
  const caption = captionText(block, where, warnings);
  const header = (block.header ?? []).map(cleanLine);
  const rows = block.rows ?? [];
  if (header.length < 1 || header.length > 8) throw new ContentError(`${where}: a table needs a "header" with 1 to 8 column names.`);
  if (header.some((cell) => !cell)) throw new ContentError(`${where}: table header cells must not be empty.`);
  if (rows.length < 1 || rows.length > 40) throw new ContentError(`${where}: a table needs 1 to 40 "rows".`);
  const cell = (tag: "th" | "td", value: string) => `<${tag}><p>${inlineToHtml(value)}</p></${tag}>`;
  const body = rows.map((row, index) => {
    if (row.length !== header.length) throw new ContentError(`${where}: table row ${index + 1} has ${row.length} cells but the header has ${header.length}; every row needs the same number of cells.`);
    if (row.some((value) => cleanLine(value).length > 300)) throw new ContentError(`${where}: a table cell is longer than 300 characters.`);
    return `<tr>${row.map((value) => cell("td", cleanLine(value))).join("")}</tr>`;
  });
  return (
    `<figure class="siet-table-figure" data-table-figure="true">` +
    `<p class="siet-table-caption" data-table-caption="true"><span data-table-number="${number}">Table ${number}: </span>${inlineToHtml(caption)}</p>` +
    `<table><tbody><tr>${header.map((value) => cell("th", value)).join("")}</tr>${body.join("")}</tbody></table></figure>`
  );
}

function figureToHtml(block: BlockInput, number: string, image: RenderedImage | undefined, where: string, warnings: string[]): string {
  const caption = captionText(block, where, warnings);
  if (!image) throw new ContentError(`${where}: internal error, the picture was not rendered.`);
  return (
    `<figure class="siet-image-figure" data-image-figure="true">` +
    `<img src="${image.src}" alt="${escapeHtml(image.alt)}" data-width="${image.width}" style="width:${image.width}">` +
    `<p class="siet-image-caption" data-image-caption="true"><span data-figure-number="${number}">Figure ${number}: </span>${inlineToHtml(caption)}</p></figure>`
  );
}

function blockToHtml(block: BlockInput, where: string, refs: ReadonlyMap<string, string>): string {
  if (block.type === "paragraph") {
    const text = cleanLine(resolveRefs(block.text ?? "", refs, where));
    if (!text) throw new ContentError(`${where}: a paragraph block needs non-empty "text".`);
    if (text.length > MAX_TEXT) throw new ContentError(`${where}: a paragraph is longer than ${MAX_TEXT} characters; split it.`);
    return `<p>${inlineToHtml(text)}</p>`;
  }
  const items = (block.items ?? []).map((item) => cleanLine(resolveRefs(item, refs, where))).filter(Boolean);
  if (items.length === 0) throw new ContentError(`${where}: a "${block.type}" block needs a non-empty "items" array.`);
  const tag = block.type === "bullets" ? "ul" : "ol";
  return `<${tag}>${items.map((item) => `<li><p>${inlineToHtml(item)}</p></li>`).join("")}</${tag}>`;
}

/** Highest section index already used in a chapter's saved HTML ("2.3" -> 3), for append mode. */
export function highestSectionIndex(html: string, chapterNumber: number): number {
  let highest = 0;
  const token = new RegExp(`data-section-number\\s*=\\s*"${chapterNumber}\\.(\\d+)"`, "gi");
  for (const match of html.matchAll(token)) highest = Math.max(highest, Number(match[1]));
  const plain = new RegExp(`<h2\\b[^>]*>\\s*${chapterNumber}\\.(\\d+)\\s`, "gi");
  for (const match of html.matchAll(plain)) highest = Math.max(highest, Number(match[1]));
  return highest;
}

/** Highest table / figure number already used in a chapter ("2.4" -> 4), for append mode. */
export function highestCaptionIndex(html: string, chapterNumber: number, kind: "table" | "figure"): number {
  const attribute = kind === "table" ? "data-table-number" : "data-figure-number";
  let highest = 0;
  for (const match of html.matchAll(new RegExp(`${attribute}\\s*=\\s*"${chapterNumber}\\.(\\d+)"`, "gi"))) highest = Math.max(highest, Number(match[1]));
  return highest;
}

export function buildChapterHtml(
  chapterNumber: number,
  sections: readonly SectionInput[],
  options: BuildOptions = {},
): { html: string; headings: string[]; captions: AssignedCaption[]; warnings: string[] } {
  if (sections.length === 0) throw new ContentError('"sections" must contain at least one section.');
  const warnings: string[] = [];
  const headings: string[] = [];
  const captions: AssignedCaption[] = [];

  // Pass 1: number every table / figure in document order and collect ids for {{ref:id}}.
  const numbers = new Map<BlockInput, { kind: "table" | "figure"; number: string; label: string }>();
  const refs = new Map<string, string>();
  let tables = options.startTable ?? 0;
  let figures = options.startFigure ?? 0;
  sections.forEach((section) => {
    section.blocks.forEach((block) => {
      if (!isMediaBlock(block)) return;
      const kind = block.type === "table" ? "table" : "figure";
      const index = kind === "table" ? ++tables : ++figures;
      const number = `${chapterNumber}.${index}`;
      const label = `${kind === "table" ? "Table" : "Figure"} ${number}`;
      numbers.set(block, { kind, number, label });
      if (block.id !== undefined) {
        if (!ID_PATTERN.test(block.id)) throw new ContentError(`Block id "${block.id}" is invalid: use lowercase letters, digits, - or _, starting with a letter (max 31 characters).`);
        if (refs.has(block.id)) throw new ContentError(`Block id "${block.id}" is used twice in this call.`);
        refs.set(block.id, label);
      }
    });
  });

  // Pass 2: HTML.
  const html = sections
    .map((section, offset) => {
      const number = `${chapterNumber}.${(options.startIndex ?? 0) + offset + 1}`;
      let title = cleanLine(section.title);
      if (LEADING_NUMBER.test(title)) {
        title = title.replace(LEADING_NUMBER, "");
        warnings.push(`Section ${number}: removed the number typed in the title; numbering is automatic.`);
      }
      if (!title) throw new ContentError(`Section ${number}: "title" must not be empty.`);
      if (title.length > MAX_TITLE) throw new ContentError(`Section ${number}: "title" is longer than ${MAX_TITLE} characters.`);
      if (section.blocks.length === 0) throw new ContentError(`Section ${number} ("${title}"): "blocks" must contain at least one block.`);
      headings.push(`${number} ${title}`);
      const body = section.blocks
        .map((block, index) => {
          const where = `Section ${number}, block ${index + 1}`;
          const assigned = numbers.get(block);
          if (!assigned) return blockToHtml(block, where, refs);
          const caption = captionText(block, where, []);
          captions.push({ kind: assigned.kind, number: assigned.number, label: assigned.label, caption, ...(block.id ? { id: block.id } : {}) });
          return assigned.kind === "table"
            ? tableToHtml(block, assigned.number, where, warnings)
            : figureToHtml(block, assigned.number, options.images?.get(block), where, warnings);
        })
        .join("");
      return `<h2><span data-section-number="${number}">${number} </span>${escapeHtml(title)}</h2>${body}`;
    })
    .join("");
  return { html, headings, captions, warnings };
}

/* ---------------------------------- references ---------------------------------- */

export function buildReferencesHtml(entries: readonly string[]): { html: string; count: number; warnings: string[] } {
  const warnings: string[] = [];
  const cleaned = entries.map((entry, index) => {
    let text = cleanLine(entry);
    const stripped = text.replace(/^\s*\[\d+\]\s*/, "").replace(/^\s*\d+[.)]\s+/, "");
    if (stripped !== text) warnings.push(`Reference ${index + 1}: removed a typed number; the editor numbers entries automatically as [1], [2], ...`);
    text = stripped;
    if (!text) throw new ContentError(`Reference ${index + 1} is empty.`);
    if (text.length > 2000) throw new ContentError(`Reference ${index + 1} is longer than 2000 characters.`);
    return text;
  });
  if (cleaned.length === 0) throw new ContentError('"entries" must contain at least one reference.');
  return { html: cleaned.map((text) => `<p>${inlineToHtml(text)}</p>`).join(""), count: cleaned.length, warnings };
}

/* ---------------------------------- front matter ---------------------------------- */

export function buildAcknowledgements(paragraphs: readonly string[]): { value: string; words: number; warnings: string[] } {
  const parts = paragraphs.map(cleanLine).filter(Boolean);
  if (parts.length === 0) throw new ContentError('"paragraphs" must contain at least one paragraph.');
  const value = parts.join("\n\n");
  const words = wordCount(value);
  const warnings = words > 350 ? [`Acknowledgements has ${words} words; it must fit on one page (about 350 words at most).`] : [];
  return { value, words, warnings };
}

export function buildAbstract(paragraphs: readonly string[], keywords: readonly string[]): { value: string; words: number; warnings: string[] } {
  const parts = paragraphs.map(cleanLine).filter(Boolean);
  if (parts.length === 0) throw new ContentError('"paragraphs" must contain the abstract text.');
  const words = keywords.map(cleanLine).filter(Boolean);
  if (words.length === 0) throw new ContentError('"keywords" must contain 1 to 7 keywords.');
  if (words.length > 7) throw new ContentError(`The abstract allows at most 7 keywords; got ${words.length}.`);
  const body = parts.join("\n\n");
  const count = wordCount(body);
  const warnings = count < 100 || count > 150 ? [`The abstract has ${count} words; the SIET guidance is approximately 100-150.`] : [];
  return { value: JSON.stringify({ body, keywords: words.join(", ") }), words: count, warnings };
}

export function buildAbbreviationsHtml(entries: ReadonlyArray<{ abbreviation: string; meaning: string }>): { html: string; count: number } {
  const rows = entries
    .map((entry) => ({ a: cleanLine(entry.abbreviation), m: cleanLine(entry.meaning) }))
    .filter((entry) => entry.a && entry.m);
  if (rows.length === 0) throw new ContentError('"abbreviations" must contain at least one { abbreviation, meaning } pair.');
  return { html: rows.map((row) => `<p>${escapeHtml(row.a)}: ${escapeHtml(row.m)}</p>`).join(""), count: rows.length };
}

/** Plain text of whatever a section currently stores (HTML, JSON for the abstract, or plain text). */
export function sectionPlainText(sectionId: string, stored: string | undefined): string {
  if (!stored) return "";
  if (sectionId === "abstract") {
    try {
      const parsed = JSON.parse(stored) as { body?: string; keywords?: string };
      return `${parsed.body ?? ""} ${parsed.keywords ?? ""}`.trim();
    } catch {
      /* older HTML draft */
    }
  }
  return stored.includes("<") ? htmlToPlainText(stored) : stored;
}
