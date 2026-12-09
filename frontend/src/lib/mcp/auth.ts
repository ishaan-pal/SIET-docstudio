import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Phase 1 gate only: the connector URL contains a long random secret (/api/mcp/<MCP_SECRET>). Fails closed when
 * MCP_SECRET is missing or shorter than 24 characters. Replaced by OAuth in Phase 3.
 */
export function isAuthorizedSecret(provided: string, expected: string | undefined = process.env.MCP_SECRET): boolean {
  if (!expected || expected.length < 24) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
