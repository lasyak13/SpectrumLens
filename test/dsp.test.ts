import { test } from "node:test";
import assert from "node:assert/strict";
import { fft } from "../src/dsp/fft.ts";
import { validateSignalWindow, windowCoefficients } from "../src/dsp/window.ts";
import { welchPsd } from "../src/dsp/psd.ts";
import { extractFeatures, quantile } from "../src/dsp/features.ts";
import { createRng } from "../src/synth/rng.ts";
import { codeOf, synthCapture, WIN } from "./helpers.ts";
import type { Capture } from "../src/types.ts";

test("FFT matches a direct DFT", () => {
  const n = 64;
  const rng = createRng(1);
  const xr = Float64Array.from({ length: n }, () => rng.normal());
  const xi = Float64Array.from({ length: n }, () => rng.normal());
  const re = Float64Array.from(xr);
  const im = Float64Array.from(xi);
  fft(re, im);
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let t = 0; t < n; t++) {
      const a = (-2 * Math.PI * k * t) / n;
      sr += xr[t] * Math.cos(a) - xi[t] * Math.sin(a);
      si += xr[t] * Math.sin(a) + xi[t] * Math.cos(a);
    }
    assert.ok(Math.abs(sr - re[k]) < 1e-9 && Math.abs(si - im[k]) < 1e-9, `bin ${k}`);
  }
});

test("FFT rejects sizes that are not a power of two", () => {
  assert.equal(codeOf(() => fft(new Float64Array(300), new Float64Array(300))), "FFT_SIZE");
});

test("windows are periodic and correctly shaped", () => {
  const h = windowCoefficients(8, "hann");
  assert.deepEqual(Array.from(h, (v) => Math.round(v * 1e12) / 1e12), [0, 0.146446609407, 0.5, 0.853553390593, 1, 0.853553390593, 0.5, 0.146446609407]);
  assert.ok(windowCoefficients(16, "rectangular").every((v) => v === 1));
  const bh = windowCoefficients(64, "blackman_harris");
  assert.ok(Math.abs(bh[32] - 1) < 1e-4 && bh[0] < 1e-4);
});

test("signal window validation catches every bad field", () => {
  assert.equal(codeOf(() => validateSignalWindow({ window_size: 300, hop_size: 100, window_type: "hann" })), "WINDOW_SIZE");
  assert.equal(codeOf(() => validateSignalWindow({ window_size: 8, hop_size: 4, window_type: "hann" })), "WINDOW_SIZE");
  assert.equal(codeOf(() => validateSignalWindow({ window_size: 256, hop_size: 0, window_type: "hann" })), "WINDOW_HOP");
  assert.equal(codeOf(() => validateSignalWindow({ window_size: 256, hop_size: 512, window_type: "hann" })), "WINDOW_HOP");
  assert.equal(codeOf(() => validateSignalWindow({ window_size: 256, hop_size: 128, window_type: "kaiser" })), "WINDOW_TYPE");
  assert.equal(codeOf(() => validateSignalWindow({ window_size: 256, hop_size: 128, window_type: "hann", numSubbands: 8 })), "WINDOW_SCHEMA");
  assert.equal(codeOf(() => validateSignalWindow(null)), "WINDOW_SCHEMA");
  assert.deepEqual(validateSignalWindow({ window_size: 256, hop_size: 128, window_type: "hann" }), WIN);
});

test("Welch PSD is calibrated: white noise of power 1 integrates to 1", () => {
  const rng = createRng(3);
  const n = 65536;
  const i = Float64Array.from({ length: n }, () => Math.SQRT1_2 * rng.normal());
  const q = Float64Array.from({ length: n }, () => Math.SQRT1_2 * rng.normal());
  for (const t of ["rectangular", "hann", "blackman_harris"] as const) {
    const r = welchPsd(i, q, 1e6, { window_size: 256, hop_size: 128, window_type: t });
    const total = r.psd.reduce((a, b) => a + b, 0) * r.binWidthHz;
    assert.ok(Math.abs(total - 1) < 0.03, `${t}: total power ${total}`);
  }
});

