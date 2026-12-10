import { createHmac } from "node:crypto";

/**
 * Two modes:
 *  - "secret": Phase 1/2 behaviour for local development (secret in the connector URL, drafts reachable by their random id).
 *  - "oauth":  production. Selected by setting OIDC_ISSUER. DocStudio is an OAuth *resource server* for the MCP endpoint and an
 *              OpenID Connect *relying party* for browser sign-in, both against the same identity provider (the authorization
 *              server), so a person has the same `sub` in ChatGPT and in the browser.
 */
export class ConfigError extends Error {}

export type OAuthConfig = {
  mode: "oauth";
  /** Exact issuer identifier. Compared byte-for-byte with provider metadata, `iss` claims and the RFC 9207 `iss` parameter. Never normalize. */
  issuer: string;
  clientId: string;
  clientSecret?: string;
  /** Public origin of this app, e.g. https://docs.example.com (no trailing slash). */
  publicUrl: string;
  /** Canonical identifier of the MCP server: ChatGPT sends it as `resource`, and access tokens must carry it as `aud`. */
  mcpResource: string;
  sessionSecret: Uint8Array;
  exportUrlSecret: Uint8Array;
  allowedUserIds: ReadonlySet<string> | null;
  maxDraftsPerUser: number;
  exportsPerHour: number;
  requestsPerMinute: number;
};
export type SecretConfig = { mode: "secret"; publicUrl?: string; maxDraftsPerUser: number; exportsPerHour: number; requestsPerMinute: number };
export type AuthConfig = OAuthConfig | SecretConfig;

const isLoopback = (url: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

function requireUrl(name: string, value: string | undefined, allowPath: boolean): URL {
  if (!value) throw new ConfigError(`${name} is not set.`);
  let url: URL;
  try { url = new URL(value); } catch { throw new ConfigError(`${name} is not a valid URL.`); }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url))) throw new ConfigError(`${name} must be an https:// URL (http is only allowed for localhost).`);
  if (!allowPath && (url.pathname !== "/" || url.search || url.hash)) throw new ConfigError(`${name} must be an origin without a path.`);
  return url;
}

/** Returns the issuer exactly as configured (only surrounding whitespace removed). Used for every comparison. */
function requireIssuer(value: string | undefined): string {
  const raw = value?.trim();
  requireUrl("OIDC_ISSUER", raw, true); // https (or loopback http), valid URL
  if (raw!.includes("?") || raw!.includes("#")) throw new ConfigError("OIDC_ISSUER must not contain a query or fragment.");
  return raw!;
}

const intEnv = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export function getAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const limits = {
    maxDraftsPerUser: intEnv(env.MAX_DRAFTS_PER_USER, 50),
    exportsPerHour: intEnv(env.EXPORTS_PER_HOUR, 10),
    requestsPerMinute: intEnv(env.REQUESTS_PER_MINUTE, 120),
  };
  if (!env.OIDC_ISSUER) return { mode: "secret", publicUrl: env.APP_BASE_URL?.replace(/\/+$/, ""), ...limits };

  const issuer = requireIssuer(env.OIDC_ISSUER);
  const publicUrl = requireUrl("APP_BASE_URL", env.APP_BASE_URL, false).origin;
  if (!env.OIDC_CLIENT_ID) throw new ConfigError("OIDC_CLIENT_ID is not set.");
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) throw new ConfigError("AUTH_SECRET must be at least 32 characters (try: openssl rand -hex 32).");
  const mcpResource = env.MCP_RESOURCE ? requireUrl("MCP_RESOURCE", env.MCP_RESOURCE, true).toString().replace(/\/+$/, "") : `${publicUrl}/api/mcp`;
  const derive = (label: string) => new Uint8Array(createHmac("sha256", env.AUTH_SECRET!).update(label).digest());
  const allowed = env.ALLOWED_USER_IDS?.split(",").map((value) => value.trim()).filter(Boolean);
  return {
    mode: "oauth",
    issuer,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET || undefined,
    publicUrl,
    mcpResource,
    sessionSecret: derive("docstudio-session-v1"),
    exportUrlSecret: derive("docstudio-export-url-v1"),
    allowedUserIds: allowed && allowed.length ? new Set(allowed) : null,
    ...limits,
  };
}
