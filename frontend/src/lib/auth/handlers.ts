import { ConfigError, getAuthConfig, type OAuthConfig } from "./config";
import { authorizationUrl, exchangeCode, providerFor, randomToken } from "./oidc";
import { clearSessionCookie, clearTransactionCookie, createSessionCookie, createTransactionCookie, readSession, readTransaction, type SessionUser } from "./session";
import { isInternalRequest } from "./internal";
import type { StoredDraft } from "../mcp/draft-model";

/** Browser sign-in (OpenID Connect authorization code + PKCE). Thin Next route files call these. */

const NO_STORE = { "Cache-Control": "no-store" };

function oauthConfig(): OAuthConfig | null {
  const config = getAuthConfig();
  return config.mode === "oauth" ? config : null;
}

function page(status: number, title: string, message: string, extra?: HeadersInit): Response {
  const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><body style="font:16px system-ui;max-width:34rem;margin:15vh auto;padding:0 1rem"><h1 style="font-size:1.4rem">${esc(title)}</h1><p>${esc(message)}</p><p><a href="/">Back to DocStudio</a></p>`, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE, ...extra },
  });
}

/** Only same-site relative paths: blocks open redirects such as //evil.com or https://evil.com. */
export function safeNext(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\r\n]/.test(value)) return "/";
  return new URL(value, "http://x").origin === "http://x" ? value : "/";
}

export async function currentUser(request: Request): Promise<SessionUser | null> {
  const config = oauthConfig();
  return config ? readSession(config, request) : null;
}

export async function handleLogin(request: Request): Promise<Response> {
  let config: OAuthConfig | null;
  try { config = oauthConfig(); } catch (error) { console.error("[auth]", error); return page(503, "Sign-in is not configured", "The server's sign-in settings are incomplete."); }
  if (!config) return page(404, "Sign-in is not enabled", "This DocStudio server runs without accounts.");
  try {
    const { metadata } = await providerFor(config);
    const tx = { state: randomToken(), nonce: randomToken(), verifier: randomToken(48), next: safeNext(new URL(request.url).searchParams.get("next")) };
    const headers = new Headers({ Location: authorizationUrl(config, metadata, tx), ...NO_STORE });
    headers.append("Set-Cookie", await createTransactionCookie(config, tx));
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("[auth] login failed", error);
    return page(503, "Sign-in is unavailable", "Could not reach the sign-in provider. Try again in a moment.");
  }
}

export async function handleCallback(request: Request): Promise<Response> {
  let config: OAuthConfig | null;
  try { config = oauthConfig(); } catch { return page(503, "Sign-in is not configured", "The server's sign-in settings are incomplete."); }
  if (!config) return page(404, "Sign-in is not enabled", "This DocStudio server runs without accounts.");
  const params = new URL(request.url).searchParams;
  const clear = { "Set-Cookie": clearTransactionCookie(config) };
  if (params.get("error")) return page(400, "Sign-in was not completed", "The sign-in provider reported a problem or you cancelled. Please try again.", clear);

  const tx = await readTransaction(config, request);
  const code = params.get("code");
  if (!tx || !code || params.get("state") !== tx.state) return page(400, "Sign-in expired", "This sign-in attempt is no longer valid. Please start again.", clear);
  // RFC 9207: when the provider says who answered, it must be the provider we asked.
  const iss = params.get("iss");
  if (iss && iss !== config.issuer) return page(400, "Sign-in rejected", "The response came from an unexpected provider.", clear);

  try {
    const identity = await exchangeCode(config, { code, verifier: tx.verifier, nonce: tx.nonce });
    if (config.allowedUserIds && !config.allowedUserIds.has(identity.sub)) return page(403, "Not allowed", "This account is not allowed to use this DocStudio.", clear);
    const headers = new Headers({ Location: safeNext(tx.next), ...NO_STORE });
    headers.append("Set-Cookie", await createSessionCookie(config, identity));
    headers.append("Set-Cookie", clearTransactionCookie(config));
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("[auth] callback failed", error);
    return page(400, "Sign-in failed", "The sign-in could not be verified. Please try again.", clear);
  }
}

export async function handleLogout(request: Request): Promise<Response> {
  const config = oauthConfig();
  if (!config) return page(404, "Sign-in is not enabled", "This DocStudio server runs without accounts.");
  void request;
  const headers = new Headers({ Location: "/", ...NO_STORE });
  headers.append("Set-Cookie", clearSessionCookie(config));
  return new Response(null, { status: 303, headers });
}

export async function handleMe(request: Request): Promise<Response> {
  const user = await currentUser(request);
  return Response.json(user ? { authenticated: true, sub: user.sub, email: user.email ?? null, name: user.name ?? null } : { authenticated: false }, { headers: NO_STORE });
}

/**
 * Who may read a draft in the browser:
 *  - our own headless exporter (internal header),
 *  - the signed-in owner (oauth mode),
 *  - anyone holding the id, but only for drafts that have no owner (secret mode, local development).
 * "notfound" is also returned for someone else's draft, so existence is not revealed.
 */
export async function authorizeDraft(request: Request, draft: StoredDraft): Promise<"ok" | "unauthenticated" | "notfound"> {
  if (isInternalRequest(request)) return "ok";
  let config;
  try { config = getAuthConfig(); } catch { return "notfound"; }
  if (config.mode === "secret") return draft.ownerId ? "notfound" : "ok";
  const user = await readSession(config, request);
  if (!user) return "unauthenticated";
  return draft.ownerId === user.sub ? "ok" : "notfound";
}

export { ConfigError };
