// Evidence packet for the Cordis harness, the prompt that carries it, and the
// independent checker for the harness's reply.
//
// Leak-freedom: the evidence is computed from the I/Q samples alone. It never contains
// ground-truth labels, and the Cordis reply is scored by this code, not by the agent.
import { join } from "node:path";
import { extractFeatures } from "../dsp/features.ts";
import { type SignalWindow, WINDOW_TYPES, validateSignalWindow } from "../dsp/window.ts";
import { decide } from "../detect/detectors.ts";
import { fitDetectors, toRows, type FittedDetectors } from "../eval/pipeline.ts";
import { loadSplit } from "../io/fixtures.ts";
import type { Capture, CaptureLabels } from "../types.ts";
import { confusion, pdPfa } from "../eval/metrics.ts";
import { SEARCH_MAX_SIZE, SEARCH_MIN_SIZE } from "../evolve/search.ts";
import { fail } from "../errors.ts";

export const EVIDENCE_VERSION = "1";
export const MAX_PROMPT_CHARS = 7500;

export interface ChannelEvidence {
  channel_id: string;
  center_freq_mhz: number | null;
  center_offset_khz: number;
  bandwidth_khz: number;
  snr_db: number;
  peak_snr_db: number;
  crest_db: number;
  spectral_flatness: number;
  temporal_cv: number;
  occupied_fraction: number;
  energy: { occupied: boolean; score_db: number; threshold_db: number };
  learned: { occupied: boolean; probability: number; score_logit: number; threshold_logit: number };
}

export interface Evidence {
  spectrumlens_evidence_version: string;
  capture: { capture_id: string; sample_rate_hz: number; center_freq_hz: number | null; num_samples: number; duration_ms: number; sha256: string | null };
  signal_window: SignalWindow;
  analysis: { num_frames: number; bin_width_hz: number; noise_floor_db_per_hz: number };
  calibration: { target_pfa: number; calibrated_on: string; energy_threshold_db: number; learned_threshold_logit: number };
  channels: ChannelEvidence[];
  summary: { energy_occupied: string[]; learned_occupied: string[]; disagreements: string[] };
  warnings: string[];
}

const r = (x: number, d = 2) => {
  const f = 10 ** d;
  return Math.round(x * f) / f;
};

let fitCache: { key: string; fit: FittedDetectors } | null = null;

/** Fit + calibrate the detectors on the TRAIN split for the given window (cached). */
export function trainedDetectors(repoRoot: string, win: SignalWindow, targetPfa: number): FittedDetectors {
  const key = `${JSON.stringify(win)}|${targetPfa}`;
  if (fitCache?.key === key) return fitCache.fit;
  const fit = fitDetectors(toRows(loadSplit(join(repoRoot, "fixtures"), "train", "training"), win), targetPfa);
  fitCache = { key, fit };
  return fit;
}

