import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Capture } from "../src/types.ts";
import { CHANNEL_PLAN, synthesizeCapture, type SynthSpec } from "../src/synth/generate.ts";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const FIXTURES = join(ROOT, "fixtures");
export const WIN = { window_size: 256, hop_size: 128, window_type: "hann" as const };

export function tmp(prefix = "spectrumlens-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function synthCapture(spec: Partial<SynthSpec> & { snr_db: number }): Capture {
  const s = synthesizeCapture({ capture_id: "t", seed: 7, impairments: false, bursts: false, ...spec });
  return { capture_id: s.capture_id, sample_rate_hz: s.sample_rate_hz, center_freq_hz: s.center_freq_hz, i: s.i, q: s.q, channels: CHANNEL_PLAN, source: "memory", sha256: null };
}

export function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
}
