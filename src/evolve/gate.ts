// The evolution gate for SpectrumLens's editable unit (the signal window).
//
// A candidate window replaces the current one ONLY if, on the dev split,
//   1. it is a valid window that resolves every channel (>= 4 FFT bins each),
//   2. both detectors keep pooled dev Pfa <= PFA_LIMIT_FACTOR x target Pfa, and
//   3. mean Pd at a matched false-alarm rate (threshold re-set on dev so both windows are
//      compared at exactly the target Pfa; averaged over SNR slices and both detectors)
//      improves by >= MIN_IMPROVEMENT.
// Detectors are re-fit and re-calibrated on the train split for every candidate.
// The held-out test split is never touched here (loadSplit refuses it).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SpectrumLensError } from "../errors.ts";
import { type SignalWindow, validateSignalWindow, windowKey } from "../dsp/window.ts";
import { loadSplit, verifyFixtures, type LabelledCapture } from "../io/fixtures.ts";
import { evaluate, fitDetectors, meanPdAtMatchedPfa, toRows } from "../eval/pipeline.ts";
import { codeHash } from "../provenance.ts";
import { decodeText } from "../io/text.ts";

export const MIN_IMPROVEMENT = 0.01;
export const PFA_LIMIT_FACTOR = 1.5;

export interface WindowScore {
  window: SignalWindow;
  valid: boolean;
  error?: string;
  objective: number;
  mean_pd_energy: number;
  mean_pd_learned: number;
  dev_pfa_energy: number;
  dev_pfa_learned: number;
  pfa_ok: boolean;
}

export interface EvolutionData {
  train: LabelledCapture[];
  dev: LabelledCapture[];
}

export function loadEvolutionData(repoRoot: string): EvolutionData {
  const fx = join(repoRoot, "fixtures");
  return { train: loadSplit(fx, "train", "training"), dev: loadSplit(fx, "dev", "evolution") };
}

export function scoreWindow(data: EvolutionData, win: SignalWindow, targetPfa: number): WindowScore {
  try {
    const fit = fitDetectors(toRows(data.train, win), targetPfa);
    const devRows = toRows(data.dev, win);
    const ev = evaluate(fit, devRows);
    const mE = meanPdAtMatchedPfa(fit.energy, devRows, targetPfa);
    const mL = meanPdAtMatchedPfa(fit.learned, devRows, targetPfa);
    const pe = ev.pooled.energy.pfa.value ?? 1;
    const pl = ev.pooled.learned.pfa.value ?? 1;
    return {
      window: win,
      valid: true,
      objective: (mE + mL) / 2,
      mean_pd_energy: mE,
      mean_pd_learned: mL,
      dev_pfa_energy: pe,
      dev_pfa_learned: pl,
      pfa_ok: pe <= PFA_LIMIT_FACTOR * targetPfa && pl <= PFA_LIMIT_FACTOR * targetPfa,
    };
  } catch (e) {
    if (!(e instanceof SpectrumLensError)) throw e;
    return { window: win, valid: false, error: e.message, objective: 0, mean_pd_energy: 0, mean_pd_learned: 0, dev_pfa_energy: 1, dev_pfa_learned: 1, pfa_ok: false };
  }
}

export interface GateDecision {
  accepted: boolean;
  reason: string;
  current: WindowScore;
  candidate: WindowScore;
}

