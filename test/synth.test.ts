import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadCapture } from "../src/io/capture.ts";
import { loadLabels } from "../src/io/fixtures.ts";
import { ROOT, tmp } from "./helpers.ts";

const cli = (args: string[], runs: string) =>
  spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(ROOT, "src", "cli.ts"), ...args], {
    encoding: "utf8",
    env: { ...process.env, SPECTRUMLENS_RUNS_DIR: runs },
  });

test("npm run synth makes a new labelled recording that analyze can read and score", () => {
  const runs = tmp();
  const r = cli(["synth", "--snr=-3", "--seed", "77", "--mask", "01010010", "--types", "qpsk,cw"], runs);
  assert.equal(r.status, 0, r.stderr);
  const meta = join(runs, "synthetic", "synth_snrm03_seed77.sigmf-meta");
  assert.ok(existsSync(meta));
  const cap = loadCapture(meta);
  assert.equal(cap.i.length, 8192);
  const labels = loadLabels(join(runs, "synthetic", "synth_snrm03_seed77.labels.json"));
  assert.deepEqual(Object.values(labels.channels).map((l) => l.occupied), [false, true, false, true, false, false, true, false]);
  assert.doesNotMatch(readFileSync(meta, "utf8"), /occupied|qpsk/);
  const a = cli(["analyze", meta], runs);
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /energy +detector vs answers: Pd 100\.0% \(3\/3\)/);
  assert.match(a.stdout, /learned detector vs answers: Pd 100\.0% \(3\/3\)/);
});

test("synth rejects bad options with a clear message", () => {
  const runs = tmp();
  for (const args of [["synth"], ["synth", "--snr", "-6"], ["synth", "--snr=99"], ["synth", "--snr=0", "--mask", "0101"], ["synth", "--snr=0", "--types", "lte"], ["synth", "--snr=0", "--seed", "2000001"]]) {
    const r = cli(args, runs);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /Error \[USAGE\]/);
  }
});

test("same seed, same recording", () => {
  const a = tmp();
  const b = tmp();
  cli(["synth", "--snr=0", "--seed", "5"], a);
  cli(["synth", "--snr=0", "--seed", "5"], b);
  const f = "synthetic/synth_snrp00_seed5.sigmf-data";
  assert.ok(readFileSync(join(a, f)).equals(readFileSync(join(b, f))));
});
