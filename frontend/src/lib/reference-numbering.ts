import { Extension, Node as TiptapNode, mergeAttributes } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * References / Bibliography: every entry (paragraph) starts with its own
 * locked, boxed number - [1], [2], ... - that is kept correct automatically.
 * Pressing Enter starts the next numbered entry; deleting, moving or pasting
 * entries renumbers the rest. Nobody types the numbers by hand.
 */

/** Width reserved for the number; wrapped lines of an entry line up under its text. */
export const REFERENCE_NUMBER_WIDTH_EM = 3;

const referenceNumberingKey = new PluginKey("siet-reference-numbering");
const MANUAL_NUMBER = /^\s*\[\d+\]\s*/;

/** Removes hand-typed "[n]" prefixes from the start of each paragraph of saved HTML (older drafts numbered by hand). */
export function stripManualReferenceNumbers(html: string): string {
  return html.replace(/(<p\b[^>]*>)\s*\[\d+\]\s*/gi, "$1");
}

/** The locked "[1]" label at the start of every reference entry. */
export const ReferenceNumberToken = TiptapNode.create({
  name: "referenceNumberToken",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  draggable: false,

  addAttributes() {
    return {
      number: {
        default: "",
        parseHTML: (element: HTMLElement) => element.getAttribute("data-reference-number") || "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-reference-number": String(attributes.number || "") }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-reference-number]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "siet-reference-number",
        contenteditable: "false",
        style: `display:inline-block;min-width:${REFERENCE_NUMBER_WIDTH_EM}em;text-indent:0;user-select:none;`,
      }),
      `[${String(node.attrs.number)}]`,
    ];
  },
});

/** Top-level paragraphs, in order, with their position. */
function referenceEntries(doc: PMNode): Array<{ pos: number; node: PMNode }> {
  const entries: Array<{ pos: number; node: PMNode }> = [];
  doc.forEach((node, offset) => {
    if (node.type.name === "paragraph") entries.push({ pos: offset, node });
  });
  return entries;
}

/** Removes the entry the cursor is in, or joins it onto the previous one when it has text. */
function backspaceAtEntryStart(editor: import("@tiptap/core").Editor): boolean {
  const { selection } = editor.state;
  const { $from, empty } = selection;
  if (!empty || $from.parent.type.name !== "paragraph" || $from.depth !== 1) return false;
  if ($from.nodeBefore?.type.name !== "referenceNumberToken") return false; // inside the text: normal Backspace

  const tokenFrom = $from.pos - 1;
  const entryEmpty = $from.parent.childCount === 1;
  const isFirstEntry = $from.index(0) === 0;
  if (isFirstEntry) return true; // nothing above to join with; never delete the locked number

  return editor.commands.command(({ tr, dispatch }) => {
    if (!dispatch) return true;
    if (entryEmpty) {
      // Drop the empty entry and put the cursor at the end of the one above.
      const start = $from.before(1);
      tr.delete(start, start + $from.parent.nodeSize);
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(0, start - 1)), -1));
    } else {
      // Remove this entry's number and join its text onto the previous entry.
      tr.delete(tokenFrom, tokenFrom + 1);
      const boundary = tr.mapping.map($from.before(1));
      tr.join(boundary);
    }
    tr.scrollIntoView();
    return true;
  });
}

export const ReferenceNumbering = Extension.create({
  name: "referenceNumbering",

  addExtensions() {
    return [ReferenceNumberToken];
  },

  addKeyboardShortcuts() {
    return { Backspace: ({ editor }) => backspaceAtEntryStart(editor) };
  },

  onCreate() {
    // Number the entries that were loaded with the page.
    const { editor } = this;
    if (editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(referenceNumberingKey, true).setMeta("addToHistory", false));
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: referenceNumberingKey,

        // Entry n gets the number n at its start, and no other number anywhere inside it.
        appendTransaction(transactions, _old, state) {
          if (!transactions.some((tr) => tr.docChanged || tr.getMeta(referenceNumberingKey))) return null;
          const tokenType = state.schema.nodes.referenceNumberToken;
          if (!tokenType) return null;

          const tr = state.tr;
          const entries = referenceEntries(state.doc);
          // Last entry first, so the positions of earlier entries stay valid while editing.
          for (let index = entries.length - 1; index >= 0; index -= 1) {
            const { pos, node } = entries[index];
            const want = String(index + 1);
            const contentStart = pos + 1;

            // Stray numbers inside the entry (e.g. after two entries were joined) are removed.
            const strays: Array<{ from: number; to: number }> = [];
            node.forEach((child, offset) => {
              if (child.type === tokenType && offset > 0) strays.push({ from: contentStart + offset, to: contentStart + offset + child.nodeSize });
            });
            for (let s = strays.length - 1; s >= 0; s -= 1) tr.delete(strays[s].from, strays[s].to);

            const first = node.firstChild;
            if (!first || first.type !== tokenType) tr.insert(contentStart, tokenType.create({ number: want }));
            else if (first.attrs.number !== want) tr.setNodeMarkup(contentStart, undefined, { number: want });
          }
          return tr.docChanged ? tr : null;
        },

        props: {
          // Hanging indent: a wrapped line of an entry lines up under its text, not under its number.
          decorations(state) {
            const decorations = referenceEntries(state.doc).map(({ pos, node }) =>
              Decoration.node(pos, pos + node.nodeSize, {
                style: `padding-left:${REFERENCE_NUMBER_WIDTH_EM}em;text-indent:-${REFERENCE_NUMBER_WIDTH_EM}em;`,
              }),
            );
            return DecorationSet.create(state.doc, decorations);
          },
          // Pasted entries that already carry their own "[n]" must not end up numbered twice.
          transformPastedText(text) {
            return text
              .split(/\r?\n/)
              .map((line) => line.replace(MANUAL_NUMBER, ""))
              .join("\n");
          },
        },
      }),
    ];
  },
});