export function buildEvidence(capture: Capture, win: SignalWindow, fit: FittedDetectors): Evidence {
  const feats = extractFeatures(capture, win);
  const channels: ChannelEvidence[] = feats.channels.map((f) => {
    const e = decide(fit.energy, f);
    const l = decide(fit.learned, f);
    return {
      channel_id: f.channel_id,
      center_freq_mhz: capture.center_freq_hz === null ? null : r((capture.center_freq_hz + f.center_offset_hz) / 1e6, 4),
      center_offset_khz: r(f.center_offset_hz / 1e3, 1),
      bandwidth_khz: r(f.bandwidth_hz / 1e3, 1),
      snr_db: r(f.snr_db),
      peak_snr_db: r(f.peak_snr_db),
      crest_db: r(f.crest_db),
      spectral_flatness: r(f.spectral_flatness, 3),
      temporal_cv: r(f.temporal_cv, 3),
      occupied_fraction: r(f.occupied_fraction, 3),
      energy: { occupied: e.occupied, score_db: r(e.score), threshold_db: r(e.threshold) },
      learned: { occupied: l.occupied, probability: r(1 / (1 + Math.exp(-l.score)), 3), score_logit: r(l.score), threshold_logit: r(l.threshold) },
    };
  });
  const energyOcc = channels.filter((c) => c.energy.occupied).map((c) => c.channel_id);
  const learnedOcc = channels.filter((c) => c.learned.occupied).map((c) => c.channel_id);
  const warnings: string[] = [];
  if (feats.num_frames < 8) warnings.push(`only ${feats.num_frames} frames averaged; estimates are noisy (use a longer capture or a smaller window)`);
  const busiest = Math.max(energyOcc.length, learnedOcc.length);
  if (busiest > 0.6 * channels.length)
    warnings.push(`${busiest} of ${channels.length} channels look occupied; the noise floor is estimated from the quietest bins and may be biased high`);
  return {
    spectrumlens_evidence_version: EVIDENCE_VERSION,
    capture: {
      capture_id: capture.capture_id,
      sample_rate_hz: capture.sample_rate_hz,
      center_freq_hz: capture.center_freq_hz,
      num_samples: capture.i.length,
      duration_ms: r((capture.i.length / capture.sample_rate_hz) * 1e3, 3),
      sha256: capture.sha256,
    },
    signal_window: win,
    analysis: { num_frames: feats.num_frames, bin_width_hz: r(feats.bin_width_hz, 1), noise_floor_db_per_hz: r(feats.noise_floor_db_per_hz) },
    calibration: { target_pfa: fit.target_pfa, calibrated_on: "SpectrumLens train split", energy_threshold_db: r(fit.energy.threshold), learned_threshold_logit: r(fit.learned.threshold) },
    channels,
    summary: {
      energy_occupied: energyOcc,
      learned_occupied: learnedOcc,
      disagreements: channels.filter((c) => c.energy.occupied !== c.learned.occupied).map((c) => c.channel_id),
    },
    warnings,
  };
}

const yn = (b: boolean) => (b ? "yes" : "no");

/** Prompt text with NO double quotes, so it survives every Windows shell unchanged. */
export function buildPrompt(ev: Evidence): string {
  const L: string[] = [];
  L.push("SpectrumLens task: explain this recorded radio capture with evidence and decide which channels are occupied.");
  L.push("");
  L.push(`Capture ${ev.capture.capture_id}: sample rate ${ev.capture.sample_rate_hz} Hz, centre ${ev.capture.center_freq_hz ?? "unknown"} Hz, ${ev.capture.num_samples} samples (${ev.capture.duration_ms} ms).`);
  L.push(`Signal window: ${ev.signal_window.window_type}, window_size ${ev.signal_window.window_size}, hop_size ${ev.signal_window.hop_size}; ${ev.analysis.num_frames} frames, bin width ${ev.analysis.bin_width_hz} Hz, noise floor ${ev.analysis.noise_floor_db_per_hz} dB/Hz.`);
  L.push(`Detectors were calibrated for a ${ev.calibration.target_pfa * 100}% false-alarm rate. Energy threshold ${ev.calibration.energy_threshold_db} dB above the noise floor. Learned threshold logit ${ev.calibration.learned_threshold_logit}.`);
  L.push("");
  L.push("Per-channel evidence (snr = mean power over noise floor, peak = strongest bin over noise floor, flatness near 1 means noise-like, cv = power variation across frames):");
  for (const c of ev.channels) {
    L.push(
      `- ${c.channel_id} at ${c.center_freq_mhz ?? c.center_offset_khz + " kHz offset"}${c.center_freq_mhz !== null ? " MHz" : ""}, ${c.bandwidth_khz} kHz wide: ` +
        `snr ${c.snr_db} dB, peak ${c.peak_snr_db} dB, crest ${c.crest_db} dB, flatness ${c.spectral_flatness}, cv ${c.temporal_cv}, bins above noise ${c.occupied_fraction}; ` +
        `energy detector ${yn(c.energy.occupied)} (score ${c.energy.score_db} vs ${c.energy.threshold_db}); ` +
        `learned detector ${yn(c.learned.occupied)} (probability ${c.learned.probability})`
    );
  }
  if (ev.warnings.length) L.push(`Warnings: ${ev.warnings.join(" | ")}`);
  L.push("");
  L.push("Rules: use only numbers that appear above; never invent measurements; do not claim to know the true answer; say so when the two detectors disagree; make no file changes.");
  L.push(
    `You may suggest one change to the signal window (the only editable unit): window_size a power of two from ${SEARCH_MIN_SIZE} to ${SEARCH_MAX_SIZE}, ` +
      `hop_size from 1 to window_size, window_type one of ${WINDOW_TYPES.join(", ")}. Suggest a change only if the evidence supports it, otherwise use null. ` +
      "Your suggestion will be tested by the SpectrumLens gate before it is used."
  );
  L.push("");
  L.push(
    "Output exactly one JSON object and nothing else, with keys: capture_id; channels (one entry per channel above, in the same order, " +
      "each with keys channel_id, occupied (true or false), detectors_agree (true or false), explanation (one sentence that cites at least one number from the evidence)); " +
      "summary (two sentences); proposed_signal_window (null, or an object with keys window_size, hop_size, window_type, reason)."
  );
  const text = L.join("\n");
  if (text.includes('"')) fail("PROMPT", "internal error: prompt contains a double quote");
  if (text.length > MAX_PROMPT_CHARS) fail("PROMPT", `prompt is ${text.length} characters; limit ${MAX_PROMPT_CHARS}. Use fewer channels.`);
  return text;
}

