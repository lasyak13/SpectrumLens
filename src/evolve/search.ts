// Automatic evolution of the signal window: a deterministic hill-climb.
// Each round proposes the neighbours of the current window, scores them on the dev
// split, and sends the best one through the same gate as any external proposal.
import { WINDOW_TYPES, type SignalWindow, windowKey } from "../dsp/window.ts";
import { gate, scoreWindow, type EvolutionData, type GateDecision, type WindowScore } from "./gate.ts";

export const SEARCH_MIN_SIZE = 64;
export const SEARCH_MAX_SIZE = 4096;
const HOP_FRACTIONS = [0.25, 0.5, 0.75];

export function neighbours(w: SignalWindow): SignalWindow[] {
  const sizes = [w.window_size / 2, w.window_size, w.window_size * 2].filter((n) => n >= SEARCH_MIN_SIZE && n <= SEARCH_MAX_SIZE);
  const out = new Map<string, SignalWindow>();
  for (const n of sizes)
    for (const f of HOP_FRACTIONS)
      for (const t of WINDOW_TYPES) {
        const c: SignalWindow = { window_size: n, hop_size: Math.max(1, Math.round(n * f)), window_type: t };
        if (windowKey(c) !== windowKey(w)) out.set(windowKey(c), c);
      }
  return [...out.values()];
}

export interface RoundResult {
  round: number;
  evaluated: number;
  decision: GateDecision;
}

export function searchRound(data: EvolutionData, current: WindowScore, targetPfa: number, round: number): RoundResult {
  const cands = neighbours(current.window).map((c) => scoreWindow(data, c, targetPfa));
  const eligible = cands.filter((c) => c.valid && c.pfa_ok);
  // Best objective; ties broken by the cheaper window (smaller FFT, larger hop), then by name.
  const pool = eligible.length ? eligible : cands;
  pool.sort(
    (a, b) =>
      b.objective - a.objective ||
      a.window.window_size - b.window.window_size ||
      b.window.hop_size - a.window.hop_size ||
      windowKey(a.window).localeCompare(windowKey(b.window))
  );
  return { round, evaluated: cands.length, decision: gate(current, pool[0]) };
}
