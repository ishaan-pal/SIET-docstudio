"use client";
import { generateText } from "@/lib/ai/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Crop, ImagePlus, PenLine, RotateCcw, RotateCw, Sparkles, Trash2 } from "lucide-react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { Node as TiptapNode, mergeAttributes } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { DOMParser as ProseMirrorDOMParser } from "@tiptap/pm/model";
import { convertPastedSections } from "@/lib/paste-sections";
import { insertImageFile, isImageFile, tableImageExtensions } from "@/lib/editor-media";
import { TableImageButtons, TableImageContextBar } from "@/components/TableImageTools";
import { TocPage } from "@/components/TocPage";
import { ListPage } from "@/components/ListPage";
import { CHAPTER_LAYOUT_VERSION, DOCUMENT_CHAPTERS, buildDocumentSections, chapterCoverageText, initialChapterPageCounts, migrateDraftChapters, type DocumentKind, type Group, type SectionDef } from "@/lib/document-structure";
import { ReferenceNumbering } from "@/lib/reference-numbering";
import { McpIntegration } from "@/components/McpIntegration";
import { PracticalComingSoon } from "@/components/PracticalComingSoon";
import { NotesLibrary } from "@/components/NotesLibrary";
import { buildListRows, countListRows, listPageCount, measureCaptionPages, paginateList, type ListKind, type ListRow } from "@/lib/lists";
import { backMatterPages, buildTocRows, chapterStartPages, measureHeadingPages, paginateToc, totalChapterPages, type HeadingPages, type TocPageSources, type TocRow } from "@/lib/toc";
import { downloadDocumentPdf, pdfFileName } from "@/lib/export-pdf";
import { draftStorageKey } from "@/lib/draft-storage";
import { PaginationPlus } from "tiptap-pagination-plus";
import { PaginationSettle } from "@/lib/pagination-settle";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TextAlign from "@tiptap/extension-text-align";
import {
  ArrowDownToLine, ArrowLeft,
  Bold, BookOpen, Check, ChevronRight, CircleHelp, FileText,
  Italic, List, ListOrdered, LockKeyhole, MoreHorizontal, NotebookPen, ScrollText,
  PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Redo2, ShieldCheck, Undo2, X,
} from "lucide-react";

type Section = SectionDef;
type Metadata = { projectTitle: string; documentLabel: string; studentName: string; rollNumber: string; supervisorName: string; department: string; batchYear: string; certification: string; certificatePage: string };

/** Front matter and the References page. Each document type adds its own chapters (see document-structure.ts). */
const baseSections: Section[] = [
  { id: "cover", label: "Cover page", title: "Project Synopsis", group: "Front matter", page: "i" },
  { id: "declaration", label: "Candidate's declaration", title: "Candidate's Declaration", group: "Front matter", page: "ii", guidance: "Filled in automatically from the cover page. To change the title, branch, student or supervisor details, edit them on the cover page." },
  { id: "certificate", label: "Certificate", title: "Certificate", group: "Front matter", page: "iii", guidance: "Optional page. Upload a scan of your internship or training certificate. Landscape images can be rotated and cropped to fit this portrait page. Remove the page if you do not need it and the following page numbers move up." },
  { id: "acknowledgements", label: "Acknowledgements", title: "Acknowledgements", group: "Front matter", page: "iii", guidance: "Maximum one page. Acknowledge people who contributed to completion of the B.Tech. work." },
  { id: "abstract", label: "Abstract", title: "Abstract", group: "Front matter", page: "iv", guidance: "Approximately 100–150 words. Summarise the project, objectives, findings and chapter coverage. Add up to 7 keywords. No figures or tables." },
  { id: "toc", label: "Table of contents", title: "Table of Contents", group: "Front matter", page: "v", guidance: "Generated automatically from the numbered section headings of every chapter. Page numbers follow the chapters' pagination and update as you edit. This page cannot be edited by hand." },
  { id: "figures", label: "List of figures", title: "List of Figures", group: "Front matter", page: "vi", guidance: "Generated automatically from the figure captions in your chapters: each image with a caption is listed with its number, its name and its page. Page numbers update as you edit. This page cannot be edited by hand." },
  { id: "tables", label: "List of tables", title: "List of Tables", group: "Front matter", page: "vii", guidance: "Generated automatically from the table headings in your chapters: each table with a heading is listed with its number, its name and its page. Page numbers update as you edit. This page cannot be edited by hand." },
  { id: "abbreviations", label: "Abbreviations", title: "Abbreviations", group: "Front matter", page: "viii", guidance: "List abbreviations without numbering or bullets, as specified in the SIET reference." },

];

const defaultMetadata: Metadata = {
  projectTitle: "",
  documentLabel: "",
  studentName: "",
  rollNumber: "",
  supervisorName: "",
  department: "",
  batchYear: "",
  certification: "off",
  certificatePage: "on",
};

const starterContent: Record<string, string> = {
  declaration: `<p>I hereby certify that the work which is being presented in the project entitled <strong>[TITLE OF B.TECH. PROJECT]</strong> in partial fulfilment of the requirements for the award of the degree of <strong>BACHELOR OF TECHNOLOGY</strong> and submitted in the Department of <strong>[NAME OF THE DEPARTMENT]</strong>, is an authentic record of my own work under the supervision of <strong>[NAME AND DESIGNATION OF SUPERVISOR]</strong>.</p><p>The matter presented in this project has not been submitted by me/anyone for the award of any other degree of this or any other institute.</p><p><strong>Student signature:</strong> [Student name and university roll number]</p><p><strong>Supervisor signature:</strong> [Supervisor name]</p>`,
  abstract: "<p>Write your abstract here (approximately 100–150 words).</p><p><strong>Keywords:</strong> [Enter up to 7 keywords]</p>",
  abbreviations: "<p>WWW: World Wide Web</p>",
  references: "<p>Add your first reference here.</p><p>Add your second reference here.</p>",
};

const BRANCH_SMALL_WORDS = new Set(["and", "of", "in", "for", "the", "&"]);

