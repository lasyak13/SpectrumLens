// Synthetic I/Q generator for labelled SNR slices.
//
// SNR definition (used everywhere in SpectrumLens):
//   snr_db = 10*log10( signal power / noise power inside the 200 kHz channel )
// The noise is complex white Gaussian with total power 1 across the full sample rate,
// so the in-channel noise power is 1 * 200 kHz / 2 MHz = 0.1.
// For bursty signals, signal power is measured over the time the burst is on.
import { fail } from "../errors.ts";
import type { CaptureLabels, Channel, ChannelLabel } from "../types.ts";
import { createRng, type Rng } from "./rng.ts";

export const SAMPLE_RATE_HZ = 2_000_000;
export const CENTER_FREQ_HZ = 915_000_000;
export const NUM_SAMPLES = 8192;
export const CHANNEL_SPACING_HZ = 250_000;
export const CHANNEL_BANDWIDTH_HZ = 200_000;
export const NUM_CHANNELS = 8;
export const SNR_SLICES_DB = [-15, -12, -9, -6, -3, 0, 3, 6] as const;
export const SIGNAL_TYPES = ["cw", "qpsk", "fsk", "noise_like"] as const;
export type SignalType = (typeof SIGNAL_TYPES)[number];

export const CHANNEL_PLAN: Channel[] = Array.from({ length: NUM_CHANNELS }, (_, k) => ({
  id: `ch${k}`,
  center_offset_hz: (k - (NUM_CHANNELS - 1) / 2) * CHANNEL_SPACING_HZ,
  bandwidth_hz: CHANNEL_BANDWIDTH_HZ,
}));

export interface SynthSpec {
  capture_id: string;
  seed: number;
  snr_db: number;
  num_samples?: number;
  occupancy_prob?: number;
  /** Force which channels are occupied (otherwise random with occupancy_prob). */
  mask?: boolean[];
  /** Force the signal type for each occupied channel (cycled). */
  types?: SignalType[];
  /** "auto" = random impairments on ~30% of captures; true/false forces them. */
  impairments?: "auto" | boolean;
  /** Allow random bursts (default true). */
  bursts?: boolean;
}

export interface SynthCapture {
  capture_id: string;
  sample_rate_hz: number;
  center_freq_hz: number;
  channels: Channel[];
  i: Float64Array;
  q: Float64Array;
  labels: CaptureLabels;
  impairments: { dc_offset: number; iq_gain_imbalance: number; iq_phase_deg: number } | null;
}

function lowpassTaps(cutoffHz: number, fs: number, numTaps = 129): Float64Array {
  const h = new Float64Array(numTaps);
  const fc = cutoffHz / fs;
  const m = (numTaps - 1) / 2;
  let sum = 0;
  for (let k = 0; k < numTaps; k++) {
    const x = k - m;
    const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * k) / (numTaps - 1));
    h[k] = sinc * w;
    sum += h[k];
  }
  for (let k = 0; k < numTaps; k++) h[k] /= sum;
  return h;
}

function filterSame(re: Float64Array, im: Float64Array, h: Float64Array): [Float64Array, Float64Array] {
  const n = re.length;
  const m = (h.length - 1) / 2;
  const outR = new Float64Array(n);
  const outI = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    let sr = 0;
    let si = 0;
    for (let k = 0; k < h.length; k++) {
      const idx = t + m - k;
      if (idx < 0 || idx >= n) continue;
      sr += h[k] * re[idx];
      si += h[k] * im[idx];
    }
    outR[t] = sr;
    outI[t] = si;
  }
  return [outR, outI];
}

/** Complex baseband waveform (centred at 0 Hz) and its approximate occupied bandwidth. */
function makeBaseband(type: SignalType, n: number, fs: number, rng: Rng): { re: Float64Array; im: Float64Array; bw: number } {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  switch (type) {
    case "cw": {
      const ph = rng.range(0, 2 * Math.PI);
      re.fill(Math.cos(ph));
      im.fill(Math.sin(ph));
      return { re, im, bw: 0 };
    }
    case "qpsk": {
      const rs = rng.range(20_000, 100_000);
      let sym = -1;
      let sr = 0;
      let si = 0;
      for (let t = 0; t < n; t++) {
        const s = Math.floor((t * rs) / fs);
        if (s !== sym) {
          sym = s;
          sr = rng.uniform() < 0.5 ? -Math.SQRT1_2 : Math.SQRT1_2;
          si = rng.uniform() < 0.5 ? -Math.SQRT1_2 : Math.SQRT1_2;
        }
        re[t] = sr;
        im[t] = si;
      }
      const [fr, fi] = filterSame(re, im, lowpassTaps(0.6 * rs, fs));
      return { re: fr, im: fi, bw: 1.2 * rs };
    }
    case "fsk": {
      const rs = rng.range(10_000, 40_000);
      const dev = rs / 2; // modulation index 1
      let sym = -1;
      let f = 0;
      let ph = rng.range(0, 2 * Math.PI);
      for (let t = 0; t < n; t++) {
        const s = Math.floor((t * rs) / fs);
        if (s !== sym) {
          sym = s;
          f = rng.uniform() < 0.5 ? -dev : dev;
        }
        re[t] = Math.cos(ph);
        im[t] = Math.sin(ph);
        ph += (2 * Math.PI * f) / fs;
      }
      return { re, im, bw: 2 * dev + 2 * rs };
    }
    case "noise_like": {
      const b = rng.range(60_000, 160_000);
      for (let t = 0; t < n; t++) {
        re[t] = rng.normal();
        im[t] = rng.normal();
      }
      const [fr, fi] = filterSame(re, im, lowpassTaps(b / 2, fs));
      return { re: fr, im: fi, bw: b };
    }
  }
}

