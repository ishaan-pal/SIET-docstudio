/** Public origin used in editor links: APP_BASE_URL when set (recommended behind a tunnel/proxy), else the request's own host. */
export function baseUrlFor(request: Request, configured: string | undefined = process.env.APP_BASE_URL): string {
  if (configured) return configured.replace(/\/+$/, "");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "localhost:3000";
  const proto = request.headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
