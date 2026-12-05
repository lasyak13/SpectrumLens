# SpectrumLens

**A self-evolving AI harness that explains recorded radio signals with evidence.**

SpectrumLens takes recorded or synthetic I/Q samples, finds which frequency channels are occupied, and backs every claim with measured evidence. A Cordis harness writes the explanations, and a deterministic DSP and scoring core checks them. The harness improves through two gated evolution loops (described below), and it never sees the answers it is graded on.

| Harness card | |
|---|---|
| Name | SpectrumLens |
| Purpose | Explain recorded radio signals with evidence |
| First demo | Detect occupied bands in offline recordings |
| Acceptance evidence | Detection and false-alarm rates on labelled SNR slices ([reports/acceptance.md](reports/acceptance.md)) |
| Graduate extension | Compare a learned detector with energy detection |
| Starting tools | DSP library ([src/dsp](src/dsp)) and offline I/Q fixtures ([fixtures](fixtures)) |
| Input | Recorded or synthetic I/Q samples and sample rate (SigMF or JSON) |
| Editable unit | Signal window ([signal_window.json](signal_window.json)) |

New to this? Follow **[docs/STEP_BY_STEP.md](docs/STEP_BY_STEP.md)**. It walks through every command on Windows PowerShell.

---

## Getting started

**You need:** Node.js 22.18 or newer, and Git. Nothing else: there is no `npm install` step to run SpectrumLens (TypeScript runs natively in Node). On Windows, follow **[docs/STEP_BY_STEP.md](docs/STEP_BY_STEP.md)** for every command in PowerShell.

```bash
git clone https://github.com/lasyak13/SpectrumLens.git
cd SpectrumLens
npm run verify      # fixtures match their SHA-256 manifest
npm test            # automated test suite
npm run benchmark   # acceptance evidence -> reports/
npm run analyze -- fixtures/demo/demo_mixed_p03.sigmf-meta
```

`npm run help` lists every command. On Windows PowerShell, if `npm` is blocked by the execution policy, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

---

## Acceptance evidence

![Pd and Pfa by SNR slice](reports/pd_pfa_by_snr.svg)

Results come from the **held-out test split** (160 captures, 1,280 channels). Both detectors are calibrated on the train split to the same 5% target false-alarm rate, so their detection rates can be compared fairly. The full table, per-signal-type results and provenance hashes are in [reports/acceptance.md](reports/acceptance.md). To regenerate them, run `npm run benchmark`.

| Channel SNR | -15 dB | -12 dB | -9 dB | ≥ -6 dB |
|---|---:|---:|---:|---:|
| Energy detector Pd | 9.6% | 44.4% | 84.0% | 100% |
| Learned detector Pd | 21.7% | 61.7% | 95.1% | 100% |

These numbers are for the initial signal window (Hann, 256, hop 128); after the window evolves, the current numbers are always in [reports/acceptance.md](reports/acceptance.md). Pooled false-alarm rate is 4.3% for both detectors.

**Graduate extension, in one line:** at equal false-alarm rate the learned detector beats energy detection mainly on narrowband signals. For CW carriers, Pd is 89% versus 76% across all slices, because it uses the peak bin and spectral shape. For wideband, noise-like signals the energy detector is already close to optimal, and the two perform about the same (82–83%).

---

## How it works

```
 I/Q capture (SigMF / JSON)                     labels (*.labels.json, separate files)
        │                                                   │
        ▼                                                   │  never read by analysis
  DSP library: Welch PSD with the SIGNAL WINDOW             │  or sent to Cordis
        │  per-channel features: SNR, peak, crest,          │
        │  flatness, temporal variation, occupancy          │
        ▼                                                   ▼
  Energy detector ─┐                               Scorer: Pd / Pfa per SNR slice,
  Learned detector ┴─► evidence ──► Cordis harness ──► reply ──► success test + Pd/Pfa
                        (no labels)   (explains, may propose      (npm run cordis:check)
                                       a new signal window)
                                              │
                                              ▼
                              Evolution gate (dev split only) ──► signal_window.json
```

