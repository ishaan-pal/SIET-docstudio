import { authorizeDraft } from "@/lib/auth/handlers";
import { DatabaseConfigError, DraftConflictError, DraftNotFoundError, DRAFT_ID_PATTERN, getDraftStore, MAX_DRAFT_BYTES } from "@/lib/mcp/draft-store";
import { DOCUMENT_TITLES, toBrowserDraft, type BrowserDraft } from "@/lib/mcp/draft-model";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const notFound = () => Response.json({ error: "Not found" }, { status: 404, headers: HEADERS });

/**
 * The draft in the exact shape the editor keeps in localStorage.
 * Only its signed-in owner may read a draft. Ownerless and other-user drafts are indistinguishable from missing drafts.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  if (!DRAFT_ID_PATTERN.test(id)) return notFound();
  let draft;
  try { draft = await getDraftStore().get(id); }
  catch (error) {
    if (error instanceof DatabaseConfigError) return Response.json({ error: error.message }, { status: 503, headers: HEADERS });
    throw error;
  }
  if (!draft) return notFound();
  const access = await authorizeDraft(request, draft);
  if (access === "unauthenticated") return Response.json({ error: "Sign in required" }, { status: 401, headers: HEADERS });
  if (access !== "ok") return notFound();
  return Response.json({ kind: draft.kind, title: DOCUMENT_TITLES[draft.kind], updatedAt: draft.updatedAt, version: draft.version, draft: toBrowserDraft(draft) }, { headers: HEADERS });
}

function validBrowserDraft(value: unknown): value is BrowserDraft {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const draft = value as Record<string, unknown>;
  const metadata = draft.metadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const fields = ["projectTitle", "documentLabel", "studentName", "rollNumber", "supervisorName", "department", "batchYear", "certification", "certificatePage"];
  if (!fields.every((field) => typeof (metadata as Record<string, unknown>)[field] === "string")) return false;
  if (typeof draft.chapterLayout !== "string") return false;
  if (!draft.contentMap || typeof draft.contentMap !== "object" || Array.isArray(draft.contentMap) || !Object.values(draft.contentMap).every((v) => typeof v === "string")) return false;
  if (!draft.chapterPageCounts || typeof draft.chapterPageCounts !== "object" || Array.isArray(draft.chapterPageCounts)) return false;
  if (!Object.values(draft.chapterPageCounts).every((v) => Number.isInteger(v) && Number(v) >= 1)) return false;
  if (!draft.headingPages || typeof draft.headingPages !== "object" || Array.isArray(draft.headingPages)) return false;
  return Object.values(draft.headingPages).every((pages) => pages && typeof pages === "object" && !Array.isArray(pages) && Object.values(pages).every((v) => Number.isInteger(v) && Number(v) >= 1));
}

/** Authenticated editor autosave. `version` is a compare-and-swap revision. */
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  if (!DRAFT_ID_PATTERN.test(id)) return notFound();
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_DRAFT_BYTES + 32_000) return Response.json({ error: "This document is too large to save (limit 4 MB)." }, { status: 413, headers: HEADERS });
  let input: unknown;
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_DRAFT_BYTES + 32_000) return Response.json({ error: "This document is too large to save (limit 4 MB)." }, { status: 413, headers: HEADERS });
    input = JSON.parse(raw);
  } catch { return Response.json({ error: "Invalid JSON request." }, { status: 400, headers: HEADERS }); }
  if (!input || typeof input !== "object" || Array.isArray(input)) return Response.json({ error: "Invalid save request." }, { status: 400, headers: HEADERS });
  const body = input as Record<string, unknown>;
  if (!Number.isInteger(body.version) || Number(body.version) < 1 || !validBrowserDraft(body.draft)) return Response.json({ error: "The document structure is invalid." }, { status: 400, headers: HEADERS });
  if (Buffer.byteLength(JSON.stringify(body.draft)) > MAX_DRAFT_BYTES) return Response.json({ error: "This document is too large to save (limit 4 MB)." }, { status: 413, headers: HEADERS });

  const store = getDraftStore();
  let existing;
  try { existing = await store.get(id); }
  catch (error) {
    if (error instanceof DatabaseConfigError) return Response.json({ error: error.message }, { status: 503, headers: HEADERS });
    throw error;
  }
  if (!existing || !existing.ownerId) return notFound();
  const access = await authorizeDraft(request, existing);
  if (access === "unauthenticated") return Response.json({ error: "Sign in required" }, { status: 401, headers: HEADERS });
  if (access !== "ok") return notFound();
  const browserDraft = body.draft as BrowserDraft;
  try {
    const updated = await store.update(id, (draft) => {
      draft.metadata = browserDraft.metadata;
      draft.contentMap = browserDraft.contentMap;
      draft.chapterPageCounts = browserDraft.chapterPageCounts;
      draft.headingPages = browserDraft.headingPages;
      draft.chapterLayout = browserDraft.chapterLayout;
    }, Number(body.version));
    return Response.json({ version: updated.version, updatedAt: updated.updatedAt }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof DatabaseConfigError) return Response.json({ error: error.message }, { status: 503, headers: HEADERS });
    if (error instanceof DraftConflictError) return Response.json({ error: error.message }, { status: 409, headers: HEADERS });
    if (error instanceof DraftNotFoundError) return notFound();
    throw error;
  }
}
