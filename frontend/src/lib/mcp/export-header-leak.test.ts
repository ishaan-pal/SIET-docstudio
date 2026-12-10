import assert from "node:assert/strict";
import http from "node:http";
import { chromium } from "playwright";
import { INTERNAL_HEADER } from "../auth/internal";
import { createExportContext } from "./export-runner";

const TOKEN = "test-internal-token";
const listen = (handler: http.RequestListener) =>
  new Promise<http.Server>((resolve) => { const s = http.createServer(handler); s.listen(0, "127.0.0.1", () => resolve(s)); });
const port = (s: http.Server) => (s.address() as { port: number }).port;

const externalSeen: http.IncomingHttpHeaders[] = [];
const external = await listen((req, res) => { externalSeen.push(req.headers); res.writeHead(200, { "content-type": "text/css", "access-control-allow-origin": "*" }); res.end("body{}"); });

const appSeen: Record<string, string | undefined> = {};
const app = await listen((req, res) => {
  appSeen[req.url!] = req.headers[INTERNAL_HEADER] as string | undefined;
  if (req.url === "/page") {
    const ext = `http://127.0.0.1:${port(external)}`;
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<link rel=stylesheet href="${ext}/a.css"><img src="${ext}/b.png"><script src="${ext}/c.js"></script>
             <script>fetch("${ext}/d",{mode:"no-cors"}); fetch("/api/drafts/abc"); fetch("/api/drafts/other"); fetch("/api/other");</script>
             <img src="/api/drafts/abc?img=1">`);
  } else { res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); }
});

const origin = `http://127.0.0.1:${port(app)}`;
const browser = await chromium.launch();
try {
  const context = await createExportContext(browser as never, {
    internalAuth: { origin, allowedPath: "/api/drafts/abc", headers: { [INTERNAL_HEADER]: TOKEN } },
  });
  const page = await (context as unknown as { newPage(): Promise<{ goto(url: string, opts: unknown): Promise<unknown> }> }).newPage();
  await page.goto(`${origin}/page`, { waitUntil: "networkidle" });
  await (context as unknown as { close(): Promise<void> }).close();
} finally {
  await browser.close();
  await new Promise<void>((r) => app.close(() => r()));
  await new Promise<void>((r) => external.close(() => r()));
}

assert.ok(externalSeen.length >= 4, "external server should have received the page's external requests");
for (const headers of externalSeen) assert.equal(headers[INTERNAL_HEADER], undefined, "header leaked to external origin");
assert.equal(appSeen["/api/drafts/abc"], TOKEN, "header must reach the allowed draft fetch");
assert.equal(appSeen["/api/drafts/other"], undefined, "header must not reach other draft paths");
assert.equal(appSeen["/api/other"], undefined, "header must not reach other app paths");
assert.equal(appSeen["/api/drafts/abc?img=1"], undefined, "header must not reach image requests, even to the same path");

console.log("ok");
