import { ContentError } from "./content-builders";

/**
 * Charts and placeholders as self-contained SVG (no native dependencies, no browser). Grey tones + line styles + markers, so
 * they stay readable when the report is printed in black and white. Text uses Times New Roman like the document.
 */

export type ChartSpec = {
  kind: "bar" | "line" | "pie";
  labels: string[];
  series: Array<{ name: string; values: number[] }>;
  xAxisTitle?: string;
  yAxisTitle?: string;
};

const PALETTE = ["#1f2937", "#6b7280", "#9ca3af", "#d1d5db"];
const DASH = ["", "7 4", "2 4", "9 4 2 4"];
const FONT = `font-family="'Times New Roman', Times, serif"`;
const W = 640;

export const escapeXml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const fmt = (value: number): string => String(Number(value.toPrecision(6)));
const shorten = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
const f2 = (value: number): string => value.toFixed(2);

export function validateChart(spec: ChartSpec): void {
  const { labels, series, kind } = spec;
  if (labels.length < 1 || labels.length > 12) throw new ContentError("chart.labels must have 1 to 12 entries.");
  if (labels.some((label) => !label.trim())) throw new ContentError("chart.labels must not contain empty labels.");
  if (series.length < 1 || series.length > 4) throw new ContentError("chart.series must have 1 to 4 series.");
  for (const entry of series) {
    if (!entry.name.trim()) throw new ContentError("Every chart series needs a name.");
    if (entry.values.length !== labels.length) {
      throw new ContentError(`Chart series "${entry.name}" has ${entry.values.length} values but there are ${labels.length} labels; they must match.`);
    }
    if (entry.values.some((value) => !Number.isFinite(value) || Math.abs(value) > 1e12)) throw new ContentError(`Chart series "${entry.name}" contains a value that is not a reasonable number.`);
  }
  if (kind === "pie") {
    if (series.length !== 1) throw new ContentError("A pie chart takes exactly one series.");
    if (labels.length > 10) throw new ContentError("A pie chart takes at most 10 slices.");
    if (series[0].values.some((value) => value < 0) || series[0].values.reduce((a, b) => a + b, 0) <= 0) throw new ContentError("Pie chart values must be zero or more and not all zero.");
  }
}

function niceStep(range: number): number {
  const raw = range / 5;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalised = raw / magnitude;
  const nice = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;
  return nice * magnitude;
}

function marker(index: number, x: number, y: number, fill: string): string {
  switch (index % 4) {
    case 0: return `<circle cx="${f2(x)}" cy="${f2(y)}" r="3.6" fill="${fill}"/>`;
    case 1: return `<rect x="${f2(x - 3.4)}" y="${f2(y - 3.4)}" width="6.8" height="6.8" fill="${fill}"/>`;
    case 2: return `<polygon points="${f2(x)},${f2(y - 4.4)} ${f2(x + 4.2)},${f2(y + 3.4)} ${f2(x - 4.2)},${f2(y + 3.4)}" fill="${fill}"/>`;
    default: return `<polygon points="${f2(x)},${f2(y - 4.6)} ${f2(x + 4.2)},${f2(y)} ${f2(x)},${f2(y + 4.6)} ${f2(x - 4.2)},${f2(y)}" fill="${fill}"/>`;
  }
}

function svgOpen(height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}"><rect width="${W}" height="${height}" fill="#ffffff"/>`;
}

