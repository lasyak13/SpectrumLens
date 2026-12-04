import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { windowKey, type SignalWindow } from "../src/dsp/window.ts";
import { gate, loadEvolutionData, readHistory, recordDecision, rollback, scoreWindow, PFA_LIMIT_FACTOR, type WindowScore } from "../src/evolve/gate.ts";
import { neighbours, searchRound } from "../src/evolve/search.ts";
import { runAcceptance } from "../src/eval/acceptance.ts";
import { codeOf, ROOT, tmp, WIN } from "./helpers.ts";

const fake = (w: SignalWindow, objective: number, pfa = 0.04, valid = true): WindowScore => ({
  window: w,
  valid,
  error: valid ? undefined : "bad",
  objective,
  mean_pd_energy: objective,
  mean_pd_learned: objective,
  dev_pfa_energy: pfa,
  dev_pfa_learned: pfa,
  pfa_ok: pfa <= PFA_LIMIT_FACTOR * 0.05,
});
const OTHER: SignalWindow = { window_size: 512, hop_size: 256, window_type: "blackman" };

test("gate rules: identical, invalid, over-budget and too-small gains are rejected", () => {
  assert.equal(gate(fake(WIN, 0.8), fake(WIN, 0.9)).accepted, false);
  assert.equal(gate(fake(WIN, 0.8), fake(OTHER, 0.9, 0.04, false)).accepted, false);
  assert.equal(gate(fake(WIN, 0.8), fake(OTHER, 0.95, 0.2)).accepted, false);
  assert.equal(gate(fake(WIN, 0.8), fake(OTHER, 0.805)).accepted, false);
  assert.equal(gate(fake(WIN, 0.8), fake(OTHER, 0.82)).accepted, true);
});

test("search neighbours are valid, distinct, and exclude the current window", () => {
  const n = neighbours(WIN);
  assert.ok(n.length > 20);
  assert.equal(new Set(n.map(windowKey)).size, n.length);
  assert.ok(!n.some((w) => windowKey(w) === windowKey(WIN)));
  assert.ok(n.every((w) => w.hop_size >= 1 && w.hop_size <= w.window_size));
});

test("a window that cannot resolve the channels scores as invalid and is rejected", () => {
  const data = loadEvolutionData(ROOT);
  const cur = scoreWindow(data, WIN, 0.05);
  const coarse = scoreWindow(data, { window_size: 16, hop_size: 8, window_type: "hann" }, 0.05);
  assert.equal(coarse.valid, false);
  assert.match(gate(cur, coarse).reason, /invalid candidate/);
});

test("evolution round, history log and rollback work end to end (in a scratch copy)", () => {
  const d = tmp();
  for (const sub of ["src", "fixtures"]) cpSync(join(ROOT, sub), join(d, sub), { recursive: true });
  cpSync(join(ROOT, "signal_window.json"), join(d, "signal_window.json"));
  mkdirSync(join(d, "evolution"), { recursive: true });
  const data = loadEvolutionData(d);
  const start = scoreWindow(data, WIN, 0.05);
  const res = searchRound(data, start, 0.05, 1);
  const entry = recordDecision(d, "auto", res.decision);
  assert.equal(readHistory(d).length, 1);
  assert.match(entry.fixtures_sha256, /^[0-9a-f]{64}$/);
  const now = JSON.parse(readFileSync(join(d, "signal_window.json"), "utf8"));
  if (res.decision.accepted) {
    assert.deepEqual(now, res.decision.candidate.window);
    assert.ok(res.decision.candidate.objective >= start.objective + 0.01);
    const rb = rollback(d, now);
    assert.deepEqual(rb?.to, WIN);
    assert.deepEqual(JSON.parse(readFileSync(join(d, "signal_window.json"), "utf8")), WIN);
  } else {
    assert.deepEqual(now, WIN);
  }
  // Hand edits since the last accepted change block an automatic rollback.
  if (res.decision.accepted) {
    recordDecision(d, "manual", gate(start, { ...res.decision.candidate }));
    assert.equal(codeOf(() => rollback(d, OTHER)), "ROLLBACK");
  }
});

test("acceptance benchmark is deterministic and meets its pre-registered criteria", () => {
  const a = runAcceptance(ROOT, WIN, 0.05);
  const b = runAcceptance(ROOT, WIN, 0.05);
  assert.deepEqual(a.results, b.results);
  assert.equal(a.results.slices.length, 8);
  assert.ok(a.passed, a.checks.filter((c) => !c.passed).map((c) => c.detail).join("; "));
  // Graduate extension sanity: at the highest SNR both detectors are perfect.
  const top = a.results.slices[a.results.slices.length - 1];
  assert.equal(top.energy.pd.value, 1);
  assert.equal(top.learned.pd.value, 1);
});
