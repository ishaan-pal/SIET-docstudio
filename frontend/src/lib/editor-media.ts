import { Node as TiptapNode, mergeAttributes, type Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { fileToCompressedDataUrl } from "@/lib/image-utils";

export const DEFAULT_IMAGE_WIDTH = "60%";

const IMAGE_CAPTION_PREFERENCE_KEY = "siet-studio:image-caption";

/** "Add figure caption" defaults to on and is remembered in this browser. */
export function readImageCaptionPreference(): boolean {
  try {
    return window.localStorage.getItem(IMAGE_CAPTION_PREFERENCE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function saveImageCaptionPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(IMAGE_CAPTION_PREFERENCE_KEY, enabled ? "on" : "off");
  } catch {
    /* storage unavailable: the choice just lasts for this session */
  }
}

/** Block image with a stored display width (percentage of the text column). */
export const SietImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: DEFAULT_IMAGE_WIDTH,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-width") || element.style.width || null,
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.width ? { "data-width": String(attributes.width), style: `width:${String(attributes.width)}` } : {},
      },
    };
  },
}).configure({ inline: false, allowBase64: true });

/* ------------------------------------------------------------------------- */
/* Shared helpers                                                             */
/* ------------------------------------------------------------------------- */

/** Chapter number of the document: from its chapter header, else its first numbered section. */
function findChapterNumber(doc: PMNode): string | null {
  let chapter: string | null = null;
  doc.descendants((node) => {
    if (chapter) return false;
    if (node.type.name === "sietChapterDocumentHeader") {
      const match = /\d+/.exec(String(node.attrs.chapter ?? ""));
      if (match) chapter = String(Number(match[0]));
    } else if (node.type.name === "sectionNumberToken") {
      const match = /^\d+/.exec(String(node.attrs.number ?? ""));
      if (match) chapter = String(Number(match[0]));
    }
    return !chapter;
  });
  return chapter && Number(chapter) > 0 ? chapter : null;
}

/** The closest ancestor of `$pos` called `name`, with the document position just before it. */
function findAround($pos: ResolvedPos, name: string): { pos: number; node: PMNode } | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type.name === name) return { pos: $pos.before(depth), node };
  }
  return null;
}

/**
 * Keeps the locked "<Label> <chapter>.<n>: " token of every caption of one kind
 * of figure correct. n counts the captioned figures of that kind in document
 * order, so adding, deleting or moving one renumbers the rest. Works for
 * captions above (table) or below (image) the figure's main content.
 */
function createCaptionNumberingPlugin(options: {
  key: PluginKey;
  figureName: string;
  captionName: string;
  tokenName: string;
}): Plugin {
  const { key, figureName, captionName, tokenName } = options;
  return new Plugin({
    key,
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((tr) => tr.docChanged || tr.getMeta(key))) return null;
      const tokenType = state.schema.nodes[tokenName];
      if (!tokenType) return null;
      const chapter = findChapterNumber(state.doc);

      const figures: Array<{ pos: number; node: PMNode }> = [];
      state.doc.descendants((node, pos) => {
        if (node.type.name === figureName) figures.push({ pos, node });
        return node.type.name !== figureName;
      });

      const tr = state.tr;
      for (let index = figures.length - 1; index >= 0; index -= 1) {
        const { pos, node } = figures[index];

        // Locate the caption child and the position just inside it.
        let caption: PMNode | null = null;
        let at = -1;
        for (let child = 0, offset = 0; child < node.childCount; child += 1) {
          const current = node.child(child);
          if (current.type.name === captionName) {
            caption = current;
            at = pos + 1 + offset + 1; // inside the figure, inside the caption
            break;
          }
          offset += current.nodeSize;
        }
        if (!caption) continue;

        const first = caption.firstChild;
        const token = first && first.type === tokenType ? first : null;
        const want = chapter ? `${chapter}.${index + 1}` : null;
        if (want && !token) tr.insert(at, tokenType.create({ number: want }));
        else if (want && token && token.attrs.number !== want) tr.setNodeMarkup(at, undefined, { number: want });
        else if (!want && token) tr.delete(at, at + token.nodeSize);
      }
      return tr.docChanged ? tr : null;
    },
  });
}

