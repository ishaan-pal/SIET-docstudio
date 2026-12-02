"use client";

import { useRef, useState, type CSSProperties } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { ImagePlus } from "lucide-react";
import {
  DEFAULT_IMAGE_WIDTH,
  deleteImageBlock,
  imageHasCaption,
  insertImageFile,
  insertTableWithHeading,
  isInImageCaption,
  isInTableHeading,
  readImageCaptionPreference,
  saveImageCaptionPreference,
  tableHasHeading,
  toggleImageCaption,
  toggleTableHeading,
} from "@/lib/editor-media";

const PICKER_ROWS = 8;
const PICKER_COLUMNS = 6;
const IMAGE_WIDTHS = ["25%", "50%", "75%", "100%"];
const HEADING_PREFERENCE_KEY = "siet-studio:table-heading";

/** A disabled tool must look disabled (the global stylesheet has no :disabled rule for tool buttons). */
const DISABLED_STYLE: CSSProperties = { opacity: 0.4, cursor: "not-allowed" };

function readHeadingPreference(): boolean {
  try {
    return window.localStorage.getItem(HEADING_PREFERENCE_KEY) !== "off";
  } catch {
    return true;
  }
}

function saveHeadingPreference(enabled: boolean) {
  try {
    window.localStorage.setItem(HEADING_PREFERENCE_KEY, enabled ? "on" : "off");
  } catch {
    /* storage unavailable: the choice just lasts for this session */
  }
}

function TableIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 10h18M3 15h18M9 4v16M15 4v16" />
    </svg>
  );
}

function useToolState(editor: Editor | null) {
  return useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      inTable: Boolean(current?.isActive("table")),
      inHeading: Boolean(current && isInTableHeading(current)),
      hasHeading: Boolean(current && tableHasHeading(current)),
      imageSelected: Boolean(current?.isActive("image")),
      imageWidth: (current?.getAttributes("image")?.width as string | undefined) ?? null,
      inImageCaption: Boolean(current && isInImageCaption(current)),
      hasImageCaption: Boolean(current && imageHasCaption(current)),
      canInsert: Boolean(current?.isEditable && (current.isActive("paragraph") || current.isActive("image"))),
    }),
  });
}

export function TableImageButtons({ editor }: { editor: Editor | null }) {
  const state = useToolState(editor);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [imageMenuOpen, setImageMenuOpen] = useState(false);
  const [hover, setHover] = useState({ rows: 0, columns: 0 });
  const [error, setError] = useState("");
  const [withHeading, setWithHeading] = useState(readHeadingPreference);
  const [withImageCaption, setWithImageCaption] = useState(readImageCaptionPreference);

  const changeWithHeading = (enabled: boolean) => {
    setWithHeading(enabled);
    saveHeadingPreference(enabled);
  };

  const changeWithImageCaption = (enabled: boolean) => {
    setWithImageCaption(enabled);
    saveImageCaptionPreference(enabled);
  };

  const insertTable = (rows: number, columns: number) => {
    setPickerOpen(false);
    if (editor) insertTableWithHeading(editor, rows, columns, withHeading);
  };

  const openImageMenu = () => {
    setPickerOpen(false);
    setImageMenuOpen((open) => !open);
  };

  const chooseImage = () => {
    setImageMenuOpen(false);
    fileInput.current?.click();
  };

  const onFileChosen = async (files: FileList | null) => {
    const file = files?.[0];
    if (fileInput.current) fileInput.current.value = "";
    if (!file || !editor) return;
    if (!file.type.startsWith("image/")) { setError("Please choose an image file."); return; }
    try {
      setError("");
      await insertImageFile(editor.view, file, undefined, withImageCaption);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not insert the image.");
    }
  };

  const disabled = !editor || !state?.canInsert;
  // Say why a tool is unavailable instead of leaving a button that silently does nothing.
  const unavailableReason = !editor
    ? "Open a chapter page to insert tables and images"
    : !state?.canInsert
      ? "Place the cursor in a paragraph to insert here"
      : "";
  const tableDisabled = disabled || Boolean(state?.inTable);
  const tableTitle = unavailableReason || (state?.inTable ? "A table cannot be inserted inside a table" : "Insert table");

  return (
    <div className="toolbar-group media-tools">
      <div className="table-picker-anchor">
        <button type="button" className={`tool-button ${pickerOpen ? "active" : ""}`} style={tableDisabled ? DISABLED_STYLE : undefined} title={tableTitle} aria-label="Insert table" disabled={tableDisabled} onClick={() => { setImageMenuOpen(false); setPickerOpen((open) => !open); }}>
          <TableIcon />
        </button>
        {pickerOpen && (
          <>
            <div className="table-picker-backdrop" onClick={() => setPickerOpen(false)} />
            <div className="table-picker" role="dialog" aria-label="Choose table size">
              <div className="table-picker-grid" onMouseLeave={() => setHover({ rows: 0, columns: 0 })}>
                {Array.from({ length: PICKER_ROWS * PICKER_COLUMNS }, (_, index) => {
                  const row = Math.floor(index / PICKER_COLUMNS) + 1;
                  const column = (index % PICKER_COLUMNS) + 1;
                  const active = row <= hover.rows && column <= hover.columns;
                  return (
                    <button
                      key={index}
                      type="button"
                      className={`table-picker-cell ${active ? "active" : ""}`}
                      aria-label={`${row} rows by ${column} columns`}
                      onMouseEnter={() => setHover({ rows: row, columns: column })}
                      onClick={() => insertTable(row, column)}
                    />
                  );
                })}
              </div>
              <div className="table-picker-label">{hover.rows ? `${hover.rows} rows × ${hover.columns} columns` : "Choose table size"}</div>
              <label className="table-picker-option">
                <input type="checkbox" checked={withHeading} onChange={(event) => changeWithHeading(event.target.checked)} />
                <span>Add table heading</span>
              </label>
            </div>
          </>
        )}
      </div>

      <div className="table-picker-anchor">
        <button type="button" className={`tool-button ${imageMenuOpen ? "active" : ""}`} style={disabled ? DISABLED_STYLE : undefined} title={unavailableReason || "Insert image"} aria-label="Insert image" disabled={disabled} onClick={openImageMenu}>
          <ImagePlus size={16} />
        </button>
        {imageMenuOpen && (
          <>
            <div className="table-picker-backdrop" onClick={() => setImageMenuOpen(false)} />
            <div className="table-picker" role="dialog" aria-label="Insert image options">
              <button type="button" className="context-button" onClick={chooseImage}>Choose image…</button>
              <label className="table-picker-option">
                <input type="checkbox" checked={withImageCaption} onChange={(event) => changeWithImageCaption(event.target.checked)} />
                <span>Add figure caption</span>
              </label>
            </div>
          </>
        )}
      </div>
      <input ref={fileInput} type="file" accept="image/*" hidden onChange={(event) => void onFileChosen(event.target.files)} />
      {error && <span className="media-error" role="alert">{error}</span>}
    </div>
  );
}