function renderAxisChart(spec: ChartSpec): string {
  const { labels, series, kind } = spec;
  const multi = series.length > 1;
  const rotate = labels.length > 6;
  const left = spec.yAxisTitle ? 78 : 62;
  const right = W - 24;
  const top = 22;
  const labelBand = rotate ? 58 : 30;
  const axisTitleBand = spec.xAxisTitle ? 24 : 0;
  const legendBand = multi ? 30 : 0;
  const H = top + 230 + labelBand + axisTitleBand + legendBand + 12;
  const bottom = top + 230;
  const plotW = right - left;

  const all = series.flatMap((entry) => entry.values);
  let yMin = Math.min(0, ...all);
  let yMax = Math.max(0, ...all);
  if (yMax === yMin) yMax = yMin + 1;
  const step = niceStep(yMax - yMin);
  yMin = Math.floor(yMin / step) * step;
  yMax = Math.ceil(yMax / step) * step;
  const y = (value: number) => bottom - ((value - yMin) / (yMax - yMin)) * (bottom - top);

  let out = svgOpen(H);
  for (let tick = yMin; tick <= yMax + step / 2; tick += step) {
    const ty = y(tick);
    out += `<line x1="${left}" y1="${f2(ty)}" x2="${right}" y2="${f2(ty)}" stroke="#e5e7eb" stroke-width="1"/>`;
    out += `<text x="${left - 8}" y="${f2(ty + 4)}" text-anchor="end" font-size="12" fill="#111827" ${FONT}>${escapeXml(fmt(tick))}</text>`;
  }
  out += `<line x1="${left}" y1="${top}" x2="${left}" y2="${bottom}" stroke="#111827" stroke-width="1.2"/>`;
  out += `<line x1="${left}" y1="${f2(y(0))}" x2="${right}" y2="${f2(y(0))}" stroke="#111827" stroke-width="1.2"/>`;

  const groupW = plotW / labels.length;
  if (kind === "bar") {
    const inner = groupW * 0.72;
    const barW = inner / series.length;
    series.forEach((entry, s) => {
      entry.values.forEach((value, i) => {
        const x = left + i * groupW + (groupW - inner) / 2 + s * barW;
        const top2 = Math.min(y(value), y(0));
        const height = Math.max(0.5, Math.abs(y(value) - y(0)));
        out += `<rect x="${f2(x)}" y="${f2(top2)}" width="${f2(barW - 1.5)}" height="${f2(height)}" fill="${PALETTE[s]}" stroke="#111827" stroke-width="0.8"/>`;
        if (!multi && labels.length <= 12) {
          out += `<text x="${f2(x + (barW - 1.5) / 2)}" y="${f2(value >= 0 ? top2 - 5 : top2 + height + 13)}" text-anchor="middle" font-size="11" fill="#111827" ${FONT}>${escapeXml(fmt(value))}</text>`;
        }
      });
    });
  } else {
    series.forEach((entry, s) => {
      const points = entry.values.map((value, i) => [left + (i + 0.5) * groupW, y(value)] as const);
      out += `<polyline points="${points.map(([px, py]) => `${f2(px)},${f2(py)}`).join(" ")}" fill="none" stroke="${s === 3 ? "#374151" : PALETTE[s]}" stroke-width="2" ${DASH[s] ? `stroke-dasharray="${DASH[s]}"` : ""}/>`;
      points.forEach(([px, py]) => { out += marker(s, px, py, PALETTE[s] === "#d1d5db" ? "#4b5563" : PALETTE[s]); });
    });
  }

  labels.forEach((label, i) => {
    const x = left + (i + 0.5) * groupW;
    const text = escapeXml(shorten(label, 16));
    out += rotate
      ? `<text x="${f2(x)}" y="${bottom + 16}" text-anchor="end" font-size="12" fill="#111827" transform="rotate(-32 ${f2(x)} ${bottom + 16})" ${FONT}>${text}</text>`
      : `<text x="${f2(x)}" y="${bottom + 18}" text-anchor="middle" font-size="12" fill="#111827" ${FONT}>${text}</text>`;
  });
  if (spec.xAxisTitle) out += `<text x="${f2((left + right) / 2)}" y="${bottom + labelBand + 14}" text-anchor="middle" font-size="13" fill="#111827" ${FONT}>${escapeXml(spec.xAxisTitle)}</text>`;
  if (spec.yAxisTitle) out += `<text x="16" y="${f2((top + bottom) / 2)}" text-anchor="middle" font-size="13" fill="#111827" transform="rotate(-90 16 ${f2((top + bottom) / 2)})" ${FONT}>${escapeXml(spec.yAxisTitle)}</text>`;

  if (multi) {
    const itemW = Math.min(150, plotW / series.length);
    const startX = left + (plotW - itemW * series.length) / 2;
    const ly = H - 16;
    series.forEach((entry, s) => {
      const lx = startX + s * itemW;
      out += kind === "bar"
        ? `<rect x="${f2(lx)}" y="${ly - 9}" width="12" height="12" fill="${PALETTE[s]}" stroke="#111827" stroke-width="0.8"/>`
        : `<line x1="${f2(lx)}" y1="${ly - 3}" x2="${f2(lx + 18)}" y2="${ly - 3}" stroke="${PALETTE[s]}" stroke-width="2" ${DASH[s] ? `stroke-dasharray="${DASH[s]}"` : ""}/>${marker(s, lx + 9, ly - 3, PALETTE[s] === "#d1d5db" ? "#4b5563" : PALETTE[s])}`;
      out += `<text x="${f2(lx + (kind === "bar" ? 18 : 24))}" y="${ly + 1}" font-size="12" fill="#111827" ${FONT}>${escapeXml(shorten(entry.name, 16))}</text>`;
    });
  }
  return `${out}</svg>`;
}