/* ------------------------------------------------------------------------- */
/* Table + heading                                                            */
/* ------------------------------------------------------------------------- */

/**
 * The locked "Table 1.1: " label at the start of every table heading. It is an
 * atom (like the section-number token), so it can't be edited by hand; the
 * numbering plugin on `tableFigure` keeps it correct as tables are added,
 * removed or moved.
 */
export const TableNumberToken = TiptapNode.create({
  name: "tableNumberToken",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  draggable: false,

  addAttributes() {
    return {
      number: {
        default: "",
        parseHTML: (element: HTMLElement) => element.getAttribute("data-table-number") || "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-table-number": String(attributes.number || "") }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-table-number]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: "siet-table-number", contenteditable: "false" }),
      `Table ${String(node.attrs.number)}: `,
    ];
  },
});

const tableNumberingKey = new PluginKey("siet-table-numbering");

/**
 * Table heading: a single centred, un-bold 12 pt line shown directly above a
 * table (styling lives in globals.css). It only exists inside a `tableFigure`.
 */
export const TableCaption = TiptapNode.create({
  name: "tableCaption",
  content: "inline*",
  defining: true,

  parseHTML() {
    // Only inside a figure: a stray heading paragraph must stay a plain paragraph
    // rather than make ProseMirror invent a table around it.
    return [{ tag: "figure[data-table-figure] > p[data-table-caption]", priority: 100 }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["p", mergeAttributes(HTMLAttributes, { class: "siet-table-caption", "data-table-caption": "true" }), 0];
  },

  addKeyboardShortcuts() {
    return {
      // A heading is one line: Enter continues in the first cell of its table.
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        if (!selection.empty || selection.$from.parent.type.name !== this.name) return false;
        const after = selection.$from.after();
        return editor.commands.command(({ tr }) => {
          tr.setSelection(Selection.near(tr.doc.resolve(after), 1)).scrollIntoView();
          return true;
        });
      },
      // Backspace in an empty heading removes the heading and keeps the table.
      // At the start of the text it just stops at the label.
      Backspace: ({ editor }) => {
        const { selection } = editor.state;
        const { $from } = selection;
        const { parent } = $from;
        if (!selection.empty || parent.type.name !== this.name) return false;
        if ($from.nodeBefore?.type.name !== "tableNumberToken") return false;
        // Never delete the locked "Table 1.1:" label; an otherwise empty heading goes away.
        return parent.childCount === 1 ? toggleTableHeading(editor) : true;
      },
    };
  },
});

/**
 * A table together with its heading. Keeping both in one block means the page
 * layout always moves them as a unit, so a heading is never left alone at the
 * bottom of a page while its table starts on the next one. A table without a
 * heading is just a plain `table`.
 */
