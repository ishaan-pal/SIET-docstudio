import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { DocumentKind } from "../document-structure";
import {
  ContentError,
  buildAbbreviationsHtml,
  buildAbstract,
  buildAcknowledgements,
  buildChapterHtml,
  buildReferencesHtml,
  estimatePages,
  highestCaptionIndex,
  highestSectionIndex,
  htmlToPlainText,
  isMediaBlock,
  sectionPlainText,
  wordCount,
  type BlockInput,
  type RenderedImage,
} from "./content-builders";
import { renderBlockImage } from "./media";
import {
  COVER_FIELDS,
  DOCUMENT_KINDS,
  DOCUMENT_TITLES,
  certificationModeFor,
  certificatePageOn,
  chapterInfo,
  newDraft,
  sectionsFor,
  type StoredDraft,
} from "./draft-model";
import { DRAFT_ID_PATTERN, DraftNotFoundError, newDraftId, type DraftStore } from "./draft-store";
import { ExportBusyError, type ExportJob, type ExportService } from "./export-jobs";

export type ToolContext = {
  store: DraftStore;
  baseUrl: () => string;
  /** Present when headless PDF export is available (Phase 2); the export tools are only registered then. */
  exports?: ExportService;
  /** How long export_pdf waits for the PDF before answering "still running" (default 25 s). */
  exportWaitMs?: number;
  /** Signed-in account (oauth mode). Drafts are only visible to their owner; null in local secret mode. */
  userId?: string | null;
  quota?: { beforeCreate(): Promise<void>; beforeExport(): void };
  /** Builds the (signed) download link of a finished export. */
  downloadUrl?: (exportId: string) => string;
};

class ToolError extends Error {}

type ToolResult = { content: Array<{ type: "text"; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean };

const ok = (data: Record<string, unknown>): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data });
const fail = (message: string): ToolResult => ({ isError: true, content: [{ type: "text", text: message }] });

/** Runs a tool body, turning expected problems into readable tool errors instead of protocol errors. */
async function guarded(body: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof ToolError || error instanceof ContentError || error instanceof DraftNotFoundError) return fail(error.message);
    console.error("[mcp] unexpected tool error", error);
    return fail("Unexpected server error. Nothing was changed; try again.");
  }
}

const documentId = z.string().regex(DRAFT_ID_PATTERN, "Use the documentId returned by create_document.").describe("The documentId returned by create_document.");
const shortText = (label: string, max = 300) => z.string().trim().max(max, `${label} is too long (max ${max} characters).`);

const chartSchema = z.object({
  kind: z.enum(["bar", "line", "pie"]),
  labels: z.array(z.string().max(40)).min(1).max(12).describe("Category / x-axis labels, 1-12."),
  series: z
    .array(z.object({ name: z.string().max(40), values: z.array(z.number()).min(1).max(12).describe("One number per label, same order.") }))
    .min(1)
    .max(4)
    .describe("1-4 data series (a pie chart takes exactly one)."),
  xAxisTitle: z.string().max(60).optional(),
  yAxisTitle: z.string().max(60).optional().describe("Include the unit, e.g. 'Accuracy (%)'."),
});

const blockSchema = z.object({
  type: z
    .enum(["paragraph", "bullets", "numbered", "table", "chart", "diagram", "figure_placeholder"])
    .describe(
      "paragraph: text in `text`. bullets / numbered: list in `items`. " +
        "table: comparison or data grid (`caption`, `header`, `rows`). chart: numeric data as bar/line/pie (`caption`, `chart`). " +
        "diagram: architecture / flow / sequence / ER / class diagram as Mermaid (`caption`, `mermaid`). " +
        "figure_placeholder: a screenshot or photo the author must add later (`caption`, `note`).",
    ),
  text: z.string().max(8000).optional().describe("Paragraph text. Plain text; **bold** and *italic* are the only markup. No HTML. {{ref:id}} becomes 'Table 2.1' / 'Figure 2.3'."),
  items: z.array(z.string().max(2000)).max(60).optional().describe("List items (same inline markup as text). Only for bullets / numbered."),
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,30}$/).optional().describe("Short id for a table/chart/diagram/placeholder, e.g. 'accuracy'. Cite it in any paragraph of the same call as {{ref:accuracy}}."),
  caption: z.string().max(200).optional().describe("Caption WITHOUT 'Table 1.1:' / 'Figure 2:'; numbering is automatic. Required for table, chart, diagram, figure_placeholder."),
  header: z.array(z.string().max(200)).max(8).optional().describe("Table: column names (1-8)."),
  rows: z.array(z.array(z.string().max(300)).max(8)).max(40).optional().describe("Table: rows (1-40); every row has exactly as many cells as the header."),
  chart: chartSchema.optional(),
  mermaid: z.string().max(4000).optional().describe("Diagram: Mermaid source such as 'flowchart TD\\n A[Input] --> B[Embed]'. No code fences."),
  note: z.string().max(200).optional().describe("Placeholder: what image the author should insert, e.g. 'Screenshot of the login page'."),
});