function renderPie(spec: ChartSpec): string {
  const values = spec.series[0].values;
  const total = values.reduce((a, b) => a + b, 0);
  const H = Math.max(300, 90 + spec.labels.length * 26);
  const cx = 190;
  const cy = H / 2;
  const radius = Math.min(120, H / 2 - 20);
  const shade = (i: number) => `hsl(0,0%,${spec.labels.length === 1 ? 30 : Math.round(18 + (i * 62) / (spec.labels.length - 1))}%)`;
  let out = svgOpen(H);
  let angle = -Math.PI / 2;
  values.forEach((value, i) => {
    const share = value / total;
    if (share <= 0) return;
    if (share >= 0.9999) {
      out += `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${shade(i)}" stroke="#ffffff" stroke-width="1.5"/>`;
      return;
    }
    const next = angle + share * Math.PI * 2;
    const [x1, y1, x2, y2] = [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), cx + radius * Math.cos(next), cy + radius * Math.sin(next)];
    out += `<path d="M${cx},${cy} L${f2(x1)},${f2(y1)} A${radius},${radius} 0 ${share > 0.5 ? 1 : 0} 1 ${f2(x2)},${f2(y2)} Z" fill="${shade(i)}" stroke="#ffffff" stroke-width="1.5"/>`;
    angle = next;
  });
  spec.labels.forEach((label, i) => {
    const ly = 40 + i * 26 + (H - 80 - spec.labels.length * 26) / 2;
    out += `<rect x="360" y="${f2(ly - 11)}" width="14" height="14" fill="${shade(i)}" stroke="#111827" stroke-width="0.8"/>`;
    out += `<text x="382" y="${f2(ly)}" font-size="14" fill="#111827" ${FONT}>${escapeXml(shorten(label, 22))} – ${((values[i] / total) * 100).toFixed(1)}%</text>`;
  });
  return `${out}</svg>`;
}

export function renderChartSvg(spec: ChartSpec): string {
  validateChart(spec);
  return spec.kind === "pie" ? renderPie(spec) : renderAxisChart(spec);
}

function wrapWords(text: string, max: number, maxLines: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if ((current + " " + word).trim().length > max && current) { lines.push(current); current = word; } else current = (current + " " + word).trim();
  }
  if (current) lines.push(current);
  return lines.length > maxLines ? [...lines.slice(0, maxLines - 1), shorten(lines.slice(maxLines - 1).join(" "), max)] : lines;
}

/** Clearly marked stand-in for a screenshot or photo the author must supply. The alt text starts with "Placeholder:" so status can find it. */
export function renderPlaceholderSvg(note: string): string {
  const lines = wrapWords(note || "Replace this with the image", 46, 3);
  const text = lines.map((line, i) => `<text x="320" y="${196 + i * 22}" text-anchor="middle" font-size="16" fill="#4b5563" ${FONT}>${escapeXml(line)}</text>`).join("");
  return `${svgOpen(360)}<rect x="8" y="8" width="624" height="344" fill="#f3f4f6" stroke="#9ca3af" stroke-width="2" stroke-dasharray="9 6"/>` +
    `<text x="320" y="150" text-anchor="middle" font-size="22" font-weight="bold" fill="#374151" ${FONT}>IMAGE PLACEHOLDER</text>${text}</svg>`;
}

export const svgDataUrl = (svg: string): string => `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
