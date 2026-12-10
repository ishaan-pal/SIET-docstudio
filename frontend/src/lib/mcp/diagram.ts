import * as dagre from "@dagrejs/dagre";
import { escapeXml } from "./charts";
import { ContentError, cleanLine } from "./content-builders";

/**
 * Structured diagrams -> SVG, laid out with dagre in plain Node (no browser). Greys and Times New Roman, like charts.ts,
 * so the picture stays readable in black and white. Flowcharts / architecture / block diagrams only.
 */

export type DiagramShape = "box" | "rounded" | "diamond" | "ellipse" | "cylinder";
export type DiagramSpec = {
  direction?: "TB" | "LR";
  nodes: Array<{ id: string; label: string; shape?: DiagramShape }>;
  edges: Array<{ from: string; to: string; label?: string }>;
};

const FONT = `font-family="'Times New Roman', Times, serif"`;
const LINE = 18;
const CHAR_W = 7.4; // average Times glyph width at 14 px, rounded up so text never overflows its box
const MAX_NODES = 20;
const MAX_EDGES = 40;
const MAX_WIDTH = 900; // wider than this gets scaled down to the page and the text becomes too small
const MAX_HEIGHT = 1100;
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,23}$/;
const SHAPES: readonly DiagramShape[] = ["box", "rounded", "diamond", "ellipse", "cylinder"];

const f1 = (value: number): string => value.toFixed(1);

function wrap(text: string, max: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean).flatMap((word) => (word.length > max ? (word.match(new RegExp(`.{1,${max}}`, "g")) ?? [word]) : [word]));
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current && `${current} ${word}`.length > max) { lines.push(current); current = word; } else current = current ? `${current} ${word}` : word;
  }
  if (current) lines.push(current);
  if (lines.length <= maxLines) return lines;
  const rest = lines.slice(maxLines - 1).join(" ");
  return [...lines.slice(0, maxLines - 1), rest.length > max ? `${rest.slice(0, max - 1)}…` : rest];
}

function sizeOf(shape: DiagramShape, lines: string[]): { width: number; height: number } {
  const textW = Math.max(...lines.map((line) => line.length)) * CHAR_W;
  const textH = lines.length * LINE;
  switch (shape) {
    case "diamond": return { width: Math.max(120, textW * 1.9 + 20), height: Math.max(72, textH * 2 + 16) };
    case "ellipse": return { width: Math.max(110, textW * 1.4 + 30), height: Math.max(50, textH * 1.3 + 22) };
    case "cylinder": return { width: Math.max(100, textW + 32), height: Math.max(60, textH + 38) };
    default: return { width: Math.max(100, textW + 32), height: Math.max(44, textH + 22) };
  }
}

type Placed = { id: string; shape: DiagramShape; lines: string[]; x: number; y: number; width: number; height: number };

function shapeSvg(node: Placed): string {
  const { x: cx, y: cy, width: w, height: h, shape } = node;
  const x0 = cx - w / 2, x1 = cx + w / 2, top = cy - h / 2, bottom = cy + h / 2;
  const style = `fill="${shape === "diamond" ? "#e5e7eb" : "#f3f4f6"}" stroke="#111827" stroke-width="1.4"`;
  let out: string;
  switch (shape) {
    case "diamond":
      out = `<polygon points="${f1(cx)},${f1(top)} ${f1(x1)},${f1(cy)} ${f1(cx)},${f1(bottom)} ${f1(x0)},${f1(cy)}" ${style}/>`;
      break;
    case "ellipse":
      out = `<ellipse cx="${f1(cx)}" cy="${f1(cy)}" rx="${f1(w / 2)}" ry="${f1(h / 2)}" ${style}/>`;
      break;
    case "cylinder": {
      const rx = w / 2, ry = 9;
      out = `<path d="M${f1(x0)},${f1(top + ry)} A${f1(rx)},${ry} 0 0 1 ${f1(x1)},${f1(top + ry)} L${f1(x1)},${f1(bottom - ry)} A${f1(rx)},${ry} 0 0 1 ${f1(x0)},${f1(bottom - ry)} Z" ${style}/>` +
        `<path d="M${f1(x0)},${f1(top + ry)} A${f1(rx)},${ry} 0 0 0 ${f1(x1)},${f1(top + ry)}" fill="none" stroke="#111827" stroke-width="1.4"/>`;
      break;
    }
    case "rounded":
      out = `<rect x="${f1(x0)}" y="${f1(top)}" width="${f1(w)}" height="${f1(h)}" rx="14" ${style}/>`;
      break;
    default:
      out = `<rect x="${f1(x0)}" y="${f1(top)}" width="${f1(w)}" height="${f1(h)}" ${style}/>`;
  }
  const shift = shape === "cylinder" ? 5 : 0;
  const firstY = cy - ((node.lines.length - 1) * LINE) / 2 + 5 + shift;
  return out + node.lines.map((line, i) => `<text x="${f1(cx)}" y="${f1(firstY + i * LINE)}" text-anchor="middle" font-size="14" fill="#111827" ${FONT}>${escapeXml(line)}</text>`).join("");
}

type Point = { x: number; y: number };