test("Welch PSD puts an off-bin tone at the right frequency with the right power", () => {
  const fs = 1e6;
  const n = 8192;
  const f0 = 123_456; // deliberately not on a bin centre
  const p = 0.25;
  const a = Math.sqrt(p);
  const i = Float64Array.from({ length: n }, (_, t) => a * Math.cos((2 * Math.PI * f0 * t) / fs));
  const q = Float64Array.from({ length: n }, (_, t) => a * Math.sin((2 * Math.PI * f0 * t) / fs));
  const r = welchPsd(i, q, fs, { window_size: 512, hop_size: 256, window_type: "blackman_harris" });
  let kMax = 0;
  for (let k = 0; k < r.psd.length; k++) if (r.psd[k] > r.psd[kMax]) kMax = k;
  assert.ok(Math.abs(r.freqsHz[kMax] - f0) <= r.binWidthHz, `peak at ${r.freqsHz[kMax]}`);
  const total = r.psd.reduce((s, v) => s + v, 0) * r.binWidthHz;
  assert.ok(Math.abs(total - p) / p < 0.01, `tone power ${total}`);
});

test("captures shorter than the window, mismatched I/Q, and dead captures are errors", () => {
  assert.equal(codeOf(() => welchPsd(new Float64Array(100), new Float64Array(100), 1e6, WIN)), "TOO_SHORT");
  assert.equal(codeOf(() => welchPsd(new Float64Array(0), new Float64Array(0), 1e6, WIN)), "TOO_SHORT");
  assert.equal(codeOf(() => welchPsd(new Float64Array(512), new Float64Array(500), 1e6, WIN)), "IQ_LENGTH");
  const c = synthCapture({ snr_db: 0 });
  const dead: Capture = { ...c, i: new Float64Array(8192), q: new Float64Array(8192) };
  assert.equal(codeOf(() => extractFeatures(dead, WIN)), "DEAD_CAPTURE");
});

test("a window too coarse to resolve the channels is refused", () => {
  const c = synthCapture({ snr_db: 0 });
  assert.equal(codeOf(() => extractFeatures(c, { window_size: 16, hop_size: 8, window_type: "hann" })), "WINDOW_TOO_COARSE");
});

test("features separate occupied from idle channels at high SNR", () => {
  const mask = [false, true, false, true, false, false, true, false];
  const f = extractFeatures(synthCapture({ snr_db: 6, mask, types: ["qpsk", "cw", "noise_like"] }), WIN);
  f.channels.forEach((ch, k) => {
    if (mask[k]) assert.ok(ch.snr_db > 4, `${ch.channel_id} snr ${ch.snr_db}`);
    else assert.ok(ch.snr_db < 1.5, `${ch.channel_id} snr ${ch.snr_db}`);
  });
  // A CW tone is spectrally peaky; noise is flat.
  assert.ok(f.channels[3].spectral_flatness < 0.7 && f.channels[0].spectral_flatness > 0.95);
});

test("measured channel SNR tracks the labelled SNR", () => {
  for (const snr of [0, 6]) {
    const f = extractFeatures(synthCapture({ snr_db: snr, mask: [false, false, true, false, false, false, false, false], types: ["noise_like"] }), WIN);
    const expected = 10 * Math.log10(1 + 10 ** (snr / 10)); // (S+N)/N measured against the floor
    assert.ok(Math.abs(f.channels[2].snr_db - expected) < 1.0, `snr ${snr}: measured ${f.channels[2].snr_db}, expected ~${expected}`);
  }
});

test("noise floor survives high occupancy (7 of 8 channels busy)", () => {
  const mask = [true, true, true, true, true, true, true, false];
  const f = extractFeatures(synthCapture({ snr_db: 10, mask, types: ["noise_like", "qpsk", "fsk", "cw"] }), WIN);
  assert.ok(f.channels.slice(0, 7).every((c) => c.snr_db > 5), "busy channels stand out");
  assert.ok(f.channels[7].snr_db < 2, `idle channel snr ${f.channels[7].snr_db}`);
});

test("quantile interpolates", () => {
  assert.equal(quantile([1, 2, 3, 4, 5], 0.25), 2);
  assert.equal(quantile([0, 10], 0.25), 2.5);
});
