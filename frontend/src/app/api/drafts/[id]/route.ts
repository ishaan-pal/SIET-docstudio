import { authorizeDraft } from "@/lib/auth/handlers";
import { DRAFT_ID_PATTERN, getDraftStore } from "@/lib/mcp/draft-store";
import { DOCUMENT_TITLES, toBrowserDraft } from "@/lib/mcp/draft-model";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const notFound = () => Response.json({ error: "Not found" }, { status: 404, headers: HEADERS });

/**
 * The draft in the exact shape the editor keeps in localStorage.
 * Only its signed-in owner may read a draft. Ownerless and other-user drafts are indistinguishable from missing drafts.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  if (!DRAFT_ID_PATTERN.test(id)) return notFound();
  const draft = await getDraftStore().get(id);
  if (!draft) return notFound();
  const access = await authorizeDraft(request, draft);
  if (access === "unauthenticated") return Response.json({ error: "Sign in required" }, { status: 401, headers: HEADERS });
  if (access !== "ok") return notFound();
  return Response.json({ kind: draft.kind, title: DOCUMENT_TITLES[draft.kind], updatedAt: draft.updatedAt, draft: toBrowserDraft(draft) }, { headers: HEADERS });
}
