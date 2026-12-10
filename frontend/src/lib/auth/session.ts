import { SignJWT, jwtVerify } from "jose";
import type { OAuthConfig } from "./config";

/** Signed, HttpOnly cookies: the browser session (7 days) and the short sign-in transaction (10 minutes). Both are HS256 JWTs. */

export type SessionUser = { sub: string; email?: string; name?: string };
export type Transaction = { state: string; nonce: string; verifier: string; next: string };

const SESSION_MAX_AGE = 7 * 24 * 60 * 60;
const TX_MAX_AGE = 10 * 60;

const secure = (config: OAuthConfig) => config.publicUrl.startsWith("https:");
// "__Host-" cookies must be Secure, Path=/ and have no Domain: the strongest scoping a cookie can get.
export const sessionCookieName = (config: OAuthConfig) => (secure(config) ? "__Host-docstudio_session" : "docstudio_session");
export const transactionCookieName = (config: OAuthConfig) => (secure(config) ? "__Host-docstudio_oidc" : "docstudio_oidc");

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0) out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function cookie(config: OAuthConfig, name: string, value: string, maxAge: number): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure(config) ? "; Secure" : ""}`;
}

export async function createSessionCookie(config: OAuthConfig, user: SessionUser): Promise<string> {
  const jwt = await new SignJWT({ typ: "session", email: user.email, name: user.name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.sub)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE}s`)
    .sign(config.sessionSecret);
  return cookie(config, sessionCookieName(config), jwt, SESSION_MAX_AGE);
}

export const clearSessionCookie = (config: OAuthConfig): string => cookie(config, sessionCookieName(config), "", 0);
export const clearTransactionCookie = (config: OAuthConfig): string => cookie(config, transactionCookieName(config), "", 0);

export async function readSession(config: OAuthConfig, request: Request): Promise<SessionUser | null> {
  const raw = parseCookies(request.headers.get("cookie"))[sessionCookieName(config)];
  if (!raw) return null;
  try {
    const { payload } = await jwtVerify(raw, config.sessionSecret, { algorithms: ["HS256"] });
    if (payload.typ !== "session" || !payload.sub) return null;
    return { sub: payload.sub, email: typeof payload.email === "string" ? payload.email : undefined, name: typeof payload.name === "string" ? payload.name : undefined };
  } catch {
    return null;
  }
}

export async function createTransactionCookie(config: OAuthConfig, tx: Transaction): Promise<string> {
  const jwt = await new SignJWT({ typ: "oidc-tx", ...tx }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${TX_MAX_AGE}s`).sign(config.sessionSecret);
  return cookie(config, transactionCookieName(config), jwt, TX_MAX_AGE);
}

export async function readTransaction(config: OAuthConfig, request: Request): Promise<Transaction | null> {
  const raw = parseCookies(request.headers.get("cookie"))[transactionCookieName(config)];
  if (!raw) return null;
  try {
    const { payload } = await jwtVerify(raw, config.sessionSecret, { algorithms: ["HS256"] });
    if (payload.typ !== "oidc-tx") return null;
    const { state, nonce, verifier, next } = payload as Record<string, unknown>;
    return typeof state === "string" && typeof nonce === "string" && typeof verifier === "string" && typeof next === "string" ? { state, nonce, verifier, next } : null;
  } catch {
    return null;
  }
}