export function TableImageContextBar({ editor }: { editor: Editor | null }) {
  const state = useToolState(editor);
  if (!editor || !state || (!state.inTable && !state.inHeading && !state.imageSelected && !state.inImageCaption)) return null;

  const run = (command: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => command(editor.chain().focus()).run();

  if (state.imageSelected) {
    return (
      <div className="media-context-bar" role="toolbar" aria-label="Image options">
        <span className="media-context-label">Image width</span>
        {IMAGE_WIDTHS.map((width) => (
          <button key={width} type="button" className={`context-button ${(state.imageWidth ?? DEFAULT_IMAGE_WIDTH) === width ? "active" : ""}`} onClick={() => run((chain) => chain.updateAttributes("image", { width }))}>{width}</button>
        ))}
        <span className="media-context-divider" />
        <button type="button" className="context-button" title="Add or remove the caption below this image" onClick={() => toggleImageCaption(editor)}>
          {state.hasImageCaption ? "− Caption" : "+ Caption"}
        </button>
        <span className="media-context-divider" />
        <button type="button" className="context-button danger" onClick={() => deleteImageBlock(editor)}>Remove image</button>
      </div>
    );
  }

  if (state.inImageCaption) {
    return (
      <div className="media-context-bar" role="toolbar" aria-label="Figure caption options">
        <span className="media-context-label">Figure caption</span>
        <button type="button" className="context-button" onClick={() => toggleImageCaption(editor)}>Remove caption</button>
        <span className="media-context-divider" />
        <button type="button" className="context-button danger" onClick={() => deleteImageBlock(editor)}>Remove image</button>
      </div>
    );
  }

  if (state.inHeading) {
    return (
      <div className="media-context-bar" role="toolbar" aria-label="Table heading options">
        <span className="media-context-label">Table heading</span>
        <button type="button" className="context-button" onClick={() => toggleTableHeading(editor)}>Remove heading</button>
        <span className="media-context-divider" />
        <button type="button" className="context-button danger" onClick={() => run((chain) => chain.deleteTable())}>Delete table</button>
      </div>
    );
  }

  return (
    <div className="media-context-bar" role="toolbar" aria-label="Table options">
      <span className="media-context-label">Table</span>
      <button type="button" className="context-button" onClick={() => run((chain) => chain.addRowAfter())}>+ Row</button>
      <button type="button" className="context-button" onClick={() => run((chain) => chain.addColumnAfter())}>+ Column</button>
      <button type="button" className="context-button" onClick={() => run((chain) => chain.deleteRow())}>− Row</button>
      <button type="button" className="context-button" onClick={() => run((chain) => chain.deleteColumn())}>− Column</button>
      <span className="media-context-divider" />
      <button type="button" className="context-button" onClick={() => run((chain) => chain.toggleHeaderRow())}>Header row</button>
      <button type="button" className="context-button" title="Add or remove the heading above this table" onClick={() => toggleTableHeading(editor)}>
        {state.hasHeading ? "− Heading" : "+ Heading"}
      </button>
      <button type="button" className="context-button" onClick={() => run((chain) => chain.mergeOrSplit())}>Merge / split cells</button>
      <span className="media-context-divider" />
      <button type="button" className="context-button danger" onClick={() => run((chain) => chain.deleteTable())}>Delete table</button>
    </div>
  );
}