### The two evolution loops

1. **The Cordis harness evolves through signed proposals.** The course evolution service generates the harness, and APM checks, signs and versions it. Every run can create an improvement proposal, and APM keeps earlier versions for rollback. SpectrumLens grades every version the same way, independently, with `npm run cordis:check`.
2. **The signal window evolves through the SpectrumLens gate.** The signal window is the editable unit: FFT size, hop and taper. `npm run evolve` searches nearby windows on its own. `npm run propose` takes a window that the Cordis harness suggested. Either way, a candidate replaces the current window only if it passes **every** gate rule:
   - it resolves every channel (at least 4 FFT bins per channel);
   - both detectors keep their dev-split false-alarm rate within 1.5× the target;
   - mean Pd improves by at least 0.01. Pd is measured on the dev split at a **matched** false-alarm rate, averaged over SNR slices and both detectors.

   Each decision goes into `evolution/history.jsonl` with hashes of the fixtures and the code. `npm run rollback` undoes the last accepted change.

### Why the evaluation is leak-free

| Risk | How SpectrumLens prevents it |
|---|---|
| The agent sees the answers | Labels live only in `*.labels.json`. A capture file that contains label-like fields is rejected, and the evidence and prompt are tested to contain no labels. |
| The agent grades itself | Pd and Pfa come from SpectrumLens's own code. The Cordis reply is checked by `cordis:check`, not by the agent. |
| Evolution overfits the test set | Three splits. **Train** fits and calibrates the detectors, **dev** scores evolution candidates, and **test** is reserved for the acceptance report. Loading the test split for training or evolution raises a `HELD_OUT` error. |
| Fixtures are quietly edited | `fixtures/manifest.json` stores a SHA-256 for every file and is checked before any scoring. Reports record the fixture, code and window hashes. |
| An unfair detector comparison | Both detectors are calibrated on the same idle channels to the same target Pfa, and the report includes AUC, which doesn't depend on any threshold. |
| Results look better than they are | Pd/Pfa are `null` (not 0) when undefined, every rate has a 95% Wilson interval, and the acceptance criteria are fixed in code. |

### Fixtures

The fixtures are synthetic, but they're built to be realistic:

- **Recording setup:** 2 MS/s at a 915 MHz centre, with eight 200 kHz channels on a 250 kHz grid. Each capture is 8,192 samples, stored as SigMF `ci16_le`.
- **Signal types:** CW carriers, QPSK, 2-FSK and wideband noise-like signals. They sit at random offsets that are never centred on an FFT bin.
- **Real-world effects:** a quarter of the signals are bursty. Some captures add SDR impairments: DC offset and I/Q imbalance.
- **SNR slices:** -15, -12, -9, -6, -3, 0, +3 and +6 dB. **SNR is measured inside the 200 kHz channel**; for bursty signals it covers only the time the burst is on.
- **Splits:** train has 80 captures, dev 80 and test 160. They come from disjoint seeds, and channel occupancy is random in every capture.
- **Demo captures** are in `fixtures/demo/`, including one plain-JSON capture.

### Project layout

```
src/dsp/        FFT, signal windows, Welch PSD, channel features
src/io/         capture loader (SigMF/JSON + validation), fixture store and manifest
src/synth/      seeded I/Q generator for labelled SNR slices; `npm run synth`
src/detect/     energy detector, learned detector (logistic regression), Pfa calibration
src/eval/       metrics (Pd, Pfa, Wilson CI, AUC), pipeline, acceptance report and chart
src/evolve/     evolution gate, automatic search, history and rollback
src/cordis/     evidence packet, prompts, Cordis launcher, reply checker, proposal parser
src/cli.ts      command line (npm run help)
test/           54 automated tests (npm test)
fixtures/       offline I/Q fixtures + labels + SHA-256 manifest
reports/        acceptance evidence (JSON, Markdown, SVG chart)
evolution/      history of every signal-window decision
runs/           evidence, prompts and Cordis replies from real runs
cordis-harness/ snapshot of the Cordis harness itself: current version + instructions from every release
docs/           step-by-step guide and Cordis harness prompts
```

