// Loads recorded or synthetic I/Q captures and validates them before any DSP runs.
//
// Supported inputs
//   1. SigMF recordings: <name>.sigmf-meta + <name>.sigmf-data (cf32_le, ci16_le, ci8, cu8)
//   2. JSON captures:    { capture_id, sample_rate_hz, center_freq_hz?, channels?, i: [...], q: [...] }
//
// Labels are NEVER accepted inside a capture: they live in separate *.labels.json files
// that only the scorer reads. A capture that carries label-like fields is rejected.
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { createHash } from "node:crypto";
import { fail } from "../errors.ts";
import type { Capture, Channel } from "../types.ts";
import { decodeText } from "./text.ts";

export interface LoadOptions {
  /** Used only when the capture has no channel plan: split the band into this many equal channels. */
  numChannels?: number;
}

const LABEL_KEY = /ground.?truth|^labels?$|occupied|snr_slice/i;

function findLabelKey(x: unknown, path = ""): string | null {
  if (Array.isArray(x)) {
    for (let k = 0; k < x.length; k++) {
      const r = findLabelKey(x[k], `${path}[${k}]`);
      if (r) return r;
    }
  } else if (x && typeof x === "object") {
    for (const [k, v] of Object.entries(x)) {
      if (k === "i" || k === "q" || k === "annotations") continue; // annotations are never read
      if (LABEL_KEY.test(k.replace(/^[a-z]+:/, ""))) return `${path}.${k}`;
      const r = findLabelKey(v, `${path}.${k}`);
      if (r) return r;
    }
  }
  return null;
}

function parseJson(buf: Buffer, path: string): unknown {
  try {
    return JSON.parse(decodeText(buf));
  } catch (e) {
    fail("JSON_PARSE", `${path} is not valid JSON: ${(e as Error).message}`);
  }
}

export function equalChannelPlan(sampleRateHz: number, n: number): Channel[] {
  if (!Number.isInteger(n) || n < 1) fail("CHANNEL_PLAN", `number of channels must be a positive integer, got ${n}`);
  const bw = sampleRateHz / n;
  return Array.from({ length: n }, (_, k) => ({
    id: `ch${k}`,
    center_offset_hz: -sampleRateHz / 2 + (k + 0.5) * bw,
    bandwidth_hz: bw,
  }));
}

export function validateChannels(raw: unknown, sampleRateHz: number, where: string): Channel[] {
  if (!Array.isArray(raw) || raw.length === 0) fail("CHANNEL_PLAN", `${where}: channels must be a non-empty array`);
  const seen = new Set<string>();
  const chans = raw.map((c, idx) => {
    const o = c as Record<string, unknown>;
    if (!o || typeof o !== "object") fail("CHANNEL_PLAN", `${where}: channel #${idx} is not an object`);
    if (typeof o.id !== "string" || !/^[A-Za-z0-9_.-]{1,40}$/.test(o.id))
      fail("CHANNEL_PLAN", `${where}: channel #${idx} needs an id of letters/digits/_.- (max 40 chars)`);
    if (seen.has(o.id)) fail("CHANNEL_PLAN", `${where}: duplicate channel id ${o.id}`);
    seen.add(o.id);
    const cf = o.center_offset_hz;
    const bw = o.bandwidth_hz;
    if (typeof cf !== "number" || !Number.isFinite(cf)) fail("CHANNEL_PLAN", `${where}: channel ${o.id} center_offset_hz must be a number`);
    if (typeof bw !== "number" || !(bw > 0)) fail("CHANNEL_PLAN", `${where}: channel ${o.id} bandwidth_hz must be > 0`);
    if (cf - bw / 2 < -sampleRateHz / 2 - 1e-6 || cf + bw / 2 > sampleRateHz / 2 + 1e-6)
      fail("CHANNEL_PLAN", `${where}: channel ${o.id} extends outside the captured band (±${sampleRateHz / 2} Hz)`);
    return { id: o.id, center_offset_hz: cf, bandwidth_hz: bw };
  });
  const sorted = [...chans].sort((a, b) => a.center_offset_hz - b.center_offset_hz);
  for (let k = 1; k < sorted.length; k++) {
    const prev = sorted[k - 1];
    const cur = sorted[k];
    if (prev.center_offset_hz + prev.bandwidth_hz / 2 > cur.center_offset_hz - cur.bandwidth_hz / 2 + 1e-6)
      fail("CHANNEL_PLAN", `${where}: channels ${prev.id} and ${cur.id} overlap`);
  }
  return chans;
}

