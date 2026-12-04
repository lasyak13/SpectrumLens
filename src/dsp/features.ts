import { fail } from "../errors.ts";
import type { Capture, Channel } from "../types.ts";
import { welchPsd, type WelchResult } from "./psd.ts";
import type { SignalWindow } from "./window.ts";

/** Need at least this many FFT bins inside every channel, otherwise the window is too coarse. */
export const MIN_BINS_PER_CHANNEL = 4;
/** Percentile of in-channel bins used as the noise-floor estimate. */
export const NOISE_PERCENTILE = 0.25;

export interface ChannelFeatures {
  channel_id: string;
  center_offset_hz: number;
  bandwidth_hz: number;
  num_bins: number;
  /** Mean in-channel PSD relative to the noise floor (dB). The classic energy statistic. */
  snr_db: number;
  /** Strongest single bin relative to the noise floor (dB). Sensitive to narrowband carriers. */
  peak_snr_db: number;
  /** Peak-to-mean ratio of the in-channel PSD (dB). */
  crest_db: number;
  /** Geometric mean / arithmetic mean of the in-channel PSD: ~1 for noise, lower for structured spectra. */
  spectral_flatness: number;
  /** Coefficient of variation of channel power across frames: high for bursty signals. */
  temporal_cv: number;
  /** Fraction of in-channel bins more than 3 dB above the noise floor. */
  occupied_fraction: number;
  channel_power_db: number;
}

export interface CaptureFeatures {
  capture_id: string;
  noise_floor_db_per_hz: number;
  bin_width_hz: number;
  num_frames: number;
  channels: ChannelFeatures[];
}

const db = (x: number) => 10 * Math.log10(x);

export function channelBins(freqsHz: Float64Array, ch: Channel): number[] {
  const lo = ch.center_offset_hz - ch.bandwidth_hz / 2;
  const hi = ch.center_offset_hz + ch.bandwidth_hz / 2;
  const bins: number[] = [];
  for (let k = 0; k < freqsHz.length; k++) if (freqsHz[k] >= lo && freqsHz[k] < hi) bins.push(k);
  return bins;
}

export function quantile(sorted: ArrayLike<number>, p: number): number {
  if (sorted.length === 0) fail("EMPTY", "quantile of an empty set");
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function extractFeatures(capture: Capture, win: SignalWindow): CaptureFeatures {
  if (capture.channels.length === 0) fail("NO_CHANNELS", `capture ${capture.capture_id} has an empty channel plan`);
  const w: WelchResult = welchPsd(capture.i, capture.q, capture.sample_rate_hz, win);

  const binsByChannel = capture.channels.map((ch) => {
    const bins = channelBins(w.freqsHz, ch);
    if (bins.length < MIN_BINS_PER_CHANNEL)
      fail(
        "WINDOW_TOO_COARSE",
        `channel ${ch.id} (${ch.bandwidth_hz} Hz wide) covers only ${bins.length} FFT bin(s) with window_size ${win.window_size} ` +
          `(bin width ${w.binWidthHz.toFixed(1)} Hz); need at least ${MIN_BINS_PER_CHANNEL}. Use a larger window_size.`
      );
    return bins;
  });

  // Noise floor: low percentile of all in-channel bins. Robust while most bins are signal-free;
  // biased low by a fixed amount, which the Pfa calibration absorbs.
  const all: number[] = [];
  for (const bins of binsByChannel) for (const k of bins) all.push(w.psd[k]);
  all.sort((a, b) => a - b);
  const noise = Math.max(quantile(all, NOISE_PERCENTILE), Number.MIN_VALUE);
  if (!(all[all.length - 1] > 0))
    fail("DEAD_CAPTURE", `capture ${capture.capture_id} has zero power in every channel (all-zero or dead recording)`);

  const channels: ChannelFeatures[] = capture.channels.map((ch, idx) => {
    const bins = binsByChannel[idx];
    let sum = 0;
    let logSum = 0;
    let peak = 0;
    let above = 0;
    for (const k of bins) {
      const v = Math.max(w.psd[k], Number.MIN_VALUE);
      sum += v;
      logSum += Math.log(v);
      if (v > peak) peak = v;
      if (v > 2 * noise) above++;
    }
    const mean = sum / bins.length;
    const framePowers = w.framePsd.map((f) => {
      let s = 0;
      for (const k of bins) s += f[k];
      return s / bins.length;
    });
    const fm = framePowers.reduce((a, b) => a + b, 0) / framePowers.length;
    const fv = framePowers.reduce((a, b) => a + (b - fm) ** 2, 0) / framePowers.length;
    return {
      channel_id: ch.id,
      center_offset_hz: ch.center_offset_hz,
      bandwidth_hz: ch.bandwidth_hz,
      num_bins: bins.length,
      snr_db: db(mean / noise),
      peak_snr_db: db(peak / noise),
      crest_db: db(peak / mean),
      spectral_flatness: Math.exp(logSum / bins.length) / mean,
      temporal_cv: fm > 0 ? Math.sqrt(fv) / fm : 0,
      occupied_fraction: above / bins.length,
      channel_power_db: db(mean * w.binWidthHz * bins.length),
    };
  });

  return {
    capture_id: capture.capture_id,
    noise_floor_db_per_hz: db(noise),
    bin_width_hz: w.binWidthHz,
    num_frames: w.numFrames,
    channels,
  };
}
