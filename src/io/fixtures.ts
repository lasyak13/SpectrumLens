// Offline I/Q fixture store: generation, integrity manifest, and split loading.
//
//   fixtures/<split>/<capture_id>.sigmf-meta   I/Q metadata (no labels)
//   fixtures/<split>/<capture_id>.sigmf-data   ci16_le samples
//   fixtures/<split>/<capture_id>.labels.json  ground truth (scorer only)
//   fixtures/manifest.json                     SHA-256 of every file above
//
// Splits: "train" fits/calibrates detectors, "dev" scores evolution candidates,
// "test" is held out for the final acceptance report and is refused to the evolution loop.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail } from "../errors.ts";
import type { Capture, CaptureLabels } from "../types.ts";
import { encodeCi16, loadCapture } from "./capture.ts";
import { decodeText } from "./text.ts";
import { CENTER_FREQ_HZ, SNR_SLICES_DB, synthesizeCapture, type SignalType, type SynthCapture } from "../synth/generate.ts";

export const SPLITS = ["train", "dev", "test"] as const;
export type Split = (typeof SPLITS)[number];
export type SplitPurpose = "training" | "evolution" | "final_report";

export const GENERATOR_VERSION = "1.0.0";
export const CAPTURES_PER_SLICE: Record<Split, number> = { train: 10, dev: 10, test: 20 };
const SEED_BASE: Record<Split, number> = { train: 1_000_000, dev: 2_000_000, test: 3_000_000 };
const SAMPLE_SCALE = 1 / 8; // full-scale headroom for ci16 encoding

export function sliceTag(snr: number): string {
  return snr < 0 ? `m${String(-snr).padStart(2, "0")}` : `p${String(snr).padStart(2, "0")}`;
}

