import { createHmac, timingSafeEqual } from "node:crypto";

/** Download links for finished PDFs: valid for 15 minutes, so they can be opened from a chat without signing in again. */
const TTL_MS = 15 * 60 * 1000;

const mac = (secret: Uint8Array | string, exportId: string, exp: string) => createHmac("sha256", secret).update(`${exportId}.${exp}`).digest("base64url");

export function signExportUrl(secret: Uint8Array | string, baseUrl: string, exportId: string, now = Date.now()): string {
  const exp = String(Math.floor((now + TTL_MS) / 1000));
  return `${baseUrl.replace(/\/+$/, "")}/api/exports/${exportId}?exp=${exp}&sig=${mac(secret, exportId, exp)}`;
}

export function verifyExportSignature(secret: Uint8Array | string, exportId: string, exp: string | null, sig: string | null, now = Date.now()): boolean {
  if (!exp || !sig || !/^\d{9,12}$/.test(exp)) return false;
  if (Number(exp) * 1000 < now) return false;
  const expected = Buffer.from(mac(secret, exportId, exp));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
