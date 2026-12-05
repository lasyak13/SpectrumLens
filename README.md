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
| Provenance | Wireless emso and catalog extension |

New to this? Follow **[docs/STEP_BY_STEP.md](docs/STEP_BY_STEP.md)**. It walks through every command on Windows PowerShell.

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
src/synth/      seeded I/Q generator for labelled SNR slices
src/detect/     energy detector, learned detector (logistic regression), Pfa calibration
src/eval/       metrics (Pd, Pfa, Wilson CI, AUC), pipeline, acceptance report and chart
src/evolve/     evolution gate, automatic search, history and rollback
src/cordis/     evidence packet, quote-free prompt, reply checker, proposal parser
src/cli.ts      command line (npm run help)
test/           51 automated tests (npm test)
fixtures/       offline I/Q fixtures + labels + SHA-256 manifest
reports/        acceptance evidence (JSON, Markdown, SVG chart)
evolution/      history of every signal-window decision
runs/           evidence, prompts and Cordis replies from real runs
docs/           step-by-step guide and Cordis harness prompts
```

## Commands

| Command | What it does |
|---|---|
| `npm run verify` | Check every fixture against the SHA-256 manifest |
| `npm run analyze -- <capture>` | Detect occupied channels in one capture (add `--channels N` if the file has no channel plan) |
| `npm run benchmark` | Acceptance evidence on the held-out test split → `reports/` |
| `npm run evolve` | Automatic, gated evolution of the signal window (`--dry-run` to preview) |
| `npm run cordis:run -- <capture>` | Send a capture's evidence (no labels) to the Cordis harness, save the reply, and check it |
| `npm run cordis:prompt -- <capture>` | Only write the evidence prompt, to send it yourself |
| `npm run cordis:check -- <reply> <evidence> [labels]` | Check a Cordis reply against the success test (and ground truth, if given) |
| `npm run propose -- <reply>` | Send the window the Cordis harness proposed through the gate |
| `npm run rollback` / `npm run history` | Undo the last accepted window change / show every decision |
| `npm test` | Run the test suite |
| `npm run fixtures` | Regenerate fixtures from their seeds (the committed files are authoritative) |

Requires Node.js 22.18 or newer, and needs no other dependencies to run. TypeScript is only used for `npm run typecheck`.

## Known limitations

- The noise floor is estimated from the quietest 25% of in-channel bins. If more than about 75% of the in-channel spectrum is occupied, it reads high and weak signals can be missed. The evidence packet flags captures where most channels look busy.
- The fixtures are synthetic. Over-the-air SigMF recordings can be analysed with `npm run analyze`, but they have no labels, so they can't yet be scored.
- The learned detector is a small logistic regression on six spectral features, chosen so its decisions can be explained.

## License

MIT. See [LICENSE](LICENSE).
