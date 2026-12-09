import path from "node:path";
import { ContentError } from "./content-builders";

/**
 * Mermaid -> SVG, rendered inside headless Chromium (the same Playwright the PDF export uses). Mermaid needs a real DOM to
 * measure text; the page has no network access and mermaid runs with securityLevel "strict".
 * Server needs:  pnpm add mermaid  (only the dist file is read)  +  playwright with Chromium.
 */

const MERMAID_JS = process.env.MERMAID_JS_PATH ?? path.join(process.cwd(), "node_modules", "mermaid", "dist", "mermaid.min.js");
const IDLE_CLOSE_MS = 60_000;
const MAX_SOURCE = 4000;

type Browser = import("playwright").Browser;
const state = globalThis as unknown as { __sietDiagramBrowser?: Promise<Browser>; __sietDiagramIdle?: ReturnType<typeof setTimeout>; __sietDiagramQueue?: Promise<unknown> };

async function browser(): Promise<Browser> {
  if (!state.__sietDiagramBrowser) {
    state.__sietDiagramBrowser = (async () => {
      let playwright: typeof import("playwright");
      try {
        playwright = await import("playwright");
      } catch {
        throw new ContentError("Diagrams need Playwright on the server (pnpm add playwright && npx playwright install chromium). Use a figure_placeholder block instead.");
      }
      return playwright.chromium.launch({ headless: true, args: process.env.PLAYWRIGHT_NO_SANDBOX === "1" ? ["--no-sandbox"] : [] }).catch((error: Error) => {
        throw new ContentError(`Diagrams are unavailable: Chromium could not start (${error.message.split("\n")[0]}). Use a figure_placeholder block instead.`);
      });
    })();
    state.__sietDiagramBrowser.catch(() => { state.__sietDiagramBrowser = undefined; });
  }
  return state.__sietDiagramBrowser;
}

export async function closeDiagramBrowser(): Promise<void> {
  const pending = state.__sietDiagramBrowser;
  state.__sietDiagramBrowser = undefined;
  if (pending) await (await pending.catch(() => null))?.close().catch(() => undefined);
}

/** Strips ``` fences a model may add around the diagram. */
export function cleanMermaid(source: string): string {
  return source.replace(/^\s*```(?:mermaid)?\s*\n?/i, "").replace(/\n?```\s*$/i, "").trim();
}

async function renderNow(source: string): Promise<string> {
  const instance = await browser();
  const context = await instance.newContext({ viewport: { width: 1200, height: 900 } });
  try {
    await context.route("**/*", (route) => route.abort()); // no network at all
    const page = await context.newPage();
    await page.setContent('<!doctype html><html><body><div id="out"></div></body></html>');
    await page.addScriptTag({ path: MERMAID_JS }).catch(() => {
      throw new ContentError("Diagrams need the mermaid package on the server (pnpm add mermaid). Use a figure_placeholder block instead.");
    });
    const result = await page.evaluate(async (code: string) => {
      const m = (window as unknown as { mermaid: { initialize(c: unknown): void; render(id: string, c: string): Promise<{ svg: string }> } }).mermaid;
      m.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "neutral",
        htmlLabels: false,
        fontFamily: '"Times New Roman", Times, serif',
        flowchart: { htmlLabels: false, useMaxWidth: false },
        sequence: { useMaxWidth: false },
        class: { htmlLabels: false },
        state: { useMaxWidth: false },
        er: { useMaxWidth: false },
      });
      try {
        const { svg } = await m.render("diagram", code);
        const fixed = svg.replace(/<br>/g, "<br/>").replace(/&nbsp;/g, "&#160;");
        const doc = new DOMParser().parseFromString(fixed, "image/svg+xml");
        if (doc.querySelector("parsererror")) return { error: "The diagram produced invalid SVG." };
        const root = doc.documentElement;
        const vb = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
        if (vb.length !== 4 || vb.some((n) => !Number.isFinite(n)) || vb[2] <= 0 || vb[3] <= 0) return { error: "The diagram has no size." };
        root.setAttribute("width", String(Math.ceil(vb[2])));
        root.setAttribute("height", String(Math.ceil(vb[3])));
        root.removeAttribute("style");
        if (!root.getAttribute("xmlns")) root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        return { svg: new XMLSerializer().serializeToString(root), foreign: root.querySelectorAll("foreignObject").length };
      } catch (error) {
        return { error: String((error as Error)?.message ?? error).split("\n").slice(0, 3).join(" ") };
      }
    }, source);
    if ("error" in result && result.error) throw new ContentError(`Mermaid could not draw the diagram: ${result.error} Fix the Mermaid syntax and try again.`);
    return (result as { svg: string }).svg;
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** One diagram at a time; the browser stays warm for a minute after the last one. */
export function renderMermaidSvg(rawSource: string): Promise<string> {
  const source = cleanMermaid(rawSource);
  if (!source) return Promise.reject(new ContentError('"mermaid" must contain the diagram source.'));
  if (source.length > MAX_SOURCE) return Promise.reject(new ContentError(`The diagram source is longer than ${MAX_SOURCE} characters; simplify it.`));
  const run = (state.__sietDiagramQueue ?? Promise.resolve()).catch(() => undefined).then(async () => {
    clearTimeout(state.__sietDiagramIdle);
    try {
      return await Promise.race([
        renderNow(source),
        new Promise<never>((_, reject) => setTimeout(() => reject(new ContentError("The diagram took too long to draw; simplify it.")), 25_000)),
      ]);
    } finally {
      state.__sietDiagramIdle = setTimeout(() => void closeDiagramBrowser(), IDLE_CLOSE_MS);
      state.__sietDiagramIdle.unref?.();
    }
  });
  state.__sietDiagramQueue = run;
  return run;
}