// ------------------------------------------------------------- file-based input
/**
 * The same evidence as a JSON capture with a sub_bands array: the input format the
 * Cordis harness reads from a read-only file. Contains measurements only, never labels.
 */
export function buildHarnessInput(ev: Evidence): Record<string, unknown> {
  return {
    capture_id: ev.capture.capture_id,
    source: "SpectrumLens DSP library, measured from the I/Q samples only",
    sample_rate_hz: ev.capture.sample_rate_hz,
    center_freq_hz: ev.capture.center_freq_hz,
    signal_window: ev.signal_window,
    target_pfa: ev.calibration.target_pfa,
    sub_bands: ev.channels.map((c) => ({
      channel: c.channel_id,
      center_freq_mhz: c.center_freq_mhz,
      bandwidth_khz: c.bandwidth_khz,
      psd: r(ev.analysis.noise_floor_db_per_hz + c.snr_db),
      noise_floor: ev.analysis.noise_floor_db_per_hz,
      snr_margin: c.snr_db,
      peak_snr_db: c.peak_snr_db,
      crest_db: c.crest_db,
      spectral_flatness: c.spectral_flatness,
      temporal_cv: c.temporal_cv,
      energy_detected: c.energy.occupied,
      energy_threshold_db: c.energy.threshold_db,
      learned_detected: c.learned.occupied,
      learned_probability: c.learned.probability,
    })),
    warnings: ev.warnings,
  };
}

/** Short, quote-free prompt that points the harness at the read-only capture file. */
export function buildFilePrompt(ev: Evidence, inputPath: string): string {
  const L = [
    `Analyze the SpectrumLens capture in the read-only file ${inputPath} and do not modify it.`,
    "It is a SpectrumLens object with a sub_bands array. Each sub-band has psd, noise_floor and snr_margin in dB, peak_snr_db, crest_db, spectral_flatness (near 1 means noise-like), temporal_cv, and the decisions of an energy detector (energy_detected) and a learned detector (learned_detected, learned_probability), both calibrated for a " +
      `${ev.calibration.target_pfa * 100}% false-alarm rate.`,
    "Rules: use only numbers that appear in the file; never invent measurements; do not claim to know the true answer; say when the two detectors disagree; make no file changes.",
    `You may suggest one change to the signal window: window_size a power of two from ${SEARCH_MIN_SIZE} to ${SEARCH_MAX_SIZE}, hop_size from 1 to window_size, window_type one of ${WINDOW_TYPES.join(", ")}; otherwise use null.`,
    "Output exactly one JSON object and nothing else, with keys: capture_id; channels (one entry per sub-band in the same order, each with keys channel_id (the sub-band channel name), occupied (true or false), detectors_agree (true or false), explanation (one sentence citing at least one number from that sub-band)); summary (two sentences); proposed_signal_window (null, or an object with keys window_size, hop_size, window_type, reason).",
  ];
  const text = L.join("\n");
  if (text.includes('"')) fail("PROMPT", "internal error: prompt contains a double quote");
  return text;
}

