import type { OAuthConfig } from "./config";
import { verifyAccessToken } from "./oidc";

/** MCP endpoint = OAuth 2.1 protected resource (RFC 9728 metadata, RFC 6750 bearer challenges). */

export function metadataUrl(config: OAuthConfig): string {
  const path = new URL(config.mcpResource).pathname.replace(/\/+$/, "");
  return `${new URL(config.mcpResource).origin}/.well-known/oauth-protected-resource${path}`;
}

export function protectedResourceMetadata(config: OAuthConfig) {
  return {
    resource: config.mcpResource,
    authorization_servers: [config.issuer],
    bearer_methods_supported: ["header"],
    resource_name: "SIET DocStudio",
  };
}

function challenge(config: OAuthConfig, status: 401 | 403, error?: "invalid_token"): Response {
  const parts = [`resource_metadata="${metadataUrl(config)}"`];
  if (error) parts.push(`error="${error}"`);
  return new Response(JSON.stringify({ error: status === 401 ? "unauthorized" : "forbidden" }), {
    status,
    headers: { "WWW-Authenticate": `Bearer ${parts.join(", ")}`, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** The authenticated user's id (`sub`), or the 401/403 response to send back. */
export async function authenticateMcp(request: Request, config: OAuthConfig): Promise<{ userId: string } | Response> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+([A-Za-z0-9\-._~+/]+=*)$/.exec(header);
  if (!match) return challenge(config, 401);
  try {
    const { sub } = await verifyAccessToken(config, match[1]);
    if (config.allowedUserIds && !config.allowedUserIds.has(sub)) return challenge(config, 403);
    return { userId: sub };
  } catch {
    return challenge(config, 401, "invalid_token");
  }
}
