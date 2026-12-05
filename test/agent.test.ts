import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { parseCmdShim } from "../src/cordis/agent.ts";
import { codeOf, ROOT, tmp } from "./helpers.ts";

const NODE = "C:\\Program Files\\nodejs\\node.exe";
const DIR = "C:\\Users\\me\\AppData\\Local\\Cogentive\\bin";

test("simple shim: node + script relative to the shim folder", () => {
  const shim = '@echo off\r\n"%~dp0..\\runtime\\node.exe" "%~dp0..\\lib\\cordis-agent.mjs" %*\r\n';
  const c = parseCmdShim(shim, DIR, {}, () => false, NODE);
  assert.equal(c.program, `${DIR}\\..\\runtime\\node.exe`);
  assert.deepEqual(c.args, [`${DIR}\\..\\lib\\cordis-agent.mjs`]);
});

test("npm-style shim with %_prog% and %dp0%", () => {
  const shim = [
    "@ECHO off",
    "GOTO start",
    ":find_dp0",
    "SET dp0=%~dp0",
    "EXIT /b",
    ":start",
    "SETLOCAL",
    'CALL :find_dp0',
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ") ELSE (",
    '  SET "_prog=node"',
    "  SET PATHEXT=%PATHEXT:;.JS;=;%",
    ")",
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\cordis\\bin\\agent.mjs" %*',
  ].join("\r\n");
  const c = parseCmdShim(shim, DIR, {}, () => false, NODE);
  assert.equal(c.program, NODE);
  assert.deepEqual(c.args, [`${DIR}\\node_modules\\cordis\\bin\\agent.mjs`]);
  const local = parseCmdShim(shim, DIR, {}, (p) => p.endsWith("node.exe"), NODE);
  assert.equal(local.program, `${DIR}\\node.exe`);
});

test("shim with environment variables and an absolute script path", () => {
  const shim = '@"node" "%LOCALAPPDATA%\\Cogentive\\Cordis\\app\\cordis.mjs" agent %*';
  const c = parseCmdShim(shim, DIR, { LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" }, () => false, NODE);
  assert.equal(c.program, NODE);
  assert.deepEqual(c.args, ["C:\\Users\\me\\AppData\\Local\\Cogentive\\Cordis\\app\\cordis.mjs", "agent"]);
});

test("shim that launches an .exe directly", () => {
  const c = parseCmdShim('@echo off\r\n"%~dp0cordis.exe" agent %*', DIR, {}, () => false, NODE);
  assert.equal(c.program, `${DIR}\\cordis.exe`);
  assert.deepEqual(c.args, ["agent"]);
});

test("Cordis installer shim: for /f reads current.txt, then runs the bundled node", () => {
  // Exactly the shim found on a student laptop (Cordis 0.8.2-mvp.1).
  const shim =
    '@echo off\r\nfor /f "usebackq delims=" %%D in (`type "%LOCALAPPDATA%\\Cogentive\\Cordis\\current.txt"`) do "%%D\\node\\node.exe" "%%D\\harnesses\\student-bootstrap\\bin\\cordis-harness-launcher.mjs" cordis-agent.mjs %*\r\n';
  const local = "C:\\Users\\me\\AppData\\Local";
  const rel = `${local}\\Cogentive\\Cordis\\releases\\0.8.2-mvp.1`;
  const read = (p: string) => (p === `${local}\\Cogentive\\Cordis\\current.txt` ? `${rel}\r\n` : null);
  const c = parseCmdShim(shim, DIR, { LOCALAPPDATA: local }, () => false, NODE, read);
  assert.equal(c.program, `${rel}\\node\\node.exe`);
  assert.deepEqual(c.args, [`${rel}\\harnesses\\student-bootstrap\\bin\\cordis-harness-launcher.mjs`, "cordis-agent.mjs"]);
  assert.equal(codeOf(() => parseCmdShim(shim, DIR, { LOCALAPPDATA: local }, () => false, NODE, () => null)), "CORDIS_SHIM");
});

test("unusable shims fail with a clear error", () => {
  assert.equal(codeOf(() => parseCmdShim("@echo hello", DIR, {}, () => false, NODE)), "CORDIS_SHIM");
  assert.equal(codeOf(() => parseCmdShim('call "%~dp0other.cmd" %*', DIR, {}, () => false, NODE)), "CORDIS_SHIM");
});

test("cordis:run sends JSON with its quotes intact, saves the reply, and checks it (fake agent)", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  const runs = tmp();
  const fake = join(bin, "cordis-agent");
  // A stand-in harness: parses the inline capture and answers in the requested format.
  writeFileSync(
    fake,
    `#!/usr/bin/env node
const p = process.argv[2];
const cap = JSON.parse(p.slice(p.indexOf("{")));
const out = { capture_id: cap.capture_id, channels: cap.sub_bands.map(b => ({ channel_id: b.channel, occupied: b.energy_detected, detectors_agree: b.energy_detected === b.learned_detected, explanation: "snr margin " + b.snr_margin + " dB" })), summary: "ok. ok.", proposed_signal_window: null };
console.log("Sure.\\n" + JSON.stringify(out));
console.log('{"ok":true,"local_proposal_id":"x"}');
`
  );
  chmodSync(fake, 0o755);
  const out = execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(ROOT, "src", "cli.ts"), "cordis:run", join(ROOT, "fixtures", "demo", "demo_mixed_p03.sigmf-meta")], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, SPECTRUMLENS_RUNS_DIR: runs },
  });
  assert.match(out, /Success test \(8 channels\): PASS/);
  assert.match(out, /Pd 100\.0%, Pfa 0\.0%/);
  const prompt = readFileSync(join(runs, "cordis_prompt_demo_mixed_p03.txt"), "utf8");
  assert.doesNotMatch(prompt, /ground|truth|label|qpsk|noise_like/i);
});
