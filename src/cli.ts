// SpectrumLens command line. Run `npm run help` for the list of commands.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { SpectrumLensError, fail } from "./errors.ts";
import { loadSignalWindow, windowKey, type SignalWindow } from "./dsp/window.ts";
import { loadCapture } from "./io/capture.ts";
import { makeSynthetic } from "./synth/make.ts";
import { generateFixtures, loadLabels, verifyFixtures } from "./io/fixtures.ts";
import { readTextFile } from "./io/text.ts";
import { confusion, pdPfa } from "./eval/metrics.ts";
import { DEFAULT_TARGET_PFA, runAcceptance, writeAcceptance } from "./eval/acceptance.ts";
import { gate, loadEvolutionData, readHistory, recordDecision, rollback, scoreWindow } from "./evolve/gate.ts";
import { searchRound } from "./evolve/search.ts";
import { runAgent, resolveAgent } from "./cordis/agent.ts";
import { buildEvidence, buildFilePrompt, buildHarnessInput, buildInlineJsonPrompt, buildPrompt, checkReply, parseProposal, trainedDetectors, type Evidence } from "./cordis/evidence.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WINDOW_FILE = join(ROOT, "signal_window.json");
// Where run artefacts go. Tests point this at a scratch folder so they never touch real runs.
const RUNS_DIR = process.env.SPECTRUMLENS_RUNS_DIR ?? join(ROOT, "runs");
/** Path inside the runs folder, shown relative to the project when possible. */
const runFile = (name: string): string => (process.env.SPECTRUMLENS_RUNS_DIR ? join(RUNS_DIR, name) : join("runs", name));
const abs = (p: string): string => (resolve(p) === p ? p : join(ROOT, p));

const HELP = `SpectrumLens: explain recorded radio signals with evidence

  npm run verify                         check every fixture against its SHA-256 manifest
  npm run synth -- --snr=-6 --seed 99    make a NEW labelled test recording in runs/synthetic/
  npm run fixtures                       regenerate the offline I/Q fixtures (deterministic)
  npm run analyze -- <capture>           detect occupied channels in one capture
  npm run benchmark                      acceptance evidence: Pd / Pfa per SNR slice (held-out test split)
  npm run evolve                         let SpectrumLens evolve its signal window (gated on the dev split)
  npm run cordis:run -- <capture>        send the capture's evidence to the Cordis harness, save the reply, check it
  npm run cordis:prompt -- <capture>     only write the evidence prompt (to send it yourself)
  npm run cordis:check -- <reply> <evidence.json> [labels.json]
                                         check a Cordis reply against the harness's success test
  npm run propose -- <reply-or-window>   send a proposed signal window through the gate
  npm run rollback                       undo the last accepted signal-window change
  npm run history                        show the evolution history
  npm test                               run the automated test suite

Options: --channels N (captures without a channel plan), --pfa 0.05, --rounds 3, --dry-run,
         --inline (cordis:prompt puts the evidence in the prompt instead of a file)
synth:   --snr=DB (required; use = for negative values), --seed N, --mask 01011000 (which of the
         8 channels are occupied), --types qpsk,cw,fsk,noise_like, --samples 8192, --impairments`;

function parseCli() {
  try {
    return parseArgs({
  allowPositionals: true,
  options: {
    snr: { type: "string" },
    seed: { type: "string" },
    mask: { type: "string" },
    types: { type: "string" },
    samples: { type: "string" },
    impairments: { type: "boolean" },
    channels: { type: "string" },
    pfa: { type: "string" },
    rounds: { type: "string" },
    "dry-run": { type: "boolean" },
    inline: { type: "boolean" },
    source: { type: "string" },
    help: { type: "boolean" },
  },
    });
  } catch (e) {
    console.error(`Error [USAGE]: ${(e as Error).message.split("\n").join(" ")}`);
    process.exit(2);
  }
}
const { values: opt, positionals } = parseCli();
const [cmd, ...args] = positionals;