export const TableFigure = TiptapNode.create({
  name: "tableFigure",
  group: "block",
  content: "tableCaption table",
  isolating: true,

  parseHTML() {
    return [{ tag: "figure[data-table-figure]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["figure", mergeAttributes(HTMLAttributes, { class: "siet-table-figure", "data-table-figure": "true" }), 0];
  },

  onCreate() {
    // Number headings that were loaded with the document.
    const { editor } = this;
    if (editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(tableNumberingKey, true).setMeta("addToHistory", false));
  },

  addProseMirrorPlugins() {
    return [
      createCaptionNumberingPlugin({
        key: tableNumberingKey,
        figureName: "tableFigure",
        captionName: "tableCaption",
        tokenName: "tableNumberToken",
      }),
    ];
  },
});

/** Deletes the table around the selection, together with its heading. */
function deleteTableBlock(tr: Transaction): boolean {
  const { $from } = tr.selection;
  const target = findAround($from, "tableFigure") ?? findAround($from, "table");
  if (!target) return false;
  tr.delete(target.pos, target.pos + target.node.nodeSize);
  return true;
}

/** Same as the stock table, but "delete table" also removes the heading above it. */
export const SietTable = Table.extend({
  addCommands() {
    return {
      ...this.parent?.(),
      deleteTable:
        () =>
        ({ tr, dispatch }) => {
          if (!dispatch) {
            const { $from } = tr.selection;
            return Boolean(findAround($from, "tableFigure") ?? findAround($from, "table"));
          }
          if (!deleteTableBlock(tr)) return false;
          tr.scrollIntoView();
          return true;
        },
    };
  },
}).configure({ resizable: true, lastColumnResizable: false });

/* ------------------------------------------------------------------------- */
/* Image + caption                                                            */
/* ------------------------------------------------------------------------- */

/**
 * The locked "Figure 1.1: " label at the start of every image caption. Atom
 * token, numbered by the plugin on `imageFigure` (separately from tables).
 */
export const FigureNumberToken = TiptapNode.create({
  name: "figureNumberToken",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  draggable: false,

  addAttributes() {
    return {
      number: {
        default: "",
        parseHTML: (element: HTMLElement) => element.getAttribute("data-figure-number") || "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-figure-number": String(attributes.number || "") }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-figure-number]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: "siet-figure-number", contenteditable: "false" }),
      `Figure ${String(node.attrs.number)}: `,
    ];
  },
});

const figureNumberingKey = new PluginKey("siet-figure-numbering");

/**
 * Image caption: a single centred, un-bold 12 pt line shown directly below an
 * image (styling lives in globals.css). It only exists inside an `imageFigure`.
 */
export const ImageCaption = TiptapNode.create({
  name: "imageCaption",
  content: "inline*",
  defining: true,

  parseHTML() {
    return [{ tag: "figure[data-image-figure] > p[data-image-caption]", priority: 100 }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["p", mergeAttributes(HTMLAttributes, { class: "siet-image-caption", "data-image-caption": "true" }), 0];
  },

  addKeyboardShortcuts() {
    return {
      // A caption is one line and sits last in its figure: Enter continues in the
      // block below the figure (a new paragraph is created if there is none).
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        const { $from } = selection;
        if (!selection.empty || $from.parent.type.name !== this.name) return false;
        const after = $from.after($from.depth - 1);
        return editor.commands.command(({ tr, state }) => {
          if (!tr.doc.resolve(after).nodeAfter) tr.insert(after, state.schema.nodes.paragraph.create());
          tr.setSelection(Selection.near(tr.doc.resolve(after), 1)).scrollIntoView();
          return true;
        });
      },
      // Backspace in an empty caption removes the caption and keeps the image.
      // At the start of the text it just stops at the label.
      Backspace: ({ editor }) => {
        const { selection } = editor.state;
        const { $from } = selection;
        const { parent } = $from;
        if (!selection.empty || parent.type.name !== this.name) return false;
        if ($from.nodeBefore?.type.name !== "figureNumberToken") return false;
        return parent.childCount === 1 ? toggleImageCaption(editor) : true;
      },
    };
  },
});

/**
 * An image together with its caption, as one block so the page layout always
 * moves them as a unit. An image without a caption is just a plain `image`.
 */