function resolveChannels(raw: unknown, sampleRateHz: number, where: string, opts: LoadOptions): Channel[] {
  if (raw !== undefined && raw !== null) {
    if (opts.numChannels !== undefined)
      fail("CHANNEL_PLAN", `${where} already defines a channel plan; do not also pass --channels`);
    return validateChannels(raw, sampleRateHz, where);
  }
  if (opts.numChannels !== undefined) return equalChannelPlan(sampleRateHz, opts.numChannels);
  fail("CHANNEL_PLAN", `${where} has no channel plan. Add one to the file, or pass --channels N to split the band into N equal channels.`);
}

function checkSamples(i: Float64Array, q: Float64Array, where: string): void {
  if (i.length === 0) fail("EMPTY_CAPTURE", `${where} contains no I/Q samples`);
  let bad = 0;
  let first = -1;
  for (let k = 0; k < i.length; k++) {
    if (!Number.isFinite(i[k]) || !Number.isFinite(q[k])) {
      bad++;
      if (first < 0) first = k;
    }
  }
  if (bad) fail("BAD_SAMPLES", `${where} has ${bad} non-finite sample(s) (NaN/Infinity), first at index ${first}`);
}

const DATATYPES: Record<string, { bytes: number; read: (b: Buffer, n: number, i: Float64Array, q: Float64Array) => void }> = {
  cf32_le: { bytes: 8, read: (b, n, i, q) => { for (let k = 0; k < n; k++) { i[k] = b.readFloatLE(8 * k); q[k] = b.readFloatLE(8 * k + 4); } } },
  ci16_le: { bytes: 4, read: (b, n, i, q) => { for (let k = 0; k < n; k++) { i[k] = b.readInt16LE(4 * k) / 32768; q[k] = b.readInt16LE(4 * k + 2) / 32768; } } },
  ci8: { bytes: 2, read: (b, n, i, q) => { for (let k = 0; k < n; k++) { i[k] = b.readInt8(2 * k) / 128; q[k] = b.readInt8(2 * k + 1) / 128; } } },
  cu8: { bytes: 2, read: (b, n, i, q) => { for (let k = 0; k < n; k++) { i[k] = (b[2 * k] - 127.5) / 128; q[k] = (b[2 * k + 1] - 127.5) / 128; } } },
};
export const SIGMF_DATATYPES = Object.keys(DATATYPES);