const sectionSchema = z.object({
  title: shortText("A section title", 200).min(1).describe("Section heading WITHOUT a number: write 'Background', not '1.1 Background'. Numbers are added automatically."),
  blocks: z.array(blockSchema).min(1).max(60).describe("Content of the section, in order."),
});

function linkFor(ctx: ToolContext, draft: StoredDraft): string {
  return `${ctx.baseUrl().replace(/\/+$/, "")}/import/${draft.id}`;
}

async function load(ctx: ToolContext, id: string): Promise<StoredDraft> {
  const draft = await ctx.store.get(id);
  // Someone else's draft looks exactly like a missing one.
  const visible = draft && (ctx.userId ? draft.ownerId === ctx.userId : !draft.ownerId);
  if (!draft || !visible) throw new ToolError("No document with that id. Call create_document first, or check the documentId.");
  return draft;
}

/* --------------------------------------- status --------------------------------------- */

type SectionState = "filled" | "empty" | "partial" | "automatic" | "needs_upload" | "not_used";

function buildStatus(draft: StoredDraft) {
  const sections = sectionsFor(draft.kind);
  const warnings: string[] = [];
  const missing: string[] = [];
  const meta = draft.metadata;
  const missingCover = COVER_FIELDS.filter((field) => !meta[field].trim());
  const certOn = certificatePageOn(draft);

  const rows = sections.map((section) => {
    let state: SectionState;
    let detail = "";
    const stored = draft.contentMap[section.id];
    switch (section.id) {
      case "cover":
        state = missingCover.length === 0 ? "filled" : missingCover.length === COVER_FIELDS.length ? "empty" : "partial";
        if (missingCover.length) detail = `missing: ${missingCover.join(", ")}`;
        break;
      case "declaration":
        state = "automatic";
        detail = "Built from the cover details.";
        break;
      case "certificate":
        state = certOn ? "needs_upload" : "not_used";
        detail = certOn ? "A scanned certificate image must be uploaded in the editor (not possible through this connector yet)." : "Not part of this document.";
        break;
      case "toc":
      case "figures":
      case "tables":
        state = "automatic";
        detail = "Generated from the chapters. Page numbers are exact once each chapter has been opened in the editor.";
        break;
      default: {
        const text = sectionPlainText(section.id, stored);
        const words = wordCount(text);
        state = words > 0 ? "filled" : "empty";
        if (words > 0) detail = `${words} words`;
        if (section.id.startsWith("chapter") && stored) {
          const headings = (stored.match(/<h2\b/gi) ?? []).length;
          detail = `${words} words, ${headings} numbered section${headings === 1 ? "" : "s"}; about ${draft.chapterPageCounts[section.id] ?? 1} page(s) (estimate until opened in the editor)`;
        }
        if (section.id === "references" && stored) {
          const entries = (stored.match(/<p\b/gi) ?? []).length;
          detail = `${entries} reference${entries === 1 ? "" : "s"}`;
        }
        if (section.id === "abbreviations" && state === "empty") detail = "optional";
      }
    }
    const required = !["declaration", "certificate", "toc", "figures", "tables", "abbreviations"].includes(section.id);
    if (required && state !== "filled") missing.push(section.id);
    return { id: section.id, label: section.label, group: section.group, state, detail };
  });

  for (const section of sections) {
    const html = draft.contentMap[section.id] ?? "";
    const count = (html.match(/alt="Placeholder:/g) ?? []).length;
    if (count) warnings.push(`${section.label}: ${count} image placeholder${count === 1 ? "" : "s"} must be replaced with the real image in the editor.`);
  }

  if (certOn) warnings.push("Certificate page: upload the scanned image in the editor before exporting the PDF.");
  if (certificationModeFor(draft.kind) === "required") warnings.push("The supervisor certification block on the declaration page is added automatically.");
  if (draft.kind === "synopsis" || draft.kind === "project-report") {
    const placeholder = (draft.contentMap.references ?? "").includes("Add your first reference");
    if (placeholder) warnings.push("References still contain the starter placeholder text.");
  }
  return { sections: rows, missingSections: missing, warnings, readyForReview: missing.length === 0 };
}

/* ---------------------------------------- tools ---------------------------------------- */

export function registerDocStudioTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "list_document_types",
    {
      title: "List SIET document types",
      description:
        "Use this first to see which SIET document types can be created (project-report, seminar-report, synopsis, practical-file), " +
        "their chapters (ids chapter1, chapter2, ...) and the formatting rules. Read-only.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      guarded(async () =>
        ok({
          documentTypes: DOCUMENT_KINDS.map((kind) => ({
            kind,
            title: DOCUMENT_TITLES[kind],
            referencesPageName: kind === "synopsis" ? "Bibliography" : "References",
            chapters: chapterInfo(kind),
            certificateImageRequired: kind === "seminar-report" || kind === "practical-file",
          })),
          rules: [
            "Section numbers (1.1, 1.2, ...) are added automatically: never type them in titles.",
            "Reference numbers ([1], [2], ...) are added automatically: never type them.",
            "Content is plain text with **bold** and *italic* only; no HTML.",
            "Tables, charts, Mermaid diagrams and image placeholders can be written as blocks in set_chapter_content; captions and numbers (Table 2.1, Figure 3.2) are automatic.",
            "Real screenshots/photos and the certificate scan cannot be sent through this connector: use figure_placeholder and the user replaces them in the editor.",
            "Table of contents, list of figures, list of tables and the declaration page are generated automatically.",
          ],
        }),
      ),
  );

  server.registerTool(
    "create_document",
    {
      title: "Create a SIET document draft",
      description:
        "Use this to start a new SIET document draft of one type. Returns a documentId used by every other tool and a link where the " +
        "user opens the draft in the DocStudio editor. Creating a draft never touches the user's existing drafts.",
      inputSchema: {
        kind: z.enum(DOCUMENT_KINDS).describe("Document type, from list_document_types."),
        projectTitle: shortText("projectTitle").optional().describe("Optional. Title shown on the cover page."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ kind, projectTitle }) =>
      guarded(async () => {
        await ctx.quota?.beforeCreate();
        const draft = newDraft(newDraftId(), kind as DocumentKind);
        if (ctx.userId) draft.ownerId = ctx.userId;
        if (projectTitle) draft.metadata.projectTitle = projectTitle;
        await ctx.store.create(draft);
        return ok({
          documentId: draft.id,
          kind: draft.kind,
          title: DOCUMENT_TITLES[draft.kind],
          editorLink: linkFor(ctx, draft),
          chapters: chapterInfo(draft.kind),
          nextSteps: [
            "set_cover_metadata (title, student, roll number, supervisor, department, batch year)",
            "set_front_matter for acknowledgements and abstract",
            "set_chapter_content for each chapter",
            "set_references",
            "get_document_status, then give the user the editor link",
          ],
        });
      }),
  );

  server.registerTool(
    "set_cover_metadata",
    {
      title: "Set cover page details",
      description:
        "Use this to set or change the cover page details (they also fill the declaration and acknowledgement pages). " +
        "Only the fields you pass are changed. Overwrites the previous value of each passed field.",
      inputSchema: {
        documentId,
        projectTitle: shortText("projectTitle").optional().describe("Title of the project / seminar / practical file."),
        studentName: shortText("studentName", 120).optional(),
        rollNumber: shortText("rollNumber", 40).optional().describe("University roll number, e.g. 2023078037."),
        supervisorName: shortText("supervisorName", 120).optional().describe("Include the title as it should print, e.g. 'MS. DEEKSHA KANWAL'."),
        department: shortText("department", 120).optional().describe("Branch, e.g. 'Computer Science'. Printed in brackets under the degree name."),
        batchYear: shortText("batchYear", 20).optional().describe("Batch years, e.g. '2023-2027'."),
        certification: z.enum(["on", "off"]).optional().describe("Practical file only: add the supervisor certification section."),
        certificatePage: z.enum(["on", "off"]).optional().describe("Practical file only: include the certificate page."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ documentId: id, ...fields }) =>
      guarded(async () => {
        const entries = Object.entries(fields).filter(([, value]) => value !== undefined) as Array<[string, string]>;
        if (entries.length === 0) throw new ToolError("Pass at least one field to change.");
        await load(ctx, id);
        const draft = await ctx.store.update(id, (current) => {
          for (const [key, value] of entries) (current.metadata as Record<string, string>)[key] = value;
          current.metadata.documentLabel = DOCUMENT_TITLES[current.kind];
        });
        return ok({
          documentId: id,
          cover: Object.fromEntries(COVER_FIELDS.map((field) => [field, draft.metadata[field]])),
          stillMissing: COVER_FIELDS.filter((field) => !draft.metadata[field].trim()),
        });
      }),
  );

  server.registerTool(
    "set_front_matter",
    {
      title: "Set acknowledgements, abstract or abbreviations",
      description:
        "Use this to write one front-matter page. section=acknowledgements needs `paragraphs` (max about 350 words, one page). " +
        "section=abstract needs `paragraphs` (about 100-150 words) and `keywords` (1-7). section=abbreviations needs `abbreviations`. " +
        "Replaces the page's previous content. The declaration, table of contents and lists are automatic and cannot be set.",
      inputSchema: {
        documentId,
        section: z.enum(["acknowledgements", "abstract", "abbreviations"]),
        paragraphs: z.array(z.string().max(4000)).max(20).optional().describe("Plain-text paragraphs (acknowledgements, abstract)."),
        keywords: z.array(z.string().max(60)).max(7).optional().describe("Abstract only: 1-7 keywords."),
        abbreviations: z.array(z.object({ abbreviation: z.string().max(30), meaning: z.string().max(200) })).max(80).optional().describe("Abbreviations only."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ documentId: id, section, paragraphs, keywords, abbreviations }) =>
      guarded(async () => {
        await load(ctx, id);
        let value: string;
        let warnings: string[] = [];
        let summary: Record<string, unknown> = {};
        if (section === "acknowledgements") {
          if (!paragraphs) throw new ToolError('section "acknowledgements" needs "paragraphs".');
          const built = buildAcknowledgements(paragraphs);
          value = built.value; warnings = built.warnings; summary = { words: built.words };
        } else if (section === "abstract") {
          if (!paragraphs || !keywords) throw new ToolError('section "abstract" needs both "paragraphs" and "keywords".');
          const built = buildAbstract(paragraphs, keywords);
          value = built.value; warnings = built.warnings; summary = { words: built.words, keywords: keywords.length };
        } else {
          if (!abbreviations) throw new ToolError('section "abbreviations" needs "abbreviations".');
          const built = buildAbbreviationsHtml(abbreviations);
          value = built.html; summary = { entries: built.count };
        }
        await ctx.store.update(id, (draft) => { draft.contentMap[section] = value; });
        return ok({ documentId: id, section, saved: true, ...summary, warnings });
      }),
  );

  server.registerTool(
    "set_chapter_content",
    {
      title: "Write a chapter",
      description:
        "Use this to write or extend one chapter. Give numbered sections (title + blocks); headings are numbered automatically (chapter 2 -> 2.1, 2.2, ...). " +
        "mode=replace (default) replaces the whole chapter; mode=append adds sections after the existing ones. " +
        "Besides paragraphs and lists, blocks can be a table (comparisons, parameters, results), a chart (bar/line/pie of numbers), a diagram (Mermaid: architecture, flow, sequence, ER) " +
        "or a figure_placeholder (screenshots/photos the author adds later). Add them where they genuinely help, usually 1-3 per chapter, and refer to them in the text with {{ref:id}}. " +
        "Chart only numbers the user supplied or that are clearly illustrative: never invent experimental results. Table/figure numbers and captions are automatic and returned in `captions`. " +
        "Use the chapter ids from create_document / list_document_types. Plain text with **bold** and *italic*; no HTML.",
      inputSchema: {
        documentId,
        chapterId: z.string().regex(/^chapter\d{1,2}$/).describe("e.g. chapter1."),
        sections: z.array(sectionSchema).min(1).max(20),
        mode: z.enum(["replace", "append"]).optional().describe("Default replace."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ documentId: id, chapterId, sections, mode }) =>
      guarded(async () => {
        const existing = await load(ctx, id);
        const chapters = chapterInfo(existing.kind);
        const chapter = chapters.find((candidate) => candidate.id === chapterId);
        if (!chapter) throw new ToolError(`"${chapterId}" is not a chapter of a ${DOCUMENT_TITLES[existing.kind]}. Valid chapters: ${chapters.map((c) => `${c.id} (${c.title})`).join(", ")}.`);

        const append = mode === "append";

        // Pictures are rendered first, outside the draft lock (a diagram can take a few seconds).
        const images = new WeakMap<BlockInput, RenderedImage>();
        let pictures = 0;
        for (const section of sections as Array<{ title: string; blocks: BlockInput[] }>) {
          for (const block of section.blocks) {
            if (!isMediaBlock(block) || block.type === "table") continue;
            if (++pictures > 8) throw new ToolError("At most 8 charts / diagrams / placeholders per call; split the chapter into several calls.");
            const image = await renderBlockImage(block);
            if (image) images.set(block, image);
          }
        }

        let built!: ReturnType<typeof buildChapterHtml>;
        let finalHtml = "";
        // Read-modify-write inside the store's per-draft lock: parallel appends must not overwrite each other.
        await ctx.store.update(id, (draft) => {
          const previous = append ? (draft.contentMap[chapterId] ?? "") : "";
          built = buildChapterHtml(chapter.number, sections as Array<{ title: string; blocks: BlockInput[] }>, {
            startIndex: append ? highestSectionIndex(previous, chapter.number) : 0,
            startTable: append ? highestCaptionIndex(previous, chapter.number, "table") : 0,
            startFigure: append ? highestCaptionIndex(previous, chapter.number, "figure") : 0,
            images,
          });
          finalHtml = previous + built.html;
          if (finalHtml.length > 900_000) throw new ToolError("The chapter would exceed the size limit (about 900 KB including pictures).");
          draft.contentMap[chapterId] = finalHtml;
          if (JSON.stringify(draft.contentMap).length > 3_500_000) throw new ToolError("The document would exceed the size the browser editor can store (about 3.5 MB with pictures). Use fewer or simpler pictures.");
          draft.chapterPageCounts[chapterId] = estimatePages(finalHtml);
          delete draft.headingPages[chapterId]; // measured again when the chapter is opened in the editor
        });
        const html = finalHtml;
        return ok({
          documentId: id,
          chapterId,
          chapterTitle: chapter.title,
          mode: append ? "append" : "replace",
          addedHeadings: built.headings,
          captions: built.captions,
          words: wordCount(htmlToPlainText(html)),
          estimatedPages: estimatePages(html),
          warnings: built.warnings,
        });
      }),
  );

  server.registerTool(
    "set_references",
    {
      title: "Set references / bibliography",
      description:
        "Use this to write the References page (Bibliography for a synopsis). One string per reference, complete citation text, " +
        "WITHOUT numbers: the editor numbers entries [1], [2], ... automatically in the order given. mode=replace (default) or append.",
      inputSchema: {
        documentId,
        entries: z.array(z.string().max(2000)).min(1).max(200),
        mode: z.enum(["replace", "append"]).optional().describe("Default replace."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ documentId: id, entries, mode }) =>
      guarded(async () => {
        await load(ctx, id);
        const built = buildReferencesHtml(entries);
        let html = "";
        await ctx.store.update(id, (draft) => {
          html = (mode === "append" ? (draft.contentMap.references ?? "") : "") + built.html;
          draft.contentMap.references = html;
        });
        return ok({ documentId: id, saved: true, totalEntries: (html.match(/<p\b/gi) ?? []).length, addedEntries: built.count, warnings: built.warnings });
      }),
  );

  server.registerTool(
    "get_document_status",
    {
      title: "Check document progress",
      description:
        "Use this to see which sections are filled, which are still missing, and warnings (for example the certificate image that must be uploaded in the editor). " +
        "Read-only. Call it before telling the user the document is ready.",
      inputSchema: { documentId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ documentId: id }) =>
      guarded(async () => {
        const draft = await load(ctx, id);
        return ok({
          documentId: draft.id,
          kind: draft.kind,
          title: DOCUMENT_TITLES[draft.kind],
          projectTitle: draft.metadata.projectTitle,
          updatedAt: draft.updatedAt,
          ...buildStatus(draft),
          editorLink: linkFor(ctx, draft),
        });
      }),
  );

  server.registerTool(
    "get_editor_link",
    {
      title: "Get the link to open the draft",
      description:
        "Use this when the user wants to open, review, add tables/images, or export the PDF of the draft. Returns a private link; " +
        "DocStudio asks before replacing a draft of the same type already stored in that browser. Read-only.",
      inputSchema: { documentId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ documentId: id }) =>
      guarded(async () => {
        const draft = await load(ctx, id);
        return ok({
          documentId: id,
          editorLink: linkFor(ctx, draft),
          note: "Anyone with this link can open the draft. In the editor use Export PDF. Page numbers in the table of contents become exact after each chapter has been opened once.",
        });
      }),
  );

  if (ctx.exports) registerExportTools(server, ctx, ctx.exports);
}

function exportPayload(ctx: ToolContext, job: ExportJob) {
  const base = ctx.baseUrl().replace(/\/+$/, "");
  return {
    documentId: job.documentId,
    exportId: job.exportId,
    status: job.state,
    ...(job.state === "done" ? { downloadUrl: `${base}/api/exports/${job.exportId}`, fileName: job.fileName, sizeKB: Math.round((job.bytes ?? 0) / 1024) } : {}),
    ...(job.state === "failed" ? { error: job.error } : {}),
    hint:
      job.state === "done" ? "Give the user the downloadUrl (it expires after about 15 minutes)."
      : job.state === "failed" ? "Tell the user the error. If it is a layout or setup problem, ask them to open the editor link and use Export PDF there."
      : "Still working. Wait a few seconds, then call get_export_status.",
  };
}

function registerExportTools(server: McpServer, ctx: ToolContext, exports: ExportService): void {
  server.registerTool(
    "export_pdf",
    {
      title: "Export the document as a PDF",
      description:
        "Use this when the user wants the finished PDF. It opens the document in the DocStudio editor on the server and exports it exactly like the Export PDF button. " +
        "Takes about 15-60 seconds: if the answer is status 'queued' or 'running', wait a few seconds and call get_export_status. " +
        "Exporting an unchanged document again returns the previous PDF. Incomplete documents can be exported; check get_document_status first.",
      inputSchema: { documentId },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ documentId: id }) =>
      guarded(async () => {
        const draft = await load(ctx, id);
        let job: ExportJob;
        try {
          if (exports.wouldStart(draft)) ctx.quota?.beforeExport();
          job = exports.request(draft);
        } catch (error) {
          if (error instanceof ExportBusyError) throw new ToolError(error.message);
          throw error;
        }
        job = await exports.waitFor(job, ctx.exportWaitMs ?? 25_000);
        const missing = buildStatus(draft).missingSections;
        return ok({ ...exportPayload(ctx, job), ...(missing.length ? { warning: `Sections still empty: ${missing.join(", ")}` } : {}) });
      }),
  );

  server.registerTool(
    "get_export_status",
    {
      title: "Check a PDF export",
      description: "Use this after export_pdf returned queued/running to see whether the PDF is ready and get its download link. Read-only.",
      inputSchema: { documentId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ documentId: id }) =>
      guarded(async () => {
        await load(ctx, id);
        let job = exports.latestFor(id);
        if (!job) throw new ToolError("No export has been started for this document in this server session. Call export_pdf.");
        job = await exports.waitFor(job, Math.min(ctx.exportWaitMs ?? 25_000, 15_000));
        return ok(exportPayload(ctx, job));
      }),
  );
}
