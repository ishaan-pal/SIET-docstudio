import { isAuthorizedSecret } from "@/lib/mcp/auth";
import { baseUrlFor } from "@/lib/mcp/base-url";
import { getDraftStore } from "@/lib/mcp/draft-store";
import { getExportManager } from "@/lib/mcp/export-jobs";
import { handleMcpRequest } from "@/lib/mcp/server";

/**
 * Remote MCP endpoint (Streamable HTTP, stateless). Add this URL as a custom connector in ChatGPT:
 *   https://<public-host>/api/mcp/<MCP_SECRET>
 * Any wrong secret answers 404, so the endpoint is indistinguishable from a missing route.
 */
async function handle(request: Request, context: { params: Promise<{ secret: string }> }): Promise<Response> {
  const { secret } = await context.params;
  if (!isAuthorizedSecret(secret)) return new Response("Not found", { status: 404 });
  return handleMcpRequest(request, { store: getDraftStore(), baseUrl: () => baseUrlFor(request), exports: getExportManager() });
}

export { handle as GET, handle as POST, handle as DELETE };