export function gate(current: WindowScore, candidate: WindowScore): GateDecision {
  const base = { current, candidate };
  if (windowKey(current.window) === windowKey(candidate.window))
    return { ...base, accepted: false, reason: "candidate is identical to the current signal window" };
  if (!candidate.valid) return { ...base, accepted: false, reason: `invalid candidate: ${candidate.error}` };
  if (!candidate.pfa_ok)
    return {
      ...base,
      accepted: false,
      reason: `false-alarm budget exceeded on dev (energy ${candidate.dev_pfa_energy.toFixed(3)}, learned ${candidate.dev_pfa_learned.toFixed(3)}, limit ${PFA_LIMIT_FACTOR} x target)`,
    };
  const gain = candidate.objective - current.objective;
  if (gain < MIN_IMPROVEMENT)
    return { ...base, accepted: false, reason: `dev mean Pd (at matched Pfa) changed by ${gain >= 0 ? "+" : ""}${gain.toFixed(4)}, below the required +${MIN_IMPROVEMENT}` };
  return { ...base, accepted: true, reason: `dev mean Pd (at matched Pfa) improved by +${gain.toFixed(4)} and the false-alarm budget holds` };
}

// ------------------------------------------------------------------ history & apply
export interface HistoryEntry {
  time: string;
  source: "auto" | "cordis" | "manual" | "rollback";
  accepted: boolean;
  reason: string;
  from: SignalWindow;
  to: SignalWindow;
  current_score: Omit<WindowScore, "window"> | null;
  candidate_score: Omit<WindowScore, "window"> | null;
  fixtures_sha256: string;
  code_sha256: string;
}

const strip = (s: WindowScore): Omit<WindowScore, "window"> => {
  const { window: _w, ...rest } = s;
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  return { ...rest, objective: r(rest.objective), mean_pd_energy: r(rest.mean_pd_energy), mean_pd_learned: r(rest.mean_pd_learned), dev_pfa_energy: r(rest.dev_pfa_energy), dev_pfa_learned: r(rest.dev_pfa_learned) };
};

export function historyPath(repoRoot: string): string {
  return join(repoRoot, "evolution", "history.jsonl");
}

export function recordDecision(repoRoot: string, source: HistoryEntry["source"], d: GateDecision): HistoryEntry {
  const entry: HistoryEntry = {
    time: new Date().toISOString(),
    source,
    accepted: d.accepted,
    reason: d.reason,
    from: d.current.window,
    to: d.candidate.window,
    current_score: strip(d.current),
    candidate_score: strip(d.candidate),
    fixtures_sha256: verifyFixtures(join(repoRoot, "fixtures")).fixturesHash,
    code_sha256: codeHash(repoRoot),
  };
  mkdirSync(join(repoRoot, "evolution"), { recursive: true });
  appendFileSync(historyPath(repoRoot), JSON.stringify(entry) + "\n");
  if (d.accepted) writeWindow(repoRoot, d.candidate.window);
  return entry;
}

export function writeWindow(repoRoot: string, w: SignalWindow): void {
  writeFileSync(join(repoRoot, "signal_window.json"), JSON.stringify(w, null, 2) + "\n");
}

export function readHistory(repoRoot: string): HistoryEntry[] {
  const p = historyPath(repoRoot);
  if (!existsSync(p)) return [];
  return decodeText(readFileSync(p))
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as HistoryEntry);
}

/** Undo the most recent accepted change (mirrors `cordis-evolution rollback`). */
export function rollback(repoRoot: string, current: SignalWindow): HistoryEntry | null {
  const last = [...readHistory(repoRoot)].reverse().find((e) => e.accepted);
  if (!last) return null;
  if (windowKey(last.to) !== windowKey(current))
    throw new SpectrumLensError("ROLLBACK", "signal_window.json was edited by hand since the last accepted change; restore it manually");
  const entry: HistoryEntry = {
    time: new Date().toISOString(),
    source: "rollback",
    accepted: true,
    reason: `rolled back the change from ${last.time}`,
    from: current,
    to: validateSignalWindow(last.from),
    current_score: null,
    candidate_score: null,
    fixtures_sha256: verifyFixtures(join(repoRoot, "fixtures")).fixturesHash,
    code_sha256: codeHash(repoRoot),
  };
  appendFileSync(historyPath(repoRoot), JSON.stringify(entry) + "\n");
  writeWindow(repoRoot, entry.to);
  return entry;
}
