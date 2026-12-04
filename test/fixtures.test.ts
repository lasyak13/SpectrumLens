import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadSplit, sliceTag, verifyFixtures, CAPTURES_PER_SLICE } from "../src/io/fixtures.ts";
import { encodeCi16 } from "../src/io/capture.ts";
import { synthesizeCapture, SNR_SLICES_DB } from "../src/synth/generate.ts";
import { codeOf, FIXTURES, tmp } from "./helpers.ts";

test("committed fixtures match their SHA-256 manifest", () => {
  const v = verifyFixtures(FIXTURES);
  assert.ok(v.ok, v.problems.join("; "));
  assert.ok(v.checked > 900);
});

test("every split has every labelled SNR slice with the expected number of captures", () => {
  for (const split of ["train", "dev"] as const) {
    const data = loadSplit(FIXTURES, split, split === "train" ? "training" : "evolution");
    assert.equal(data.length, SNR_SLICES_DB.length * CAPTURES_PER_SLICE[split]);
    for (const snr of SNR_SLICES_DB) assert.equal(data.filter((d) => d.labels.snr_slice_db === snr).length, CAPTURES_PER_SLICE[split]);
    const occupied = data.flatMap((d) => Object.values(d.labels.channels)).filter((l) => l.occupied).length;
    const total = data.length * 8;
    assert.ok(occupied > 0.3 * total && occupied < 0.7 * total, "mix of occupied and idle channels");
  }
});

test("the held-out test split is refused to training and evolution", () => {
  assert.equal(codeOf(() => loadSplit(FIXTURES, "test", "evolution")), "HELD_OUT");
  assert.equal(codeOf(() => loadSplit(FIXTURES, "test", "training")), "HELD_OUT");
  assert.equal(loadSplit(FIXTURES, "test", "final_report").length, SNR_SLICES_DB.length * CAPTURES_PER_SLICE.test);
});

test("tampering with any fixture is detected before scoring", () => {
  const d = tmp();
  cpSync(FIXTURES, d, { recursive: true });
  const victim = join(d, "dev", `dev_snr${sliceTag(-6)}_000.labels.json`);
  writeFileSync(victim, readFileSync(victim, "utf8").replace('"occupied": false', '"occupied": true'));
  const v = verifyFixtures(d);
  assert.equal(v.ok, false);
  assert.ok(v.problems.some((p) => p.includes("modified")));
  assert.equal(codeOf(() => loadSplit(d, "dev", "evolution")), "INTEGRITY");

  const d2 = tmp();
  cpSync(FIXTURES, d2, { recursive: true });
  writeFileSync(join(d2, "train", "extra.sigmf-meta"), "{}");
  assert.ok(verifyFixtures(d2).problems.some((p) => p.startsWith("unexpected file")));
});

test("fixtures are reproducible from their seeds", () => {
  const a = synthesizeCapture({ capture_id: "x", seed: 123, snr_db: -3 });
  const b = synthesizeCapture({ capture_id: "x", seed: 123, snr_db: -3 });
  assert.deepEqual(a.i, b.i);
  assert.deepEqual(a.labels, b.labels);
  // Regenerating one committed capture reproduces its bytes.
  const c = synthesizeCapture({ capture_id: "dev_snrp03_004", seed: 2_000_000 + 6 * 1000 + 4, snr_db: 3 });
  const committed = readFileSync(join(FIXTURES, "dev", "dev_snrp03_004.sigmf-data"));
  assert.ok(encodeCi16(c.i, c.q, 1 / 8).equals(committed));
});

test("labels never appear inside the I/Q metadata files", () => {
  const meta = readFileSync(join(FIXTURES, "test", "test_snrm06_000.sigmf-meta"), "utf8");
  assert.doesNotMatch(meta, /occupied|ground|truth|snr_slice|signal_type/i);
});
