import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadSignalWindow } from "../src/dsp/window.ts";
import { loadCapture } from "../src/io/capture.ts";
import { loadLabels } from "../src/io/fixtures.ts";
import { buildEvidence, buildFilePrompt, buildHarnessInput, buildPrompt, checkReply, extractJsonObjects, parseProposal, trainedDetectors } from "../src/cordis/evidence.ts";
import { codeOf, FIXTURES, ROOT } from "./helpers.ts";

const capPath = join(FIXTURES, "demo", "demo_mixed_p03.sigmf-meta");
const labels = loadLabels(join(FIXTURES, "demo", "demo_mixed_p03.labels.json"));
const win = loadSignalWindow(join(ROOT, "signal_window.json"));
const ev = buildEvidence(loadCapture(capPath), win, trainedDetectors(ROOT, win, 0.05));

function goodReply(): Record<string, unknown> {
  return {
    capture_id: ev.capture.capture_id,
    channels: ev.channels.map((c) => ({
      channel_id: c.channel_id,
      occupied: c.energy.occupied,
      detectors_agree: c.energy.occupied === c.learned.occupied,
      explanation: `Mean power is ${c.snr_db} dB above the noise floor.`,
    })),
    summary: "Four channels look busy. Both detectors agree.",
    proposed_signal_window: null,
  };
}

test("evidence and prompt contain no ground truth", () => {
  const text = JSON.stringify(ev) + buildPrompt(ev);
  assert.doesNotMatch(text, /ground|truth|label|signal_type|snr_slice|qpsk|fsk|noise_like/i);
});

test("prompt is plain ASCII with no double quotes, so any shell passes it unchanged", () => {
  const p = buildPrompt(ev);
  assert.ok(!p.includes('"'));
  assert.match(p, /^[\x20-\x7e\n]*$/);
  assert.ok(p.length < 7500);
  for (const c of ev.channels) assert.ok(p.includes(`- ${c.channel_id} `));
});

test("demo capture: both detectors find exactly the four occupied channels", () => {
  for (const c of ev.channels) {
    const truth = labels.channels[c.channel_id].occupied;
    assert.equal(c.energy.occupied, truth, `energy ${c.channel_id}`);
    assert.equal(c.learned.occupied, truth, `learned ${c.channel_id}`);
  }
});

test("a correct reply passes the success test and is scored against labels", () => {
  const reply = `Here you go\n${JSON.stringify(goodReply())}\n{"ok":true,"local_proposal_id":"abc"}\nCordis created reactive evolution proposal abc`;
  const r = checkReply(reply, ev, labels);
  assert.ok(r.passed, r.problems.join("; "));
  assert.deepEqual(r.vs_labels, { pd: 1, pfa: 0, tp: 4, fn: 0, fp: 0, tn: 4 });
});

test("replies that skip channels, duplicate them, or invent numbers fail", () => {
  const missing = goodReply();
  (missing.channels as unknown[]).pop();
  assert.ok(!checkReply(JSON.stringify(missing), ev).passed);

  const dup = goodReply();
  (dup.channels as unknown[]).push((dup.channels as unknown[])[0]);
  assert.ok(checkReply(JSON.stringify(dup), ev).problems.some((p) => p.includes("appears 2 times")));

  const invented = goodReply();
  (invented.channels as Array<Record<string, unknown>>)[1].explanation = "Strong carrier at 42.7 dB on ch1.";
  assert.ok(checkReply(JSON.stringify(invented), ev).problems.some((p) => p.startsWith("ch1:")));

  const notBool = goodReply();
  (notBool.channels as Array<Record<string, unknown>>)[0].occupied = "no";
  assert.ok(!checkReply(JSON.stringify(notBool), ev).passed);

  assert.ok(!checkReply("I could not analyse this.", ev).passed);
});

test("JSON objects are found inside chatty text, including braces inside strings", () => {
  const objs = extractJsonObjects('noise {"a":"x { y"} more {bad json} {"b":2}');
  assert.deepEqual(objs, [{ a: "x { y" }, { b: 2 }]);
});

test("window proposals are parsed and validated", () => {
  const withProp = { ...goodReply(), proposed_signal_window: { window_size: 512, hop_size: 128, window_type: "blackman", reason: "narrowband carriers" } };
  const p = parseProposal(JSON.stringify(withProp));
  assert.deepEqual(p.window, { window_size: 512, hop_size: 128, window_type: "blackman" });
  assert.equal(p.reason, "narrowband carriers");
  assert.equal(parseProposal(JSON.stringify(goodReply())).window, null);
  assert.deepEqual(parseProposal('{"window_size":128,"hop_size":64,"window_type":"hann"}').window, { window_size: 128, hop_size: 64, window_type: "hann" });
  const bad = { ...goodReply(), proposed_signal_window: { window_size: 500, hop_size: 128, window_type: "hann" } };
  assert.equal(codeOf(() => parseProposal(JSON.stringify(bad))), "WINDOW_SIZE");
  assert.equal(codeOf(() => parseProposal("nothing here")), "NO_PROPOSAL");
});

test("the read-only harness input file carries measurements only, and its prompt is shell-safe", () => {
  const input = buildHarnessInput(ev);
  assert.doesNotMatch(JSON.stringify(input), /ground|truth|label|signal_type|snr_slice|qpsk|fsk|noise_like/i);
  assert.equal((input.sub_bands as unknown[]).length, 8);
  const p = buildFilePrompt(ev, "runs\\capture_demo_mixed_p03.json");
  assert.ok(!p.includes('"'));
  assert.match(p, /^[\x20-\x7e\n]*$/);
  assert.ok(p.includes("runs\\capture_demo_mixed_p03.json"));
});

test("a reply in the harness's older occupied_channels format is scored but fails the success test", () => {
  const occ = ev.channels.filter((c) => c.energy.occupied).map((c) => ({ channel: c.channel_id, snr_margin: c.snr_db }));
  const reply = JSON.stringify({ capture_id: "x", occupied_channels: occ, counts: { total: 8 } });
  const r = checkReply(reply, ev, labels);
  assert.equal(r.passed, false);
  assert.match(r.problems[0], /older format/);
  assert.deepEqual(r.vs_labels, { pd: 1, pfa: 0, tp: 4, fn: 0, fp: 0, tn: 4 });
});

test("a harness error reply is reported clearly", () => {
  const r = checkReply('Sorry.\n{"error":"no capture supplied","detail":"x"}', ev);
  assert.equal(r.passed, false);
  assert.match(r.problems[0], /no capture supplied/);
});