## Commands

| Command | What it does |
|---|---|
| `npm run verify` | Check every fixture against the SHA-256 manifest |
| `npm run synth -- --snr=-6 --seed 99` | Make a new labelled test recording (see *Testing with your own files*) |
| `npm run analyze -- <capture>` | Detect occupied channels in one capture, and score them if a `.labels.json` sits next to it (add `--channels N` if the file has no channel plan) |
| `npm run benchmark` | Acceptance evidence on the held-out test split → `reports/` |
| `npm run evolve` | Automatic, gated evolution of the signal window (`--dry-run` to preview) |
| `npm run cordis:run -- <capture>` | Send a capture's evidence (no labels) to the Cordis harness, save the reply, and check it |
| `npm run cordis:prompt -- <capture>` | Only write the evidence prompt, to send it yourself |
| `npm run cordis:check -- <reply> <evidence> [labels]` | Check a Cordis reply against the success test (and ground truth, if given) |
| `npm run propose -- <reply>` | Send the window the Cordis harness proposed through the gate |
| `npm run rollback` / `npm run history` | Undo the last accepted window change / show every decision |
| `npm test` | Run the test suite |
| `npm run fixtures` | Regenerate fixtures from their seeds (the committed files are authoritative) |

Requires Node.js 22.18 or newer, and needs no other dependencies to run. TypeScript (`npm install`, then `npm run typecheck`) is only needed to type-check the code.

## The signal window (editable unit)

`signal_window.json` is the only thing evolution may change:

```json
{ "window_size": 256, "hop_size": 128, "window_type": "hann" }
```

| Field | Allowed values | Meaning |
|---|---|---|
| `window_size` | power of two, 16–65536 (evolution searches 64–4096) | FFT length in samples; larger = finer frequency resolution, fewer frames |
| `hop_size` | 1 to `window_size` | samples between frames; smaller = more overlap, more frames |
| `window_type` | `rectangular`, `hann`, `hamming`, `blackman`, `blackman_harris` | taper that trades spectral leakage against resolution |

Every channel must cover at least 4 FFT bins, otherwise the window is refused (`WINDOW_TOO_COARSE`). Don't edit the file by hand if you want a clean record. Use `npm run evolve` or `npm run propose -- <file>`, which test the change first and log it. A proposal file can be a Cordis reply or a plain JSON window like the one above.

## Using SpectrumLens with Cordis

The Cordis harness is the part that explains recordings in words. SpectrumLens prepares its evidence and grades its answers. **A snapshot of the harness itself, with its instructions from every signed release (0.0.1 → 0.0.8), is in [cordis-harness/](cordis-harness/).**

1. **Connect Cordis** in your terminal with the three `CORDIS_*` environment variables from the course guide. **Never write the course key into a file in this repository.**
2. **Describe the harness once.** The text is in [docs/cordis/01_create_harness.txt](docs/cordis/01_create_harness.txt) (what goes in, what comes out, one rule, one success test). On PowerShell, run `cordis-agent (Get-Content -Raw .\docs\cordis\01_create_harness.txt)`, then `cordis-evolution watch`. If a harness already exists, Cordis treats this as an improvement proposal for it.
3. **Run it on a recording:** `npm run cordis:run -- <capture>`. This does four things:
   - measures the recording;
   - sends the evidence as inline JSON with **no labels**;
   - saves the reply;
   - runs the success test, plus Pd/Pfa if an answers file exists.

   Each run also creates a Cordis improvement proposal, which APM validates, signs and installs (or rejects with "failed-closed", keeping the working version).
4. **Test the harness's window suggestion:** `npm run propose -- runs/cordis_reply_<id>.txt`.

