import { getAuthConfig } from "@/lib/auth/config";
import { protectedResourceMetadata } from "@/lib/auth/mcp-auth";

/**
 * RFC 9728 protected-resource metadata. Served at /.well-known/oauth-protected-resource and at the path-inserted form
 * /.well-known/oauth-protected-resource/api/mcp that clients derive from the MCP URL.
 */
export async function GET(_request: Request, context: { params: Promise<{ path?: string[] }> }): Promise<Response> {
  let config;
  try { config = getAuthConfig(); } catch { return new Response("Not found", { status: 404 }); }
  if (config.mode !== "oauth") return new Response("Not found", { status: 404 });
  const { path } = await context.params;
  const suffix = path?.length ? `/${path.join("/")}` : "";
  if (suffix !== "" && suffix !== new URL(config.mcpResource).pathname.replace(/\/+$/, "")) return new Response("Not found", { status: 404 });
  return Response.json(protectedResourceMetadata(config), { headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } });
}
