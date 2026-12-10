/**
 * Headless PDF export. DocStudio's PDF is produced in the browser (it rasterises the laid-out pages), so the server does
 * not re-implement it: it opens the real editor in headless Chromium, loads the draft through /import/<id>, presses the
 * same "Export PDF" button a user presses and keeps the downloaded file. The output is identical to a manual export.
 */

export class ExportError extends Error {}

export type RunnerInput = {
  documentId: string;
  /** Origin the headless browser uses to reach DocStudio (not the public tunnel URL). */
  baseUrl: string;
  targetPath: string;
  timeoutMs: number;
  /** Credentials for DocStudio's own origin only. Never applied to other origins or other paths. */
  internalAuth?: {
    /** Origin of the app as the headless browser reaches it, e.g. http://localhost:3000 */
    origin: string;
    /** Exact pathname that may receive the header, e.g. /api/drafts/<id> */
    allowedPath: string;
    headers: Record<string, string>;
  };
};
export type RunnerResult = { fileName: string; bytes: number };
export type Runner = (input: RunnerInput) => Promise<RunnerResult>;

// If page.tsx markup changes, these three selectors are the only things to update.
const READY_SELECTOR = 'main.studio-shell[data-draft-loaded="true"]';
const EXPORT_BUTTON = "button.export-button";
const EXPORT_ERROR = ".export-error";

type Route = { request(): RequestLike; continue(overrides?: { headers?: Record<string, string> }): Promise<void> };
type RequestLike = { url(): string; method(): string; resourceType(): string; headers(): Record<string, string> };
type Browser = { newContext(opts: Record<string, unknown>): Promise<BrowserContext>; close(): Promise<void> };
type BrowserContext = { newPage(): Promise<Page>; close(): Promise<void>; route(url: string, handler: (route: Route) => Promise<void>): Promise<void> };
type Page = {
  goto(url: string, opts: Record<string, unknown>): Promise<unknown>;
  locator(selector: string, opts?: Record<string, unknown>): Locator;
  waitForFunction(fn: (selector: string) => boolean, arg: string, opts: Record<string, unknown>): Promise<unknown>;
  waitForEvent(name: "download", opts: Record<string, unknown>): Promise<Download>;
};
type Locator = { waitFor(opts: Record<string, unknown>): Promise<void>; first(): Locator; textContent(): Promise<string | null>; click(): Promise<void> };
type Download = { saveAs(path: string): Promise<void>; suggestedFilename(): string };

export async function createExportContext(browser: Browser, input: Pick<RunnerInput, "internalAuth">): Promise<BrowserContext> {
  const context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block", // service workers bypass context.route()
    // no extraHTTPHeaders
  });

  if (input.internalAuth) {
    const { origin, allowedPath, headers } = input.internalAuth;
    await context.route("**/*", async (route) => {
      const request = route.request();
      let url: URL;
      try { url = new URL(request.url()); } catch { return route.continue(); }
      const eligible =
        url.origin === origin &&
        url.pathname === allowedPath &&
        request.method() === "GET" &&
        (request.resourceType() === "fetch" || request.resourceType() === "xhr");
      // Playwright applies overrides only to this request, not to any redirect it produces.
      return eligible ? route.continue({ headers: { ...request.headers(), ...headers } }) : route.continue();
    });
  }
  return context;
}

async function attempt(browser: Browser, input: RunnerInput): Promise<RunnerResult> {
  const context = await createExportContext(browser, input);
  try {
    const page = await context.newPage();
    const budget = input.timeoutMs;
    const deadline = Date.now() + budget;
    const left = () => Math.max(1000, deadline - Date.now());

    await page.goto(`${input.baseUrl}/import/${encodeURIComponent(input.documentId)}`, { waitUntil: "domcontentloaded", timeout: 30_000 });

    // /import fetches the draft, stores it in this fresh browser profile and redirects to the editor; it shows an error instead if it cannot.
    const importFailed = page.locator("main.document-home h1", { hasText: "Something went wrong" });
    const outcome = await Promise.race([
      page.locator(READY_SELECTOR).waitFor({ state: "attached", timeout: Math.min(60_000, left()) }).then(() => "ready" as const),
      importFailed.waitFor({ state: "visible", timeout: Math.min(60_000, left()) }).then(() => "import-failed" as const),
    ]).catch(() => "timeout" as const);
    if (outcome === "import-failed") throw new ExportError(`The editor could not load the document: ${(await page.locator("main.document-home p").first().textContent())?.trim() ?? "unknown error"}`);
    if (outcome === "timeout") throw new ExportError("The editor did not finish loading the draft. Is DocStudio reachable at the internal URL?");

    const button = page.locator(EXPORT_BUTTON);
    await button.waitFor({ state: "visible", timeout: Math.min(30_000, left()) });
    await page.waitForFunction((selector: string) => !(document.querySelector(selector) as HTMLButtonElement | null)?.disabled, EXPORT_BUTTON, { timeout: Math.min(30_000, left()) });

    const downloadPromise = page.waitForEvent("download", { timeout: left() });
    const errorPromise = page.locator(EXPORT_ERROR).waitFor({ state: "visible", timeout: left() }).then(async () => {
      throw new ExportError((await page.locator(EXPORT_ERROR).first().textContent())?.trim() || "The editor reported an export error.");
    });
    downloadPromise.catch(() => undefined); // avoid an unhandled rejection when the error branch wins
    errorPromise.catch(() => undefined);
    await button.click();

    const download = await Promise.race([downloadPromise, errorPromise]).catch((error) => {
      if (error instanceof ExportError) throw error;
      throw new ExportError("Timed out waiting for the PDF to be produced.");
    });
    await download.saveAs(input.targetPath);
    const { size } = await (await import("node:fs")).promises.stat(input.targetPath);
    if (size < 1000) throw new ExportError("The exported PDF is empty.");
    return { fileName: download.suggestedFilename() || "document.pdf", bytes: size };
  } finally {
    await context.close().catch(() => undefined);
  }
}

export const runPdfExport: Runner = async (input) => {
  let playwright: { chromium: { launch(opts: Record<string, unknown>): Promise<Browser> } };
  try {
    playwright = (await import("playwright")) as unknown as { chromium: { launch(opts: Record<string, unknown>): Promise<Browser> } };
  } catch {
    throw new ExportError("PDF export is not set up on the server: run `pnpm add playwright` and `npx playwright install chromium`.");
  }
  const browser = await playwright.chromium.launch({ headless: true, args: process.env.PLAYWRIGHT_NO_SANDBOX === "1" ? ["--no-sandbox"] : [] }).catch((error: Error) => {
    throw new ExportError(`Could not start Chromium (${error.message.split("\n")[0]}). Run \`npx playwright install chromium\`.`);
  });
  try {
    try {
      return await attempt(browser, input);
    } catch (error) {
      // The editor itself says "Try the export again" when a very long document was still laying out.
      if (error instanceof ExportError && /still laying out/i.test(error.message)) return await attempt(browser, input);
      throw error;
    }
  } finally {
    await browser.close().catch(() => undefined);
  }
};