function sha256(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

export function writeSigmf(dir: string, c: SynthCapture, description: string): string[] {
  const data = encodeCi16(c.i, c.q, SAMPLE_SCALE);
  // Refuse to write clipped fixtures.
  for (let k = 0; k < data.length; k += 2) {
    const v = data.readInt16LE(k);
    if (v === 32767 || v === -32768) fail("SYNTH_CLIP", `fixture ${c.capture_id} would clip; lower SAMPLE_SCALE`);
  }
  const meta = {
    global: {
      "core:datatype": "ci16_le",
      "core:sample_rate": c.sample_rate_hz,
      "core:version": "1.0.0",
      "core:description": description,
      "spectrumlens:capture_id": c.capture_id,
      "spectrumlens:channels": c.channels,
    },
    captures: [{ "core:sample_start": 0, "core:frequency": c.center_freq_hz }],
    annotations: [],
  };
  const files: Array<[string, Buffer | string]> = [
    [`${c.capture_id}.sigmf-meta`, JSON.stringify(meta, null, 2) + "\n"],
    [`${c.capture_id}.sigmf-data`, data],
    [`${c.capture_id}.labels.json`, JSON.stringify({ ...c.labels, impairments: c.impairments }, null, 2) + "\n"],
  ];
  for (const [name, content] of files) writeFileSync(join(dir, name), content);
  return files.map(([name]) => name);
}

export interface GenerateResult {
  files: number;
  manifestHash: string;
}

export function generateFixtures(root: string): GenerateResult {
  for (const s of [...SPLITS, "demo"]) rmSync(join(root, s), { recursive: true, force: true });
  mkdirSync(root, { recursive: true });

  for (const split of SPLITS) {
    const dir = join(root, split);
    mkdirSync(dir, { recursive: true });
    SNR_SLICES_DB.forEach((snr, si) => {
      for (let k = 0; k < CAPTURES_PER_SLICE[split]; k++) {
        const id = `${split}_snr${sliceTag(snr)}_${String(k).padStart(3, "0")}`;
        const c = synthesizeCapture({ capture_id: id, seed: SEED_BASE[split] + si * 1000 + k, snr_db: snr });
        writeSigmf(dir, c, `SpectrumLens synthetic fixture, split=${split}, SNR slice ${snr} dB`);
      }
    });
  }

  // Demo captures for humans and for the Cordis walkthrough.
  const demo = join(root, "demo");
  mkdirSync(demo, { recursive: true });
  const types: SignalType[] = ["qpsk", "cw", "fsk", "noise_like"];
  const mixed = synthesizeCapture({
    capture_id: "demo_mixed_p03",
    seed: 42,
    snr_db: 3,
    mask: [false, true, false, true, true, false, true, false],
    types,
    impairments: false,
    bursts: false,
  });
  writeSigmf(demo, mixed, "SpectrumLens demo capture: four signal types at +3 dB channel SNR");
  const weak = synthesizeCapture({
    capture_id: "demo_weak_m09",
    seed: 43,
    snr_db: -9,
    mask: [true, false, false, true, false, true, false, false],
    types: ["noise_like", "cw", "qpsk"],
    impairments: false,
    bursts: false,
  });
  writeSigmf(demo, weak, "SpectrumLens demo capture: three weak signals at -9 dB channel SNR");
  // A small plain-JSON capture to show the JSON input format.
  const small = synthesizeCapture({
    capture_id: "demo_json_p06",
    seed: 44,
    snr_db: 6,
    num_samples: 2048,
    mask: [false, false, true, false, false, false, false, true],
    types: ["qpsk", "cw"],
    impairments: false,
    bursts: false,
  });
  const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
  writeFileSync(
    join(demo, "demo_json_p06.json"),
    JSON.stringify({
      capture_id: small.capture_id,
      sample_rate_hz: small.sample_rate_hz,
      center_freq_hz: CENTER_FREQ_HZ,
      channels: small.channels,
      i: Array.from(small.i, r6),
      q: Array.from(small.q, r6),
    }) + "\n"
  );
  writeFileSync(join(demo, "demo_json_p06.labels.json"), JSON.stringify(small.labels, null, 2) + "\n");

  const manifest = buildManifest(root);
  writeFileSync(join(root, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return { files: Object.keys(manifest.files).length, manifestHash: manifest.fixtures_sha256 };
}

export interface Manifest {
  generator_version: string;
  note: string;
  fixtures_sha256: string;
  files: Record<string, string>;
}

function listFiles(root: string): string[] {
  const out: string[] = [];
  for (const sub of [...SPLITS, "demo"]) {
    const dir = join(root, sub);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).sort()) out.push(`${sub}/${f}`);
  }
  return out;
}

function buildManifest(root: string): Manifest {
  const files: Record<string, string> = {};
  for (const rel of listFiles(root)) files[rel] = sha256(readFileSync(join(root, rel)));
  return {
    generator_version: GENERATOR_VERSION,
    note: "SHA-256 of every fixture file. `npm run verify` checks these before any scoring.",
    fixtures_sha256: combinedHash(files),
    files,
  };
}

function combinedHash(files: Record<string, string>): string {
  return sha256(Object.keys(files).sort().map((k) => `${k}:${files[k]}`).join("\n"));
}

export interface VerifyResult {
  ok: boolean;
  checked: number;
  problems: string[];
  fixturesHash: string;
}

export function verifyFixtures(root: string): VerifyResult {
  const mpath = join(root, "manifest.json");
  if (!existsSync(mpath)) fail("MANIFEST_MISSING", `${mpath} not found. Run: npm run fixtures`);
  const m = JSON.parse(decodeText(readFileSync(mpath))) as Manifest;
  const problems: string[] = [];
  const present = new Set(listFiles(root));
  for (const [rel, want] of Object.entries(m.files)) {
    if (!present.has(rel)) {
      problems.push(`missing: ${rel}`);
      continue;
    }
    const got = sha256(readFileSync(join(root, rel)));
    if (got !== want) problems.push(`modified: ${rel}`);
  }
  for (const rel of present) if (!(rel in m.files)) problems.push(`unexpected file: ${rel}`);
  if (combinedHash(m.files) !== m.fixtures_sha256) problems.push("manifest fixtures_sha256 does not match its file list");
  return { ok: problems.length === 0, checked: Object.keys(m.files).length, problems, fixturesHash: m.fixtures_sha256 };
}

export interface LabelledCapture {
  capture: Capture;
  labels: CaptureLabels;
}

/**
 * Load a split together with its labels. The held-out "test" split is only
 * released for the final acceptance report; the evolution loop cannot read it.
 */
export function loadSplit(root: string, split: Split, purpose: SplitPurpose): LabelledCapture[] {
  if (split === "test" && purpose !== "final_report")
    fail("HELD_OUT", `the test split is held out: it can only be loaded for the final report, not for ${purpose}`);
  const v = verifyFixtures(root);
  if (!v.ok) fail("INTEGRITY", `fixtures failed integrity check (${v.problems.slice(0, 3).join("; ")}). Re-run: npm run fixtures`);
  const dir = join(root, split);
  const metas = readdirSync(dir).filter((f) => f.endsWith(".sigmf-meta")).sort();
  if (metas.length === 0) fail("EMPTY_SPLIT", `no captures found in ${dir}`);
  return metas.map((f) => {
    const capture = loadCapture(join(dir, f));
    const labels = loadLabels(join(dir, f.replace(/\.sigmf-meta$/, ".labels.json")));
    if (labels.capture_id !== capture.capture_id) fail("LABEL_MISMATCH", `labels for ${f} belong to ${labels.capture_id}`);
    for (const ch of capture.channels)
      if (!labels.channels[ch.id]) fail("LABEL_MISMATCH", `labels for ${capture.capture_id} have no entry for channel ${ch.id}`);
    return { capture, labels };
  });
}

export function loadLabels(path: string): CaptureLabels {
  if (!existsSync(path)) fail("FILE_MISSING", `labels file not found: ${path}`);
  const o = JSON.parse(decodeText(readFileSync(path))) as CaptureLabels;
  if (!o || typeof o.capture_id !== "string" || typeof o.channels !== "object" || typeof o.snr_slice_db !== "number")
    fail("LABEL_SCHEMA", `${path}: needs capture_id, snr_slice_db and channels`);
  for (const [id, l] of Object.entries(o.channels))
    if (typeof l?.occupied !== "boolean") fail("LABEL_SCHEMA", `${path}: channel ${id} needs a boolean "occupied"`);
  return o;
}
