// The SIGNAL WINDOW is SpectrumLens's editable unit: the only thing the
// evolution loop is allowed to change. It lives in signal_window.json.
import { createHash } from "node:crypto";
import { fail } from "../errors.ts";
import { isPowerOfTwo } from "./fft.ts";
import { readTextFile } from "../io/text.ts";

export const WINDOW_TYPES = ["rectangular", "hann", "hamming", "blackman", "blackman_harris"] as const;
export type WindowType = (typeof WINDOW_TYPES)[number];

export interface SignalWindow {
  window_size: number; // FFT length in samples (power of two)
  hop_size: number;    // samples between successive frames (overlap = window_size - hop_size)
  window_type: WindowType;
}

export const MIN_WINDOW = 16;
export const MAX_WINDOW = 65536;
const KEYS = ["window_size", "hop_size", "window_type"];

export function validateSignalWindow(x: unknown, where = "signal window"): SignalWindow {
  if (typeof x !== "object" || x === null || Array.isArray(x)) fail("WINDOW_SCHEMA", `${where}: must be a JSON object`);
  const o = x as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !KEYS.includes(k) && !k.startsWith("$"));
  if (extra.length) fail("WINDOW_SCHEMA", `${where}: unknown field(s) ${extra.join(", ")}; allowed: ${KEYS.join(", ")}`);
  const { window_size, hop_size, window_type } = o;
  if (typeof window_size !== "number" || !isPowerOfTwo(window_size) || window_size < MIN_WINDOW || window_size > MAX_WINDOW)
    fail("WINDOW_SIZE", `${where}: window_size must be a power of two between ${MIN_WINDOW} and ${MAX_WINDOW}, got ${JSON.stringify(window_size)}`);
  if (typeof hop_size !== "number" || !Number.isInteger(hop_size) || hop_size < 1 || hop_size > window_size)
    fail("WINDOW_HOP", `${where}: hop_size must be an integer between 1 and window_size (${window_size}), got ${JSON.stringify(hop_size)}`);
  if (typeof window_type !== "string" || !(WINDOW_TYPES as readonly string[]).includes(window_type))
    fail("WINDOW_TYPE", `${where}: window_type must be one of ${WINDOW_TYPES.join(", ")}, got ${JSON.stringify(window_type)}`);
  return { window_size, hop_size, window_type: window_type as WindowType };
}

export function loadSignalWindow(path: string): SignalWindow {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readTextFile(path));
  } catch (e) {
    fail("WINDOW_READ", `cannot read signal window ${path}: ${(e as Error).message}`);
  }
  return validateSignalWindow(parsed, path);
}

export function windowKey(w: SignalWindow): string {
  return `${w.window_type}-${w.window_size}-hop${w.hop_size}`;
}

export function windowHash(w: SignalWindow): string {
  const canonical = JSON.stringify({ window_size: w.window_size, hop_size: w.hop_size, window_type: w.window_type });
  return createHash("sha256").update(canonical).digest("hex");
}

// Periodic ("DFT-even") windows, the standard choice for spectral estimation.
export function windowCoefficients(n: number, type: WindowType): Float64Array {
  if (!Number.isInteger(n) || n < 1) fail("WINDOW_SIZE", `window length must be a positive integer, got ${n}`);
  const w = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const x = (2 * Math.PI * k) / n;
    switch (type) {
      case "rectangular": w[k] = 1; break;
      case "hann": w[k] = 0.5 - 0.5 * Math.cos(x); break;
      case "hamming": w[k] = 0.54 - 0.46 * Math.cos(x); break;
      case "blackman": w[k] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x); break;
      case "blackman_harris":
        w[k] = 0.35875 - 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) - 0.01168 * Math.cos(3 * x);
        break;
      default: fail("WINDOW_TYPE", `unknown window type ${String(type)}`);
    }
  }
  return w;
}
