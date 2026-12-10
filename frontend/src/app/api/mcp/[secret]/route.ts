import { getAuthConfig } from "@/lib/auth/config";
import { isAuthorizedSecret } from "@/lib/mcp/auth";
import { signExportUrl } from "@/lib/auth/signed-url";
import { baseUrlFor } from "@/lib/mcp/base-url";
import { getDraftStore } from "@/lib/mcp/draft-store";
import { getExportManager } from "@/lib/mcp/export-jobs";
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
  const linkSecret = process.env.EXPORT_URL_SECRET && process.env.EXPORT_URL_SECRET.length >= 24 ? process.env.EXPORT_URL_SECRET : null;
  const base = baseUrlFor(request);
  return handleMcpRequest(request, {
    store: getDraftStore(),
    baseUrl: () => base,
    exports: getExportManager(),
    downloadUrl: linkSecret ? (exportId) => signExportUrl(linkSecret, base, exportId) : undefined,
  });
}

export { handle as GET, handle as POST, handle as DELETE };
