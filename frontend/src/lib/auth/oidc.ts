import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { ConfigError, type OAuthConfig } from "./config";

/** Discovery, JWKS and the authorization-code + PKCE exchange against the configured identity provider. */

export type ProviderMetadata = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  code_challenge_methods_supported?: string[];
  authorization_response_iss_parameter_supported?: boolean;
};

const ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "ES256", "ES384", "EdDSA"];
const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; metadata: ProviderMetadata; jwks: JWTVerifyGetKey }>();

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

/** Discovery endpoints for an issuer. Trailing slashes are stripped here only, never from the issuer itself. */
export function discoveryUrls(issuer: string): string[] {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/+$/, "");
  return [
    `${url.origin}${path}/.well-known/openid-configuration`,          // OIDC Discovery: appended
    `${url.origin}/.well-known/oauth-authorization-server${path}`,    // RFC 8414: inserted before the path
  ];
}

export async function providerFor(config: OAuthConfig): Promise<{ metadata: ProviderMetadata; jwks: JWTVerifyGetKey }> {
  const hit = cache.get(config.issuer);
  if (hit && Date.now() - hit.at < TTL_MS) return hit;
  let metadata: ProviderMetadata | null = null;
  const errors: string[] = [];
  for (const discoveryUrl of discoveryUrls(config.issuer)) {
    try {
      const candidate = (await fetchJson(discoveryUrl)) as ProviderMetadata;
      if (candidate.issuer === config.issuer) { metadata = candidate; break; }
      errors.push(`${discoveryUrl}: issuer "${candidate.issuer}" does not match OIDC_ISSUER "${config.issuer}" exactly`);
    } catch (error) { errors.push(String((error as Error).message)); }
  }
  if (!metadata) throw new ConfigError(`Could not load the identity provider's metadata (${errors.join("; ")}).`);
  for (const field of ["authorization_endpoint", "token_endpoint", "jwks_uri"] as const) if (!metadata[field]) throw new ConfigError(`The identity provider metadata has no ${field}.`);
  const entry = { at: Date.now(), metadata, jwks: createRemoteJWKSet(new URL(metadata.jwks_uri), { cooldownDuration: 30_000 }) };
  cache.set(config.issuer, entry);
  return entry;
}

export function clearProviderCache(): void { cache.clear(); }

export const randomToken = (bytes = 32): string => randomBytes(bytes).toString("base64url");
export const pkceChallenge = (verifier: string): string => createHash("sha256").update(verifier).digest("base64url");

export function authorizationUrl(config: OAuthConfig, metadata: ProviderMetadata, input: { state: string; nonce: string; verifier: string }): string {
  const url = new URL(metadata.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: `${config.publicUrl}/api/auth/callback`,
    scope: "openid email profile",
    state: input.state,
    nonce: input.nonce,
    code_challenge: pkceChallenge(input.verifier),
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

export type IdentityClaims = { sub: string; email?: string; name?: string };

/** Exchanges the code and returns the verified ID-token identity. Throws an Error with a safe message on any mismatch. */
export async function exchangeCode(config: OAuthConfig, input: { code: string; verifier: string; nonce: string }): Promise<IdentityClaims> {
  const { metadata, jwks } = await providerFor(config);
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: `${config.publicUrl}/api/auth/callback`,
    client_id: config.clientId,
    code_verifier: input.verifier,
  });
  if (config.clientSecret) body.set("client_secret", config.clientSecret);
  const response = await fetch(metadata.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body, signal: AbortSignal.timeout(10_000), cache: "no-store" });
  if (!response.ok) throw new Error("The identity provider rejected the sign-in code.");
  const tokens = (await response.json()) as { id_token?: string };
  if (!tokens.id_token) throw new Error("The identity provider returned no ID token.");
  const { payload } = await jwtVerify(tokens.id_token, jwks, { issuer: config.issuer, audience: config.clientId, algorithms: ALGORITHMS, clockTolerance: 5 });
  if (payload.nonce !== input.nonce) throw new Error("Sign-in response did not match the request (nonce).");
  if (!payload.sub) throw new Error("The ID token has no subject.");
  return { sub: String(payload.sub), email: typeof payload.email === "string" ? payload.email : undefined, name: typeof payload.name === "string" ? payload.name : undefined };
}

/** Verifies an MCP access token: signature, issuer, audience = this MCP resource, expiry. Returns the user's `sub`. */
export async function verifyAccessToken(config: OAuthConfig, token: string): Promise<{ sub: string; scope?: string }> {
  const { jwks } = await providerFor(config);
  const { payload } = await jwtVerify(token, jwks, { issuer: config.issuer, audience: config.mcpResource, algorithms: ALGORITHMS, clockTolerance: 5 });
  if (!payload.sub) throw new Error("token has no subject");
  return { sub: String(payload.sub), scope: typeof payload.scope === "string" ? payload.scope : undefined };
}