**What the harness must return:** one JSON object with these keys:
- `capture_id`;
- `channels`: one entry per channel, each with `channel_id`, `occupied` (true/false), `detectors_agree` (true/false) and `explanation`;
- `summary`;
- `proposed_signal_window`: `null`, or `window_size`, `hop_size`, `window_type` and `reason`.

**Success test (checked by SpectrumLens, not the agent):** every channel appears exactly once with a true/false `occupied`, and every explanation cites at least one number that really is in that channel's evidence. Replies in the harness's older `occupied_channels` format are still scored for Pd/Pfa, but fail the success test.

**How `cordis:run` finds Cordis:**
- **macOS/Linux:** it runs `cordis-agent` from your PATH.
- **Windows:** it reads the `cordis-agent.cmd` launcher and starts the real program directly. This keeps the JSON quotes intact, which PowerShell 5.1 would otherwise strip.
- **Override:** set `CORDIS_AGENT_PROGRAM` to the launcher `.mjs` (or an executable) to choose the program yourself.
- **Preview:** `--dry-run` shows the command without calling Cordis.
- **Sending it yourself:** `npm run cordis:prompt -- <capture>` only writes the prompt, and `npm run cordis:check -- <reply> <evidence> [labels]` grades a saved reply.

## Outputs

| Where | File | Contents |
|---|---|---|
| `runs/` | `evidence_<id>.json` | Full measured evidence: capture info, signal window, noise floor, per-channel features, both detectors' decisions and thresholds. No labels. |
| `runs/` | `capture_<id>.json` | The same evidence in the harness's input format (a `sub_bands` array) |
| `runs/` | `cordis_prompt_<id>.txt`, `cordis_reply_<id>.txt` | Exactly what was sent to Cordis and what it answered |
| `runs/` | `NOTES.md` | Your notes from each run |
| `runs/synthetic/` | `synth_*.sigmf-*`, `*.labels.json` | Recordings made with `npm run synth` |
| `reports/` | `acceptance.json`, `acceptance.md`, `pd_pfa_by_snr.svg` | Acceptance evidence. This covers Pd, Pfa, 95% CIs and AUC per SNR slice, results per signal type, the pass/fail checks, thresholds, the learned model's weights, and provenance hashes. |
| `evolution/` | `history.jsonl` | One line per signal-window decision (see [evolution/README.md](evolution/README.md)) |

## Command options

| Option | Used with | Meaning |
|---|---|---|
| `--channels N` | analyze, cordis:run, cordis:prompt | Split the band into N equal channels when the recording has no channel plan |
| `--pfa 0.05` | analyze, benchmark, evolve, propose, cordis:run, cordis:prompt | Target false-alarm rate used to calibrate both detectors (default 0.05) |
| `--rounds 3` | evolve | Maximum search rounds (1–10) |
| `--dry-run` | evolve, propose, cordis:run | Show what would happen without changing anything or calling Cordis |
| `--source manual` | propose | Log the proposal as manual instead of from Cordis |
| `--inline` | cordis:prompt | Put the evidence in the prompt text instead of a file |
| `--snr=DB --seed N --mask 01011000 --types cw,qpsk --samples 8192 --impairments` | synth | Recording SNR (use `=` for negatives), seed, busy channels, signal types, length, SDR impairments |

## Error messages

Expected problems stop with one line, `Error [CODE]: explanation`, and exit code 2 (1 for a failed check or benchmark).

