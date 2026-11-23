/**
 * Detects section headings in pasted content (HTML from Word / Google Docs /
 * web pages, or plain text) and converts them into SIET numbered section
 * headings followed by their content.
 *
 * Returns `null` when nothing looks like a section heading, so the caller can
 * fall back to the editor's normal paste behaviour.
 */

export type PasteConversion = { html: string; headingCount: number };

// "1.1 Title", "2.3. Title", "1.2.1 Title": any dotted number followed by a title.
const SECTION_LINE = /^\d{1,2}(?:\.\d{1,2})+\.?\s+(\S.*)$/u;
const LEADING_SECTION_NUMBER = /^\d{1,2}(?:\.\d{1,2})+\.?\s*/u;
const MARKDOWN_HEADING = /^(#{1,6})\s+(\S.*)$/u;
const BULLET_LINE = /^[\u2022\u25CF\u25AA\u2023\u00B7*-]\s+(\S.*)$/u;
const ORDERED_LINE = /^(\d{1,3})[.)]\s+(\S.*)$/u;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sectionHeadingHtml(chapterNumber: number, index: number, title: string): string {
  // The number is a placeholder: the editor renumbers all headings after paste.
  const number = `${chapterNumber}.${index}`;
  return `<h2><span data-section-number="${number}">${number} </span>${escapeHtml(title)}</h2>`;
}

/** A heading title is short, starts like a title and does not read like a sentence. */
function looksLikeTitle(title: string): boolean {
  const trimmed = title.trim();
  if (!trimmed || trimmed.length > 120) return false;
  if (!/^[\p{Lu}\p{N}(["'\u201C]/u.test(trimmed)) return false; // "2.5 million users..." is not a heading
  if (/[.,;:]$/.test(trimmed)) return false;
  return true;
}

/** An unnumbered line that is probably a heading: short, no end punctuation, followed by a paragraph. */
function looksLikeBareHeading(line: string, nextLine: string | undefined, previousBlank: boolean): boolean {
  if (!previousBlank || !nextLine) return false;
  const text = line.trim();
  if (text.length < 3 || text.length > 90) return false;
  const words = text.split(/\s+/).length;
  if (words > 12) return false;
  if (!/^\p{Lu}/u.test(text)) return false;
  if (/[.,;:!?)\]]$/.test(text)) return false;
  if (/[.!?]\s+\p{Lu}/u.test(text)) return false; // two sentences
  if (BULLET_LINE.test(text) || ORDERED_LINE.test(text) || SECTION_LINE.test(text)) return false;
  return nextLine.trim().length >= 60; // followed by real paragraph text
}

export function convertPlainTextSections(
  text: string,
  chapterNumber: number,
  options: { guessUnnumbered?: boolean } = {},
): PasteConversion | null {
  const guess = options.guessUnnumbered !== false;
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/\u00a0/g, " ").trim());
  const out: string[] = [];
  let headingCount = 0;
  let openList: "ul" | "ol" | null = null;

  const closeList = () => {
    if (openList) out.push(`</${openList}>`);
    openList = null;
  };
  const nextNonEmpty = (from: number): string | undefined => {
    for (let j = from; j < lines.length; j += 1) if (lines[j]) return lines[j];
    return undefined;
  };
  const addSection = (title: string) => {
    headingCount += 1;
    out.push(sectionHeadingHtml(chapterNumber, headingCount, title));
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) { closeList(); continue; }
    const previousBlank = i === 0 || !lines[i - 1];

    // Every detected heading starts a NEW section (there is no way to paste onto a
    // blank page, so pasted headings must not stay inside the current section).
    const markdown = MARKDOWN_HEADING.exec(line);
    if (markdown) {
      closeList();
      addSection(markdown[2].replace(/\*\*|__/g, "").replace(LEADING_SECTION_NUMBER, "").trim());
      continue;
    }

    const numbered = SECTION_LINE.exec(line);
    if (numbered && looksLikeTitle(numbered[1])) {
      closeList();
      addSection(numbered[1].trim());
      continue;
    }

    const bullet = BULLET_LINE.exec(line);
    if (bullet) {
      if (openList !== "ul") { closeList(); out.push("<ul>"); openList = "ul"; }
      out.push(`<li><p>${escapeHtml(bullet[1])}</p></li>`);
      continue;
    }
    const ordered = ORDERED_LINE.exec(line);
    if (ordered) {
      if (openList !== "ol") { closeList(); out.push("<ol>"); openList = "ol"; }
      out.push(`<li><p>${escapeHtml(ordered[2])}</p></li>`);
      continue;
    }

    closeList();
    if (guess && looksLikeBareHeading(line, nextNonEmpty(i + 1), previousBlank)) {
      addSection(line);
      continue;
    }
    out.push(`<p>${escapeHtml(line)}</p>`);
  }
  closeList();
  return headingCount ? { html: out.join(""), headingCount } : null;
}

const WRAPPER_TAGS = /^(B|DIV|SPAN|FONT|ARTICLE|SECTION|MAIN)$/;
const BLOCK_CHILD = "p,div,h1,h2,h3,h4,h5,h6,ul,ol,li,table,blockquote,pre";

/** True when the whole line is a single bold run, e.g. <p><strong>Title</strong></p>. */
function isBoldOnlyLine(element: Element, text: string): boolean {
  if (element.children.length !== 1) return false;
  const only = element.children[0];
  if (!/^(STRONG|B)$/.test(only.tagName)) return false;
  return (only.textContent ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim() === text;
}

export function convertHtmlSections(html: string, chapterNumber: number): PasteConversion | null {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  let root: Element = parsed.body;
  // Google Docs wraps everything in <b id="docs-internal-guid-...">; unwrap single wrappers.
  while (root.children.length === 1 && WRAPPER_TAGS.test(root.children[0].tagName) && root.children[0].children.length) {
    root = root.children[0];
  }

  let headingCount = 0;
  for (const element of Array.from(root.children)) {
    const text = (element.textContent ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const tag = element.tagName;

    let title: string | null = null;
    if (/^H[1-6]$/.test(tag)) {
      title = text.replace(LEADING_SECTION_NUMBER, "").trim();
    } else if ((tag === "P" || tag === "DIV") && !element.querySelector(BLOCK_CHILD) && text.length <= 140) {
      const match = SECTION_LINE.exec(text);
      if (match && looksLikeTitle(match[1])) {
        title = match[1].trim();
      } else if (isBoldOnlyLine(element, text) && looksLikeTitle(text) && text.split(" ").length <= 12) {
        // A short line that is entirely bold (common in chat/web copies) is a heading.
        title = text;
      }
    }
    if (!title) continue;

    headingCount += 1;
    const wrapper = parsed.createElement("div");
    wrapper.innerHTML = sectionHeadingHtml(chapterNumber, headingCount, title);
    element.replaceWith(wrapper.firstElementChild as Element);
  }
  return headingCount ? { html: root.innerHTML, headingCount } : null;
}

export function convertPastedSections(input: { html?: string; text?: string; chapterNumber: number }): PasteConversion | null {
  const { html, text, chapterNumber } = input;
  if (html && html.trim()) {
    const converted = convertHtmlSections(html, chapterNumber);
    if (converted) return converted;
    // Rich content with no structural headings: only trust explicit numbered or
    // markdown headings in its plain-text twin; otherwise keep the default paste.
    if (text && text.trim()) return convertPlainTextSections(text, chapterNumber, { guessUnnumbered: false });
    return null;
  }
  if (text && text.trim()) return convertPlainTextSections(text, chapterNumber);
  return null;
}
