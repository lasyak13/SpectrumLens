// Dependency-free SVG chart: Pd vs SNR (left) and Pfa vs SNR (right) for both detectors.
// Two panels instead of a dual axis; light and dark palettes; <title> tooltips on every point.
import type { SliceMetrics } from "./pipeline.ts";

const W = 900;
const H = 425;
const PANEL_W = 360;
const PANEL_H = 250;
const TOP = 92;
const LEFTS = [70, 510];

interface Series {
  key: "energy" | "learned";
  label: string;
  cls: string;
}
const SERIES: Series[] = [
  { key: "energy", label: "Energy detector", cls: "s1" },
  { key: "learned", label: "Learned detector", cls: "s2" },
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(1)}%`);

export function renderChart(slices: SliceMetrics[], targetPfa: number, subtitle: string): string {
  const snrs = slices.map((s) => s.snr_slice_db);
  const xMin = Math.min(...snrs);
  const xMax = Math.max(...snrs);
  const pfaMax = Math.max(
    targetPfa * 3,
    ...slices.flatMap((s) => [s.energy.pfa.ci95?.[1] ?? 0, s.learned.pfa.ci95?.[1] ?? 0])
  );
  const yMaxes = [1, Math.min(1, Math.ceil(pfaMax * 20) / 20)];
  const x = (left: number, v: number) => left + ((v - xMin) / (xMax - xMin)) * PANEL_W;
  const y = (panel: number, v: number) => TOP + PANEL_H - (v / yMaxes[panel]) * PANEL_H;

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="t d">`);
  out.push(`<title id="t">SpectrumLens acceptance evidence: detection and false-alarm rate by SNR slice</title>`);
  out.push(`<desc id="d">${esc(subtitle)}</desc>`);
  out.push(`<style>
  .bg{fill:#ffffff}.tp{fill:#191919}.ts{fill:#666666}.grid{stroke:#e6e6e6;stroke-width:1}.axis{stroke:#999999;stroke-width:1}
  .s1{stroke:#257de0;fill:#257de0}.s2{stroke:#f47230;fill:#f47230}.ref{stroke:#666666;stroke-dasharray:4 4;stroke-width:1}
  .line{fill:none;stroke-width:2}.band{stroke:none;opacity:.14}.pt{stroke:#ffffff;stroke-width:2}
  text{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  @media (prefers-color-scheme: dark){
    .bg{fill:#191919}.tp{fill:#efefef}.ts{fill:#9c9c9c}.grid{stroke:#333333}.axis{stroke:#666666}
    .s1{stroke:#338ced;fill:#338ced}.s2{stroke:#e76624;fill:#e76624}.ref{stroke:#9c9c9c}.pt{stroke:#191919}
  }
</style>`);
  out.push(`<rect class="bg" width="${W}" height="${H}"/>`);
  out.push(`<text class="tp" x="20" y="28" font-size="16" font-weight="600">Detection and false-alarm rate by labelled SNR slice (held-out test split)</text>`);
  out.push(`<text class="ts" x="20" y="48" font-size="12">${esc(subtitle)}</text>`);

  const panels = [
    { title: "Probability of detection (Pd)", get: (s: SliceMetrics, k: "energy" | "learned") => s[k].pd },
    { title: `Probability of false alarm (Pfa), target ${pct(targetPfa)}`, get: (s: SliceMetrics, k: "energy" | "learned") => s[k].pfa },
  ];

  panels.forEach((p, pi) => {
    const left = LEFTS[pi];
    out.push(`<text class="tp" x="${left}" y="${TOP - 18}" font-size="13" font-weight="600">${esc(p.title)}</text>`);
    const ticks = 5;
    for (let t = 0; t <= ticks; t++) {
      const v = (yMaxes[pi] * t) / ticks;
      const yy = y(pi, v);
      out.push(`<line class="grid" x1="${left}" x2="${left + PANEL_W}" y1="${yy}" y2="${yy}"/>`);
      out.push(`<text class="ts" x="${left - 8}" y="${yy + 4}" font-size="11" text-anchor="end">${(v * 100).toFixed(0)}%</text>`);
    }
    for (const s of snrs) {
      const xx = x(left, s);
      out.push(`<text class="ts" x="${xx}" y="${TOP + PANEL_H + 18}" font-size="11" text-anchor="middle">${s}</text>`);
    }
    out.push(`<line class="axis" x1="${left}" x2="${left + PANEL_W}" y1="${TOP + PANEL_H}" y2="${TOP + PANEL_H}"/>`);
    out.push(`<text class="ts" x="${left + PANEL_W / 2}" y="${TOP + PANEL_H + 38}" font-size="12" text-anchor="middle">Channel SNR (dB)</text>`);
    if (pi === 1) {
      const yy = y(1, targetPfa);
      out.push(`<line class="ref" x1="${left}" x2="${left + PANEL_W}" y1="${yy}" y2="${yy}"/>`);
      out.push(`<text class="ts" x="${left + PANEL_W}" y="${yy - 5}" font-size="11" text-anchor="end">target</text>`);
    }
    for (const se of SERIES) {
      const pts = slices
        .map((s) => ({ s: s.snr_slice_db, r: p.get(s, se.key) }))
        .filter((d) => d.r.value !== null && d.r.ci95);
      if (!pts.length) continue;
      const upper = pts.map((d) => `${x(left, d.s)},${y(pi, d.r.ci95![1])}`);
      const lower = pts.map((d) => `${x(left, d.s)},${y(pi, d.r.ci95![0])}`).reverse();
      out.push(`<polygon class="band ${se.cls}" points="${[...upper, ...lower].join(" ")}"/>`);
      out.push(`<polyline class="line ${se.cls}" points="${pts.map((d) => `${x(left, d.s)},${y(pi, d.r.value!)}`).join(" ")}"/>`);
      for (const d of pts) {
        const tip = `${se.label}, ${d.s} dB: ${pct(d.r.value)} (${d.r.hits}/${d.r.trials}; 95% CI ${pct(d.r.ci95![0])}-${pct(d.r.ci95![1])})`;
        out.push(`<circle class="pt ${se.cls}" cx="${x(left, d.s)}" cy="${y(pi, d.r.value!)}" r="4.5"><title>${esc(tip)}</title></circle>`);
      }
    }
  });

  // Legend (always present for two series).
  let lx = 20;
  for (const se of SERIES) {
    out.push(`<line class="line ${se.cls}" x1="${lx}" x2="${lx + 22}" y1="${H - 16}" y2="${H - 16}"/>`);
    out.push(`<circle class="pt ${se.cls}" cx="${lx + 11}" cy="${H - 16}" r="4.5"/>`);
    out.push(`<text class="tp" x="${lx + 30}" y="${H - 12}" font-size="12">${se.label}</text>`);
    lx += 170;
  }
  out.push(`<text class="ts" x="${lx}" y="${H - 12}" font-size="12">Shaded bands: 95% Wilson confidence intervals</text>`);
  out.push(`</svg>`);
  return out.join("\n") + "\n";
}
