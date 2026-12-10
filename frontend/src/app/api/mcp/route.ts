import { getAuthConfig } from "@/lib/auth/config";
import { authenticateMcp } from "@/lib/auth/mcp-auth";
import { limiter } from "@/lib/auth/rate-limit";
import { signExportUrl } from "@/lib/auth/signed-url";
import { getDraftStore } from "@/lib/mcp/draft-store";
import { getExportManager } from "@/lib/mcp/export-jobs";
import { quotaFor } from "@/lib/mcp/quota";
import { handleMcpRequest } from "@/lib/mcp/server";

/**
 * Production MCP endpoint: https://<host>/api/mcp  (this exact URL, no secret, is what you give ChatGPT).
 * Every request must carry an OAuth access token issued by the configured identity provider for this resource;
 * otherwise 401 + WWW-Authenticate points the client at /.well-known/oauth-protected-resource.
 */
async function handle(request: Request): Promise<Response> {
  let config;
  try {
    config = getAuthConfig();
  } catch (error) {
    console.error("[mcp] configuration error", error);
    return new Response("The server is not configured.", { status: 503 });
  }
  if (config.mode !== "oauth") return new Response("Not found", { status: 404 });

  const auth = await authenticateMcp(request, config);
  if (auth instanceof Response) return auth;
  if (!limiter("mcp", config.requestsPerMinute, 60_000).take(auth.userId)) {
    return new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: { "Retry-After": "30", "Content-Type": "application/json" } });
  }

  const store = getDraftStore();
  return handleMcpRequest(request, {
    store,
    baseUrl: () => config.publicUrl,
    exports: getExportManager(),
    userId: auth.userId,
    quota: quotaFor(config, store, auth.userId),
    downloadUrl: (exportId) => signExportUrl(config.exportUrlSecret, config.publicUrl, exportId),
  });
}

export { handle as GET, handle as POST, handle as DELETE };