export const ImageFigure = TiptapNode.create({
  name: "imageFigure",
  group: "block",
  content: "image imageCaption",
  isolating: true,

  parseHTML() {
    return [{ tag: "figure[data-image-figure]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["figure", mergeAttributes(HTMLAttributes, { class: "siet-image-figure", "data-image-figure": "true" }), 0];
  },

  addKeyboardShortcuts() {
    // A selected captioned image is deleted together with its caption.
    const removeSelectedImage = ({ editor }: { editor: Editor }) => {
      const { selection } = editor.state;
      if (!(selection instanceof NodeSelection) || selection.node.type.name !== "image") return false;
      if (selection.$from.parent.type.name !== this.name) return false;
      return deleteImageBlock(editor);
    };
    return { Backspace: removeSelectedImage, Delete: removeSelectedImage };
  },

  onCreate() {
    // Number captions that were loaded with the document.
    const { editor } = this;
    if (editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(figureNumberingKey, true).setMeta("addToHistory", false));
  },

  addProseMirrorPlugins() {
    return [
      createCaptionNumberingPlugin({
        key: figureNumberingKey,
        figureName: "imageFigure",
        captionName: "imageCaption",
        tokenName: "figureNumberToken",
      }),
    ];
  },
});

/** Cells carry their dragged width as --siet-colw: the paginated layout draws each row as its own flex box and reads it from there. */
const colwidthAttribute = (parent: Record<string, unknown> | undefined) => ({
  ...parent,
  colwidth: {
    ...(parent?.colwidth as Record<string, unknown> | undefined),
    renderHTML: (attributes: Record<string, unknown>) => {
      const widths = attributes.colwidth as number[] | null | undefined;
      if (!Array.isArray(widths) || widths.length === 0) return {};
      const total = widths.reduce((sum, width) => sum + (Number(width) || 0), 0);
      return total > 0 ? { colwidth: widths.join(","), style: `--siet-colw:${total}px` } : { colwidth: widths.join(",") };
    },
  },
});
export const SietTableCell = TableCell.extend({ addAttributes() { return colwidthAttribute(this.parent?.()); } });
export const SietTableHeader = TableHeader.extend({ addAttributes() { return colwidthAttribute(this.parent?.()); } });

export const tableImageExtensions = [
  SietTable,
  TableRow,
  SietTableHeader,
  SietTableCell,
  TableNumberToken,
  TableCaption,
  TableFigure,
  SietImage,
  FigureNumberToken,
  ImageCaption,
  ImageFigure,
];

export function isImageFile(file: File | null | undefined): file is File {
  return Boolean(file && file.type.startsWith("image/"));
}

/**
 * Inserts an image file at `position` (or the current selection) of a
 * ProseMirror view. With `withCaption` (default: the saved preference) the
 * image gets an empty caption below it and the cursor starts in that caption.
 */
export async function insertImageFile(
  view: EditorView,
  file: File,
  position?: number,
  withCaption: boolean = readImageCaptionPreference(),
): Promise<void> {
  const src = await fileToCompressedDataUrl(file);
  if (view.isDestroyed) return;
  const { image: imageType, imageFigure, imageCaption } = view.state.schema.nodes;
  if (!imageType) return;

  let tr = view.state.tr;
  if (typeof position === "number") {
    const clamped = Math.max(0, Math.min(position, tr.doc.content.size));
    tr = tr.setSelection(Selection.near(tr.doc.resolve(clamped)));
  }
  const image = imageType.create({ src, alt: file.name.replace(/\.[^.]+$/, ""), width: DEFAULT_IMAGE_WIDTH });

  if (withCaption && imageFigure && imageCaption) {
    tr.replaceSelectionWith(imageFigure.create(null, [image, imageCaption.create()]));

    // Find the figure that was just inserted and put the cursor in its caption.
    const map = tr.mapping.maps[tr.mapping.maps.length - 1];
    let figurePos = -1;
    map?.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      tr.doc.nodesBetween(Math.max(0, newStart - 1), Math.min(tr.doc.content.size, newEnd + 1), (node, pos) => {
        if (figurePos < 0 && node.type === imageFigure) {
          figurePos = pos;
          return false;
        }
        return figurePos < 0;
      });
    });
    if (figurePos >= 0) {
      // figure open (+1), then the image, then caption open (+1).
      tr.setSelection(TextSelection.near(tr.doc.resolve(figurePos + 1 + image.nodeSize + 1)));
    }
  } else {
    tr.replaceSelectionWith(image);
  }

  view.dispatch(tr.scrollIntoView());
  view.focus();
}

/** True while an image with a caption is selected, or the cursor is in its caption. */
export function imageHasCaption(editor: Editor): boolean {
  return findAround(editor.state.selection.$from, "imageFigure") !== null;
}

/** True while the cursor is inside an image caption. */
export function isInImageCaption(editor: Editor): boolean {
  return editor.state.selection.$from.parent.type.name === "imageCaption";
}