function loadSigmf(path: string, opts: LoadOptions): Capture {
  const stem = path.replace(/\.sigmf-(meta|data)$/, "");
  const metaPath = `${stem}.sigmf-meta`;
  const dataPath = `${stem}.sigmf-data`;
  if (!existsSync(metaPath)) fail("FILE_MISSING", `SigMF metadata file not found: ${metaPath}`);
  if (!existsSync(dataPath)) fail("FILE_MISSING", `SigMF data file not found: ${dataPath}`);
  const metaBuf = readFileSync(metaPath);
  const dataBuf = readFileSync(dataPath);
  const meta = parseJson(metaBuf, metaPath) as Record<string, any>;
  const leak = findLabelKey(meta);
  if (leak) fail("LABEL_LEAK", `${metaPath} contains a label-like field (${leak}). Ground truth must live in a separate .labels.json file.`);
  const g = meta?.global;
  if (!g || typeof g !== "object") fail("SIGMF_SCHEMA", `${metaPath}: missing "global" object`);
  const dt = g["core:datatype"];
  const spec = DATATYPES[dt];
  if (!spec) fail("SIGMF_DATATYPE", `${metaPath}: core:datatype ${JSON.stringify(dt)} not supported (use ${SIGMF_DATATYPES.join(", ")})`);
  const fs = g["core:sample_rate"];
  if (typeof fs !== "number" || !(fs > 0)) fail("SAMPLE_RATE", `${metaPath}: core:sample_rate must be a positive number`);
  if (dataBuf.length % spec.bytes !== 0)
    fail("SIGMF_DATA", `${dataPath}: size ${dataBuf.length} bytes is not a multiple of ${spec.bytes} (one ${dt} sample)`);
  const n = dataBuf.length / spec.bytes;
  const i = new Float64Array(n);
  const q = new Float64Array(n);
  spec.read(dataBuf, n, i, q);
  checkSamples(i, q, dataPath);
  const cap0 = Array.isArray(meta.captures) ? meta.captures[0] : undefined;
  const freq = cap0 && typeof cap0["core:frequency"] === "number" ? cap0["core:frequency"] : null;
  const hash = createHash("sha256").update(metaBuf).update(dataBuf).digest("hex");
  return {
    capture_id: typeof g["spectrumlens:capture_id"] === "string" ? g["spectrumlens:capture_id"] : basename(stem),
    sample_rate_hz: fs,
    center_freq_hz: freq,
    i,
    q,
    channels: resolveChannels(g["spectrumlens:channels"], fs, metaPath, opts),
    source: metaPath,
    sha256: hash,
  };
}

function loadJsonCapture(path: string, opts: LoadOptions): Capture {
  const buf = readFileSync(path);
  const o = parseJson(buf, path) as Record<string, unknown>;
  if (!o || typeof o !== "object" || Array.isArray(o)) fail("CAPTURE_SCHEMA", `${path}: capture must be a JSON object`);
  const leak = findLabelKey(o);
  if (leak) fail("LABEL_LEAK", `${path} contains a label-like field (${leak}). Ground truth must live in a separate .labels.json file.`);
  const fs = o.sample_rate_hz;
  if (typeof fs !== "number" || !(fs > 0)) fail("SAMPLE_RATE", `${path}: sample_rate_hz must be a positive number`);
  if (!Array.isArray(o.i) || !Array.isArray(o.q)) fail("CAPTURE_SCHEMA", `${path}: needs numeric arrays "i" and "q"`);
  if (o.i.length !== o.q.length) fail("IQ_LENGTH", `${path}: i has ${o.i.length} samples but q has ${o.q.length}`);
  const i = Float64Array.from(o.i as unknown[], (v) => (typeof v === "number" ? v : NaN));
  const q = Float64Array.from(o.q as unknown[], (v) => (typeof v === "number" ? v : NaN));
  checkSamples(i, q, path);
  const cf = o.center_freq_hz;
  return {
    capture_id: typeof o.capture_id === "string" && o.capture_id ? o.capture_id : basename(path).replace(/\.json$/, ""),
    sample_rate_hz: fs,
    center_freq_hz: typeof cf === "number" ? cf : null,
    i,
    q,
    channels: resolveChannels(o.channels, fs, path, opts),
    source: path,
    sha256: createHash("sha256").update(buf).digest("hex"),
  };
}

export function loadCapture(path: string, opts: LoadOptions = {}): Capture {
  if (/\.sigmf-(meta|data)$/.test(path)) return loadSigmf(path, opts);
  if (/\.json$/i.test(path)) {
    if (!existsSync(path)) fail("FILE_MISSING", `capture file not found: ${path}`);
    return loadJsonCapture(path, opts);
  }
  fail("FORMAT", `unsupported capture file ${path}: use a .sigmf-meta/.sigmf-data pair or a .json capture`);
}

/** Encode complex samples as SigMF ci16_le. Values are clipped to [-1, 1). */
export function encodeCi16(i: Float64Array, q: Float64Array, scale: number): Buffer {
  const b = Buffer.alloc(i.length * 4);
  const clip = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * scale * 32768)));
  for (let k = 0; k < i.length; k++) {
    b.writeInt16LE(clip(i[k]), 4 * k);
    b.writeInt16LE(clip(q[k]), 4 * k + 2);
  }
  return b;
}
