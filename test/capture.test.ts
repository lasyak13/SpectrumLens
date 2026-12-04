import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeCi16, equalChannelPlan, loadCapture } from "../src/io/capture.ts";
import { decodeText } from "../src/io/text.ts";
import { codeOf, tmp } from "./helpers.ts";

const chans = [{ id: "a", center_offset_hz: -250, bandwidth_hz: 400 }, { id: "b", center_offset_hz: 250, bandwidth_hz: 400 }];
const json = (o: unknown) => JSON.stringify(o);

function writeJson(dir: string, name: string, body: string | Buffer): string {
  const p = join(dir, name);
  writeFileSync(p, body);
  return p;
}

test("JSON captures load, including UTF-8 BOM and UTF-16 files written by PowerShell", () => {
  const d = tmp();
  const cap = { capture_id: "x", sample_rate_hz: 1000, channels: chans, i: [0.1, 0.2, 0.3], q: [0, -0.1, 0.2] };
  const a = loadCapture(writeJson(d, "a.json", "﻿" + json(cap)));
  assert.equal(a.i.length, 3);
  assert.equal(a.channels.length, 2);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json(cap), "utf16le")]);
  assert.equal(loadCapture(writeJson(d, "b.json", utf16)).capture_id, "x");
  assert.equal(decodeText(Buffer.from([0xfe, 0xff, 0x00, 0x41])), "A");
});

test("malformed captures fail with clear error codes", () => {
  const d = tmp();
  const base = { sample_rate_hz: 1000, channels: chans, i: [1, 2], q: [1, 2] };
  const cases: Array<[unknown, string]> = [
    [{ ...base, q: [1] }, "IQ_LENGTH"],
    [{ ...base, i: [], q: [] }, "EMPTY_CAPTURE"],
    [{ ...base, i: [1, null], q: [1, 2] }, "BAD_SAMPLES"],
    [{ ...base, i: [1, "NaN"], q: [1, 2] }, "BAD_SAMPLES"],
    [{ ...base, sample_rate_hz: 0 }, "SAMPLE_RATE"],
    [{ ...base, sample_rate_hz: "2e6" }, "SAMPLE_RATE"],
    [{ ...base, i: undefined }, "CAPTURE_SCHEMA"],
    [[1, 2, 3], "CAPTURE_SCHEMA"],
    [{ ...base, channels: undefined }, "CHANNEL_PLAN"],
    [{ ...base, channels: [{ id: "a", center_offset_hz: 0, bandwidth_hz: 400 }, { id: "b", center_offset_hz: 100, bandwidth_hz: 400 }] }, "CHANNEL_PLAN"],
    [{ ...base, channels: [{ id: "a", center_offset_hz: 400, bandwidth_hz: 400 }] }, "CHANNEL_PLAN"],
    [{ ...base, channels: [{ id: "a", center_offset_hz: 0, bandwidth_hz: 100 }, { id: "a", center_offset_hz: 300, bandwidth_hz: 100 }] }, "CHANNEL_PLAN"],
  ];
  cases.forEach(([body, code], k) => assert.equal(codeOf(() => loadCapture(writeJson(d, `c${k}.json`, json(body)))), code, `case ${k}`));
  assert.equal(codeOf(() => loadCapture(writeJson(d, "bad.json", "{not json"))), "JSON_PARSE");
  assert.equal(codeOf(() => loadCapture(join(d, "missing.json"))), "FILE_MISSING");
  assert.equal(codeOf(() => loadCapture(writeJson(d, "x.wav", "RIFF"))), "FORMAT");
});

test("captures that carry ground-truth labels are rejected (leak guard)", () => {
  const d = tmp();
  const base = { sample_rate_hz: 1000, channels: chans, i: [1, 2], q: [1, 2] };
  for (const extra of [{ ground_truth_occupied: [true, false] }, { labels: {} }, { meta: { occupied: true } }])
    assert.equal(codeOf(() => loadCapture(writeJson(d, "l.json", json({ ...base, ...extra })))), "LABEL_LEAK");
});

test("--channels splits the band into equal channels only when the file has no plan", () => {
  const d = tmp();
  const p = writeJson(d, "n.json", json({ sample_rate_hz: 8000, i: [1, 2], q: [1, 2] }));
  const c = loadCapture(p, { numChannels: 4 });
  assert.deepEqual(c.channels.map((x) => x.center_offset_hz), [-3000, -1000, 1000, 3000]);
  assert.equal(codeOf(() => loadCapture(writeJson(d, "m.json", json({ sample_rate_hz: 8000, channels: chans, i: [1], q: [1] })), { numChannels: 4 })), "CHANNEL_PLAN");
  assert.equal(codeOf(() => equalChannelPlan(8000, 0)), "CHANNEL_PLAN");
});

test("SigMF ci16 recordings round-trip and bad SigMF files are refused", () => {
  const d = tmp();
  const i = Float64Array.from([0.5, -0.25, 0]);
  const q = Float64Array.from([0.125, 0, -0.5]);
  const meta = { global: { "core:datatype": "ci16_le", "core:sample_rate": 1000, "spectrumlens:channels": chans }, captures: [{ "core:frequency": 9e8 }], annotations: [{ "core:label": "anything" }] };
  writeFileSync(join(d, "r.sigmf-meta"), json(meta));
  writeFileSync(join(d, "r.sigmf-data"), encodeCi16(i, q, 1));
  const c = loadCapture(join(d, "r.sigmf-data"));
  assert.deepEqual(Array.from(c.i), [0.5, -0.25, 0]);
  assert.deepEqual(Array.from(c.q), [0.125, 0, -0.5]);
  assert.equal(c.center_freq_hz, 9e8);
  assert.match(c.sha256 ?? "", /^[0-9a-f]{64}$/);

  writeFileSync(join(d, "odd.sigmf-meta"), json(meta));
  writeFileSync(join(d, "odd.sigmf-data"), Buffer.alloc(7));
  assert.equal(codeOf(() => loadCapture(join(d, "odd.sigmf-meta"))), "SIGMF_DATA");
  writeFileSync(join(d, "dt.sigmf-meta"), json({ global: { ...meta.global, "core:datatype": "rf64_le" } }));
  writeFileSync(join(d, "dt.sigmf-data"), Buffer.alloc(8));
  assert.equal(codeOf(() => loadCapture(join(d, "dt.sigmf-meta"))), "SIGMF_DATATYPE");
  writeFileSync(join(d, "nodata.sigmf-meta"), json(meta));
  assert.equal(codeOf(() => loadCapture(join(d, "nodata.sigmf-meta"))), "FILE_MISSING");
});

test("cu8 (RTL-SDR style) samples are centred on zero", () => {
  const d = tmp();
  writeFileSync(join(d, "u.sigmf-meta"), json({ global: { "core:datatype": "cu8", "core:sample_rate": 1000, "spectrumlens:channels": chans } }));
  writeFileSync(join(d, "u.sigmf-data"), Buffer.from([255, 0, 128, 127]));
  const c = loadCapture(join(d, "u.sigmf-meta"));
  assert.ok(Math.abs(c.i[0] - 127.5 / 128) < 1e-12 && Math.abs(c.q[0] + 127.5 / 128) < 1e-12);
});