const targetPfa = (): number => {
  const p = opt.pfa === undefined ? DEFAULT_TARGET_PFA : Number(opt.pfa);
  if (!(p > 0 && p < 0.5)) fail("PFA", `--pfa must be between 0 and 0.5, got ${opt.pfa}`);
  return p;
};
const channelsOpt = (): number | undefined => {
  if (opt.channels === undefined) return undefined;
  const n = Number(opt.channels);
  if (!Number.isInteger(n) || n < 1 || n > 256) fail("CHANNEL_PLAN", `--channels must be an integer from 1 to 256, got ${opt.channels}`);
  return n;
};
const need = (x: string | undefined, what: string): string => {
  if (!x) fail("USAGE", `missing ${what}. Run: npm run help`);
  if (!existsSync(x)) fail("FILE_MISSING", `file not found: ${x}`);
  return x;
};
const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(1)}%`);
const fmtWin = (w: SignalWindow) => `${w.window_type}, size ${w.window_size}, hop ${w.hop_size}`;

function analyze(path: string): Evidence {
  const win = loadSignalWindow(WINDOW_FILE);
  const capture = loadCapture(path, { numChannels: channelsOpt() });
  return buildEvidence(capture, win, trainedDetectors(ROOT, win, targetPfa()));
}

function saveEvidence(ev: Evidence): string {
  mkdirSync(RUNS_DIR, { recursive: true });
  const p = runFile(`evidence_${ev.capture.capture_id}.json`);
  writeFileSync(abs(p), JSON.stringify(ev, null, 2) + "\n");
  return p;
}

function printEvidence(ev: Evidence): void {
  console.log(`Capture ${ev.capture.capture_id}: ${ev.capture.num_samples} samples at ${ev.capture.sample_rate_hz / 1e6} MS/s (${ev.capture.duration_ms} ms)`);
  console.log(`Signal window: ${fmtWin(ev.signal_window)}; ${ev.analysis.num_frames} frames; noise floor ${ev.analysis.noise_floor_db_per_hz} dB/Hz`);
  console.log(`Thresholds calibrated for ${pct(ev.calibration.target_pfa)} false alarms on the train split\n`);
  console.table(
    ev.channels.map((c) => ({
      channel: c.channel_id,
      "freq (MHz)": c.center_freq_mhz ?? `${c.center_offset_khz} kHz off`,
      "SNR (dB)": c.snr_db,
      "peak (dB)": c.peak_snr_db,
      flatness: c.spectral_flatness,
      energy: c.energy.occupied ? "OCCUPIED" : "-",
      learned: c.learned.occupied ? "OCCUPIED" : "-",
      "learned prob": c.learned.probability,
    }))
  );
  if (ev.summary.disagreements.length) console.log(`Detectors disagree on: ${ev.summary.disagreements.join(", ")}`);
  for (const w of ev.warnings) console.log(`Warning: ${w}`);
}

function main(): void {
  if (!cmd || opt.help || cmd === "help") {
    console.log(HELP);
    return;
  }
  switch (cmd) {
    case "verify": {
      const v = verifyFixtures(join(ROOT, "fixtures"));
      if (!v.ok) {
        console.error(`FAIL: ${v.problems.length} problem(s)\n  ${v.problems.slice(0, 20).join("\n  ")}`);
        process.exitCode = 1;
      } else console.log(`OK: ${v.checked} fixture files match the manifest (fixtures sha256 ${v.fixturesHash.slice(0, 16)}...)`);
      return;
    }
    case "fixtures": {
      const r = generateFixtures(join(ROOT, "fixtures"));
      console.log(`Generated ${r.files} fixture files (fixtures sha256 ${r.manifestHash.slice(0, 16)}...)`);
      return;
    }
    case "synth": {
      const out = process.env.SPECTRUMLENS_RUNS_DIR ? join(RUNS_DIR, "synthetic") : join(ROOT, "runs", "synthetic");
      const m = makeSynthetic(out, { snr: opt.snr, seed: opt.seed, mask: opt.mask, types: opt.types, samples: opt.samples, impairments: !!opt.impairments });
      const rel = (p: string) => (process.env.SPECTRUMLENS_RUNS_DIR ? p : p.slice(ROOT.length + 1));
      console.log(`Made ${m.capture_id}`);
      console.log(`  recording: ${rel(m.meta)} (+ .sigmf-data)`);
      console.log(`  answers:   ${rel(m.labels)}  (only SpectrumLens's scorer reads this)`);
      console.log(`  occupied:  ${m.occupied.join(", ") || "none"}`);
      console.log(`\nTry it:\n  npm run analyze -- ${rel(m.meta)}\n  npm run cordis:run -- ${rel(m.meta)}`);
      return;
    }
    case "analyze": {
      const capPath = need(args[0], "capture file");
      const ev = analyze(capPath);
      printEvidence(ev);
      // If the answers sit next to the recording, score both detectors against them.
      const labelsPath = capPath.replace(/\.(sigmf-meta|sigmf-data|json)$/i, ".labels.json");
      if (labelsPath !== capPath && existsSync(labelsPath)) {
        const labels = loadLabels(labelsPath);
        const truth = ev.channels.map((c) => labels.channels[c.channel_id]?.occupied ?? false);
        for (const k of ["energy", "learned"] as const) {
          const { pd, pfa } = pdPfa(confusion(ev.channels.map((c) => c[k].occupied), truth));
          console.log(`${k.padEnd(7)} detector vs answers: Pd ${pct(pd.value)} (${pd.hits}/${pd.trials}), Pfa ${pct(pfa.value)} (${pfa.hits}/${pfa.trials})`);
        }
      }
      console.log(`\nEvidence saved to ${saveEvidence(ev)}`);
      return;
    }
    case "benchmark": {
      const win = loadSignalWindow(WINDOW_FILE);
      console.log(`Running acceptance benchmark with ${fmtWin(win)} ...`);
      const rep = runAcceptance(ROOT, win, targetPfa());
      const files = writeAcceptance(ROOT, rep);
      console.table(
        rep.results.slices.map((s) => ({
          "SNR (dB)": s.snr_slice_db,
          "energy Pd": pct(s.energy.pd.value),
          "learned Pd": pct(s.learned.pd.value),
          "energy Pfa": pct(s.energy.pfa.value),
          "learned Pfa": pct(s.learned.pfa.value),
        }))
      );
      for (const c of rep.checks) console.log(`${c.passed ? "PASS" : "FAIL"}  ${c.description} (${c.detail})`);
      console.log(`\nOverall: ${rep.passed ? "PASS" : "FAIL"}. Report written to ${files.join(", ")}`);
      if (!rep.passed) process.exitCode = 1;
      return;
    }
    case "evolve": {
      const pfa = targetPfa();
      const rounds = opt.rounds === undefined ? 3 : Number(opt.rounds);
      if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10) fail("USAGE", "--rounds must be 1 to 10");
      const data = loadEvolutionData(ROOT);
      let current = scoreWindow(data, loadSignalWindow(WINDOW_FILE), pfa);
      console.log(`Dev score = mean Pd over SNR slices and both detectors, at a matched ${pct(pfa)} false-alarm rate.`);
      console.log(`Start: ${fmtWin(current.window)}  dev score ${current.objective.toFixed(4)}`);
      for (let r = 1; r <= rounds; r++) {
        const res = searchRound(data, current, pfa, r);
        const d = res.decision;
        console.log(`Round ${r}: tried ${res.evaluated} windows; best ${fmtWin(d.candidate.window)} (dev score ${d.candidate.objective.toFixed(4)})`);
        console.log(`  ${d.accepted ? "ACCEPTED" : "REJECTED"}: ${d.reason}`);
        if (opt["dry-run"]) break;
        recordDecision(ROOT, "auto", d);
        if (!d.accepted) break;
        current = d.candidate;
      }
      console.log(opt["dry-run"] ? "Dry run: nothing changed." : `Signal window is now: ${fmtWin(loadSignalWindow(WINDOW_FILE))} (history in evolution/history.jsonl)`);
      return;
    }
    case "propose": {
      const pfa = targetPfa();
      const prop = parseProposal(readTextFile(need(args[0], "reply or window file")));
      if (!prop.window) {
        console.log("The reply proposes no signal-window change (proposed_signal_window is null). Nothing to do.");
        return;
      }
      if (prop.reason) console.log(`Proposal reason: ${prop.reason}`);
      const data = loadEvolutionData(ROOT);
      const d = gate(scoreWindow(data, loadSignalWindow(WINDOW_FILE), pfa), scoreWindow(data, prop.window, pfa));
      console.log(`Current : ${fmtWin(d.current.window)}  dev score ${d.current.objective.toFixed(4)}`);
      console.log(`Proposed: ${fmtWin(d.candidate.window)}  dev score ${d.candidate.valid ? d.candidate.objective.toFixed(4) : "invalid"}`);
      console.log(`${d.accepted ? "ACCEPTED" : "REJECTED"}: ${d.reason}`);
      if (!opt["dry-run"]) {
        const src = opt.source === "manual" ? "manual" : "cordis";
        recordDecision(ROOT, src, d);
        console.log(d.accepted ? "signal_window.json updated. Run npm run benchmark for fresh acceptance evidence." : "signal_window.json unchanged.");
      }
      return;
    }
    case "rollback": {
      const e = rollback(ROOT, loadSignalWindow(WINDOW_FILE));
      console.log(e ? `Rolled back to ${fmtWin(e.to)}` : "Nothing to roll back: no accepted changes in the history.");
      return;
    }
    case "history": {
      const h = readHistory(ROOT);
      if (!h.length) console.log("No evolution history yet.");
      for (const e of h)
        console.log(`${e.time}  ${e.source.padEnd(8)} ${e.accepted ? "ACCEPTED" : "rejected"}  ${windowKey(e.from)} -> ${windowKey(e.to)}  ${e.reason}`);
      return;
    }
    case "cordis:prompt": {
      const ev = analyze(need(args[0], "capture file"));
      const evPath = saveEvidence(ev);
      const promptPath = runFile(`cordis_prompt_${ev.capture.capture_id}.txt`);
      // Default: the harness reads a read-only JSON capture file (its native input).
      // --inline: put all evidence into the prompt text instead.
      const inputPath = runFile(`capture_${ev.capture.capture_id}.json`);
      writeFileSync(abs(inputPath), JSON.stringify(buildHarnessInput(ev), null, 2) + "\n");
      writeFileSync(abs(promptPath), opt.inline ? buildPrompt(ev) : buildFilePrompt(ev, inputPath));
      const replyPath = runFile(`cordis_reply_${ev.capture.capture_id}.txt`);
      printEvidence(ev);
      console.log(`\nEvidence: ${evPath}\nHarness input (read-only file): ${inputPath}\nPrompt:   ${promptPath}\n`);
      const ps = (p: string) => ".\\" + p.split("/").join("\\");
      console.log("Next, in PowerShell (from the SpectrumLens folder):");
      console.log(`  cordis-agent (Get-Content -Raw ${ps(promptPath)}) | Out-File -Encoding utf8 ${ps(replyPath)}`);
      console.log(`  npm run cordis:check -- ${ps(replyPath)} ${ps(evPath)}`);
      console.log("On macOS/Linux:");
      console.log(`  cordis-agent "$(cat ${promptPath.split("\\").join("/")})" > ${replyPath.split("\\").join("/")}`);
      return;
    }
    case "cordis:run": {
      const capPath = need(args[0], "capture file");
      const ev = analyze(capPath);
      const evPath = saveEvidence(ev);
      const id = ev.capture.capture_id;
      const inputPath = runFile(`capture_${id}.json`);
      writeFileSync(abs(inputPath), JSON.stringify(buildHarnessInput(ev), null, 2) + "\n");
      const prompt = buildInlineJsonPrompt(ev);
      const promptPath = runFile(`cordis_prompt_${id}.txt`);
      writeFileSync(abs(promptPath), prompt);
      const agent = resolveAgent();
      console.log(`Capture ${id}: energy says ${ev.summary.energy_occupied.join(", ") || "none"} occupied; learned says ${ev.summary.learned_occupied.join(", ") || "none"}`);
      console.log(`Cordis agent: ${agent.program} ${agent.args.join(" ")}  (found via ${agent.via})`);
      if (opt["dry-run"]) {
        console.log(`Dry run: prompt written to ${promptPath}; Cordis was not called.`);
        return;
      }
      console.log("Sending the evidence to the Cordis harness (this can take a minute) ...");
      const reply = runAgent(prompt);
      const replyPath = runFile(`cordis_reply_${id}.txt`);
      writeFileSync(abs(replyPath), reply);
      console.log(`\n----- harness reply -----\n${reply.trim()}\n-------------------------\n`);
      const labelsPath = capPath.replace(/\.(sigmf-meta|sigmf-data|json)$/i, ".labels.json");
      const labels = existsSync(labelsPath) && labelsPath !== capPath ? loadLabels(labelsPath) : undefined;
      const res = checkReply(reply, ev, labels);
      console.log(`Success test (${res.channels_checked} channels): ${res.passed ? "PASS" : "FAIL"}`);
      for (const p of res.problems) console.log(`  - ${p}`);
      if (res.vs_labels) {
        const v = res.vs_labels;
        console.log(`Against ground truth (checked by SpectrumLens, never shown to the harness): Pd ${pct(v.pd)}, Pfa ${pct(v.pfa)} (tp ${v.tp}, fn ${v.fn}, fp ${v.fp}, tn ${v.tn})`);
      }
      console.log(`\nSaved: ${evPath}, ${promptPath}, ${replyPath}`);
      return;
    }
    case "cordis:check": {
      const reply = readTextFile(need(args[0], "Cordis reply file"));
      const ev = JSON.parse(readTextFile(need(args[1], "evidence JSON"))) as Evidence;
      const labels = args[2] ? loadLabels(need(args[2], "labels file")) : undefined;
      const res = checkReply(reply, ev, labels);
      console.log(`Success test (${res.channels_checked} channels): ${res.passed ? "PASS" : "FAIL"}`);
      for (const p of res.problems) console.log(`  - ${p}`);
      if (res.vs_labels) {
        const v = res.vs_labels;
        console.log(`Against ground truth: Pd ${pct(v.pd)}, Pfa ${pct(v.pfa)} (tp ${v.tp}, fn ${v.fn}, fp ${v.fp}, tn ${v.tn})`);
      }
      if (!res.passed) process.exitCode = 1;
      return;
    }
    default:
      fail("USAGE", `unknown command ${JSON.stringify(cmd)}. Run: npm run help`);
  }
}

try {
  main();
} catch (e) {
  if (e instanceof SpectrumLensError) {
    console.error(`Error [${e.code}]: ${e.message}`);
    process.exitCode = 2;
  } else throw e;
}
