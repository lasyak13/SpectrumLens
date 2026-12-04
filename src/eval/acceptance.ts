// Acceptance evidence: detection (Pd) and false-alarm (Pfa) rates on labelled SNR
// slices of the HELD-OUT test split, for the energy detector and the learned detector,
// both calibrated on the train split to the same target Pfa.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type SignalWindow, windowHash } from "../dsp/window.ts";
import { loadSplit, verifyFixtures, GENERATOR_VERSION } from "../io/fixtures.ts";
import { codeHash, loadHarnessCard, type HarnessCard } from "../provenance.ts";
import { renderChart } from "./chart.ts";
import { evaluate, fitDetectors, toRows, type Evaluation } from "./pipeline.ts";
import type { LearnedModel } from "../detect/detectors.ts";

export const DEFAULT_TARGET_PFA = 0.05;
/** Acceptance criteria, fixed before looking at test results. */
export const PD_REQUIRED = 0.9;
export const PD_REQUIRED_FROM_SNR_DB = 0;
export const PFA_TOLERANCE_FACTOR = 2;

export interface Check {
  id: string;
  description: string;
  passed: boolean;
  detail: string;
}

export interface AcceptanceReport {
  harness: HarnessCard;
  provenance: {
    fixtures_sha256: string;
    code_sha256: string;
    signal_window: SignalWindow;
    signal_window_sha256: string;
    generator_version: string;
    node_version: string;
    calibration_split: "train";
    evaluation_split: "test";
    target_pfa: number;
  };
  calibration: { energy_threshold_db: number; learned_threshold_logit: number };
  learned_model: LearnedModel;
  results: Evaluation;
  checks: Check[];
  passed: boolean;
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

export function runAcceptance(repoRoot: string, win: SignalWindow, targetPfa = DEFAULT_TARGET_PFA): AcceptanceReport {
  const fx = join(repoRoot, "fixtures");
  const integrity = verifyFixtures(fx);
  const train = loadSplit(fx, "train", "training");
  const test = loadSplit(fx, "test", "final_report");
  const fit = fitDetectors(toRows(train, win), targetPfa);
  const results = evaluate(fit, toRows(test, win));

  const checks: Check[] = [];
  checks.push({
    id: "fixture_integrity",
    description: "Every fixture file matches its SHA-256 in fixtures/manifest.json",
    passed: integrity.ok,
    detail: integrity.ok ? `${integrity.checked} files verified` : integrity.problems.slice(0, 5).join("; "),
  });
  for (const k of ["energy", "learned"] as const) {
    const pfa = results.pooled[k].pfa;
    checks.push({
      id: `${k}_pfa`,
      description: `${k} detector: pooled test Pfa <= ${PFA_TOLERANCE_FACTOR} x target (${PFA_TOLERANCE_FACTOR * targetPfa})`,
      passed: pfa.value !== null && pfa.value <= PFA_TOLERANCE_FACTOR * targetPfa,
      detail: `Pfa = ${pfa.value?.toFixed(4)} (${pfa.hits}/${pfa.trials})`,
    });
    const weak = results.slices.filter((s) => s.snr_slice_db >= PD_REQUIRED_FROM_SNR_DB && (s[k].pd.value ?? 0) < PD_REQUIRED);
    checks.push({
      id: `${k}_pd`,
      description: `${k} detector: Pd >= ${PD_REQUIRED} on every slice with SNR >= ${PD_REQUIRED_FROM_SNR_DB} dB`,
      passed: weak.length === 0,
      detail: weak.length ? `below target at ${weak.map((s) => `${s.snr_slice_db} dB`).join(", ")}` : "all slices pass",
    });
  }

  return {
    harness: loadHarnessCard(repoRoot),
    provenance: {
      fixtures_sha256: integrity.fixturesHash,
      code_sha256: codeHash(repoRoot),
      signal_window: win,
      signal_window_sha256: windowHash(win),
      generator_version: GENERATOR_VERSION,
      node_version: process.version,
      calibration_split: "train",
      evaluation_split: "test",
      target_pfa: targetPfa,
    },
    calibration: { energy_threshold_db: r4(fit.energy.threshold), learned_threshold_logit: r4(fit.learned.threshold) },
    learned_model: fit.model,
    results,
    checks,
    passed: checks.every((c) => c.passed),
  };
}

const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(1)}%`);
const ci = (c: [number, number] | null) => (c ? `${(c[0] * 100).toFixed(0)}-${(c[1] * 100).toFixed(0)}%` : "");

export function renderMarkdown(r: AcceptanceReport): string {
  const L: string[] = [];
  const w = r.provenance.signal_window;
  L.push(`# SpectrumLens acceptance evidence`);
  L.push("");
  L.push(`**Result: ${r.passed ? "PASS" : "FAIL"}**. Held-out test split, both detectors calibrated on the train split to a target Pfa of ${pct(r.provenance.target_pfa)}.`);
  L.push("");
  L.push(`Signal window: \`${w.window_type}\`, window_size ${w.window_size}, hop_size ${w.hop_size}.`);
  L.push("");
  L.push(`![Pd and Pfa by SNR slice](pd_pfa_by_snr.svg)`);
  L.push("");
  L.push(`## Detection and false-alarm rate per labelled SNR slice`);
  L.push("");
  L.push(`| SNR (dB) | Occupied / idle channels | Energy Pd (95% CI) | Learned Pd (95% CI) | Energy Pfa | Learned Pfa | Energy AUC | Learned AUC |`);
  L.push(`|---:|---:|---:|---:|---:|---:|---:|---:|`);
  for (const s of r.results.slices) {
    L.push(
      `| ${s.snr_slice_db} | ${s.occupied_channels} / ${s.idle_channels} | ${pct(s.energy.pd.value)} (${ci(s.energy.pd.ci95)}) | ` +
        `${pct(s.learned.pd.value)} (${ci(s.learned.pd.ci95)}) | ${pct(s.energy.pfa.value)} | ${pct(s.learned.pfa.value)} | ` +
        `${s.energy.auc?.toFixed(3) ?? "n/a"} | ${s.learned.auc?.toFixed(3) ?? "n/a"} |`
    );
  }
  const pe = r.results.pooled.energy;
  const pl = r.results.pooled.learned;
  L.push(`| **all** | | ${pct(pe.pd.value)} | ${pct(pl.pd.value)} | ${pct(pe.pfa.value)} (${pe.pfa.hits}/${pe.pfa.trials}) | ${pct(pl.pfa.value)} (${pl.pfa.hits}/${pl.pfa.trials}) | ${pe.auc?.toFixed(3)} | ${pl.auc?.toFixed(3)} |`);
  L.push("");
  L.push(`## Graduate extension: learned detector vs energy detection`);
  L.push("");
  L.push(`Mean Pd across slices: energy ${pct(r.results.mean_pd.energy)}, learned ${pct(r.results.mean_pd.learned)}.`);
  L.push("");
  L.push(`| Signal type | Channels | Energy Pd | Learned Pd |`);
  L.push(`|---|---:|---:|---:|`);
  for (const [t, v] of Object.entries(r.results.pd_by_signal_type))
    L.push(`| ${t} | ${v.channels} | ${pct(v.energy.value)} | ${pct(v.learned.value)} |`);
  L.push("");
  L.push(`## Acceptance checks`);
  L.push("");
  for (const c of r.checks) L.push(`- ${c.passed ? "PASS" : "FAIL"}: ${c.description} (${c.detail})`);
  L.push("");
  L.push(`## Provenance`);
  L.push("");
  L.push(`- Fixtures SHA-256: \`${r.provenance.fixtures_sha256}\``);
  L.push(`- Code SHA-256: \`${r.provenance.code_sha256}\``);
  L.push(`- Signal window SHA-256: \`${r.provenance.signal_window_sha256}\``);
  L.push(`- Thresholds: energy ${r.calibration.energy_threshold_db} dB over noise floor; learned logit ${r.calibration.learned_threshold_logit}`);
  L.push(`- Generator ${r.provenance.generator_version}, Node ${r.provenance.node_version}`);
  L.push(`- Catalog provenance: ${r.harness.provenance}`);
  L.push("");
  return L.join("\n");
}

export function writeAcceptance(repoRoot: string, r: AcceptanceReport): string[] {
  const dir = join(repoRoot, "reports");
  mkdirSync(dir, { recursive: true });
  const w = r.provenance.signal_window;
  const files = {
    "acceptance.json": JSON.stringify(r, null, 2) + "\n",
    "acceptance.md": renderMarkdown(r),
    "pd_pfa_by_snr.svg": renderChart(
      r.results.slices,
      r.provenance.target_pfa,
      `${w.window_type} window, ${w.window_size}-point FFT, hop ${w.hop_size}; thresholds set for ${pct(r.provenance.target_pfa)} Pfa on the train split`
    ),
  };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return Object.keys(files).map((f) => join("reports", f));
}
