import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * The headless browser that exports PDFs runs inside this server process tree and cannot sign in. It sends this header
 * instead. The token is random per process unless INTERNAL_TOKEN is set, and is never sent to anyone else.
 */
export const INTERNAL_HEADER = "x-docstudio-internal";

const shared = globalThis as unknown as { __sietInternalToken?: string };

export function internalToken(): string {
  const configured = process.env.INTERNAL_TOKEN;
  if (configured && configured.length >= 24) return configured;
  return (shared.__sietInternalToken ??= randomBytes(32).toString("base64url"));
}

export function isInternalRequest(request: Request): boolean {
  const given = request.headers.get(INTERNAL_HEADER);
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(internalToken()).digest();
  return timingSafeEqual(a, b);
}