function formatBranchName(raw: string): string {
  const cleaned = raw.replace(/[()\[\]{}]/g, "").replace(/^\s+/, "");
  let first = true;
  return cleaned
    .split(/(\s+)/)
    .map((part) => {
      if (!part || /^\s+$/.test(part)) return part;
      const lower = part.toLowerCase();
      const isFirst = first;
      first = false;
      if (!isFirst && BRANCH_SMALL_WORDS.has(lower)) return lower;
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join("");
}

function SynopsisField({
  label,
  value,
  onChange,
  className,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className: string;
  placeholder: string;
}) {
  return (
    <label className={`synopsis-editable ${className}`}>
      <span className="sr-only">{label}</span>
      <input
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function SynopsisTitleField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="synopsis-editable synopsis-project-title">
      <span className="sr-only">Project title</span>
      <textarea
        aria-label="Project title"
        placeholder="Enter project title"
        rows={2}
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function CoverPage({ metadata, setMetadata, documentTitle }: { metadata: Metadata; setMetadata: (value: Metadata) => void; documentTitle: string }) {
  const update = (field: keyof Metadata, value: string) => setMetadata({ ...metadata, [field]: value });

  const [branchWidth, setBranchWidth] = useState(240);
  useEffect(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return;
    const text = metadata.department || "Enter department / branch";
    void document.fonts?.ready.then(() => {
      ctx.font = '700 18.667px "Times New Roman", Times, serif';
      setBranchWidth(Math.min(560, Math.ceil(ctx.measureText(text).width) + 16));
    });
  }, [metadata.department]);

  return (
    <div className="a4-page cover-page synopsis-cover" aria-label={`SIET ${documentTitle} cover page`}>
      <SynopsisTitleField value={metadata.projectTitle} onChange={(value) => update("projectTitle", value)} />

      <div className="synopsis-fixed synopsis-document-label" aria-label="Document type">
        {documentTitle}
      </div>

      <div className="synopsis-fixed synopsis-submission">
        Submitted in partial fulfilment of the<br />
        requirements for the award of the degree
      </div>
      <div className="synopsis-fixed synopsis-of">of</div>
      <div className="synopsis-fixed synopsis-degree">Bachelor of Technology</div>
      <div className="synopsis-department-bracketed">
        <span className="synopsis-branch-bracket" aria-hidden="true">(</span>
        <span className="synopsis-branch-cell" style={{ width: branchWidth }}>
          <SynopsisField
            label="Department / branch"
            placeholder="Enter department / branch"
            className="synopsis-department-degree"
            value={metadata.department}
            onChange={(value) => update("department", formatBranchName(value))}
          />
        </span>
        <span className="synopsis-branch-bracket" aria-hidden="true">)</span>
      </div>
      <div className="synopsis-fixed synopsis-by">By</div>

      <SynopsisField
        label="Student name"
        placeholder="Enter student name"
        className="synopsis-student-name"
        value={metadata.studentName}
        onChange={(value) => update("studentName", value)}
      />
      <SynopsisField
        label="University roll number"
        placeholder="Enter university roll number"
        className="synopsis-roll-number"
        value={metadata.rollNumber}
        onChange={(value) => update("rollNumber", value)}
      />

      <div className="synopsis-fixed synopsis-supervision-label">Under the supervision of</div>
      <SynopsisField
        label="Project supervisor name"
        placeholder="Enter supervisor name"
        className="synopsis-supervisor-name"
        value={metadata.supervisorName}
        onChange={(value) => update("supervisorName", value)}
      />

      <img className="synopsis-college-logo" src="/siet-logo.jpg" alt="State Institute of Engineering and Technology, Nilokheri emblem" />

      <div
        className={`synopsis-fixed synopsis-college-department ${metadata.department.trim() ? "" : "synopsis-placeholder-hint"}`}
      >
        {metadata.department.trim() ? `${metadata.department.trim()} Department` : "Enter department / branch above"}
      </div>
      <div className="synopsis-fixed synopsis-institute-name">State Institute of Engineering and Technology, Nilokheri</div>

      <div className="synopsis-fixed synopsis-university-name">Kurukshetra University Kurukshetra</div>
      <SynopsisField
        label="Academic batch year"
        placeholder="Enter batch year (e.g. 2023–2027)"
        className="synopsis-batch-year"
        value={metadata.batchYear}
        onChange={(value) => update("batchYear", value)}
      />
    </div>
  );
}

function DeclarationPage({ metadata, setMetadata, certificationMode }: { metadata: Metadata; setMetadata: (value: Metadata) => void; certificationMode: "required" | "hidden" | "optional" }) {
  const fill = (value: string, placeholder: string, upper = false) => {
    const v = value.trim();
    return v ? (upper ? v.toUpperCase() : v) : <span className="decl-empty">{placeholder}</span>;
  };
  const titleCase = (value: string) => value.trim().replace(/(^|\s)(\S)/g, (_m, space: string, ch: string) => space + ch.toUpperCase());
  const showCertification = certificationMode === "required" || (certificationMode === "optional" && metadata.certification === "on");
  const setCertification = (value: "on" | "off") => setMetadata({ ...metadata, certification: value });
  return (
    <div className="a4-page decl-page" aria-label="Candidate's declaration page">
      <img className="decl-logo" src="/siet-logo.jpg" alt="State Institute of Engineering and Technology, Nilokheri emblem" />
      <div className="decl-institute">State Institute of Engineering and Technology, Nilokheri<br />(Karnal)</div>
      <div className="decl-title">CANDIDATE’S DECLARATION</div>

      <p className="decl-body">
        I hereby certify that the work which is being presented in the project entitled{" "}
        <strong>{fill(metadata.projectTitle, "[PROJECT TITLE]", true)}</strong>{" "}
        in the partial fulfilment of the requirements for the award of the degree of{" "}
        <strong>BACHELOR OF TECHNOLOGY</strong>{" "}
        and submitted in the{" "}
        <strong>DEPARTMENT OF {fill(metadata.department, "[BRANCH]", true)}</strong>
        {", "}is an authentic record of my own work under the supervision of{" "}
        <strong>{fill(metadata.supervisorName, "[SUPERVISOR NAME]", true)}</strong>
        {". "}The matter presented in this project has not been submitted by me for the award of any other degree of this or any other institute.
      </p>

      <div className="decl-line" style={{ top: 516 }}>Signature of the student with date</div>
      <div className="decl-line" style={{ top: 536 }}>{fill(metadata.studentName, "[Student name]")}</div>
      <div className="decl-line" style={{ top: 556 }}>{fill(metadata.rollNumber, "[Roll number]")}</div>

      {showCertification && (
        <>
          {certificationMode === "optional" && (
            <button type="button" className="decl-toggle" style={{ top: 578 }} onClick={() => setCertification("off")}>− Remove supervisor certification section</button>
          )}

          <div className="decl-rule" aria-hidden="true">{"-".repeat(119)}</div>

          <p className="decl-certify">This is to certify that the above statement made by the candidate is correct to the best of my/our knowledge.</p>

          <div className="decl-line" style={{ top: 727 }}>Signature of the Supervisor</div>
          <div className="decl-line" style={{ top: 749.5 }}>{metadata.supervisorName.trim() ? titleCase(metadata.supervisorName) : <span className="decl-empty">[Supervisor name]</span>}</div>

          <div className="decl-line" style={{ top: 829.5 }}>Signature</div>
          <div className="decl-line" style={{ top: 852 }}>Head of Department</div>
          <div className="decl-line" style={{ top: 874 }}>{metadata.department.trim() ? `${metadata.department.trim()} Department` : <span className="decl-empty">[Branch] Department</span>}</div>
          <div className="decl-line" style={{ top: 901 }}>S.I.E.T Nilokheri</div>
        </>
      )}
      {!showCertification && certificationMode === "optional" && (
        <button type="button" className="decl-toggle" style={{ top: 600 }} onClick={() => setCertification("on")}>+ Add supervisor certification and Head of Department section</button>
      )}

      <div className="decl-pageno">ii</div>
    </div>
  );
}

const CERT_W = 700;
const CERT_H = 860;
const CERT_OUT_W = 1240;
const LEGACY_SYNOPSIS_CERT_IMAGE_KEY = "siet-docstudio-certificate-image";

function certificateStorageKey(kind: DocumentKind): string {
  return kind === "synopsis"
    ? LEGACY_SYNOPSIS_CERT_IMAGE_KEY
    : `siet-docstudio-${kind}-certificate-image-v1`;
}

function toRoman(n: number): string {
  const map: [number, string][] = [[10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let out = "";
  let rest = n;
  for (const [value, symbol] of map) {
    while (rest >= value) { out += symbol; rest -= value; }
  }
  return out;
}

/** Front-matter pages that carry no page number and do not use up a roman numeral (add e.g. "abstract" here if your template leaves it unnumbered). */
const UNNUMBERED_FRONT_MATTER_IDS: readonly string[] = ["toc"];


/**
 * Roman page numbers of the front matter. `pageCounts` gives the number of
 * pages of sections that can run longer than one (the generated lists), so the
 * pages after them are numbered correctly.
 */
function numberSections(list: Section[], certificateOn: boolean, pageCounts: Readonly<Record<string, number>> = {}): Section[] {
  let roman = 0;
  return list.map((s) => {
    if (s.group !== "Front matter") return s;
    if ((s.id === "certificate" && !certificateOn) || UNNUMBERED_FRONT_MATTER_IDS.includes(s.id)) return { ...s, page: "—" };
    const count = Math.max(1, Math.trunc(pageCounts[s.id] ?? 1) || 1);
    const first = roman + 1;
    roman += count;
    return { ...s, page: count > 1 ? `${toRoman(first)}–${toRoman(roman)}` : toRoman(first) };
  });
}

type CropSource = { src: string; width: number; height: number; landscape: boolean };

function drawCertificate(img: HTMLImageElement, rotationDeg: number, scale: number, ox: number, oy: number, frameW: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = CERT_OUT_W;
  canvas.height = Math.round((CERT_OUT_W * CERT_H) / CERT_W);
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const k = canvas.width / frameW;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.translate(canvas.width / 2 + ox * k, canvas.height / 2 + oy * k);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.scale(scale * k, scale * k);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  return canvas.toDataURL("image/jpeg", 0.9);
}

function CertificateCropper({ source, onCancel, onApply }: { source: CropSource; onCancel: () => void; onApply: (dataUrl: string) => void }) {
  const FW = 330;
  const FH = Math.round((FW * CERT_H) / CERT_W);
  const [quarter, setQuarter] = useState(source.landscape ? 1 : 0);
  const [tilt, setTilt] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const theta = quarter * 90 + tilt;
  const rad = (theta * Math.PI) / 180;
  const rw = Math.abs(source.width * Math.cos(rad)) + Math.abs(source.height * Math.sin(rad));
  const rh = Math.abs(source.width * Math.sin(rad)) + Math.abs(source.height * Math.cos(rad));
  const contain = Math.min(FW / rw, FH / rh);
  const cover = Math.max(FW / rw, FH / rh);
  const scale = contain * zoom;
  const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));

  const turn = (step: number) => { setQuarter((q) => q + step); setZoom(1); setOffset({ x: 0, y: 0 }); };
  const reset = () => { setQuarter(source.landscape ? 1 : 0); setTilt(0); setZoom(1); setOffset({ x: 0, y: 0 }); };
  const apply = () => {
    const img = new Image();
    img.onload = () => {
      const url = drawCertificate(img, theta, scale, offset.x, offset.y, FW);
      if (url) onApply(url);
    };
    img.src = source.src;
  };

  return (
    <div className="crop-overlay" role="dialog" aria-modal="true" aria-label="Crop and rotate certificate">
      <div className="crop-dialog">
        <div className="crop-heading">Crop and rotate certificate</div>
        <p className="crop-hint">
          {source.landscape ? "This image is landscape, but the certificate page is portrait. " : ""}
          Rotate, drag and zoom until the certificate fills the frame.
        </p>
        <div
          className="crop-frame"
          style={{ width: FW, height: FH }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            setOffset({ x: clamp(d.ox + e.clientX - d.x, FW), y: clamp(d.oy + e.clientY - d.y, FH) });
          }}
          onPointerUp={() => { drag.current = null; }}
          onPointerCancel={() => { drag.current = null; }}
        >
          <img
            className="crop-image"
            src={source.src}
            alt="Certificate preview"
            draggable={false}
            style={{
              width: source.width,
              height: source.height,
              transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) rotate(${theta}deg) scale(${scale})`,
            }}
          />
        </div>
        <div className="crop-row">
          <button type="button" className="cert-btn" onClick={() => turn(-1)}><RotateCcw size={13} /> Rotate left</button>
          <button type="button" className="cert-btn" onClick={() => turn(1)}><RotateCw size={13} /> Rotate right</button>
        </div>
        <label className="crop-slider">
          <span>Straighten</span>
          <input type="range" min={-10} max={10} step={0.1} value={tilt} onChange={(e) => setTilt(Number(e.target.value))} />
          <b>{tilt.toFixed(1)}°</b>
        </label>
        <label className="crop-slider">
          <span>Zoom</span>
          <input type="range" min={0.5} max={4} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
          <b>{Math.round(zoom * 100)}%</b>
        </label>
        <div className="crop-row">
          <button type="button" className="cert-btn" onClick={() => { setZoom(cover / contain); setOffset({ x: 0, y: 0 }); }}>Fill frame</button>
          <button type="button" className="cert-btn" onClick={() => { setZoom(1); setOffset({ x: 0, y: 0 }); }}>Show whole image</button>
          <button type="button" className="cert-btn" onClick={reset}>Reset</button>
        </div>
        <div className="crop-actions">
          <button type="button" className="crop-cancel" onClick={onCancel}>Cancel</button>
          <button type="button" className="crop-apply" onClick={apply}>Apply</button>
        </div>
      </div>
    </div>
  );
}

function CertificatePage({ enabled, setEnabled, image, setImage, pageLabel, locked = false }: { enabled: boolean; setEnabled: (on: boolean) => void; image: string; setImage: (value: string) => void; pageLabel: string; locked?: boolean }) {
  const [crop, setCrop] = useState<CropSource | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const openImage = (src: string, autoFit: boolean) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!autoFit || w > h) {
        setCrop({ src, width: w, height: h, landscape: w > h });
      } else {
        const url = drawCertificate(img, 0, Math.min(CERT_W / w, CERT_H / h), 0, 0, CERT_W);
        if (url) setImage(url);
      }
    };
    img.src = src;
  };
  const onFile = (file?: File) => {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => openImage(String(reader.result), true);
    reader.readAsDataURL(file);
  };

  if (!enabled) {
    return (
      <div className="a4-page decl-page cert-page-off" aria-label="Certificate page (not included)">
        <div className="cert-off-note">
          <strong>Certificate page is not included</strong>
          <span>It will not appear in the document, and the pages after it move up one number.</span>
          <button type="button" className="cert-btn" onClick={() => setEnabled(true)}>+ Include certificate page</button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="cert-wrap">
        <div className="cert-toolbar" role="toolbar" aria-label="Certificate image options">
          <span className="cert-toolbar-label">Certificate image</span>
          <button type="button" className="cert-btn" onClick={() => fileRef.current?.click()}><ImagePlus size={13} /> {image ? "Replace image" : "Upload image"}</button>
          {image && <button type="button" className="cert-btn" onClick={() => openImage(image, false)}><Crop size={13} /> Crop / rotate</button>}
          {image && <button type="button" className="cert-btn cert-btn-danger" onClick={() => setImage("")}><Trash2 size={13} /> Remove image</button>}
          <span className="cert-toolbar-spacer" />
          {!locked && <button type="button" className="cert-btn" onClick={() => setEnabled(false)}>− Remove this page</button>}
        </div>
        <div className="a4-page cert-page" aria-label="Certificate page" style={{ position: "relative", width: 816, minWidth: 816, height: 1056, minHeight: 1056, flex: "0 0 816px", background: "#fff", overflow: "hidden" }}>
          <div className="cert-title" style={{ position: "absolute", left: 0, right: 0, top: 68, textAlign: "center", fontSize: "21.333px", fontWeight: 700, lineHeight: "24px" }}>CERTIFICATE</div>
          <div className="cert-frame" style={{ position: "absolute", left: 58, top: 140, width: 700, height: 860 }}>
            {image ? (
              <img className="cert-image" src={image} alt="Uploaded certificate" style={{ display: "block", width: "100%", height: "100%", objectFit: "fill" }} />
            ) : (
              <button type="button" className="cert-drop" onClick={() => fileRef.current?.click()} style={{ width: "100%", height: "100%" }}>
                Upload certificate image
                <small>Portrait works best. Landscape images can be rotated and cropped.</small>
              </button>
            )}
          </div>
          <div className="decl-pageno" style={{ position: "absolute", left: 0, right: 0, top: 1013, textAlign: "center", fontSize: 16, lineHeight: "16px" }}>{pageLabel}</div>
        </div>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {crop && <CertificateCropper source={crop} onCancel={() => setCrop(null)} onApply={(url) => { setImage(url); setCrop(null); }} />}
    </>
  );
}

function toPlainText(value: string): string {
  if (!value.includes("<")) return value;
  return value.replace(/<\/p>\s*/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
}

function AcknowledgementsPage({ metadata, value, onChange }: { metadata: Metadata; value: string; onChange: (v: string) => void }) {
  const text = toPlainText(value);
  const [aiOpen, setAiOpen] = useState(false);
  const [brief, setBrief] = useState("");
  const [hod, setHod] = useState("");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [overflow, setOverflow] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = areaRef.current;
    if (el) setOverflow(el.scrollHeight > el.clientHeight + 1);
  }, [text]);

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const fill = (v: string, placeholder: string) => (v.trim() ? v.trim() : <span className="decl-empty">{placeholder}</span>);

  const generate = async () => {
    setBusy(true);
    setError("");
    try {
      const text = await generateText("acknowledgement", {
        brief,
        extra,
        hodName: hod,
        projectTitle: metadata.projectTitle,
        department: metadata.department,
        supervisorName: metadata.supervisorName,
      });
      setDraft(text);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not generate text. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cert-wrap">
      <div className="cert-toolbar" role="toolbar" aria-label="Acknowledgement options">
        <span className="cert-toolbar-label">Acknowledgement text</span>
        <button type="button" className="cert-btn" onClick={() => areaRef.current?.focus()}><PenLine size={13} /> Write my own</button>
        <button type="button" className={`cert-btn ${aiOpen ? "cert-btn-on" : ""}`} onClick={() => setAiOpen((v) => !v)}><Sparkles size={13} /> AI assist</button>
        <span className="cert-toolbar-spacer" />
        <span className={`ack-count ${overflow ? "ack-count-warn" : ""}`}>{overflow ? "Too long for one page" : `${words} words`}</span>
        {text && <button type="button" className="cert-btn cert-btn-danger" onClick={() => onChange("")}><Trash2 size={13} /> Clear</button>}
      </div>

      {aiOpen && (
        <div className="ack-ai">
          <label className="ack-ai-field">
            <span>Brief about your project <em>(required)</em></span>
            <textarea rows={4} maxLength={1500} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="e.g. A subdomain enumeration tool that combines passive sources and DNS brute-forcing to map a target's attack surface. Built in Python over two semesters; the main challenge was reducing false positives." />
          </label>
          <div className="ack-ai-row">
            <label className="ack-ai-field">
              <span>Head of Department <em>(optional)</em></span>
              <input value={hod} maxLength={120} onChange={(e) => setHod(e.target.value)} placeholder="e.g. Sh. Ved Prakash" />
            </label>
            <label className="ack-ai-field">
              <span>Anyone else to thank <em>(optional)</em></span>
              <input value={extra} maxLength={400} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. my parents, industry mentor" />
            </label>
          </div>
          <p className="ack-ai-note">Your supervisor, department and project title are taken from the cover page. Check names and facts before using the text.</p>
          {error && <div className="ack-ai-error" role="alert">{error}</div>}
          <div className="ack-ai-actions">
            <button type="button" className="crop-apply" disabled={busy || brief.trim().length < 15} onClick={generate}>{busy ? "Writing…" : draft ? "Regenerate" : "Generate acknowledgement"}</button>
          </div>
          {draft && (
            <div className="ack-ai-draft">
              <div className="ack-ai-draft-title">Suggested text</div>
              <div className="ack-ai-draft-body">{draft}</div>
              <div className="ack-ai-actions">
                <button type="button" className="crop-cancel" onClick={() => setDraft("")}>Discard</button>
                <button type="button" className="crop-apply" onClick={() => { onChange(draft); setDraft(""); setAiOpen(false); }}>{text.trim() ? "Replace my text" : "Use this text"}</button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="a4-page ack-page" aria-label="Acknowledgement page" style={{ position: "relative", width: 816, minWidth: 816, height: 1056, minHeight: 1056, flex: "0 0 816px", background: "#fff", overflow: "hidden" }}>
        <div className="ack-title" style={{ position: "absolute", left: 105, width: 666, top: 66.5, textAlign: "center", fontSize: "21.333px", fontWeight: 700, lineHeight: "24px", whiteSpace: "nowrap" }}>ACKNOWLEDGEMENT</div>
        <textarea
          ref={areaRef}
          className="ack-body"
          aria-label="Acknowledgement text"
          spellCheck
          value={text}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Write your acknowledgement here, or use AI assist to draft it from a short project brief."
          style={{ position: "absolute", left: 105, top: 114.6, width: 641, height: 578 }}
        />
        <div className="ack-sign" style={{ position: "absolute", right: 65, top: 710.2 }}>Signature of the student with date</div>
        <div className="ack-sign" style={{ position: "absolute", right: 65, top: 730 }}>{fill(metadata.studentName, "[Student name]")}</div>
        <div className="ack-sign" style={{ position: "absolute", right: 65, top: 749.9 }}>{fill(metadata.rollNumber, "[Roll number]")}</div>
      </div>
    </div>
  );
}

type AbstractBrief = {
  problem: string;
  approach: string;
  tools: string;
  results: string;
  chapters: string;
};

type AbstractContent = {
  body: string;
  keywords: string;
};

const EMPTY_ABSTRACT_BRIEF: AbstractBrief = {
  problem: "",
  approach: "",
  tools: "",
  results: "",
  chapters: "",
};

function parseAbstractBrief(value: string): AbstractBrief {
  try {
    const parsed = JSON.parse(value) as Partial<AbstractBrief>;
    return {
      problem: typeof parsed.problem === "string" ? parsed.problem : "",
      approach: typeof parsed.approach === "string" ? parsed.approach : "",
      tools: typeof parsed.tools === "string" ? parsed.tools : "",
      results: typeof parsed.results === "string" ? parsed.results : "",
      chapters: typeof parsed.chapters === "string" ? parsed.chapters : "",
    };
  } catch {
    return { ...EMPTY_ABSTRACT_BRIEF };
  }
}

function parseAbstractContent(value: string): AbstractContent {
  if (!value.trim()) return { body: "", keywords: "" };

  try {
    const parsed = JSON.parse(value) as Partial<AbstractContent>;
    if (typeof parsed.body === "string" || typeof parsed.keywords === "string") {
      return {
        body: typeof parsed.body === "string" ? parsed.body : "",
        keywords: typeof parsed.keywords === "string" ? parsed.keywords : "",
      };
    }
  } catch {
    // Older drafts may contain HTML/plain text rather than the current JSON format.
  }

  const plain = toPlainText(value);
  const keywordMatch = plain.match(/(?:^|\n)Keywords:\s*([\s\S]*)$/i);
  return {
    body: keywordMatch ? plain.slice(0, keywordMatch.index).trim() : plain.trim(),
    keywords: keywordMatch?.[1]?.trim() ?? "",
  };
}

function hasAbstractContent(value: string): boolean {
  const content = parseAbstractContent(value);
  return Boolean(content.body.trim() || content.keywords.trim());
}

function parseGeneratedAbstract(raw: string): AbstractContent {
  const cleaned = raw.replace(/```[a-z]*\n?/gi, "").replace(/```/g, "").trim();
  const lines = cleaned.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const keywordIndex = lines.findIndex((line) => /^keywords\s*:/i.test(line));
  const body = (keywordIndex >= 0 ? lines.slice(0, keywordIndex) : lines).join(" ").trim();
  const keywords = keywordIndex >= 0
    ? lines.slice(keywordIndex).join(" ").replace(/^keywords\s*:/i, "").trim()
    : "";
  return { body, keywords };
}


function AbstractPage({
  metadata,
  value,
  onChange,
  briefValue,
  onBriefChange,
  defaultChapterCoverage,
}: {
  metadata: Metadata;
  value: string;
  onChange: (v: string) => void;
  briefValue: string;
  onBriefChange: (v: string) => void;
  /** Used when the "Chapter coverage" box is left blank: describes this document's own chapters. */
  defaultChapterCoverage: string;
}) {
  const content = parseAbstractContent(value);
  const brief = parseAbstractBrief(briefValue);
  const [aiOpen, setAiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<AbstractContent | null>(null);

  const words = content.body.trim() ? content.body.trim().split(/\s+/).length : 0;
  const saveContent = (next: AbstractContent) => onChange(JSON.stringify(next));
  const updateBrief = (field: keyof AbstractBrief, nextValue: string) => {
    onBriefChange(JSON.stringify({ ...brief, [field]: nextValue }));
  };

  const generate = async () => {
    setBusy(true);
    setError("");
    setDraft(null);
    try {
      const raw = await generateText("abstract", {
        projectTitle: metadata.projectTitle,
        problem: brief.problem,
        approach: brief.approach,
        tools: brief.tools,
        results: brief.results,
        chapters: brief.chapters.trim() || defaultChapterCoverage,
      });
      const generated = parseGeneratedAbstract(raw);
      if (!generated.body || !generated.keywords) {
        throw new Error("The AI response did not include both the abstract and keywords. Please try again.");
      }
      setDraft(generated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not generate the abstract. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="abstract-wrap">
      <div className="cert-toolbar" role="toolbar" aria-label="Abstract options">
        <span className="cert-toolbar-label">Abstract text</span>
        <button type="button" className={`cert-btn ${aiOpen ? "cert-btn-on" : ""}`} onClick={() => setAiOpen((v) => !v)}>
          <Sparkles size={13} /> AI assist
        </button>
        <span className="cert-toolbar-spacer" />
        <span className="ack-count">{words} words</span>
      </div>

      {aiOpen && (
        <div className="ack-ai abstract-ai">
          <div className="abstract-ai-project">
            <span>Project title from Cover Page</span>
            <strong>{metadata.projectTitle.trim() || "Not entered yet — add it on the Cover Page."}</strong>
          </div>
          <div className="abstract-ai-grid">
            <label className="ack-ai-field">
              <span>Problem / motivation <em>(required, at least 20 characters)</em></span>
              <textarea rows={3} maxLength={800} value={brief.problem} onChange={(e) => updateBrief("problem", e.target.value)} placeholder="What problem does the project address, and why is it important?" />
            </label>
            <label className="ack-ai-field">
              <span>Objectives and approach <em>(required, at least 20 characters)</em></span>
              <textarea rows={3} maxLength={800} value={brief.approach} onChange={(e) => updateBrief("approach", e.target.value)} placeholder="What did you aim to achieve, and how did you approach it?" />
            </label>
            <label className="ack-ai-field">
              <span>Technologies used <em>(optional)</em></span>
              <textarea rows={2} maxLength={300} value={brief.tools} onChange={(e) => updateBrief("tools", e.target.value)} placeholder="Languages, frameworks, tools or methods actually used" />
            </label>
            <label className="ack-ai-field">
              <span>Findings / outcome <em>(optional)</em></span>
              <textarea rows={2} maxLength={800} value={brief.results} onChange={(e) => updateBrief("results", e.target.value)} placeholder="What was completed or observed? Avoid unsupported numbers." />
            </label>
            <label className="ack-ai-field abstract-ai-full">
              <span>Chapter coverage <em>(optional; defaults to the chapters of this document)</em></span>
              <textarea rows={2} maxLength={600} value={brief.chapters} onChange={(e) => updateBrief("chapters", e.target.value)} placeholder="Leave blank to use this document's chapter structure." />
            </label>
          </div>
          <p className="ack-ai-note">
            The project title is reused from the Cover Page. Your brief is saved with this document, so you will not need to enter it again when returning to the Abstract.
          </p>
          {error && <div className="ack-ai-error" role="alert">{error}</div>}
          <div className="ack-ai-actions">
            <button type="button" className="crop-apply" disabled={busy || brief.problem.trim().length < 20 || brief.approach.trim().length < 20} onClick={generate}>
              {busy ? "Writing…" : draft ? "Regenerate abstract" : "Generate abstract"}
            </button>
          </div>
          {draft && (
            <div className="ack-ai-draft">
              <div className="ack-ai-draft-title">Suggested abstract</div>
              <div className="ack-ai-draft-body">{draft.body}</div>
              <div className="ack-ai-draft-body"><strong>Keywords:</strong> {draft.keywords}</div>
              <div className="ack-ai-actions">
                <button type="button" className="crop-cancel" onClick={() => setDraft(null)}>Discard</button>
                <button type="button" className="crop-apply" onClick={() => { saveContent(draft); setDraft(null); setAiOpen(false); }}>
                  {content.body.trim() || content.keywords.trim() ? "Replace current abstract" : "Use this abstract"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="a4-page abstract-page" aria-label="Abstract page" style={{ position: "relative", width: 816, minWidth: 816, height: 1056, minHeight: 1056, flex: "0 0 816px", background: "#fff", overflow: "hidden" }}>
        <div className="abstract-title">ABSTRACT</div>
        <textarea
          className="abstract-body"
          aria-label="Abstract paragraph"
          spellCheck
          value={content.body}
          onChange={(e) => saveContent({ ...content, body: e.target.value })}
          placeholder="Write a concise 100–150 word summary of the problem, objectives, approach and outcome."
          style={{ left: 105, top: 140, width: 641, height: 520 }}
        />
        <strong className="abstract-keywords-label">Keywords:</strong>
        <textarea
          className="abstract-keywords"
          aria-label="Abstract keywords"
          spellCheck
          value={content.keywords}
          onChange={(e) => saveContent({ ...content, keywords: e.target.value })}
          placeholder="Enter 5–7 comma-separated keywords"
          style={{ left: 105, top: 680, width: 641, height: 82 }}
        />
      </div>
    </div>
  );
}



// SIET_CONTINUOUS_PAGINATION_V1
const SIET_PAGE = {
  width: 816,
  height: 1154,
  gap: 28,
  top: 66.5,
  right: 70,
  bottom: 96,
  left: 105,
};

/**
 * A table (or image) taller than one page can never fit between two page breaks: the browser keeps
 * pushing it below each new break, PaginationPlus keeps adding pages for it, and the page count never
 * settles (holding Enter in a table cell ran it to hundreds of pages). So a table's body is capped to what
 * fits on one page, with room for its heading, and scrolls inside when it is longer; images are capped the same way.
 */
const SIET_PAGE_CONTENT_HEIGHT = SIET_PAGE.height - SIET_PAGE.top - SIET_PAGE.bottom;
const SIET_TABLE_FIGURE_RESERVE = 80; // only for tables with merged rows, which keep the one-page cap
const SIET_TABLE_ROW_RESERVE = 48; // a row's borders/margins + rounding: a row must always fit between two page breaks
const SIET_IMAGE_FIGURE_RESERVE = 100;
const SIET_PAGE_FIT_CSS = [
  // Tables are split row by row (see globals.css); a single row is capped to less than one page.
  `.siet-paginated-shell{--siet-table-row-cap:${Math.floor(SIET_PAGE_CONTENT_HEIGHT - SIET_TABLE_ROW_RESERVE)}px}`,
  // Tables with vertically merged cells (rowspan) cannot be split by row: they keep the old cap and scroll.
  `.siet-paginated-shell .document-prose .tableWrapper:has([rowspan]:not([rowspan="1"])){max-height:${Math.floor(SIET_PAGE_CONTENT_HEIGHT - SIET_TABLE_FIGURE_RESERVE)}px;overflow-y:auto;overscroll-behavior:contain}`,
  `.siet-paginated-shell .document-prose img{max-height:${Math.floor(SIET_PAGE_CONTENT_HEIGHT - SIET_IMAGE_FIGURE_RESERVE)}px}`,
].join("\n");

const SietChapterDocumentHeader = TiptapNode.create({
  name: "sietChapterDocumentHeader",
  group: "block",
  atom: true,
  selectable: false,
  draggable: false,
  defining: true,
  addAttributes() {
    return {
      chapter: {
        default: "",
        parseHTML: (element: HTMLElement) => element.getAttribute("data-chapter") ?? "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-chapter": String(attributes.chapter ?? "") }),
      },
      title: {
        default: "",
        parseHTML: (element: HTMLElement) => element.getAttribute("data-title") ?? "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-title": String(attributes.title ?? "") }),
      },
    };
  },
  parseHTML() { return [{ tag: "div[data-siet-chapter-document-header]" }]; },
  renderHTML({ node, HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, {
      "data-siet-chapter-document-header": "true",
      class: "siet-chapter-document-header",
      contenteditable: "false",
    }),
      ["div", { class: "siet-chapter-page-label" }, String(node.attrs.chapter ?? "")],
      ["div", { class: "siet-chapter-page-title" }, String(node.attrs.title ?? "")],
    ];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("div");
      dom.className = "siet-chapter-document-header";
      dom.setAttribute("data-siet-chapter-document-header", "true");
      dom.setAttribute("data-chapter", String(node.attrs.chapter ?? ""));
      dom.setAttribute("data-title", String(node.attrs.title ?? ""));
      dom.contentEditable = "false";
      dom.setAttribute("aria-label", `${node.attrs.chapter}: ${node.attrs.title}`);
      const label = document.createElement("div");
      label.className = "siet-chapter-page-label";
      label.textContent = String(node.attrs.chapter ?? "");
      const title = document.createElement("div");
      title.className = "siet-chapter-page-title";
      title.textContent = String(node.attrs.title ?? "");
      dom.append(label, title);
      return { dom };
    };
  },
  // The chapter number/title block is template-controlled: nothing may be typed
  // above it, it cannot be edited, and it always stays the first block.
  addProseMirrorPlugins() {
    const typeName = this.name;
    return [
      new Plugin({
        key: new PluginKey("sietChapterHeaderGuard"),
        // Reject any change that lands strictly before the end of the header
        // (e.g. typing or pasting at the very start of the document).
        filterTransaction(tr, state) {
          if (!tr.docChanged) return true;
          const first = state.doc.firstChild;
          if (first?.type.name !== typeName) return true;
          const headerEnd = first.nodeSize;
          for (const step of tr.steps) {
            let blocked = false as boolean;
            let coversHeader = false as boolean;
            step.getMap().forEach((oldStart: number, oldEnd: number) => {
              if (oldStart < headerEnd && oldEnd >= headerEnd) coversHeader = true;
              else if (oldStart < headerEnd) blocked = true;
            });
            if (blocked) return false;
            // Whole-document replacements (select all + delete/paste) are allowed;
            // the header is put back by appendTransaction below.
            if (coversHeader) break;
          }
          return true;
        },
        // Guarantee exactly one, unmodified header as the first block.
        appendTransaction(transactions, oldState, newState) {
          if (!transactions.some((t) => t.docChanged)) return null;
          const original = oldState.doc.firstChild;
          if (original?.type.name !== typeName) return null;
          const doc = newState.doc;
          const headers: Array<[number, number]> = [];
          doc.forEach((node, offset) => {
            if (node.type.name === typeName) headers.push([offset, offset + node.nodeSize]);
          });
          const first = doc.firstChild;
          const intact =
            headers.length === 1 &&
            first?.type.name === typeName &&
            first.attrs.chapter === original.attrs.chapter &&
            first.attrs.title === original.attrs.title;
          if (intact) return null;
          const tr = newState.tr;
          for (const [from, to] of headers.reverse()) tr.delete(from, to);
          tr.insert(0, original.type.create(original.attrs));
          if (tr.doc.childCount === 1) tr.insert(tr.doc.content.size, newState.schema.nodes.paragraph.create());
          return tr;
        },
      }),
    ];
  },
});

const CHAPTER_HEADER_HTML_PATTERN = /<div\b[^>]*data-siet-chapter-document-header[^>]*>(?:\s*<div\b[^>]*>[^<]*<\/div>){0,2}\s*<\/div>/gi;

function removeLegacyManualPageBreaks(html: string): string {
  let cleaned = html.replace(
    /<div\b(?=[^>]*(?:data-siet-manual-page-break|siet-manual-page-break))[^>]*>\s*<\/div>\s*<p(?:\s[^>]*)?>\s*(?:<br\s*\/?>|&nbsp;|&#160;|\u00a0|\s)*<\/p>/gi,
    "",
  );
  cleaned = cleaned.replace(
    /<div\b(?=[^>]*(?:data-siet-manual-page-break|siet-manual-page-break))[^>]*>[\s\S]*?<\/div>/gi,
    "",
  );
  return cleaned.trim() || "<p></p>";
}

function ensureChapterDocumentHeader(section: Section, html: string): string {
  if (!section.chapter) return html;
  const chapter = escapeSectionTitleHtml(section.chapter);
  const title = escapeSectionTitleHtml(section.title);
  // Drop any stored header (older drafts could have text typed above it) and
  // always put a fresh one first, so the header is the first block.
  const body = html.replace(CHAPTER_HEADER_HTML_PATTERN, "").trim();
  return `<div data-siet-chapter-document-header="true" data-chapter="${chapter}" data-title="${title}"></div>${body || "<p></p>"}`;
}

const SectionNumberToken = TiptapNode.create({
  name: "sectionNumberToken",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  draggable: false,
  addAttributes() {
    return {
      number: {
        default: "",
        parseHTML: (element: HTMLElement) => element.getAttribute("data-section-number") || "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-section-number": String(attributes.number || "") }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-section-number]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const number = String(node.attrs.number || "");
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "siet-section-number-token",
        "data-section-number": number,
        contenteditable: "false",
        "aria-hidden": "true",
      }),
      `${number} `,
    ];
  },
  renderText({ node }) {
    return `${String(node.attrs.number || "")} `;
  },
});

function nextChapterSectionNumber(html: string, chapterNumber: number): number {
  const headings = Array.from(html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi));
  let highest = 0;
  const pattern = new RegExp(`^\\s*${chapterNumber}\\.(\\d+)(?:\\s|$)`);
  for (const heading of headings) {
    const plainText = heading[1]
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">");
    const match = pattern.exec(plainText);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest + 1;
}

function getProtectedSectionNumber(node: any, chapterNumber: number): string | null {
  if (node?.type?.name !== "heading" || node?.attrs?.level !== 2) return null;

  const token = node.firstChild;
  if (token?.type?.name === "sectionNumberToken") {
    const number = String(token.attrs?.number ?? "").trim();
    return new RegExp(`^${chapterNumber}\\.\\d+$`).test(number) ? number : null;
  }

  // Backward compatibility for headings saved before the locked-number token.
  const match = new RegExp(`^${chapterNumber}\\.\\d+\\s+`).exec(node.textContent || "");
  return match ? match[0].trim() : null;
}

function escapeSectionTitleHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeChapterHeadings(sectionId: string, html: string): string {
  let normalized = html;
  if (sectionId === "chapter2") {
    normalized = normalized
      .replace(/<h2(\s[^>]*)?>\s*Introduction to the Literature Review\s*<\/h2>/i, "<h2>2.1 Introduction to the Literature Review</h2>")
      .replace(/<h2(\s[^>]*)?>\s*Summary of Research Gaps\s*<\/h2>/i, "<h2>2.2 Summary of Research Gaps</h2>");
  }

  const chapterMatch = /^chapter(\d+)$/.exec(sectionId);
  if (!chapterMatch) return normalized;
  const chapterNumber = chapterMatch[1];
  const prefixPattern = new RegExp(`^\\s*(${chapterNumber}\\.\\d+)\\s+`);

  return normalized.replace(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi, (whole, attributes: string, inner: string) => {
    if (/data-section-number\s*=/.test(inner)) return whole;

    const plainText = inner
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .trim();
    const match = prefixPattern.exec(plainText);
    if (!match) return whole;

    let titleHtml = inner.replace(/^\s*\d+\.\d+\s*/, "");
    if (titleHtml === inner) {
      // Existing heading markup wrapped the number itself. The title is kept as
      // plain heading text rather than accidentally making the number editable.
      titleHtml = escapeSectionTitleHtml(plainText.slice(match[0].length).trim());
    }

    const number = match[1];
    return `<h2${attributes || ""}><span data-section-number="${number}">${number} </span>${titleHtml}</h2>`;
  });
}

function legacyGuidanceForChapter(sectionId: string): string[] {
  const guidance: Record<string, string[]> = {
    chapter1: [
      "Explain the broad context of the project, including the relevant field of study, important historical or theoretical background, current trends, and the problem or gap that motivates the work.",
      "What is the field of study?",
      "Which key concepts or theories are related to the project?",
      "Describe the primary goals of the project. Make the objectives clear and specific, and connect them to the problem described in the background.",
    ],
    chapter2: [
      "Discuss relevant existing studies, their approaches, strengths, limitations and findings.",
      "Summarise the gaps that motivate your project.",
    ],
    chapter3: [
      "Provide an overview of your proposed methodology.",
      "Describe the design and approach.",
      "Explain the methods, techniques and tools used.",
    ],
    chapter4: [
      "Present and interpret your results.",
      "Compare findings with the project objectives and relevant prior work.",
    ],
    chapter5: [
      "Summarise the key contributions of your project.",
      "Describe possible extensions and improvements.",
    ],
  };
  return guidance[sectionId] || [];
}

function removeLegacyGuidance(sectionId: string, html: string): string {
  const oldGuidance = new Set(legacyGuidanceForChapter(sectionId));
  if (!oldGuidance.size) return html;

  let cleaned = html;

  // Remove only the original SIET sample-question list before paragraph cleanup.
  // This order avoids leaving empty <li> elements after the old sample paragraphs are removed.
  if (sectionId === "chapter1") {
    cleaned = cleaned.replace(/<ul\b[^>]*>[\s\S]*?<\/ul>/gi, (whole) => {
      const list = whole.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      const isOldSample = list === "What is the field of study? Which key concepts or theories are related to the project?";
      return isOldSample ? "" : whole;
    });
  }

  cleaned = cleaned.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (whole, inner: string) => {
    const text = inner
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .trim();
    return oldGuidance.has(text) ? "" : whole;
  });

  // If removing old sample copy leaves a heading with no body block, create an empty paragraph
  // so the Placeholder hint appears immediately after that heading.
  cleaned = cleaned.replace(/(<h2\b[^>]*>[\s\S]*?<\/h2>)(?!\s*<(?:p|ul|ol|table|figure|img)\b)/gi, "$1<p></p>");
  return cleaned;
}

function applyChapterRenumbering(tr: Transaction, chapterNumber: number): Transaction {
  const items: Array<{ pos: number; node: any; number: string }> = [];
  tr.doc.descendants((node, pos) => {
    const number = getProtectedSectionNumber(node, chapterNumber);
    if (number) items.push({ pos, node, number });
  });

  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    const expectedNumber = `${chapterNumber}.${index + 1}`;
    const numberNode = item.node.firstChild;

    // All headings created by the section builder use the atomic number token.
    // If an older heading is encountered, load-time normalisation handles it;
    // do not flatten its formatting here.
    if (numberNode?.type?.name !== "sectionNumberToken") continue;
    if (String(numberNode.attrs.number) !== expectedNumber) {
      tr.setNodeMarkup(item.pos + 1, undefined, { ...numberNode.attrs, number: expectedNumber });
    }
  }
  return tr;
}

function renumberChapterSectionHeadings(editor: Editor, chapterNumber: number): void {
  const tr = applyChapterRenumbering(editor.state.tr, chapterNumber);
  if (tr.docChanged) editor.view.dispatch(tr);
}

function removeEmptyDefaultChapterSections(sectionId: string, html: string): string {
  const defaults: Record<string, string[]> = {
    chapter1: ["1.1 Background Information", "1.2 Project Objectives"],
    chapter2: ["2.1 Introduction to the Literature Review", "2.2 Summary of Research Gaps"],
    chapter3: ["3.1 Introduction", "3.2 Project Design", "3.3 Data Collection and Analysis"],
    chapter4: ["4.1 Interpretation of Results", "4.2 Discussion"],
    chapter5: ["5.1 Conclusion", "5.2 Scope for Future Work"],
  };
  const titles = new Set(defaults[sectionId] || []);
  if (!titles.size) return html;

  const headings = Array.from(html.matchAll(/<h2\b[^>]*>[\s\S]*?<\/h2>/gi));
  const ranges: Array<{ from: number; to: number }> = [];
  headings.forEach((match, index) => {
    const headingHtml = match[0];
    const plain = headingHtml
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/\s+/g, " ")
      .trim();
    if (!titles.has(plain)) return;

    const from = match.index ?? 0;
    const to = index + 1 < headings.length ? (headings[index + 1].index ?? html.length) : html.length;
    const body = html.slice(from + headingHtml.length, to);
    const bodyText = body
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&#8203;|\u200b/g, "")
      .trim();
    const containsNonTextContent = /<(?:img|table|pre|hr|video|iframe|svg)\b/i.test(body);
    if (!bodyText && !containsNonTextContent) ranges.push({ from, to });
  });

  let result = html;
  for (const range of ranges.sort((a, b) => b.from - a.from)) {
    result = result.slice(0, range.from) + result.slice(range.to);
  }
  return /<(?:p|h2|ul|ol)\b/i.test(result) ? result : `${result}<p></p>`;
}

function TextPage({ section, content, onChange, onEditor, enableSectionBuilder, onPageCount, onHeadingPages, pageStart = 1, readOnly = false, pageLabel }: { section: Section; content: string; onChange: (v: string) => void; onEditor: React.Dispatch<React.SetStateAction<Editor | null>>; enableSectionBuilder: boolean; onPageCount: (sectionId: string, count: number) => void; onHeadingPages: (sectionId: string, pages: Record<string, number>) => void; pageStart?: number; readOnly?: boolean; pageLabel?: string }) {
  const rawInitialContent = removeLegacyManualPageBreaks(content || starterContent[section.id] || "<p></p>");
  const cleanedInitialContent = removeEmptyDefaultChapterSections(
    section.id,
    normalizeChapterHeadings(section.id, removeLegacyGuidance(section.id, rawInitialContent)),
  );
  const paginatedChapter = Boolean(section.chapter && enableSectionBuilder);
  const initialEditorContent = paginatedChapter ? ensureChapterDocumentHeader(section, cleanedInitialContent) : cleanedInitialContent;
  const chapterNumber = section.chapter ? Number(/\d+/.exec(section.chapter)?.[0] ?? 0) : null;
  const pageRef = useRef<HTMLDivElement | null>(null);

  // Size the visual mobile frame from the real page without changing the page's
  // layout box or the dimensions PaginationPlus uses to calculate page breaks.
  useEffect(() => {
    const page = pageRef.current;
    const frame = page?.parentElement;
    if (!page || !frame || !paginatedChapter) return;
    const updateHeight = () => frame.style.setProperty("--mobile-page-height", `${page.offsetHeight}px`);
    updateHeight();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateHeight) : null;
    observer?.observe(page);
    window.addEventListener("resize", updateHeight);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateHeight);
      frame.style.removeProperty("--mobile-page-height");
    };
  }, [paginatedChapter, section.id]);
  type SectionActionControl = {
    pos: number;
    insertAt: number;
    number: string;
    headingTop: number;
    headingLeft: number;
    deleteLeft: number;
    addTop: number;
    startY: number;
    endY: number;
  };
  const [sectionActionControls, setSectionActionControls] = useState<SectionActionControl[]>([]);
  const sectionActionControlsRef = useRef<SectionActionControl[]>([]);
  const [hoveredSectionPosition, setHoveredSectionPosition] = useState<number | null>(null);
  const [emptyAddTop, setEmptyAddTop] = useState(230);

  const editor = useEditor({
    extensions: [
      StarterKit,
      SectionNumberToken,
      Placeholder.configure({
        // Paginated chapter documents use structural empty paragraphs as edit
        // positions. Do not paint placeholder text into page-flow calculations.
        placeholder: ({ node }) =>
          paginatedChapter ? "" : node.type.name === "paragraph" ? "Enter your content here..." : "",
        showOnlyCurrent: false,
        includeChildren: !paginatedChapter,
      }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      ...tableImageExtensions,
      // References / Bibliography: every entry gets its own boxed number, [1], [2], ...
      ...(section.id === "references" ? [ReferenceNumbering] : []),
      ...(paginatedChapter ? [
        SietChapterDocumentHeader,
        PaginationPlus.configure({
          enabled: true,
          pageHeight: SIET_PAGE.height,
          pageWidth: SIET_PAGE.width,
          pageGap: SIET_PAGE.gap,
          pageGapBorderSize: 1,
          pageGapBorderColor: "#e4e7ef",
          pageBreakBackground: "#f2f4f8",
          marginTop: SIET_PAGE.top,
          marginBottom: SIET_PAGE.bottom,
          marginLeft: SIET_PAGE.left,
          marginRight: SIET_PAGE.right,
          contentMarginTop: 0,
          contentMarginBottom: 0,
          headerLeft: "",
          headerRight: "",
          footerLeft: "",
          footerRight: "{page}",
        }),
        PaginationSettle,
      ] : []),
    ],
    content: initialEditorContent,
    editable: !readOnly,
    immediatelyRender: false,
    onUpdate: ({ editor: current }) => {
      if (!readOnly) onChange(current.getHTML());
    },
    onCreate: ({ editor: current }) => {
      if (readOnly) return;
      onEditor(current);
      if (initialEditorContent !== rawInitialContent) onChange(current.getHTML());
    },
    editorProps: {
      attributes: { class: "tiptap document-prose", spellcheck: readOnly ? "false" : "true" },
      // Pasted text that contains section headings ("1.1 Background", "## Scope",
      // Word/Docs headings, ...) becomes numbered SIET section headings with the
      // text below each one as its content. Anything else pastes as normal.
      handlePaste: (view, event) => {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;

        // A pasted screenshot / copied image (no text alongside it) becomes an image block.
        const pastedImage = Array.from(clipboard.files ?? []).find(isImageFile);
        if (pastedImage && !clipboard.getData("text/plain").trim()) {
          void insertImageFile(view, pastedImage);
          return true;
        }

        if (!paginatedChapter || chapterNumber === null || chapterNumber < 1) return false;

        // Only convert when pasting into an ordinary top-level paragraph, not
        // inside a heading, list item or table.
        const { $from } = view.state.selection;
        if ($from.depth !== 1 || $from.parent.type.name !== "paragraph") return false;

        const converted = convertPastedSections({
          html: clipboard.getData("text/html"),
          text: clipboard.getData("text/plain"),
          chapterNumber,
        });
        if (!converted) return false;

        const container = document.createElement("div");
        container.innerHTML = converted.html;
        const slice = ProseMirrorDOMParser.fromSchema(view.state.schema).parseSlice(container);
        const tr = applyChapterRenumbering(view.state.tr.replaceSelection(slice), chapterNumber);
        view.dispatch(tr.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"));
        return true;
      },
      handleDrop: (view, event) => {
        const droppedImage = Array.from(event.dataTransfer?.files ?? []).find(isImageFile);
        if (!droppedImage) return false;
        event.preventDefault();
        const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
        void insertImageFile(view, droppedImage, target?.pos);
        return true;
      },
      handleKeyDown: (view, event) => {
        if (event.key !== "Backspace" && event.key !== "Delete") return false;

        const { state } = view;
        const { selection } = state;

        // Atomic section-number tokens cannot be edited or deleted by keyboard.
        // A text selection that crosses the token is blocked, but a selection
        // wholly inside the heading title is allowed to behave like normal text.
        if (!selection.empty) {
          let touchesProtectedNumber = false;
          state.doc.nodesBetween(selection.from, selection.to, (node, pos) => {
            if (
              node.type.name === "sectionNumberToken" &&
              pos < selection.to && pos + node.nodeSize > selection.from
            ) {
              touchesProtectedNumber = true;
              return false;
            }
          });
          return touchesProtectedNumber;
        }

        const $from = selection.$from;
        const parent = $from.parent;
        const isSectionHeading =
          parent.type.name === "heading" &&
          parent.attrs.level === 2 &&
          parent.firstChild?.type.name === "sectionNumberToken";

        if (isSectionHeading) {
          const protectedNumberSize = parent.firstChild.nodeSize;
          // Backspace at the start of the title (or at the start of the heading)
          // cannot consume the protected number token.
          if (event.key === "Backspace" && $from.parentOffset <= protectedNumberSize) return true;
          // The caret cannot normally sit inside an atom; this also protects the
          // token if a browser/IME reports a boundary position within it.
          if (event.key === "Delete" && $from.parentOffset < protectedNumberSize) return true;
          // Keep Delete at the end of the heading from merging the next block.
          if (event.key === "Delete" && $from.parentOffset === parent.content.size) return true;
        }

        const isNumberedSectionHeading = (node: any) =>
          node?.type?.name === "heading" &&
          node.attrs?.level === 2 &&
          (node.firstChild?.type?.name === "sectionNumberToken" ||
            new RegExp(`^${chapterNumber}\\.\\d+\\s+`).test(node.textContent || ""));

        // Keep adjacent blocks structurally separate at heading boundaries.
        if (
          event.key === "Backspace" &&
          parent.type.name === "paragraph" &&
          $from.parentOffset === 0
        ) {
          const previousSibling = state.doc.resolve($from.before()).nodeBefore;
          if (isNumberedSectionHeading(previousSibling) || previousSibling?.type.name === "sietChapterDocumentHeader") return true;
        }

        if (
          event.key === "Delete" &&
          parent.type.name === "paragraph" &&
          $from.parentOffset === parent.content.size
        ) {
          const nextSibling = state.doc.nodeAt($from.after());
          if (isNumberedSectionHeading(nextSibling)) return true;
        }

        return false;
      },
    },
  }, [section.id, paginatedChapter, readOnly]);

  // Tell the toolbar which editor is live. When another chapter opens, this chapter's editor is destroyed a moment
  // AFTER the new one registered, so it may only clear the registration while it is still its own; a plain
  // onDestroy => null wiped the new chapter's editor and left the toolbar dead.
  useEffect(() => {
    if (!editor || readOnly) return undefined;
    onEditor(editor);
    return () => onEditor((current) => (current === editor ? null : current));
  }, [editor, onEditor, readOnly]);

  // Page numbering is continuous across chapters. PaginationPlus increments
  // its footer counter for each generated page; reset it to the chapter start.
  useEffect(() => {
    if (!editor || !paginatedChapter) return;
    const start = Math.max(1, Math.trunc(pageStart) || 1);
    editor.view.dom.style.counterReset = `page-number ${start - 1} page-number-plus 1`;
  }, [editor, pageStart, paginatedChapter]);

  // Observe pagination decorations after layout settles. These counts are saved
  // with the selected document and drive the next chapter's starting page.
  useEffect(() => {
    if (!editor || !paginatedChapter) return;
    let frame = 0;
    const report = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        const pageSurfaceCount = editor.view.dom.querySelectorAll<HTMLElement>("#pages > .rm-page-break").length;
        const footerCount = editor.view.dom.querySelectorAll<HTMLElement>(".rm-page-footer").length;
        const pageCount = pageSurfaceCount || footerCount || 1;
        onPageCount(section.id, Math.max(1, pageCount));
        // Page of every numbered section heading, figure caption and table heading, for the
        // table of contents and the lists of figures / tables.
        const chapterNumber = Number(/\d+/.exec(section.chapter ?? "")?.[0] ?? 0);
        if (chapterNumber > 0) onHeadingPages(section.id, { ...measureHeadingPages(editor, chapterNumber), ...measureCaptionPages(editor) });
      });
    };
    const mutationObserver = new MutationObserver(report);
    mutationObserver.observe(editor.view.dom, { childList: true, subtree: true, characterData: true });
    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(report) : null;
    resizeObserver?.observe(editor.view.dom);
    editor.on("update", report);
    editor.on("transaction", report);
    window.addEventListener("resize", report);
    report();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      editor.off("update", report);
      editor.off("transaction", report);
      window.removeEventListener("resize", report);
    };
  }, [editor, paginatedChapter, section.id, section.chapter, onPageCount, onHeadingPages]);

  // SIET_REMOVE_PAGINATION_DOUBLE_MARGIN_REGRESSION_V1
  // SIET_PAGINATION_STYLE_LIFECYCLE_AND_CONTENT_MARGINS_V1
  // PaginationPlus injects its page-layout stylesheet globally from onCreate().
  // Do NOT remove it in an effect cleanup: React Strict Mode runs a simulated
  // cleanup on mount, which otherwise deletes the stylesheet while the editor
  // instance is still alive. Keep one canonical copy and remove only duplicates.
  useEffect(() => {
    if (!editor || !paginatedChapter) return;
    const styles = Array.from(
      document.head.querySelectorAll<HTMLStyleElement>("style[data-rm-pagination-style]")
    );
    for (const duplicate of styles.slice(1)) duplicate.remove();
  }, [editor, paginatedChapter]);

  // SIET_SECTION_BLOCK_MODEL_V1
  // A section is a logical block: its numbered heading plus every top-level
  // content node up to (but not including) the next numbered heading. The ProseMirror
  // document stays continuous, so text naturally reflows across physical pages.
  useEffect(() => {
    const pageElement = pageRef.current;
    if (!editor || !pageElement || !chapterNumber || !enableSectionBuilder || readOnly) {
      sectionActionControlsRef.current = [];
      setSectionActionControls([]);
      return;
    }

    let frame = 0;
    let refreshQueued = false;

    const refreshControls = () => {
      if (editor.isDestroyed) return;
      const pageRect = pageElement.getBoundingClientRect();
      const topLevel: Array<{ node: any; pos: number; end: number }> = [];
      editor.state.doc.forEach((node, offset) => {
        topLevel.push({ node, pos: offset, end: offset + node.nodeSize });
      });

      const headings = topLevel
        .map((block) => ({ ...block, number: getProtectedSectionNumber(block.node, chapterNumber) }))
        .filter((block) => Boolean(block.number));

      const controls: SectionActionControl[] = headings.map((heading, index) => {
        const nextHeading = headings[index + 1];
        const insertAt = nextHeading?.pos ?? editor.state.doc.content.size;
        const headingDom = editor.view.nodeDOM(heading.pos);
        const headingElement = headingDom instanceof HTMLElement ? headingDom : null;
        const headingRect = headingElement?.getBoundingClientRect();

        const ownedBlocks = topLevel.filter((block) =>
          block.pos >= heading.end && block.pos < insertAt
        );
        const finalBlock = ownedBlocks[ownedBlocks.length - 1];
        const finalDom = finalBlock ? editor.view.nodeDOM(finalBlock.pos) : null;
        const finalElement = finalDom instanceof HTMLElement ? finalDom : null;
        const finalRect = finalElement?.getBoundingClientRect();
        const anchorRect = finalRect ?? headingRect;

        const headingTop = Math.max(0, (headingRect?.top ?? pageRect.top) - pageRect.top);
        const headingLeft = Math.max(
          SIET_PAGE.left,
          (headingRect?.left ?? pageRect.left + SIET_PAGE.left) - pageRect.left,
        );
        // Keep the delete affordance in the physical left margin, adjacent to
        // its own heading instead of using a fixed coordinate outside the page.
        const deleteLeft = Math.max(12, headingLeft - 38);
        const addTop = Math.max(
          headingTop + 28,
          (anchorRect?.bottom ?? pageRect.top + headingTop + 22) - pageRect.top - 4,
        );

        return {
          pos: heading.pos,
          insertAt,
          number: String(heading.number),
          headingTop,
          headingLeft,
          deleteLeft,
          addTop,
          startY: headingTop,
          endY: addTop + 16,
        };
      });

      sectionActionControlsRef.current = controls;
      setSectionActionControls(controls);

      if (!controls.length) {
        const chapterHeader = editor.view.dom.querySelector<HTMLElement>(".siet-chapter-document-header");
        const headerBottom = chapterHeader?.getBoundingClientRect().bottom ?? pageRect.top + 190;
        setEmptyAddTop(Math.max(190, headerBottom - pageRect.top + 24));
      }
    };

    const queueRefresh = () => {
      if (refreshQueued) return;
      refreshQueued = true;
      frame = requestAnimationFrame(() => {
        refreshQueued = false;
        refreshControls();
      });
    };

    const handlePointerMove = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const actionButton = target?.closest<HTMLElement>("[data-section-pos]");
      if (actionButton) {
        const value = Number(actionButton.dataset.sectionPos);
        setHoveredSectionPosition(Number.isFinite(value) ? value : null);
        return;
      }

      const localY = event.clientY - pageElement.getBoundingClientRect().top;
      let active: SectionActionControl | undefined;
      for (const control of sectionActionControlsRef.current) {
        if (localY >= control.startY - 14) active = control;
        else break;
      }
      if (active && localY > active.endY + 18) active = undefined;
      setHoveredSectionPosition(active?.pos ?? null);
    };

    const handlePointerLeave = (event: PointerEvent) => {
      const related = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (related && pageElement.contains(related)) return;
      setHoveredSectionPosition(null);
    };

    pageElement.addEventListener("pointermove", handlePointerMove);
    pageElement.addEventListener("pointerout", handlePointerLeave);
    editor.on("update", queueRefresh);
    editor.on("transaction", queueRefresh);
    window.addEventListener("resize", queueRefresh);

    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    try {
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(queueRefresh);
        resizeObserver.observe(pageElement);
        resizeObserver.observe(editor.view.dom);
      }
      if (typeof MutationObserver !== "undefined") {
        mutationObserver = new MutationObserver(queueRefresh);
        mutationObserver.observe(editor.view.dom, { childList: true, subtree: true, characterData: true });
      }
    } catch {
      // The editor may be transitioning between views; the update and resize
      // listeners still keep the section actions synchronized.
    }

    refreshControls();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      pageElement.removeEventListener("pointermove", handlePointerMove);
      pageElement.removeEventListener("pointerout", handlePointerLeave);
      editor.off("update", queueRefresh);
      editor.off("transaction", queueRefresh);
      window.removeEventListener("resize", queueRefresh);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [editor, chapterNumber, enableSectionBuilder, readOnly]);

  const deleteChapterSection = (headingPosition: number) => {
    if (!editor || chapterNumber === null) return;
    const state = editor.state;
    const sections: Array<{ pos: number; end: number; number: string }> = [];
    state.doc.forEach((node, offset) => {
      const number = getProtectedSectionNumber(node, chapterNumber);
      if (number) sections.push({ pos: offset, end: offset + node.nodeSize, number });
    });

    const sectionIndex = sections.findIndex((item) => item.pos === headingPosition);
    if (sectionIndex < 0) return;
    const current = sections[sectionIndex];
    const nextSection = sections[sectionIndex + 1];
    const endPosition = nextSection?.pos ?? state.doc.content.size;
    if (endPosition <= current.pos) return;

    let transaction = state.tr.delete(current.pos, endPosition);
    const remainingSections: number[] = [];
    transaction.doc.forEach((node, offset) => {
      if (getProtectedSectionNumber(node, chapterNumber)) remainingSections.push(offset);
    });

    // When the final section is removed, retain the non-editable chapter title
    // and leave one valid empty paragraph so the blank page can accept a new block.
    if (!remainingSections.length) {
      let headerEnd: number | null = null;
      transaction.doc.forEach((node, offset) => {
        if (node.type.name === "sietChapterDocumentHeader") headerEnd = offset + node.nodeSize;
      });
      if (headerEnd !== null) {
        const firstAfterHeader = transaction.doc.nodeAt(headerEnd);
        if (!firstAfterHeader || firstAfterHeader.type.name !== "paragraph") {
          transaction = transaction.insert(headerEnd, editor.schema.nodes.paragraph.create());
        }
      } else if (transaction.doc.childCount === 0) {
        transaction = transaction.insert(0, editor.schema.nodes.paragraph.create());
      }
    }

    editor.view.dispatch(transaction);
    renumberChapterSectionHeadings(editor, chapterNumber);
    editor.commands.focus();
  };

  const addChapterSection = (afterPosition: number | null = null) => {
    if (!editor || chapterNumber === null || chapterNumber < 1) return;

    const state = editor.state;
    const sections: Array<{ pos: number; end: number }> = [];
    const topLevel: Array<{ node: any; pos: number; end: number }> = [];
    state.doc.forEach((node, offset) => {
      const block = { node, pos: offset, end: offset + node.nodeSize };
      topLevel.push(block);
      if (getProtectedSectionNumber(node, chapterNumber)) sections.push({ pos: block.pos, end: block.end });
    });

    let from = afterPosition ?? state.doc.content.size;
    let to = from;

    // On an empty chapter, replace the scaffold paragraph after the chapter title
    // instead of appending a heading after a stray blank line.
    if (!sections.length) {
      const chapterHeader = topLevel.find((block) => block.node.type.name === "sietChapterDocumentHeader");
      const headerEnd = chapterHeader?.end ?? 0;
      const scaffold = topLevel.find((block) =>
        block.pos >= headerEnd && block.node.type.name === "paragraph" && !block.node.textContent.trim()
      );
      if (scaffold) {
        from = scaffold.pos;
        to = scaffold.end;
      } else {
        from = headerEnd || state.doc.content.size;
        to = from;
      }
    } else if (afterPosition === null) {
      from = state.doc.content.size;
      to = from;
    }

    const titlePlaceholder = "Enter section title";
    const nextNumber = `${chapterNumber}.${sections.length + 1}`;
    const html = `<h2><span data-section-number="${nextNumber}">${nextNumber} </span>${titlePlaceholder}</h2><p></p>`;
    editor.chain().focus().insertContentAt({ from, to }, html).run();
    renumberChapterSectionHeadings(editor, chapterNumber);

    // Select only the new editable title, never the locked number token. When a
    // section is inserted between two existing blocks, select the closest new
    // placeholder to the insertion point.
    const candidates: Array<{ pos: number; node: any }> = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "heading" && node.attrs.level === 2 && node.textContent.endsWith(titlePlaceholder)) {
        candidates.push({ pos, node });
      }
    });
    const target = candidates.reduce<{ pos: number; node: any } | null>((best, current) => {
      if (!best) return current;
      return Math.abs(current.pos - from) < Math.abs(best.pos - from) ? current : best;
    }, null);

    if (target) {
      const numberNode = target.node.firstChild;
      const numberNodeSize = numberNode?.type?.name === "sectionNumberToken" ? numberNode.nodeSize : 0;
      const titleFrom = target.pos + 1 + numberNodeSize;
      const titleTo = titleFrom + titlePlaceholder.length;
      editor.chain().focus().setTextSelection({ from: titleFrom, to: titleTo }).run();
    }
  };

  return <div className="content-page-wrap">
    {!readOnly && section.guidance && <div className="editor-guidance"><CircleHelp size={14} /><span>{section.guidance}</span></div>}
    <div className={`mobile-page-frame${paginatedChapter ? " is-paginated" : ""}`}>
    <div className={`a4-page content-page${paginatedChapter ? " siet-paginated-shell" : ""}`} ref={pageRef}>
      {paginatedChapter && <style>{SIET_PAGE_FIT_CSS}</style>}
      {!paginatedChapter && section.chapter && <div className="chapter-label">{section.chapter}</div>}
      {!paginatedChapter && <h1 className="paper-section-title">{section.title}</h1>}
{enableSectionBuilder && chapterNumber !== null && chapterNumber > 0 ? (
        <>
          <div className="section-content-group">
            {editor && <EditorContent editor={editor} />}
          </div>
          {!readOnly && <div className="section-delete-overlay section-action-overlay" aria-label={`${section.chapter} section actions`} contentEditable={false}>
            {sectionActionControls.map((control) => (
              <div key={`${control.pos}-${control.number}`} className="section-action-anchor">
                <button
                  type="button"
                  className={`section-delete-button${hoveredSectionPosition === control.pos ? " is-visible" : ""}`}
                  data-section-pos={control.pos}
                  style={{ top: `${control.headingTop}px`, left: `${control.deleteLeft}px` }}
                  title={`Delete section ${control.number} and its content`}
                  aria-label={`Delete section ${control.number}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => deleteChapterSection(control.pos)}
                >
                  <Trash2 size={12} />
                </button>
                <button
                  type="button"
                  className={`section-add-inline${hoveredSectionPosition === control.pos ? " is-visible" : ""}`}
                  data-section-pos={control.pos}
                  style={{ top: `${control.addTop}px`, left: `${control.headingLeft}px` }}
                  title={`Add a section after ${control.number}`}
                  aria-label={`Add section after ${control.number}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => addChapterSection(control.insertAt)}
                >
                  <span aria-hidden="true">＋</span> Add section
                </button>
              </div>
            ))}
            {!sectionActionControls.length && (
              <button
                type="button"
                className="section-empty-add"
                style={{ top: `${emptyAddTop}px` }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => addChapterSection(null)}
              >
                <span aria-hidden="true">＋</span> Add section
              </button>
            )}
          </div>}
        </>
      ) : (
        editor && <EditorContent editor={editor} />
      )}

      {!paginatedChapter && <div className="paper-page-number">{pageLabel ?? section.page}</div>}
    </div>
    </div>
  </div>;
}

// SIET_INLINE_SECTION_CONTROLS_V1
// SIET_CHAPTER_SECTION_BUILDER_V1
// SIET_MAIN_CONTENT_REFINEMENT_V1

const EXPORT_TEXT_SECTION_IDS = new Set(["cover", "declaration", "certificate", "acknowledgements", "abstract", "toc", "figures", "tables"]);

function certificationModeFor(kind: DocumentKind): "required" | "hidden" | "optional" {
  if (kind === "project-report" || kind === "synopsis") return "required";
  if (kind === "seminar-report") return "hidden";
  return "optional";
}

function PdfExportDocument({
  rootRef,
  sections,
  metadata,
  documentTitle,
  documentKind,
  contentMap,
  certImage,
  tocPages,
  tocSources,
  figurePages,
  tablePages,
  enableSectionBuilder,
  onPageCount,
  onHeadingPages,
}: {
  rootRef: React.Ref<HTMLDivElement>;
  sections: Section[];
  metadata: Metadata;
  documentTitle: string;
  documentKind: DocumentKind;
  contentMap: Record<string, string>;
  certImage: string;
  tocPages: TocRow[][];
  tocSources: TocPageSources;
  figurePages: ListRow[][];
  tablePages: ListRow[][];
  enableSectionBuilder: boolean;
  onPageCount: (sectionId: string, count: number) => void;
  onHeadingPages: (sectionId: string, pages: Record<string, number>) => void;
}) {
  const ignoreMetadata = (_value: Metadata) => {};
  const ignoreString = (_value: string) => {};
  const ignoreBool = (_value: boolean) => {};
  const ignoreEditor: React.Dispatch<React.SetStateAction<Editor | null>> = () => {};
  return (
    <div className="pdf-export-root" ref={rootRef} aria-hidden="true">
      {sections.map((section) => {
        const paginated = Boolean(section.chapter && enableSectionBuilder);
        const pageStart = section.group === "Main content" ? Number(section.page.split("–")[0]) || 1 : 1;
        const isEditor = !EXPORT_TEXT_SECTION_IDS.has(section.id);
        return (
          <div
            key={section.id}
            data-export-section=""
            data-export-id={section.id}
            data-page-start={pageStart}
            data-page-label={section.page}
            {...(paginated ? { "data-export-paginated": "" } : {})}
            {...(isEditor ? { "data-export-editor": "" } : {})}
            {...(section.group === "Back matter" ? { "data-export-page-number": String(tocSources.backPages[section.id] ?? "") } : {})}
          >
            {section.id === "cover" ? <CoverPage metadata={metadata} setMetadata={ignoreMetadata} documentTitle={documentTitle} />
              : section.id === "declaration" ? <DeclarationPage metadata={metadata} setMetadata={ignoreMetadata} certificationMode={certificationModeFor(documentKind)} />
              : section.id === "certificate" ? <CertificatePage enabled setEnabled={ignoreBool} image={certImage} setImage={ignoreString} pageLabel={section.page} locked />
              : section.id === "acknowledgements" ? <AcknowledgementsPage metadata={metadata} value={contentMap.acknowledgements ?? ""} onChange={ignoreString} />
              : section.id === "abstract" ? <AbstractPage metadata={metadata} value={contentMap.abstract ?? ""} onChange={ignoreString} briefValue={contentMap.abstractBrief ?? ""} onBriefChange={ignoreString} defaultChapterCoverage={chapterCoverageText(documentKind)} />
              : section.id === "toc" ? <TocPage pages={tocPages} sources={tocSources} />
              : section.id === "figures" ? <ListPage kind="figures" pages={figurePages} sources={tocSources} />
              : section.id === "tables" ? <ListPage kind="tables" pages={tablePages} sources={tocSources} />
              : <TextPage section={section} content={contentMap[section.id] ?? starterContent[section.id] ?? ""} onChange={ignoreString} onEditor={ignoreEditor} enableSectionBuilder={enableSectionBuilder} onPageCount={onPageCount} onHeadingPages={onHeadingPages} pageStart={pageStart} readOnly pageLabel={String(tocSources.backPages[section.id] ?? section.page)} />}
          </div>
        );
      })}
    </div>
  );
}

/** A disabled tool must look disabled (the global stylesheet has no :disabled rule for tool buttons). */
const DISABLED_TOOL_STYLE: React.CSSProperties = { opacity: 0.4, cursor: "not-allowed" };

function ToolButton({ title, onClick, active, disabled, children }: { title: string; onClick: () => void; active?: boolean; disabled?: boolean; children: React.ReactNode }) {
  return <button type="button" className={`tool-button ${active ? "active" : ""}`} style={disabled ? DISABLED_TOOL_STYLE : undefined} title={disabled ? `${title} (open a chapter page to format text)` : title} aria-label={title} disabled={disabled} onClick={onClick}>{children}</button>;
}


type DocumentChoice = {
  id: DocumentKind;
  title: string;
  description: string;
  detail: string;
  available: boolean;
};

const DOCUMENT_CHOICES: DocumentChoice[] = [
  {
    id: "project-report",
    title: "Project Report",
    description: "Prepare the complete B.Tech. project report, from front matter to chapters and references.",
    detail: "Shared SIET editor",
    available: true,
  },
  {
    id: "seminar-report",
    title: "Seminar Report",
    description: "Build a seminar document with its own title page, certificate, abstract and technical content.",
    detail: "Shared SIET editor",
    available: true,
  },
  {
    id: "synopsis",
    title: "Project Synopsis",
    description: "Create the project synopsis with the existing SIET cover, declaration and document sections.",
    detail: "Shared SIET editor",
    available: true,
  },
  {
    id: "practical-file",
    title: "Practical File",
    description: "Organise practicals experiment by experiment, including aims, theory, procedures and outputs.",
    detail: "Coming soon",
    available: true,
  },
];

const DOCUMENT_TITLES: Record<DocumentKind, string> = {
  "project-report": "Project Report",
  "seminar-report": "Seminar Report",
  synopsis: "Project Synopsis",
  "practical-file": "Practical File",
};

/* Hero typewriter lines. Module-level so the array identity is stable. */
const HERO_LINES: readonly string[] = [
  "File phir se reject ho gayi?",
  "To aa hi gaye tum...",
  "Practicals ki date paas aa gayi?",
  "Synopsis kal submit karna hai.",
  "Margin 1.5 inch tha ya 1 inch?",
  "Supervisor bole: bas ek chhota sa change.",
];

/** Types a line, pauses, backspaces (faster), moves to the next line, loops. Static first line under prefers-reduced-motion. */
function useTypewriter(lines: readonly string[]) {
  const [text, setText] = useState("");
  const [idle, setIdle] = useState(true);
  const [still, setStill] = useState(false);

  useEffect(() => {
    let timer = 0;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      timer = window.setTimeout(() => { setStill(true); setText(lines[0]); }, 0);
      return () => window.clearTimeout(timer);
    }
    let line = 0;
    let count = 0;
    let forward = true;
    const step = () => {
      const full = lines[line];
      let delay: number;
      if (forward) {
        count += 1;
        setText(full.slice(0, count));
        setIdle(false);
        if (count >= full.length) { forward = false; setIdle(true); delay = 1900; }
        else delay = /[ .,?:]/.test(full[count - 1]) ? 90 + Math.random() * 60 : 46 + Math.random() * 52;
      } else {
        count -= 1;
        setText(full.slice(0, count));
        setIdle(false);
        if (count <= 0) { forward = true; line = (line + 1) % lines.length; setIdle(true); delay = 450; }
        else delay = 22;
      }
      timer = window.setTimeout(step, delay);
    };
    timer = window.setTimeout(step, 700);
    return () => window.clearTimeout(timer);
  }, [lines]);

  return { text, idle, still };
}

type SheetPart = { c: string; w?: string; t?: string; ctr?: boolean; auto?: boolean };

/** What each document type's first page looks like in the hero preview. */
const SHEETS: Record<DocumentKind, { page: string; parts: SheetPart[] }> = {
  "project-report": {
    page: "1",
    parts: [
      { c: "tag", t: "CHAPTER 1" }, { c: "h", w: "58%" },
      { c: "ln" }, { c: "ln", w: "96%" }, { c: "ln" }, { c: "ln", w: "70%" },
      { c: "fig" },
      { c: "ln" }, { c: "ln", w: "88%" }, { c: "ln ac", w: "46%" },
    ],
  },
  "seminar-report": {
    page: "",
    parts: [
      { c: "logo" },
      { c: "h", w: "72%", ctr: true }, { c: "h", w: "48%", ctr: true },
      { c: "ln", w: "58%", ctr: true },
      { c: "tag", t: "SEMINAR REPORT", ctr: true },
      { c: "ln", w: "40%", ctr: true, auto: true }, { c: "ln", w: "54%", ctr: true },
    ],
  },
  synopsis: {
    page: "iv",
    parts: [
      { c: "tag", t: "ABSTRACT" }, { c: "h", w: "40%" },
      { c: "ln" }, { c: "ln", w: "94%" }, { c: "ln" }, { c: "ln", w: "82%" }, { c: "ln" }, { c: "ln", w: "90%" }, { c: "ln ac", w: "60%" },
      { c: "sign", w: "34%", auto: true },
    ],
  },
  "practical-file": {
    page: "1",
    parts: [
      { c: "tag", t: "EXPERIMENT 1" }, { c: "h", w: "52%" },
      { c: "tag", t: "AIM" }, { c: "ln" }, { c: "ln", w: "78%" },
      { c: "row head" }, { c: "row" }, { c: "row" }, { c: "row" },
    ],
  },
};

function DocumentChooser({ onSelect, onOpenLibrary }: { onSelect: (kind: DocumentKind) => void; onOpenLibrary: () => void }) {
  const { text, idle, still } = useTypewriter(HERO_LINES);
  const [preview, setPreview] = useState<DocumentKind>("project-report");
  const revealRef = useRef<HTMLDivElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);
  const frame = useRef(0);

  // Keys 1-4 open the matching document (plain digits only, no modifiers).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const choice = DOCUMENT_CHOICES[Number(event.key) - 1];
      if (choice?.available) onSelect(choice.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSelect]);

  // Pointer: blueprint grid lights up under the cursor, the hero page tilts toward it. Fine pointers only, never under reduced motion.
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const onMove = (event: PointerEvent) => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        const reveal = revealRef.current;
        if (reveal) {
          reveal.classList.add("is-live");
          reveal.style.setProperty("--px", `${event.clientX}px`);
          reveal.style.setProperty("--py", `${event.clientY}px`);
        }
        const tilt = tiltRef.current;
        if (tilt) {
          tilt.style.setProperty("--ry", `${(event.clientX / window.innerWidth - 0.5) * 10}deg`);
          tilt.style.setProperty("--rx", `${(0.5 - event.clientY / window.innerHeight) * 8}deg`);
        }
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => { window.removeEventListener("pointermove", onMove); cancelAnimationFrame(frame.current); };
  }, []);

  const trackPointer = (event: React.PointerEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
  };

  return (
    <main className="document-home">
      <div className="dh-reveal" ref={revealRef} aria-hidden="true" />
      <div className="document-home-inner">
        <header className="document-home-header">
          <div className="brand-lockup">
            <div className="brand-mark">S</div>
            <div><strong>SIET Studio</strong><span>DOCUMENT WORKSPACE</span></div>
          </div>
          <span className="document-home-campus">SIET · NILOKHERI</span>
        </header>

        <div className="document-home-hero">
          <section className="document-home-intro">
            <span className="document-home-eyebrow">YOUR ACADEMIC DOCUMENTS</span>
            <h1>What would you like to <span className="document-home-mark">build?</span></h1>
            <p className="document-home-typer" aria-hidden="true">
              <span>{text}</span>
              <span className={`document-home-caret${idle ? " is-idle" : ""}${still ? " is-still" : ""}`} />
            </p>
            <p className="document-home-lede">
              Pick a document type to open its workspace. SIET margins, numbering, contents pages and references are built in, and your drafts stay on this device.
            </p>
          </section>

          <div className="document-home-stage" aria-hidden="true">
            <div className="dh-ruler dh-ruler-x" />
            <div className="dh-ruler dh-ruler-y" />
            <div className="dh-tilt" ref={tiltRef}>
              <div className="dh-back dh-back-1" />
              <div className="dh-back dh-back-2" />
              <div className="dh-page">
                <span className="dh-guides" />
                {(Object.keys(SHEETS) as DocumentKind[]).map((kind) => (
                  <div key={kind} className={`dh-body${preview === kind ? " is-active" : ""}`}>
                    {SHEETS[kind].parts.map((part, n) => {
                      const cls = `dh-part ${part.c.split(" ").map((x) => `dh-${x}`).join(" ")}${part.ctr ? " dh-ctr" : ""}${part.auto ? " dh-auto" : ""}`;
                      const style = { "--n": n, "--w": part.w } as React.CSSProperties;
                      return part.t
                        ? <span key={n} className={cls} style={style}>{part.t}</span>
                        : <i key={n} className={cls} style={style} />;
                    })}
                  </div>
                ))}
                {SHEETS[preview].page && <span className="dh-pageno" key={preview}>{SHEETS[preview].page}</span>}
              </div>
            </div>
            <div className="dh-caption" key={preview}>
              <span>{DOCUMENT_TITLES[preview]}</span>
              <span>{DOCUMENT_CHAPTERS[preview].length} chapters · A4</span>
            </div>
          </div>
        </div>

        <section className="document-choice-grid" aria-label="Choose a document type">
          {DOCUMENT_CHOICES.map((choice, index) => {
            const icon = choice.id === "project-report" ? <BookOpen size={19} />
              : choice.id === "seminar-report" ? <FileText size={19} />
              : choice.id === "synopsis" ? <PenLine size={19} />
              : <List size={19} />;
            return (
              <button
                type="button"
                className={`document-choice-card ${choice.available ? "document-choice-ready" : ""}${preview === choice.id ? " is-previewed" : ""}`}
                key={choice.id}
                data-kind={choice.id}
                style={{ "--i": index } as React.CSSProperties}
                aria-keyshortcuts={String(index + 1)}
                onPointerMove={trackPointer}
                onPointerEnter={() => setPreview(choice.id)}
                onFocus={() => setPreview(choice.id)}
                onClick={() => onSelect(choice.id)}
              >
                <span className="document-choice-top">
                  <span className="document-choice-icon">{icon}</span>
                  <span className="document-choice-key" aria-hidden="true">{index + 1}</span>
                </span>
                <span className="document-choice-title">{choice.title}</span>
                <span className="document-choice-description">{choice.description}</span>
                <span className="document-choice-meta">
                  <span className={`document-choice-detail ${choice.available ? "is-ready" : "is-planned"}`}>
                    <span className="document-choice-status-dot" />
                    <span><strong>{DOCUMENT_CHAPTERS[choice.id].length} chapters</strong><small>{choice.detail}</small></span>
                  </span>
                  <span className="document-choice-go"><ChevronRight size={16} className="document-choice-arrow" aria-hidden="true" /></span>
                </span>
              </button>
            );
          })}
        </section>

        <section className="nl-entry-section" aria-labelledby="nl-entry-heading">
          <span className="document-home-eyebrow" id="nl-entry-heading">STUDY LIBRARY</span>
          <button
            type="button"
            className="document-choice-card document-choice-ready nl-entry-card"
            onPointerMove={trackPointer}
            onClick={onOpenLibrary}
          >
            <span className="nl-entry-folders" aria-hidden="true">
              <span className="nl-folder-art"><span className="nl-folder-back" /><span className="nl-folder-sheet nl-folder-sheet-1" /><span className="nl-folder-sheet nl-folder-sheet-2" /><span className="nl-folder-front"><NotebookPen size={18} /></span></span>
              <span className="nl-folder-art"><span className="nl-folder-back" /><span className="nl-folder-sheet nl-folder-sheet-1" /><span className="nl-folder-sheet nl-folder-sheet-2" /><span className="nl-folder-front"><ScrollText size={18} /></span></span>
            </span>
            <span className="nl-entry-copy">
              <span className="document-choice-title">Notes / Cheatsheets</span>
              <span className="document-choice-description">Browse subject-wise notes and one-page PDF cheatsheets for quick revision.</span>
            </span>
            <span className="document-choice-go"><ChevronRight size={16} className="document-choice-arrow" aria-hidden="true" /></span>
          </button>
        </section>

        <McpIntegration />

        <footer className="document-home-footer">
          <span><ShieldCheck size={14} /> Your drafts are saved locally in this browser.</span>
          <span>Press 1–4 to open a document.</span>
        </footer>
      </div>
    </main>
  );
}


function DocumentSetupPending({ kind, onBack }: { kind: DocumentKind; onBack: () => void }) {
  const title = DOCUMENT_TITLES[kind];
  return (
    <main className="document-home document-pending-home">
      <div className="document-home-inner">
        <header className="document-home-header">
          <div className="brand-lockup">
            <div className="brand-mark">S</div>
            <div><strong>SIET Studio</strong><span>DOCUMENT WORKSPACE</span></div>
          </div>
          <button type="button" className="document-home-back" onClick={onBack}><ArrowLeft size={15} /> All document types</button>
        </header>
        <section className="document-pending-card">
          <span className="document-choice-icon document-pending-icon"><FileText size={21} /></span>
          <span className="document-home-eyebrow">WORKSPACE SETUP</span>
          <h1>{title}</h1>
          <p>This document type will have its own SIET format and editing workspace. Its page structure, margins, typography and required sections will be configured separately rather than reusing the Synopsis template.</p>
          <div className="document-pending-note"><ShieldCheck size={16} /> Your existing Project Synopsis draft is unchanged and remains saved.</div>
          <button type="button" className="document-pending-action" onClick={onBack}><ArrowLeft size={15} /> Choose another document</button>
        </section>
      </div>
    </main>
  );
}


export default function Home() {
  const [requestedId, setActiveId] = useState("cover");
  const [selectedDocument, setSelectedDocument] = useState<DocumentKind | null>(null);
  const [metadata, setMetadata] = useState(defaultMetadata);
  const [contentMap, setContentMap] = useState<Record<string, string>>({});
  const [chapterPageCounts, setChapterPageCounts] = useState<Record<string, number>>({});
  const [headingPages, setHeadingPages] = useState<HeadingPages>({});
  const [editor, setEditor] = useState<Editor | null>(null);
  const workspaceHistoryActive = useRef(false);

  // Add one same-URL browser-history entry whenever a document workspace opens.
  // This makes the browser Back button return to the document chooser first.
  const selectDocument = (kind: DocumentKind) => {
    window.history.pushState(
      { ...(window.history.state ?? {}), sietStudioWorkspaceHistory: true },
      "",
      window.location.href,
    );
    workspaceHistoryActive.current = true;
    setSelectedDocument(kind);
  };

  const [libraryOpen, setLibraryOpen] = useState(false);
  const libraryHistoryActive = useRef(false);
  const openLibrary = () => {
    window.history.pushState({ ...(window.history.state ?? {}), sietStudioLibraryHistory: true }, "", window.location.href);
    libraryHistoryActive.current = true;
    setLibraryOpen(true);
  };
  const leaveLibrary = () => {
    if (libraryHistoryActive.current) {
      window.history.back();
      return;
    }
    setLibraryOpen(false);
  };
  useEffect(() => {
    if (!libraryOpen) return;
    const onPop = () => {
      if (!libraryHistoryActive.current) return;
      libraryHistoryActive.current = false;
      setLibraryOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [libraryOpen]);

  const leaveWorkspace = () => {
    if (workspaceHistoryActive.current) {
      // The popstate handler below resets the editor after this history entry is popped.
      window.history.back();
      return;
    }
    setEditor(null);
    setSelectedDocument(null);
  };
  const [saveState, setSaveState] = useState("All changes saved");
  const [centralDraftId, setCentralDraftId] = useState<string | null>(null);
  const centralVersion = useRef<number | null>(null);
  const centralSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const [loaded, setLoaded] = useState(false);
  const [showInspector, setShowInspector] = useState(true);
  const [showSections, setShowSections] = useState(true);
  const sidebarTouchStart = useRef<{ x: number; y: number; fromDrawer: boolean } | null>(null);

  const onWorkspacePointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" || !window.matchMedia("(max-width: 820px)").matches) return;
    sidebarTouchStart.current = {
      x: event.clientX,
      y: event.clientY,
      fromDrawer: Boolean((event.target as HTMLElement).closest(".sidebar-slot")),
    };
  };
  const onWorkspacePointerUp = (event: React.PointerEvent<HTMLElement>) => {
    const start = sidebarTouchStart.current;
    sidebarTouchStart.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dy) > 70 || Math.abs(dx) < 64) return;
    if (!showSections && start.x <= 28 && dx > 0) setShowSections(true);
    else if (showSections && start.fromDrawer && dx < 0) setShowSections(false);
  };

  useEffect(() => {
    const open = new URLSearchParams(window.location.search).get("open");
    if (!open || !DOCUMENT_CHOICES.some((choice) => choice.id === open)) return;
    window.history.replaceState(null, "", window.location.pathname); // strict mode's second run then finds nothing
    selectDocument(open as DocumentKind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedDocument === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.key === "[") setShowSections((v) => !v);
      else if (event.key === "]") setShowInspector((v) => !v);
      else if (event.key === "\\") {
        const anyOpen = showSections || showInspector;
        setShowSections(!anyOpen);
        setShowInspector(!anyOpen);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedDocument, showSections, showInspector]);

  // Mobile: start with both panels closed so the page is visible first.
  useEffect(() => {
    if (window.matchMedia("(max-width: 820px)").matches) {
      setShowSections(false);
      setShowInspector(false);
    }
  }, []);

  // Mobile: scale factor for fixed-size pages (CSS only applies it at <= 820px).
  useEffect(() => {
    const apply = () => {
      const width = document.documentElement.clientWidth;
      document.documentElement.style.setProperty("--page-fit", String(Math.min(1, Math.max(0.3, (width - 16) / 816))));
    };
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, []);

  const [certImage, setCertImage] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportRootRef = useRef<HTMLDivElement>(null);
  const exportRun = useRef(0);
  const certificateOn = selectedDocument === "seminar-report" || (selectedDocument === "practical-file" && metadata.certificatePage !== "off");
  // How many figures / tables are listed. The lists can run past one page, which moves the pages after them,
  // so these are needed for the numbering even while another page is open (chapters are parsed only when they change).
  const documentChapters = useMemo(
    () => (selectedDocument ? buildDocumentSections(selectedDocument, baseSections).filter((section) => section.group === "Main content") : []),
    [selectedDocument],
  );
  const figureRowCount = useMemo(() => countListRows("figures", documentChapters, contentMap), [documentChapters, contentMap]);
  const tableRowCount = useMemo(() => countListRows("tables", documentChapters, contentMap), [documentChapters, contentMap]);
  const sections = useMemo(() => {
    const numbered = numberSections(
      (selectedDocument ? buildDocumentSections(selectedDocument, baseSections) : baseSections).filter((section) =>
        section.id !== "certificate" || selectedDocument === "seminar-report" || selectedDocument === "practical-file"
      ),
      certificateOn,
      { figures: listPageCount(figureRowCount), tables: listPageCount(tableRowCount) }
    ).map((section) => {
      if (section.id === "cover" && selectedDocument) return { ...section, title: DOCUMENT_TITLES[selectedDocument] };
      if (section.id === "certificate" && selectedDocument === "seminar-report") {
        return { ...section, guidance: "Required page in the Seminar Report template. Upload the seminar certificate or the certificate page supplied by your department. This page is fixed and cannot be removed." };
      }
      return section;
    });

    let nextMainPage = 1;
    return numbered.map((section) => {
      if (section.group !== "Main content" || !section.chapter) return section;
      const count = Math.max(1, Math.trunc(chapterPageCounts[section.id] ?? 1));
      const start = nextMainPage;
      const end = start + count - 1;
      nextMainPage = end + 1;
      return { ...section, page: count > 1 ? `${start}–${end}` : String(start) };
    });
  }, [certificateOn, selectedDocument, chapterPageCounts, figureRowCount, tableRowCount]);
  const activeSectionList = sections.filter((s) => s.id !== "certificate" || certificateOn);
  useEffect(() => {
    if (!selectedDocument) {
      setLoaded(false);
      return;
    }

    // Reset in-memory state before loading another document so drafts never bleed across types.
    setLoaded(false);
    setActiveId("cover");
    setMetadata({ ...defaultMetadata, documentLabel: DOCUMENT_TITLES[selectedDocument] });
    setContentMap({});
    setChapterPageCounts(initialChapterPageCounts(selectedDocument));
    setHeadingPages({});
    setCertImage("");

    try {
      const raw = localStorage.getItem(draftStorageKey(selectedDocument));
      const centralRaw = localStorage.getItem(`siet-docstudio-central-${selectedDocument}`);
      if (centralRaw) {
        const central = JSON.parse(centralRaw) as { id?: unknown; version?: unknown };
        if (typeof central.id === "string" && Number.isInteger(central.version)) {
          setCentralDraftId(central.id);
          centralVersion.current = Number(central.version);
        } else {
          setCentralDraftId(null);
          centralVersion.current = null;
        }
      } else {
        setCentralDraftId(null);
        centralVersion.current = null;
      }
      if (raw) {
        const parsed = JSON.parse(raw);
        // A draft saved under the original five-chapter layout is carried over to this document's current chapters.
        const data = parsed.chapterLayout === CHAPTER_LAYOUT_VERSION
          ? parsed
          : {
              ...parsed,
              ...migrateDraftChapters(selectedDocument, {
                contentMap: parsed.contentMap ?? {},
                chapterPageCounts: parsed.chapterPageCounts ?? {},
                headingPages: parsed.headingPages ?? {},
              }),
            };
        if (data.metadata) {
          setMetadata({
            ...defaultMetadata,
            ...data.metadata,
            // The selected document type is fixed by the workspace, not by an old draft field.
            documentLabel: DOCUMENT_TITLES[selectedDocument],
          });
        }
        if (data.contentMap) setContentMap(data.contentMap);
        if (data.chapterPageCounts && typeof data.chapterPageCounts === "object") {
          setChapterPageCounts((current) => {
            const next = { ...current };
            for (const key of Object.keys(next)) {
              const value = Number(data.chapterPageCounts[key]);
              if (Number.isFinite(value) && value >= 1) next[key] = Math.max(1, Math.trunc(value));
            }
            return next;
          });
        }
        if (data.headingPages && typeof data.headingPages === "object") {
          const restored: HeadingPages = {};
          for (const [sectionId, pages] of Object.entries(data.headingPages as Record<string, unknown>)) {
            if (!pages || typeof pages !== "object") continue;
            const clean: Record<string, number> = {};
            for (const [number, page] of Object.entries(pages as Record<string, unknown>)) {
              const value = Number(page);
              if (Number.isFinite(value) && value >= 1) clean[number] = Math.trunc(value);
            }
            restored[sectionId] = clean;
          }
          setHeadingPages(restored);
        }
      }
      const storedCertificate = localStorage.getItem(certificateStorageKey(selectedDocument));
      if (storedCertificate) setCertImage(storedCertificate);
    } catch {
      // Keep a clean template if this document's saved draft is unavailable or invalid.
    }
    setLoaded(true);
  }, [selectedDocument]);

  useEffect(() => {
    if (!loaded || !selectedDocument) return;
    try {
      const key = certificateStorageKey(selectedDocument);
      if (certImage) localStorage.setItem(key, certImage);
      else localStorage.removeItem(key);
    } catch { /* storage full: the image stays in memory for this session */ }
  }, [certImage, loaded, selectedDocument]);
  const updateChapterPageCount = useCallback((sectionId: string, count: number) => {
    const safeCount = Math.max(1, Math.trunc(count) || 1);
    setChapterPageCounts((current) => current[sectionId] === safeCount ? current : { ...current, [sectionId]: safeCount });
  }, []);
  // Merged, not replaced: a heading that cannot be measured right now keeps its last known page.
  const updateHeadingPages = useCallback((sectionId: string, pages: Record<string, number>) => {
    setHeadingPages((current) => {
      const previous = current[sectionId] ?? {};
      const merged = { ...previous, ...pages };
      const keys = Object.keys(merged);
      if (keys.length === Object.keys(previous).length && keys.every((key) => previous[key] === merged[key])) return current;
      return { ...current, [sectionId]: merged };
    });
  }, []);
  const totalMainPages = Object.values(chapterPageCounts).reduce((sum, count) => sum + Math.max(1, Math.trunc(count) || 1), 0);
  // Fall back to the first section if the requested one is not part of this document
  // type (e.g. the certificate page), and use that same id everywhere below.
  const activeSection = useMemo(() => sections.find((s) => s.id === requestedId) ?? sections[0], [requestedId, sections]);
  const activeId = activeSection.id;
  const activeChapterPageStart = activeSection.group === "Main content" ? Number(activeSection.page.split("–")[0]) || 1 : 1;
  const activeContent = contentMap[activeId] ?? starterContent[activeId] ?? "";
  // Table of contents. Rows are only built while that page is open (nothing else needs them),
  // so typing in a chapter never pays for it. Front-matter pages are fixed; chapter pages follow
  // the saved chapter page counts, and each numbered heading adds its measured page within its chapter.
  const tocPages = useMemo(
    () => (activeId === "toc" || exporting ? paginateToc(buildTocRows({ sections, contentMap, certificateOn })) : []),
    [activeId, exporting, sections, contentMap, certificateOn],
  );
  const tocSources = useMemo(() => {
    const chapterIds = sections.filter((section) => section.group === "Main content" && section.chapter).map((section) => section.id);
    const backIds = sections.filter((section) => section.group === "Back matter").map((section) => section.id);
    const frontPages = Object.fromEntries(
      sections.filter((section) => section.group === "Front matter").map((section) => [section.id, section.page.split("–")[0]]),
    );
    return {
      frontPages,
      chapterStarts: chapterStartPages(chapterIds, chapterPageCounts),
      headingPages,
      backPages: backMatterPages(backIds, totalChapterPages(chapterIds, chapterPageCounts) + 1),
    };
  }, [sections, chapterPageCounts, headingPages]);
  // The List of Figures / List of Tables: built only while one of them is open.
  const listKind: ListKind | null = activeId === "figures" ? "figures" : activeId === "tables" ? "tables" : null;
  const listPages = useMemo(
    () => (listKind ? paginateList(buildListRows(listKind, { sections, contentMap })) : []),
    [listKind, sections, contentMap],
  );
  const figurePages = useMemo(
    () => (exporting || activeId === "figures" ? paginateList(buildListRows("figures", { sections, contentMap })) : []),
    [exporting, activeId, sections, contentMap],
  );
  const tablePages = useMemo(
    () => (exporting || activeId === "tables" ? paginateList(buildListRows("tables", { sections, contentMap })) : []),
    [exporting, activeId, sections, contentMap],
  );
  const isLetter = true;
  const started = activeSectionList.filter((s) =>
    s.id === "certificate" ? Boolean(certImage) :
    s.id === "cover" || s.id === "declaration" ? (Object.keys(metadata) as Array<keyof Metadata>).some((key) => key !== "documentLabel" && metadata[key] !== defaultMetadata[key]) :
    s.id === "abstract" ? hasAbstractContent(contentMap.abstract ?? "") :
    s.id === "toc" ? Object.values(headingPages).some((pages) => Object.keys(pages).length > 0) :
    s.id === "figures" ? figureRowCount > 0 :
    s.id === "tables" ? tableRowCount > 0 :
    Boolean((contentMap[s.id] ?? "").replace(CHAPTER_HEADER_HTML_PATTERN, "").replace(/<[^>]*>/g, "").trim()) || /<(?:img|table)\b/i.test(contentMap[s.id] ?? "")
  ).length;

  useEffect(() => {
    if (!loaded || !selectedDocument) return;
    setSaveState(centralDraftId ? "Saving locally and to server…" : "Saving...");
    const timer = window.setTimeout(() => {
      const draft = { metadata, contentMap, chapterPageCounts, headingPages, chapterLayout: CHAPTER_LAYOUT_VERSION };
      let savedLocally = true;
      try {
        localStorage.setItem(draftStorageKey(selectedDocument), JSON.stringify(draft));
      } catch { savedLocally = false; }
      if (!centralDraftId) {
        setSaveState(savedLocally ? "Saved locally" : "Could not save locally");
        return;
      }
      centralSaveQueue.current = centralSaveQueue.current.catch(() => undefined).then(async () => {
        const version = centralVersion.current;
        if (version === null) throw new Error("The server revision is unavailable. Reopen this document from its import link.");
        const response = await fetch(`/api/drafts/${encodeURIComponent(centralDraftId)}`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version, draft }),
        });
        const result = await response.json().catch(() => ({})) as { version?: number; error?: string };
        if (!response.ok || !Number.isInteger(result.version)) throw new Error(result.error || "The server could not save this document.");
        centralVersion.current = Number(result.version);
        try { localStorage.setItem(`siet-docstudio-central-${selectedDocument}`, JSON.stringify({ id: centralDraftId, version: centralVersion.current })); } catch { /* server copy is already saved */ }
        setSaveState(savedLocally ? "Saved to server" : "Saved to server; local backup unavailable");
      }).catch((error: unknown) => {
        setSaveState(error instanceof Error ? `Server save failed: ${error.message}` : "Server save failed");
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [metadata, contentMap, chapterPageCounts, headingPages, loaded, selectedDocument, centralDraftId]);

  useEffect(() => {
    if (selectedDocument === null) return;

    const handleWorkspacePopState = () => {
      if (!workspaceHistoryActive.current) return;
      workspaceHistoryActive.current = false;
      setEditor(null);
      setSelectedDocument(null);
    };

    window.addEventListener("popstate", handleWorkspacePopState);
    return () => window.removeEventListener("popstate", handleWorkspacePopState);
  }, [selectedDocument]);

  useEffect(() => {
    if (!exporting || !selectedDocument) return;
    const run = ++exportRun.current;
    const root = exportRootRef.current;
    const title = DOCUMENT_TITLES[selectedDocument];
    const projectTitle = metadata.projectTitle;
    (async () => {
      try {
        if (!root) throw new Error("The document was still laying out. Try the export again.");
        await downloadDocumentPdf(root, pdfFileName(title, projectTitle), () => exportRun.current === run);
      } catch (error) {
        if (exportRun.current !== run) return;
        setExportError(error instanceof Error && error.message ? error.message : "Could not create the PDF. Try again.");
      } finally {
        if (exportRun.current === run) setExporting(false);
      }
    })();
    return () => {
      exportRun.current += 1;
    };
  }, [exporting, selectedDocument, metadata.projectTitle]);

  const groups: Group[] = ["Front matter", "Main content", "Back matter"];
  const updateContent = (value: string) => setContentMap((current) => ({ ...current, [activeId]: value }));
  const changeSection = (id: string) => {
    setActiveId(id);
    setEditor(null);
    if (window.matchMedia("(max-width: 820px)").matches) setShowSections(false);
  };

  if (selectedDocument === null) {
    if (libraryOpen) return <NotesLibrary onBack={leaveLibrary} />;
    return <DocumentChooser onSelect={selectDocument} onOpenLibrary={openLibrary} />;
  }
  if (selectedDocument === "practical-file") {
    return <PracticalComingSoon onBack={leaveWorkspace} />;
  }
  return <main className={`studio-shell${showSections ? "" : " sections-collapsed"}${showInspector ? "" : " panel-closed"}`} data-draft-loaded={String(loaded)} onPointerDown={onWorkspacePointerDown} onPointerUp={onWorkspacePointerUp} onPointerCancel={() => { sidebarTouchStart.current = null; }}>
    <div className="sidebar-slot">
      <nav className="section-rail" aria-label="Sections (collapsed)">
        <button type="button" className="rail-brand" title="Back to all documents" aria-label="SIET Studio, back to all documents" onClick={leaveWorkspace}><div className="brand-mark">S</div></button>
        <button type="button" className="rail-expand" title="Show sections ( [ )" aria-label="Show sections" onClick={() => setShowSections(true)}><PanelLeftOpen size={17} /></button>
        <div className="rail-list">
          {groups.map((group) => (
            <div className="rail-group" key={group}>
              {sections.filter((s) => s.group === group).map((s) => (
                <button
                  type="button" key={s.id}
                  className={`rail-item${activeId === s.id ? " selected" : ""}${s.id === "certificate" && !certificateOn ? " nav-item-off" : ""}`}
                  title={`${s.chapter ? `${s.chapter}: ` : ""}${s.label} · page ${s.page}`}
                  aria-label={s.label} aria-current={activeId === s.id ? "true" : undefined}
                  onClick={() => changeSection(s.id)}
                >
                  {s.chapter ? <b>{s.chapter.replace("Chapter ", "")}</b> : <FileText size={15} />}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="rail-progress" title={`${started} of ${activeSectionList.length} sections started`}>{Math.round(started / activeSectionList.length * 100)}%</div>
      </nav>
      <aside className="left-sidebar">
        <button type="button" className="sidebar-collapse" title="Hide sections ( [ )" aria-label="Hide sections" onClick={() => setShowSections(false)}><PanelLeftClose size={16} /></button>
      <button type="button" className="brand-lockup" title="Back to all documents" aria-label="SIET Studio, back to all documents" onClick={leaveWorkspace}>
        <div className="brand-mark">S</div>
        <div><strong>SIET Studio</strong><span>DOCUMENT WORKSPACE</span></div>
      </button>
      <button className="back-link" type="button" onClick={leaveWorkspace}><ArrowLeft size={15} /> All documents</button>
      <div className="document-card"><div className="document-icon"><FileText size={18} /></div><div className="document-card-copy"><strong>{DOCUMENT_TITLES[selectedDocument]}</strong><span>SIET · Shared academic template</span></div><MoreHorizontal size={17} /></div>
      <div className="nav-heading"><span>DOCUMENT SECTIONS</span><span>{activeSectionList.length}</span></div>
      <nav className="section-navigation">{groups.map((group) => <div className="nav-group" key={group}><div className="nav-group-title">{group}</div>{sections.filter((s) => s.group === group).map((s) => <button type="button" key={s.id} className={`nav-item ${activeId === s.id ? "selected" : ""} ${s.id === "certificate" && !certificateOn ? "nav-item-off" : ""}`} onClick={() => changeSection(s.id)}><span className="nav-item-icon">{group === "Main content" ? <BookOpen size={15} /> : <FileText size={15} />}</span><span className="nav-item-label">{s.label}</span><span className="nav-page">{s.page}</span></button>)}</div>)}</nav>
      <div className="sidebar-bottom"><div className="completion-card"><div className="completion-top"><span>DOCUMENT PROGRESS</span><strong>{Math.round(started / activeSectionList.length * 100)}%</strong></div><div className="progress-track"><div style={{ width: `${started / activeSectionList.length * 100}%` }} /></div><span>{started} of {activeSectionList.length} sections started</span></div><button className="sidebar-help" type="button"><CircleHelp size={15} /> Help & formatting guide</button><div className="profile-row"><div className="avatar">IP</div><div><strong>My workspace</strong><span>Local draft</span></div></div></div>
      </aside></div>

    <section className="workspace">
      <header className="topbar"><div className="breadcrumbs"><button className={`topbar-icon mobile-sections-toggle${showSections ? " is-on" : ""}`} type="button" aria-pressed={showSections} aria-label="Toggle sections" title={`${showSections ? "Hide" : "Show"} sections ( [ )`} onClick={() => setShowSections((v) => !v)}>{showSections ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}</button><span>Documents</span><ChevronRight size={14} /><strong>{DOCUMENT_TITLES[selectedDocument]}</strong><span className="template-pill">SIET TEMPLATE</span></div><div className="topbar-actions"><span className="save-indicator"><span className="save-dot" />{saveState}</span><button className="topbar-icon" type="button" title="Undo" disabled={!editor} style={editor ? undefined : DISABLED_TOOL_STYLE} onClick={() => editor?.chain().focus().undo().run()}><Undo2 size={16} /></button><button className="topbar-icon" type="button" title="Redo" disabled={!editor} style={editor ? undefined : DISABLED_TOOL_STYLE} onClick={() => editor?.chain().focus().redo().run()}><Redo2 size={16} /></button><button className="export-button" type="button" disabled={exporting} title={exportError || "Download this document as a PDF"} onClick={() => { if (!exporting) { setExportError(""); setExporting(true); } }}><ArrowDownToLine size={15} /> {exporting ? "Preparing…" : "Export PDF"}</button>{exportError && <span className="export-error" role="alert">{exportError}</span>}<button className={`inspector-toggle${showInspector ? " is-on" : ""}`} type="button" aria-pressed={showInspector} aria-controls="document-panel" title={`${showInspector ? "Hide" : "Show"} page settings ( ] )`} onClick={() => setShowInspector((v) => !v)}>{showInspector ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}</button></div></header>
      <div className="editor-toolbar">
        <div className="toolbar-group"><span className="style-select locked-style-label"><LockKeyhole size={11} /> SIET text styles</span><span className="font-select">Times New Roman</span><span className="size-select">12 pt</span></div>
        <div className="toolbar-divider" /><div className="toolbar-group"><ToolButton title="Bold" disabled={!editor} active={editor?.isActive("bold")} onClick={() => editor?.chain().focus().toggleBold().run()}><Bold size={15} /></ToolButton><ToolButton title="Italic" disabled={!editor} active={editor?.isActive("italic")} onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic size={15} /></ToolButton><ToolButton title="Bullet list" disabled={!editor} active={editor?.isActive("bulletList")} onClick={() => editor?.chain().focus().toggleBulletList().run()}><List size={16} /></ToolButton><ToolButton title="Numbered list" disabled={!editor} active={editor?.isActive("orderedList")} onClick={() => editor?.chain().focus().toggleOrderedList().run()}><ListOrdered size={16} /></ToolButton></div>
        <div className="toolbar-divider" /><TableImageButtons editor={editor} />
        <div className="toolbar-spacer" /><div className="locked-format"><LockKeyhole size={12} /> {editor ? "Justified · 1.5 line spacing" : "Text formatting is available on chapter pages"}</div>
      </div>
      <TableImageContextBar editor={editor} />
      <div className="canvas-scroll"><div className="canvas-heading"><div><span className="eyebrow">EDITING {DOCUMENT_TITLES[selectedDocument].toUpperCase()}</span><h1>{activeSection.chapter ? `${activeSection.chapter}: ${activeSection.title}` : activeSection.title}</h1></div><div className="page-counter"><span>PAGE</span><strong>{activeSection.page}</strong><span>OF {activeSection.group === "Main content" ? totalMainPages : activeSectionList.length}</span></div></div>
        <div className="page-stage" key={activeId}>{activeId === "cover" ? <CoverPage metadata={metadata} setMetadata={setMetadata} documentTitle={DOCUMENT_TITLES[selectedDocument]} /> : activeId === "declaration" ? <DeclarationPage metadata={metadata} setMetadata={setMetadata} certificationMode={certificationModeFor(selectedDocument)} /> : activeId === "certificate" ? <CertificatePage enabled={certificateOn} setEnabled={(on) => setMetadata({ ...metadata, certificatePage: on ? "on" : "off" })} image={certImage} setImage={setCertImage} pageLabel={activeSection.page} locked={selectedDocument === "seminar-report"} /> : activeId === "acknowledgements" ? <AcknowledgementsPage metadata={metadata} value={contentMap.acknowledgements ?? ""} onChange={updateContent} /> : activeId === "abstract" ? <AbstractPage metadata={metadata} value={contentMap.abstract ?? ""} onChange={(v) => setContentMap((current) => ({ ...current, abstract: v }))} briefValue={contentMap.abstractBrief ?? ""} onBriefChange={(v) => setContentMap((current) => ({ ...current, abstractBrief: v }))} defaultChapterCoverage={chapterCoverageText(selectedDocument)} /> : activeId === "toc" ? <TocPage pages={tocPages} sources={tocSources} /> : listKind ? <ListPage kind={listKind} pages={listPages} sources={tocSources} /> : <TextPage key={activeId} section={activeSection} content={activeContent} onChange={updateContent} onEditor={setEditor} enableSectionBuilder onPageCount={updateChapterPageCount} onHeadingPages={updateHeadingPages} pageStart={activeChapterPageStart} pageLabel={String(tocSources.backPages[activeId] ?? activeSection.page)} />}</div>
        <div className="canvas-footer"><span><ShieldCheck size={13} /> Template structure preset</span><span>{isLetter ? "US Letter · Portrait" : "A4 · Portrait"}</span><span>100% zoom</span><span>[ ] panels · \ focus</span></div>
      </div>
    </section>

    <div className="inspector-slot"><aside className="right-inspector" id="document-panel"><div className="inspector-header"><div><span className="eyebrow">DOCUMENT PANEL</span><h2>Page settings</h2></div><button className="icon-quiet" type="button" onClick={() => setShowInspector(false)} aria-label="Close settings"><X size={16} /></button></div>
      <div className="inspector-section"><div className="inspector-section-title"><span>Template</span><span className="status-tag"><Check size={11} /> Active</span></div><div className="template-summary"><div className="template-thumbnail"><FileText size={21} /></div><div><strong>SIET {DOCUMENT_TITLES[selectedDocument]} Cover</strong><span>{DOCUMENT_TITLES[selectedDocument]} · Shared template</span></div></div><div className="template-lock-note"><LockKeyhole size={13} /> College-defined layout and styles are protected.</div></div>
      <div className="inspector-section"><div className="inspector-section-title">Page layout</div><div className="setting-row"><span>Paper size</span><strong>{isLetter ? "US Letter" : "A4"}</strong></div><div className="setting-row"><span>Orientation</span><strong>Portrait</strong></div><div className="setting-row"><span>Font family</span><strong>Times New Roman</strong></div><div className="setting-row"><span>Typography</span><strong>{activeId === "cover" ? "12–24 pt by field" : "12 pt"}</strong></div><div className="setting-row"><span>Layout</span><strong>{isLetter ? "Fixed positions" : "1.5 spacing"}</strong></div><div className="setting-row"><span>Alignment</span><strong>Justified</strong></div></div>
      <div className="inspector-section"><div className="inspector-section-title"><span>{isLetter ? "Page positioning" : "Page margins"}</span><LockKeyhole size={13} /></div>{isLetter ? <p className="setting-footnote">This page follows the uploaded US Letter reference with fixed element positions. The reference does not specify a separate numeric margin rule for it.</p> : <><div className="margin-diagram"><div className="margin-paper"><div className="margin-inner">TEXT AREA</div></div></div><div className="margin-values"><span>Left <b>1.5</b></span><span>Right <b>1.0</b></span><span>Top <b>1.25</b></span><span>Bottom <b>1.0</b></span></div><p className="setting-footnote">Margins shown are the SIET report-body instructions, not the cover-page measurements.</p></>}</div>
      <div className="inspector-section guidance-inspector"><div className="inspector-section-title">Section guidance</div><p>{activeSection.guidance || "Enter your details in the designated fields. Fixed institutional text and layout are maintained by the template."}</p></div>
      <div className="inspector-bottom"><div className="secure-icon"><LockKeyhole size={14} /></div><div><strong>Formatting is protected</strong><span>Fixed text and editable areas are separated in this prototype.</span></div></div>
    </aside></div>
    <button type="button" className={`mobile-backdrop${showSections ? " is-visible" : ""}`} aria-label="Close sections" tabIndex={showSections ? 0 : -1} onClick={() => setShowSections(false)} />
    {!showSections && <span className="mobile-swipe-edge" aria-hidden="true" />}
    {exporting && createPortal(
      <>
        <div className="pdf-export-overlay" role="status">Preparing PDF…</div>
        <PdfExportDocument
          rootRef={exportRootRef}
          sections={activeSectionList}
          metadata={metadata}
          documentTitle={DOCUMENT_TITLES[selectedDocument]}
          documentKind={selectedDocument}
          contentMap={contentMap}
          certImage={certImage}
          tocPages={tocPages}
          tocSources={tocSources}
          figurePages={figurePages}
          tablePages={tablePages}
          enableSectionBuilder
          onPageCount={updateChapterPageCount}
          onHeadingPages={updateHeadingPages}
        />
      </>,
      document.body,
    )}
  </main>;
}
// SIET_HEADING_DELETE_GUARD_V2

// SIET_HOVER_SECTION_CONTROLS_V3

// SIET_SECTION_DELETE_HOVER_CORRIDOR_V1: widened pointer corridor for section delete controls.

// SIET_PROTECTED_SECTION_NUMBER_ATOM_V1: immutable numeric tokens with editable heading titles.

// SIET_SECTION_SPECIFIC_PLACEHOLDERS_AND_SILENT_DELETE_V1: per-section placeholder context and immediate whole-section deletion.

// SIET_GENERIC_SECTION_PLACEHOLDER_AND_DELETE_TOKEN_FIX_V1: neutral paragraph hints and token-based section-control lookup.

// SIET_REMOVE_INSERT_PAGE_AND_MATCH_ACK_ABSTRACT_TOP_V1
