import { DRAFT_ID_PATTERN, getDraftStore } from "@/lib/mcp/draft-store";
import { DOCUMENT_TITLES, toBrowserDraft } from "@/lib/mcp/draft-model";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

/** The draft in the exact shape the editor keeps in localStorage. The unguessable id is the only credential (until Phase 3). */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  if (!DRAFT_ID_PATTERN.test(id)) return Response.json({ error: "Not found" }, { status: 404, headers: HEADERS });
  const draft = await getDraftStore().get(id);
  if (!draft) return Response.json({ error: "Not found" }, { status: 404, headers: HEADERS });
  return Response.json(
    { kind: draft.kind, title: DOCUMENT_TITLES[draft.kind], updatedAt: draft.updatedAt, draft: toBrowserDraft(draft) },
    { headers: HEADERS },
  );
}
