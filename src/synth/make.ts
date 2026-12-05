// `npm run synth`: make a NEW labelled test recording on demand, so anyone (for example
// a reviewer) can test SpectrumLens on captures that were never part of its fixtures.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fail } from "../errors.ts";
import { sliceTag, writeSigmf } from "../io/fixtures.ts";
import { NUM_CHANNELS, SIGNAL_TYPES, synthesizeCapture, type SignalType } from "./generate.ts";

export interface MakeOptions {
  snr: string | undefined;
  seed: string | undefined;
  mask: string | undefined;
  types: string | undefined;
  samples: string | undefined;
  impairments: boolean;
}

export interface Made {
  capture_id: string;
  meta: string;
  data: string;
  labels: string;
  occupied: string[];
}

export function makeSynthetic(outDir: string, o: MakeOptions): Made {
  if (o.snr === undefined) fail("USAGE", "--snr is required, e.g. --snr=-6 (use = for negative values)");
  const snr = Number(o.snr);
  if (!Number.isFinite(snr) || snr < -40 || snr > 40) fail("USAGE", `--snr must be a number from -40 to 40 dB, got ${o.snr}`);
  const seed = o.seed === undefined ? 1 : Number(o.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) fail("USAGE", `--seed must be a whole number from 0 to 4294967295, got ${o.seed}`);
  // Keep invented captures away from the committed fixture seeds (1,000,000 to 3,999,999).
  if (seed >= 1_000_000 && seed < 4_000_000) fail("USAGE", "--seed values from 1000000 to 3999999 are reserved for the committed fixtures; pick another");

  let mask: boolean[] | undefined;
  if (o.mask !== undefined) {
    if (!new RegExp(`^[01]{${NUM_CHANNELS}}$`).test(o.mask))
      fail("USAGE", `--mask must be ${NUM_CHANNELS} characters of 0 and 1 (one per channel, ch0 first), e.g. 01011000`);
    mask = [...o.mask].map((c) => c === "1");
  }
  let types: SignalType[] | undefined;
  if (o.types !== undefined) {
    const t = o.types.split(",").map((s) => s.trim()).filter(Boolean);
    const bad = t.filter((x) => !(SIGNAL_TYPES as readonly string[]).includes(x));
    if (!t.length || bad.length) fail("USAGE", `--types must be a comma-separated list from ${SIGNAL_TYPES.join(", ")}`);
    types = t as SignalType[];
  }
  const samples = o.samples === undefined ? 8192 : Number(o.samples);
  if (!Number.isInteger(samples) || samples < 256 || samples > 1_048_576)
    fail("USAGE", `--samples must be a whole number from 256 to 1048576, got ${o.samples}`);

  const id = `synth_snr${sliceTag(Math.round(snr))}_seed${seed}`;
  const c = synthesizeCapture({ capture_id: id, seed, snr_db: snr, mask, types, num_samples: samples, impairments: o.impairments ? true : false });
  mkdirSync(outDir, { recursive: true });
  writeSigmf(outDir, c, `SpectrumLens synthetic capture made on demand: SNR ${snr} dB, seed ${seed}`);
  return {
    capture_id: id,
    meta: join(outDir, `${id}.sigmf-meta`),
    data: join(outDir, `${id}.sigmf-data`),
    labels: join(outDir, `${id}.labels.json`),
    occupied: Object.entries(c.labels.channels).filter(([, l]) => l.occupied).map(([k, l]) => `${k} (${l.signal_type})`),
  };
}
