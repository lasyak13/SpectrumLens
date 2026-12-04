import { test } from "node:test";
import assert from "node:assert/strict";
import { auc, confusion, pdPfa, wilson } from "../src/eval/metrics.ts";
import { calibrateThreshold } from "../src/detect/detectors.ts";
import { codeOf } from "./helpers.ts";

test("Pd and Pfa are undefined (null), not zero, when a class is empty", () => {
  const allIdle = pdPfa(confusion([false, true, false], [false, false, false]));
  assert.equal(allIdle.pd.value, null);
  assert.equal(allIdle.pfa.value, 1 / 3);
  const allBusy = pdPfa(confusion([true, false], [true, true]));
  assert.equal(allBusy.pfa.value, null);
  assert.equal(allBusy.pd.value, 0.5);
});

test("confusion counts are exact", () => {
  assert.deepEqual(confusion([true, false, true, false], [true, true, false, false]), { tp: 1, fn: 1, fp: 1, tn: 1 });
  assert.throws(() => confusion([true], [true, false]));
});

test("Wilson intervals bracket the estimate and stay inside [0, 1]", () => {
  assert.equal(wilson(0, 0), null);
  const [lo, hi] = wilson(0, 20)!;
  assert.equal(lo, 0);
  assert.ok(hi > 0.1 && hi < 0.2);
  const [l2, h2] = wilson(20, 20)!;
  assert.ok(l2 > 0.8 && h2 === 1);
});

test("AUC: perfect separation is 1, identical scores are 0.5, missing class is null", () => {
  assert.equal(auc([1, 2, 3, 4], [false, false, true, true]), 1);
  assert.equal(auc([4, 3, 2, 1], [false, false, true, true]), 0);
  assert.equal(auc([1, 1, 1, 1], [false, true, false, true]), 0.5);
  assert.equal(auc([1, 2], [true, true]), null);
});

test("threshold calibration never exceeds the target false-alarm rate on its own data", () => {
  const scores = Array.from({ length: 1000 }, (_, k) => (k * 7919) % 1000);
  for (const pfa of [0.01, 0.05, 0.1]) {
    const thr = calibrateThreshold(scores, pfa);
    const fa = scores.filter((s) => s > thr).length / scores.length;
    assert.ok(fa <= pfa && fa >= pfa - 0.002, `target ${pfa}, got ${fa}`);
  }
  assert.equal(codeOf(() => calibrateThreshold([1, 2, 3], 0.05)), "CALIBRATION");
  assert.equal(codeOf(() => calibrateThreshold(scores, 0)), "PFA");
});
