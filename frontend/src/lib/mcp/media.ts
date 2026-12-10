import { ContentError, type BlockInput, type RenderedImage } from "./content-builders";
import { renderChartSvg, renderPlaceholderSvg, svgDataUrl } from "./charts";
import { renderDiagramSvg } from "./diagram";

export const MAX_IMAGE_DATA_URL = 260_000; // characters of base64 per image

/** Text column of an A4 SIET page in CSS px, and the tallest a picture may be before it dominates the page. */
const TEXT_WIDTH = 641;
const MAX_DISPLAY_HEIGHT = 520;

/**
 * The editor offers 25 / 50 / 75 / 100 % widths. Pick the one closest to the picture's natural size (so text inside it keeps
 * the body-text size) without letting a tall diagram grow taller than MAX_DISPLAY_HEIGHT.
 */
export function widthFor(svg: string): string {
  const w = Number(/\bwidth="(\d+)"/.exec(svg)?.[1] ?? 640);
  const h = Number(/\bheight="(\d+)"/.exec(svg)?.[1] ?? 360);
  const desired = Math.min(w, TEXT_WIDTH, MAX_DISPLAY_HEIGHT * (w / h));
  const options = [25, 50, 75, 100];
  const best = options.reduce((a, b) => (Math.abs((TEXT_WIDTH * b) / 100 - desired) < Math.abs((TEXT_WIDTH * a) / 100 - desired) ? b : a));
  return `${best}%`;
}

/** Renders the picture of a chart / diagram / figure_placeholder block (null for blocks without a picture). */
export async function renderBlockImage(block: BlockInput): Promise<RenderedImage | null> {
  let svg: string;
  let alt: string;
  if (block.type === "chart") {
    if (!block.chart) throw new ContentError('A "chart" block needs a "chart" object.');
    svg = renderChartSvg(block.chart);
    alt = `Chart: ${block.caption ?? ""}`.trim();
  } else if (block.type === "diagram") {
    if (!block.diagram) throw new ContentError('A "diagram" block needs a "diagram" object (direction, nodes, edges).');
    svg = renderDiagramSvg(block.diagram);
    alt = `Diagram: ${block.caption ?? ""}`.trim();
  } else if (block.type === "figure_placeholder") {
    svg = renderPlaceholderSvg(block.note ?? block.caption ?? "");
    alt = `Placeholder: ${block.note ?? block.caption ?? "replace with the real image"}`.slice(0, 200);
  } else {
    return null;
  }
  const src = svgDataUrl(svg);
  if (src.length > MAX_IMAGE_DATA_URL) throw new ContentError(`The ${block.type} is too large (${Math.round(src.length / 1000)} KB); simplify it.`);
  return { src, alt, width: widthFor(svg) };
}
