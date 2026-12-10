import { getAuthConfig } from "@/lib/auth/config";
import { verifyExportSignature } from "@/lib/auth/signed-url";
import { exportDir, readExportFile } from "@/lib/mcp/export-jobs";

/**
 * Download of a finished PDF. The link is signed and expires after 15 minutes (oauth mode, or whenever EXPORT_URL_SECRET is set);
 * in plain local development the random export id alone is the credential.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  let secret: Uint8Array | string | null = null;
  try {
    const config = getAuthConfig();
    secret = config.mode === "oauth" ? config.exportUrlSecret : process.env.EXPORT_URL_SECRET && process.env.EXPORT_URL_SECRET.length >= 24 ? process.env.EXPORT_URL_SECRET : null;
  } catch {
    return new Response("Not found", { status: 404 });
  }
  if (secret) {
    const params = new URL(request.url).searchParams;
    if (!verifyExportSignature(secret, id, params.get("exp"), params.get("sig"))) return new Response("This download link is invalid or has expired.", { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const file = await readExportFile(exportDir(), id);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
