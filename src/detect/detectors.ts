// Two occupancy detectors, compared fairly:
//  * both produce a real-valued score per channel (higher = more likely occupied);
//  * both thresholds are calibrated on idle channels of the TRAIN split to the same
//    target false-alarm rate, so their detection rates can be compared like for like.
import { fail } from "../errors.ts";
import type { ChannelFeatures } from "../dsp/features.ts";

export interface Detector {
  name: "energy" | "learned";
  score(f: ChannelFeatures): number;
  threshold: number;
}

export interface Decision {
  occupied: boolean;
  score: number;
  threshold: number;
}

export function decide(d: Detector, f: ChannelFeatures): Decision {
  const score = d.score(f);
  return { occupied: score > d.threshold, score, threshold: d.threshold };
}

/**
 * Pick the threshold so that at most `targetPfa` of the idle (label = not occupied)
 * training scores exceed it. Decision rule is score > threshold.
 */
export function calibrateThreshold(idleScores: number[], targetPfa: number): number {
  if (!(targetPfa > 0 && targetPfa < 1)) fail("PFA", `target Pfa must be between 0 and 1, got ${targetPfa}`);
  if (idleScores.length < 20) fail("CALIBRATION", `need at least 20 idle channels to calibrate, got ${idleScores.length}`);
  const s = [...idleScores].sort((a, b) => b - a); // descending
  const k = Math.floor(targetPfa * s.length); // number of idle scores allowed above threshold
  return s[k];
}

// ---------------------------------------------------------------- energy detector
/** Classic energy (radiometer) detector: mean in-channel power over the estimated noise floor. */
export function energyScore(f: ChannelFeatures): number {
  return f.snr_db;
}

export function makeEnergyDetector(threshold: number): Detector {
  return { name: "energy", score: energyScore, threshold };
}

// ---------------------------------------------------------------- learned detector
export const LEARNED_FEATURES = [
  "snr_db",
  "peak_snr_db",
  "crest_db",
  "spectral_flatness",
  "temporal_cv",
  "occupied_fraction",
] as const;
type FeatureName = (typeof LEARNED_FEATURES)[number];

export interface LearnedModel {
  kind: "logistic_regression";
  features: FeatureName[];
  mean: number[];
  std: number[];
  weights: number[];
  bias: number;
  l2: number;
  iterations: number;
  train_size: number;
}

function vec(f: ChannelFeatures): number[] {
  return LEARNED_FEATURES.map((k) => f[k]);
}

/** Logit of the occupancy probability (monotone in probability, never saturates). */
export function learnedScore(m: LearnedModel, f: ChannelFeatures): number {
  const x = vec(f);
  let z = m.bias;
  for (let j = 0; j < x.length; j++) z += m.weights[j] * ((x[j] - m.mean[j]) / m.std[j]);
  return z;
}

/** Deterministic L2-regularised logistic regression trained by full-batch gradient descent. */
export function trainLearned(samples: Array<{ f: ChannelFeatures; y: boolean }>, l2 = 1e-3, iterations = 3000, lr = 0.5): LearnedModel {
  if (samples.length < 20) fail("TRAINING", `need at least 20 training channels, got ${samples.length}`);
  const nPos = samples.filter((s) => s.y).length;
  if (nPos === 0 || nPos === samples.length) fail("TRAINING", "training set needs both occupied and idle channels");
  const d = LEARNED_FEATURES.length;
  const X = samples.map((s) => vec(s.f));
  const mean = Array.from({ length: d }, (_, j) => X.reduce((a, x) => a + x[j], 0) / X.length);
  const std = Array.from({ length: d }, (_, j) => {
    const v = X.reduce((a, x) => a + (x[j] - mean[j]) ** 2, 0) / X.length;
    return Math.sqrt(v) || 1;
  });
  const Z = X.map((x) => x.map((v, j) => (v - mean[j]) / std[j]));
  const y = samples.map((s) => (s.y ? 1 : 0));
  const w = new Array(d).fill(0);
  let b = 0;
  const n = Z.length;
  for (let it = 0; it < iterations; it++) {
    const gw = new Array(d).fill(0);
    let gb = 0;
    for (let k = 0; k < n; k++) {
      let z = b;
      for (let j = 0; j < d; j++) z += w[j] * Z[k][j];
      const p = 1 / (1 + Math.exp(-z));
      const e = p - y[k];
      for (let j = 0; j < d; j++) gw[j] += e * Z[k][j];
      gb += e;
    }
    for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / n + l2 * w[j]);
    b -= (lr * gb) / n;
  }
  return { kind: "logistic_regression", features: [...LEARNED_FEATURES], mean, std, weights: w, bias: b, l2, iterations, train_size: n };
}

export function makeLearnedDetector(m: LearnedModel, threshold: number): Detector {
  return { name: "learned", score: (f) => learnedScore(m, f), threshold };
}
