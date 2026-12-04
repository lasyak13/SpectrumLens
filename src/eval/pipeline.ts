// Shared pipeline: features -> fitted+calibrated detectors -> metrics per SNR slice.
import { extractFeatures, type ChannelFeatures } from "../dsp/features.ts";
import { type SignalWindow, windowKey } from "../dsp/window.ts";
import {
  calibrateThreshold,
  energyScore,
  learnedScore,
  makeEnergyDetector,
  makeLearnedDetector,
  trainLearned,
  type Detector,
  type LearnedModel,
} from "../detect/detectors.ts";
import type { LabelledCapture } from "../io/fixtures.ts";
import { auc, confusion, pdPfa, type Rate } from "./metrics.ts";

export interface Row {
  capture_id: string;
  snr_slice_db: number;
  channel_id: string;
  occupied: boolean;
  signal_type: string | null;
  bursty: boolean;
  f: ChannelFeatures;
}

const featureCache = new Map<string, ChannelFeatures[]>();

export function toRows(data: LabelledCapture[], win: SignalWindow): Row[] {
  const rows: Row[] = [];
  for (const { capture, labels } of data) {
    const key = `${capture.sha256 ?? capture.capture_id}|${windowKey(win)}`;
    let feats = featureCache.get(key);
    if (!feats) {
      feats = extractFeatures(capture, win).channels;
      featureCache.set(key, feats);
    }
    for (const f of feats) {
      const l = labels.channels[f.channel_id];
      rows.push({
        capture_id: capture.capture_id,
        snr_slice_db: labels.snr_slice_db,
        channel_id: f.channel_id,
        occupied: l.occupied,
        signal_type: l.signal_type,
        bursty: l.bursty,
        f,
      });
    }
  }
  return rows;
}

export interface FittedDetectors {
  target_pfa: number;
  energy: Detector;
  learned: Detector;
  model: LearnedModel;
}

/** Fit the learned model and calibrate BOTH thresholds on training rows only. */
export function fitDetectors(train: Row[], targetPfa: number): FittedDetectors {
  const model = trainLearned(train.map((r) => ({ f: r.f, y: r.occupied })));
  const idle = train.filter((r) => !r.occupied);
  const eThr = calibrateThreshold(idle.map((r) => energyScore(r.f)), targetPfa);
  const lThr = calibrateThreshold(idle.map((r) => learnedScore(model, r.f)), targetPfa);
  return { target_pfa: targetPfa, energy: makeEnergyDetector(eThr), learned: makeLearnedDetector(model, lThr), model };
}

export interface DetectorMetrics {
  pd: Rate;
  pfa: Rate;
  auc: number | null;
}

export interface SliceMetrics {
  snr_slice_db: number;
  occupied_channels: number;
  idle_channels: number;
  energy: DetectorMetrics;
  learned: DetectorMetrics;
}

export interface Evaluation {
  slices: SliceMetrics[];
  pooled: { energy: DetectorMetrics; learned: DetectorMetrics };
  pd_by_signal_type: Record<string, { energy: Rate; learned: Rate; channels: number }>;
  mean_pd: { energy: number; learned: number };
}

function metricsFor(det: Detector, rows: Row[]): DetectorMetrics {
  const scores = rows.map((r) => det.score(r.f));
  const truth = rows.map((r) => r.occupied);
  const { pd, pfa } = pdPfa(confusion(scores.map((s) => s > det.threshold), truth));
  return { pd, pfa, auc: auc(scores, truth) };
}

export function evaluate(fit: FittedDetectors, rows: Row[]): Evaluation {
  const sliceVals = [...new Set(rows.map((r) => r.snr_slice_db))].sort((a, b) => a - b);
  const slices = sliceVals.map((s) => {
    const rs = rows.filter((r) => r.snr_slice_db === s);
    return {
      snr_slice_db: s,
      occupied_channels: rs.filter((r) => r.occupied).length,
      idle_channels: rs.filter((r) => !r.occupied).length,
      energy: metricsFor(fit.energy, rs),
      learned: metricsFor(fit.learned, rs),
    };
  });
  const types = [...new Set(rows.filter((r) => r.signal_type).map((r) => r.signal_type as string))].sort();
  const pd_by_signal_type: Evaluation["pd_by_signal_type"] = {};
  for (const t of types) {
    const rs = rows.filter((r) => r.signal_type === t);
    pd_by_signal_type[t] = {
      energy: metricsFor(fit.energy, rs).pd,
      learned: metricsFor(fit.learned, rs).pd,
      channels: rs.length,
    };
  }
  const meanPd = (k: "energy" | "learned") => {
    const v = slices.map((s) => s[k].pd.value).filter((x): x is number => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
  };
  return {
    slices,
    pooled: { energy: metricsFor(fit.energy, rows), learned: metricsFor(fit.learned, rows) },
    pd_by_signal_type,
    mean_pd: { energy: meanPd("energy"), learned: meanPd("learned") },
  };
}

/**
 * Mean Pd over SNR slices with the threshold re-set so that the pooled false-alarm rate
 * on THESE rows equals targetPfa. Comparing windows this way measures how well a window
 * separates occupied from idle channels, independent of calibration drift.
 */
export function meanPdAtMatchedPfa(det: Detector, rows: Row[], targetPfa: number): number {
  const idle = rows.filter((r) => !r.occupied).map((r) => det.score(r.f));
  const thr = calibrateThreshold(idle, targetPfa);
  const slices = [...new Set(rows.map((r) => r.snr_slice_db))];
  const pds = slices
    .map((s) => rows.filter((r) => r.snr_slice_db === s && r.occupied))
    .filter((occ) => occ.length > 0)
    .map((occ) => occ.filter((r) => det.score(r.f) > thr).length / occ.length);
  return pds.reduce((a, b) => a + b, 0) / pds.length;
}