/** Prompt with the capture inline as JSON: the input form the harness handles reliably. */
export function buildInlineJsonPrompt(ev: Evidence): string {
  const head = [
    "Analyze this inline SpectrumLens JSON capture (measured offline from I/Q samples by the SpectrumLens DSP library; already loaded, no file to read).",
    "Each sub_band has psd, noise_floor and snr_margin in dB, peak_snr_db, crest_db, spectral_flatness (near 1 means noise-like), temporal_cv, and the decisions of an energy detector and a learned detector, both calibrated for a " +
      `${ev.calibration.target_pfa * 100}% false-alarm rate.`,
    "Rules: use only numbers that appear in the capture; never invent measurements; do not claim to know the true answer; say when the two detectors disagree; make no file changes.",
    `You may suggest one change to the signal window: window_size a power of two from ${SEARCH_MIN_SIZE} to ${SEARCH_MAX_SIZE}, hop_size from 1 to window_size, window_type one of ${WINDOW_TYPES.join(", ")}; otherwise use null.`,
    "Output exactly one JSON object and nothing else, with keys: capture_id; channels (one entry per sub_band in the same order, each with keys channel_id (the sub_band channel name), occupied (true or false), detectors_agree (true or false), explanation (one sentence citing at least one number from that sub_band)); summary (two sentences); proposed_signal_window (null, or an object with keys window_size, hop_size, window_type, reason).",
    "Capture:",
  ].join("\n");
  const text = `${head}\n${JSON.stringify(buildHarnessInput(ev))}`;
  if (text.length > 30000) fail("PROMPT", `prompt is ${text.length} characters; too long for a Windows command line`);
  return text;
}

// ------------------------------------------------------------- reply parsing
/** Every top-level JSON object embedded in free text (string- and escape-aware). */
export function extractJsonObjects(text: string): unknown[] {
  const out: unknown[] = [];
  for (let start = text.indexOf("{"); start !== -1; ) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let k = start; k < text.length; k++) {
      const ch = text[k];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        end = k;
        break;
      }
    }
    if (end === -1) break;
    try {
      out.push(JSON.parse(text.slice(start, end + 1)));
      start = text.indexOf("{", end + 1);
    } catch {
      start = text.indexOf("{", start + 1);
    }
  }
  return out;
}

export interface ParsedProposal {
  window: SignalWindow | null;
  reason: string | null;
}

/** Find a signal-window proposal in a Cordis reply or a plain window JSON file. */
export function parseProposal(text: string): ParsedProposal {
  const objs = extractJsonObjects(text) as Array<Record<string, unknown>>;
  for (const o of objs) {
    if (o && typeof o === "object" && "proposed_signal_window" in o) {
      const p = o.proposed_signal_window as Record<string, unknown> | null;
      if (p === null) return { window: null, reason: null };
      const { reason, ...rest } = p;
      return { window: validateSignalWindow(rest, "proposed_signal_window"), reason: typeof reason === "string" ? reason : null };
    }
  }
  for (const o of objs) {
    if (o && typeof o === "object" && "window_size" in o) {
      const { reason, ...rest } = o;
      return { window: validateSignalWindow(rest, "proposal"), reason: typeof reason === "string" ? reason : null };
    }
  }
  fail("NO_PROPOSAL", "no proposed_signal_window or window JSON object found in the input");
}

// ------------------------------------------------------------- reply checking
export interface ReplyCheck {
  passed: boolean;
  problems: string[];
  channels_checked: number;
  /** Only present when labels are supplied: the harness's occupancy calls scored against ground truth. */
  vs_labels?: { pd: number | null; pfa: number | null; tp: number; fn: number; fp: number; tn: number };
}

function channelNumbers(c: ChannelEvidence): number[] {
  return [c.center_freq_mhz ?? NaN, c.center_offset_khz, c.bandwidth_khz, c.snr_db, c.peak_snr_db, c.crest_db, c.spectral_flatness, c.temporal_cv, c.occupied_fraction, c.energy.score_db, c.energy.threshold_db, c.learned.probability].filter(Number.isFinite);
}

