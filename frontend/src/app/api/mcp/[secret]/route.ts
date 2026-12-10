import { getAuthConfig } from "@/lib/auth/config";
import { isAuthorizedSecret } from "@/lib/mcp/auth";
import { baseUrlFor } from "@/lib/mcp/base-url";
import { getDraftStore } from "@/lib/mcp/draft-store";
import { handleMcpRequest } from "@/lib/mcp/server";

/**
 * LOCAL DEVELOPMENT ONLY. Secret-in-URL connector (no accounts): https://<tunnel-host>/api/mcp/<MCP_SECRET>.
 * Answers 404 as soon as OIDC_ISSUER is set (production uses /api/mcp with OAuth instead).
 */
async function handle(request: Request, context: { params: Promise<{ secret: string }> }): Promise<Response> {
  let config;
  try { config = getAuthConfig(); } catch { return new Response("Not found", { status: 404 }); }
  if (config.mode !== "secret") return new Response("Not found", { status: 404 });
  const { secret } = await context.params;
  if (!isAuthorizedSecret(secret)) return new Response("Not found", { status: 404 });
  return handleMcpRequest(request, {
    store: getDraftStore(),
    baseUrl: () => baseUrlFor(request),
  });
}

export { handle as GET, handle as POST, handle as DELETE };