| Codes | Meaning |
|---|---|
| `FILE_MISSING`, `FORMAT`, `JSON_PARSE` | File not found, unsupported type, or invalid JSON |
| `CAPTURE_SCHEMA`, `SAMPLE_RATE`, `IQ_LENGTH`, `BAD_SAMPLES`, `EMPTY_CAPTURE`, `TOO_SHORT`, `DEAD_CAPTURE` | Problems with the recording itself |
| `SIGMF_SCHEMA`, `SIGMF_DATATYPE`, `SIGMF_DATA` | Problems with a SigMF pair |
| `CHANNEL_PLAN`, `NO_CHANNELS` | Missing, overlapping or out-of-band channels |
| `LABEL_LEAK`, `LABEL_SCHEMA`, `LABEL_MISMATCH` | Answers placed inside a recording, or a malformed answers file |
| `WINDOW_SCHEMA`, `WINDOW_SIZE`, `WINDOW_HOP`, `WINDOW_TYPE`, `WINDOW_TOO_COARSE`, `WINDOW_READ` | Invalid signal window |
| `INTEGRITY`, `MANIFEST_MISSING`, `HELD_OUT` | Fixtures were modified, or the test split was requested for training/evolution |
| `CORDIS_AGENT`, `CORDIS_SHIM`, `PROMPT`, `NO_PROPOSAL` | Cordis could not be started, or a reply has no window proposal |
| `USAGE`, `PFA` | Wrong command or option |

## Reproducibility

- **Deterministic results.** Every fixture comes from a fixed seed, and the detectors are trained deterministically, so `npm run benchmark` gives identical results on every run.
- **Provenance in every report.** Each report records the SHA-256 of the fixtures, the source code and the signal window.
- **Automatic checks.** GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) re-runs `verify`, the tests and the benchmark on Windows and Linux with Node 22 and 24 on every push, and type-checks the code.
- **Line endings.** `.gitattributes` stops Git changing line endings in the fixtures, so their hashes match on every OS.

## Testing with your own files

Any reviewer can test SpectrumLens on recordings it has never seen.

**1. Make a new labelled recording.** Choose the SNR, seed, which channels are busy, and the signal types:

```bash
npm run synth -- --snr=-6 --seed 99
npm run synth -- --snr=0 --seed 7 --mask 11110000 --types cw,qpsk --impairments
```

Use `=` for negative SNRs (`--snr=-6`). Files are written to `runs/synthetic/`. Seeds 1000000–3999999 are reserved for the committed fixtures, so a new recording can never duplicate one.

**2. Analyse it.** If a `.labels.json` file sits next to the recording, both detectors are scored against it automatically:

```bash
npm run analyze -- runs/synthetic/synth_snrm06_seed99.sigmf-meta
npm run cordis:run -- runs/synthetic/synth_snrm06_seed99.sigmf-meta    # needs Cordis set up
```

**3. Use a real recording.** SigMF (`.sigmf-meta` + `.sigmf-data`, datatype `cf32_le`, `ci16_le`, `ci8` or `cu8`) or JSON:

```json
{ "capture_id": "my_capture", "sample_rate_hz": 2000000, "center_freq_hz": 915000000,
  "channels": [ { "id": "ch0", "center_offset_hz": -500000, "bandwidth_hz": 400000 } ],
  "i": [0.01, -0.02], "q": [0.00, 0.03] }
```

`channels` is optional: pass `--channels N` to split the band into N equal channels instead. Each recording needs at least `window_size` samples. Bad input stops with a clear `Error [CODE]` message.

**4. Optional answers file** (`<same name>.labels.json`). It must never be inside the recording; SpectrumLens rejects recordings that contain label-like fields.

```json
{ "capture_id": "my_capture", "snr_slice_db": -6,
  "channels": { "ch0": { "occupied": true, "snr_db": -6, "signal_type": "qpsk", "bandwidth_hz": 100000, "bursty": false } } }
```

Only `occupied` is required per channel. The other fields may be `null`.

## Known limitations

- The noise floor is estimated from the quietest 25% of in-channel bins. If more than about 75% of the in-channel spectrum is occupied, it reads high and weak signals can be missed. The evidence packet flags captures where most channels look busy.
- The fixtures are synthetic. Over-the-air SigMF recordings can be analysed with `npm run analyze`, but they have no labels, so they can't yet be scored.
- The learned detector is a small logistic regression on six spectral features, chosen so its decisions can be explained.

## Acknowledgements

The SpectrumLens harness is generated, signed and evolved through the course's Cordis and APM evolution service. Fixtures are SigMF-format recordings ([sigmf.org](https://sigmf.org)).

## License

MIT. See [LICENSE](LICENSE).