/**
 * The harness's success test, checked independently:
 *   every evidence channel appears exactly once with a boolean `occupied`, and
 *   every explanation cites at least one number that really is in that channel's evidence.
 */
export function checkReply(replyText: string, ev: Evidence, labels?: CaptureLabels): ReplyCheck {
  const problems: string[] = [];
  const objs = extractJsonObjects(replyText) as Array<Record<string, unknown>>;
  const report = objs.find((o) => o && Array.isArray(o.channels));
  if (!report) {
    const native = objs.find((o) => o && Array.isArray(o.occupied_channels));
    if (native) return checkNativeReply(native, ev, labels);
    const err = objs.find((o) => o && typeof o.error === "string");
    const why = err ? ` (the harness reported: ${String(err.error)})` : "";
    return { passed: false, problems: [`no JSON object with a channels array found in the reply${why}`], channels_checked: 0 };
  }
  const entries = report.channels as Array<Record<string, unknown>>;
  const byId = new Map<string, Record<string, unknown>[]>();
  for (const e of entries) {
    const id = String(e?.channel_id ?? "");
    byId.set(id, [...(byId.get(id) ?? []), e]);
  }
  const known = new Set(ev.channels.map((c) => c.channel_id));
  for (const id of byId.keys()) if (!known.has(id)) problems.push(`reply mentions unknown channel ${JSON.stringify(id)}`);
  const preds: boolean[] = [];
  const truth: boolean[] = [];
  for (const c of ev.channels) {
    const hits = byId.get(c.channel_id) ?? [];
    if (hits.length !== 1) {
      problems.push(`${c.channel_id}: appears ${hits.length} times (expected exactly once)`);
      continue;
    }
    const e = hits[0];
    if (typeof e.occupied !== "boolean") problems.push(`${c.channel_id}: occupied must be true or false`);
    const expl = typeof e.explanation === "string" ? e.explanation : "";
    // Ignore digits that are part of channel names (ch3) before looking for cited numbers.
    const cited = (expl.replace(/\b[A-Za-z_]+\d+\b/g, " ").match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    const allowed = channelNumbers(c);
    // A cited number counts if it matches an evidence value, allowing for rounding to 1 decimal.
    if (!cited.some((n) => allowed.some((a) => Math.abs(a - n) <= 0.051)))
      problems.push(`${c.channel_id}: explanation cites no number from this channel's evidence`);
    if (labels && typeof e.occupied === "boolean") {
      preds.push(e.occupied);
      truth.push(labels.channels[c.channel_id]?.occupied ?? false);
    }
  }
  const result: ReplyCheck = { passed: problems.length === 0, problems, channels_checked: ev.channels.length };
  if (labels && preds.length) {
    const cm = confusion(preds, truth);
    const { pd, pfa } = pdPfa(cm);
    result.vs_labels = { pd: pd.value, pfa: pfa.value, ...cm };
  }
  return result;
}

/**
 * The harness's older native report lists only occupied channels (occupied_channels) with
 * no per-channel explanations. Its occupancy calls can still be scored, but it fails the
 * success test because channels are not each listed and explained.
 */
function checkNativeReply(native: Record<string, unknown>, ev: Evidence, labels?: CaptureLabels): ReplyCheck {
  const ids = new Set(
    (native.occupied_channels as Array<Record<string, unknown>>).map((e) => String(e?.channel ?? e?.channel_id ?? e?.id ?? e?.sub_band ?? ""))
  );
  const known = new Set(ev.channels.map((c) => c.channel_id));
  const problems = [
    "reply uses the harness's older format (occupied_channels) instead of the requested channels array, so channels are not each listed and explained",
  ];
  for (const id of ids) if (!known.has(id)) problems.push(`reply mentions unknown channel ${JSON.stringify(id)}`);
  const result: ReplyCheck = { passed: false, problems, channels_checked: ev.channels.length };
  if (labels) {
    const preds = ev.channels.map((c) => ids.has(c.channel_id));
    const truth = ev.channels.map((c) => labels.channels[c.channel_id]?.occupied ?? false);
    const cm = confusion(preds, truth);
    const { pd, pfa } = pdPfa(cm);
    result.vs_labels = { pd: pd.value, pfa: pfa.value, ...cm };
  }
  return result;
}