/** Adds a caption below the selected image, or removes the one that is there. */
export function toggleImageCaption(editor: Editor): boolean {
  const { state, view } = editor;
  const { imageFigure, imageCaption } = state.schema.nodes;
  if (!imageFigure || !imageCaption) return false;

  const tr = state.tr;
  const figure = findAround(state.selection.$from, "imageFigure");
  if (figure) {
    const image = figure.node.firstChild as PMNode;
    tr.replaceWith(figure.pos, figure.pos + figure.node.nodeSize, image);
    tr.setSelection(NodeSelection.create(tr.doc, figure.pos));
  } else {
    const { selection } = state;
    if (!(selection instanceof NodeSelection) || selection.node.type.name !== "image") return false;
    const image = selection.node;
    tr.replaceWith(selection.from, selection.from + image.nodeSize, imageFigure.create(null, [image, imageCaption.create()]));
    tr.setSelection(TextSelection.near(tr.doc.resolve(selection.from + 1 + image.nodeSize + 1)));
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

/** Removes the selected image (or the image whose caption has the cursor) together with its caption. */
export function deleteImageBlock(editor: Editor): boolean {
  const { state, view } = editor;
  const { selection } = state;
  const tr = state.tr;
  const figure = findAround(selection.$from, "imageFigure");
  if (figure) {
    tr.delete(figure.pos, figure.pos + figure.node.nodeSize);
  } else if (selection instanceof NodeSelection && selection.node.type.name === "image") {
    tr.deleteSelection();
  } else {
    return false;
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

/** True while the cursor is in a table that has a heading, or in that heading. */
export function tableHasHeading(editor: Editor): boolean {
  return findAround(editor.state.selection.$from, "tableFigure") !== null;
}

/** True while the cursor is inside a table heading. */
export function isInTableHeading(editor: Editor): boolean {
  return editor.state.selection.$from.parent.type.name === "tableCaption";
}

/**
 * Inserts a table. With `withHeading` an empty heading is added directly above
 * it and the cursor starts in that heading (Enter then moves into the table).
 */
export function insertTableWithHeading(editor: Editor, rows: number, columns: number, withHeading: boolean): boolean {
  const chain = editor.chain().focus().insertTable({ rows, cols: columns, withHeaderRow: true });
  if (withHeading) {
    chain.command(({ tr, state }) => {
      const { tableFigure, tableCaption } = state.schema.nodes;
      const table = findAround(tr.selection.$from, "table");
      if (!tableFigure || !tableCaption || !table) return true;
      tr.replaceWith(table.pos, table.pos + table.node.nodeSize, tableFigure.create(null, [tableCaption.create(), table.node]));
      // figure open (+1) then caption open (+1): the cursor goes inside the heading.
      tr.setSelection(TextSelection.near(tr.doc.resolve(table.pos + 2)));
      return true;
    });
  }
  return chain.run();
}

/** Adds a heading above the table at the cursor, or removes the one that is there. */
export function toggleTableHeading(editor: Editor): boolean {
  const { state, view } = editor;
  const { tableFigure, tableCaption } = state.schema.nodes;
  if (!tableFigure || !tableCaption) return false;

  const tr = state.tr;
  const figure = findAround(state.selection.$from, "tableFigure");
  if (figure) {
    const caption = figure.node.firstChild as PMNode;
    const table = figure.node.lastChild as PMNode;
    const tableStart = figure.pos + 1 + caption.nodeSize;
    const head = state.selection.head;
    tr.replaceWith(figure.pos, figure.pos + figure.node.nodeSize, table);
    // Keep the cursor where it was in the table; from the heading, go to the first cell.
    const next = head >= tableStart ? head - (tableStart - figure.pos) : figure.pos + 1;
    tr.setSelection(TextSelection.near(tr.doc.resolve(next)));
  } else {
    const table = findAround(state.selection.$from, "table");
    if (!table) return false;
    tr.replaceWith(table.pos, table.pos + table.node.nodeSize, tableFigure.create(null, [tableCaption.create(), table.node]));
    tr.setSelection(TextSelection.near(tr.doc.resolve(table.pos + 2)));
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}