/** Line plus a filled arrowhead drawn as a polygon (no SVG markers, which some rasterisers drop). */
function edgeSvg(points: Point[]): string {
  const pts = points.slice();
  const tip = pts[pts.length - 1];
  const prev = pts[pts.length - 2] ?? tip;
  let dx = tip.x - prev.x, dy = tip.y - prev.y;
  const length = Math.hypot(dx, dy) || 1;
  dx /= length; dy /= length;
  const head = Math.min(10, length);
  const base = { x: tip.x - dx * head, y: tip.y - dy * head };
  pts[pts.length - 1] = base;
  const line = `<polyline points="${pts.map((p) => `${f1(p.x)},${f1(p.y)}`).join(" ")}" fill="none" stroke="#111827" stroke-width="1.4" stroke-linejoin="round"/>`;
  const px = -dy * 4.5, py = dx * 4.5;
  return `${line}<polygon points="${f1(tip.x)},${f1(tip.y)} ${f1(base.x + px)},${f1(base.y + py)} ${f1(base.x - px)},${f1(base.y - py)}" fill="#111827"/>`;
}

export function renderDiagramSvg(spec: DiagramSpec): string {
  const nodes = spec.nodes.map((node) => ({ id: node.id, label: cleanLine(node.label), shape: node.shape ?? ("box" as DiagramShape) }));
  const edges = spec.edges.map((edge) => ({ from: edge.from, to: edge.to, label: cleanLine(edge.label ?? "") }));

  if (nodes.length < 2 || nodes.length > MAX_NODES) throw new ContentError(`A diagram needs 2 to ${MAX_NODES} nodes.`);
  if (edges.length < 1 || edges.length > MAX_EDGES) throw new ContentError(`A diagram needs 1 to ${MAX_EDGES} edges.`);
  const ids = new Set<string>();
  for (const node of nodes) {
    if (!ID.test(node.id)) throw new ContentError(`Diagram node id "${node.id}" is invalid: start with a letter, then letters, digits, - or _ (max 24 characters).`);
    if (ids.has(node.id)) throw new ContentError(`Diagram node id "${node.id}" is used twice.`);
    ids.add(node.id);
    if (!node.label) throw new ContentError(`Diagram node "${node.id}" needs a non-empty label.`);
    if (!SHAPES.includes(node.shape)) throw new ContentError(`Diagram node "${node.id}" has an unknown shape "${node.shape}". Use: ${SHAPES.join(", ")}.`);
  }
  const seen = new Set<string>();
  for (const edge of edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) throw new ContentError(`Diagram edge ${edge.from} -> ${edge.to} refers to a node id that does not exist.`);
    if (edge.from === edge.to) throw new ContentError(`Diagram edge ${edge.from} -> ${edge.to} connects a node to itself; remove it.`);
    const key = `${edge.from}>${edge.to}`;
    if (seen.has(key)) throw new ContentError(`Diagram has two edges ${edge.from} -> ${edge.to}; keep one.`);
    seen.add(key);
  }

  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: spec.direction ?? "TB", nodesep: 40, ranksep: 60, edgesep: 20, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));

  const wrapped = new Map<string, { shape: DiagramShape; lines: string[] }>();
  for (const node of nodes) {
    const lines = wrap(node.label, node.shape === "diamond" ? 16 : 22, 3);
    wrapped.set(node.id, { shape: node.shape, lines });
    g.setNode(node.id, sizeOf(node.shape, lines));
  }
  for (const edge of edges) {
    g.setEdge(edge.from, edge.to, edge.label ? { width: edge.label.length * 6.4 + 12, height: 18, labelpos: "c" } : {});
  }
  dagre.layout(g);

  const info = g.graph() as { width?: number; height?: number };
  const width = Math.ceil(info.width ?? 0);
  const height = Math.ceil(info.height ?? 0);
  if (!width || !height) throw new ContentError("The diagram could not be laid out.");
  if (width > MAX_WIDTH || height > MAX_HEIGHT) {
    throw new ContentError(`The diagram is too large (${width}x${height}px; limit ${MAX_WIDTH}x${MAX_HEIGHT}). Use fewer nodes, shorter labels, or switch direction between "TB" and "LR".`);
  }

  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#ffffff"/>`;
  for (const edge of edges) {
    const laid = g.edge(edge.from, edge.to) as { points?: Point[] };
    if (laid?.points && laid.points.length >= 2) out += edgeSvg(laid.points);
  }
  for (const node of nodes) {
    const laid = g.node(node.id) as { x: number; y: number; width: number; height: number };
    const info2 = wrapped.get(node.id)!;
    out += shapeSvg({ id: node.id, shape: info2.shape, lines: info2.lines, x: laid.x, y: laid.y, width: laid.width, height: laid.height });
  }
  for (const edge of edges) {
    if (!edge.label) continue;
    const laid = g.edge(edge.from, edge.to) as { x?: number; y?: number };
    if (laid?.x === undefined || laid?.y === undefined) continue;
    const w = edge.label.length * 6.4 + 12;
    out += `<rect x="${f1(laid.x - w / 2)}" y="${f1(laid.y - 9)}" width="${f1(w)}" height="18" fill="#ffffff"/>` +
      `<text x="${f1(laid.x)}" y="${f1(laid.y + 4)}" text-anchor="middle" font-size="12" fill="#111827" ${FONT}>${escapeXml(edge.label)}</text>`;
  }
  return `${out}</svg>`;
}