export function synthesizeCapture(spec: SynthSpec): SynthCapture {
  const n = spec.num_samples ?? NUM_SAMPLES;
  const fs = SAMPLE_RATE_HZ;
  if (!Number.isInteger(n) || n < 1) fail("SYNTH", `num_samples must be a positive integer, got ${n}`);
  const rng = createRng(spec.seed);
  const pOcc = spec.occupancy_prob ?? 0.5;
  const mask = spec.mask ?? CHANNEL_PLAN.map(() => rng.uniform() < pOcc);
  if (mask.length !== NUM_CHANNELS) fail("SYNTH", `mask must have ${NUM_CHANNELS} entries`);

  const noiseStd = Math.SQRT1_2; // total complex noise power = 1
  const i = new Float64Array(n);
  const q = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    i[t] = noiseStd * rng.normal();
    q[t] = noiseStd * rng.normal();
  }

  const chNoisePower = CHANNEL_BANDWIDTH_HZ / fs; // 0.1
  const sigPower = chNoisePower * Math.pow(10, spec.snr_db / 10);
  const labels: Record<string, ChannelLabel> = {};
  let typeIdx = 0;

  CHANNEL_PLAN.forEach((ch, idx) => {
    if (!mask[idx]) {
      labels[ch.id] = { occupied: false, snr_db: null, signal_type: null, bandwidth_hz: null, bursty: false };
      return;
    }
    const type: SignalType = spec.types ? spec.types[typeIdx++ % spec.types.length] : rng.pick(SIGNAL_TYPES);
    const { re, im, bw } = makeBaseband(type, n, fs, rng);

    // Random placement inside the channel, never bin-centred on purpose.
    const maxOff = Math.max(0, CHANNEL_BANDWIDTH_HZ / 2 - bw / 2 - 15_000);
    const fOff = ch.center_offset_hz + rng.range(-maxOff, maxOff);

    // Optional burst: on for a random 40-80% contiguous stretch.
    let on0 = 0;
    let on1 = n;
    const bursty = (spec.bursts ?? true) && rng.uniform() < 0.25;
    if (bursty) {
      const len = Math.floor(rng.range(0.4, 0.8) * n);
      on0 = rng.int(n - len + 1);
      on1 = on0 + len;
    }
    let p = 0;
    for (let t = on0; t < on1; t++) p += re[t] * re[t] + im[t] * im[t];
    p /= on1 - on0;
    const g = Math.sqrt(sigPower / p);
    const ph0 = rng.range(0, 2 * Math.PI);
    for (let t = on0; t < on1; t++) {
      const ph = ph0 + (2 * Math.PI * fOff * t) / fs;
      const c = Math.cos(ph);
      const s = Math.sin(ph);
      i[t] += g * (re[t] * c - im[t] * s);
      q[t] += g * (re[t] * s + im[t] * c);
    }
    labels[ch.id] = {
      occupied: true,
      snr_db: spec.snr_db,
      signal_type: type,
      bandwidth_hz: Math.round(bw),
      bursty,
    };
  });

  // Receiver impairments typical of low-cost SDRs: DC offset and I/Q imbalance.
  let impairments: SynthCapture["impairments"] = null;
  const useImp = spec.impairments === "auto" || spec.impairments === undefined ? rng.uniform() < 0.3 : spec.impairments;
  if (useImp) {
    const dc = rng.range(0.05, 0.3);
    const dcPh = rng.range(0, 2 * Math.PI);
    const eps = rng.range(0, 0.05);
    const phi = (rng.range(0, 3) * Math.PI) / 180;
    for (let t = 0; t < n; t++) {
      const it = i[t];
      const qt = q[t];
      i[t] = it + dc * Math.cos(dcPh);
      q[t] = (1 + eps) * (qt * Math.cos(phi) - it * Math.sin(phi)) + dc * Math.sin(dcPh);
    }
    impairments = { dc_offset: round(dc, 4), iq_gain_imbalance: round(eps, 4), iq_phase_deg: round((phi * 180) / Math.PI, 3) };
  }

  return {
    capture_id: spec.capture_id,
    sample_rate_hz: fs,
    center_freq_hz: CENTER_FREQ_HZ,
    channels: CHANNEL_PLAN,
    i,
    q,
    labels: { capture_id: spec.capture_id, snr_slice_db: spec.snr_db, channels: labels },
    impairments,
  };
}

function round(x: number, d: number): number {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}
