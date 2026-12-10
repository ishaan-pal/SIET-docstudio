import { Extension } from "@tiptap/core";

export const REPAGINATE_EVENT = "siet:repaginate";

/**
 * tiptap-pagination-plus counts pages from the layout it can see when a transaction arrives, and the pages it adds make the
 * content taller, so a freshly opened chapter is often a pass short: its last lines hang below the last page. Any later
 * transaction measures again and fixes it. This extension sends those transactions itself once the layout has settled:
 * after mount, after fonts and images load, when the editor's height changes, and on request (the PDF export).
 */
export const PaginationSettle = Extension.create({
  name: "paginationSettle",

  addStorage() {
    return { dispose: null as null | (() => void) };
  },

  onCreate() {
    const { editor } = this;
    const dom = editor.view.dom as HTMLElement;
    let disposed = false;
    let debounce: number | undefined;
    let recent: number[] = [];
    const timers: number[] = [];

    const run = () => {
      debounce = undefined;
      if (disposed || editor.isDestroyed) return;
      const now = Date.now();
      recent = recent.filter((time) => now - time < 3000);
      if (recent.length >= 12) return; // never loop: at most 12 passes per 3 seconds
      recent.push(now);
      // Same kind of transaction a click in the text sends: the plugin measures the pages again.
      editor.view.dispatch(editor.state.tr.setSelection(editor.state.selection).setMeta("addToHistory", false));
    };
    const schedule = (delay = 60) => {
      if (disposed) return;
      if (debounce !== undefined) window.clearTimeout(debounce);
      debounce = window.setTimeout(run, delay);
    };

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => schedule());
    observer?.observe(dom);
    for (const ms of [50, 250, 800]) timers.push(window.setTimeout(run, ms));
    void document.fonts?.ready.then(() => schedule());
    const onLoad = (event: Event) => { if ((event.target as HTMLElement | null)?.tagName === "IMG") schedule(); };
    const onRequest = () => schedule(0);
    dom.addEventListener("load", onLoad, true); // image load events do not bubble
    window.addEventListener(REPAGINATE_EVENT, onRequest);

    this.storage.dispose = () => {
      disposed = true;
      observer?.disconnect();
      if (debounce !== undefined) window.clearTimeout(debounce);
      timers.forEach((timer) => window.clearTimeout(timer));
      dom.removeEventListener("load", onLoad, true);
      window.removeEventListener(REPAGINATE_EVENT, onRequest);
    };
  },

  onDestroy() {
    this.storage.dispose?.();
    this.storage.dispose = null;
  },
});
