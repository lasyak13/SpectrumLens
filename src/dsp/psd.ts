import { fail } from "../errors.ts";
import { fft } from "./fft.ts";
import { type SignalWindow, windowCoefficients } from "./window.ts";

export interface WelchResult {
  /** Baseband frequency of each bin in Hz, ascending from -fs/2 (FFT-shifted). */
  freqsHz: Float64Array;
  /** Welch-averaged two-sided power spectral density (linear power per Hz), FFT-shifted. */
  psd: Float64Array;
  /** Per-frame PSD (FFT-shifted), used for temporal features. */
  framePsd: Float64Array[];
  binWidthHz: number;
  numFrames: number;
}

// Welch's method: split the capture into overlapping frames (the signal window),
// taper each frame, FFT, and average |X|^2. Normalised so that summing
// psd * binWidth over all bins gives the mean signal power.
export function welchPsd(i: Float64Array, q: Float64Array, sampleRateHz: number, win: SignalWindow): WelchResult {
  const n = win.window_size;
  if (i.length !== q.length) fail("IQ_LENGTH", `I and Q have different lengths (${i.length} vs ${q.length})`);
  if (!(sampleRateHz > 0)) fail("SAMPLE_RATE", `sample rate must be > 0, got ${sampleRateHz}`);
  if (i.length < n)
    fail("TOO_SHORT", `capture has ${i.length} samples but the signal window needs at least ${n} (window_size)`);

  const w = windowCoefficients(n, win.window_type);
  let u = 0;
  for (let k = 0; k < n; k++) u += w[k] * w[k];
  const scale = 1 / (sampleRateHz * u);

  const psd = new Float64Array(n);
  const framePsd: Float64Array[] = [];
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const half = n >> 1;

  for (let start = 0; start + n <= i.length; start += win.hop_size) {
    for (let k = 0; k < n; k++) {
      re[k] = i[start + k] * w[k];
      im[k] = q[start + k] * w[k];
    }
    fft(re, im);
    const f = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const src = (k + half) % n; // fftshift: output bin 0 is -fs/2
      f[k] = (re[src] * re[src] + im[src] * im[src]) * scale;
    }
    framePsd.push(f);
  }
  for (const f of framePsd) for (let k = 0; k < n; k++) psd[k] += f[k];
  for (let k = 0; k < n; k++) psd[k] /= framePsd.length;

  const binWidthHz = sampleRateHz / n;
  const freqsHz = new Float64Array(n);
  for (let k = 0; k < n; k++) freqsHz[k] = (k - half) * binWidthHz;
  return { freqsHz, psd, framePsd, binWidthHz, numFrames: framePsd.length };
}
