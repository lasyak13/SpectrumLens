# Run notes

Each Cordis harness run: harness version, capture, success test, Pd/Pfa against ground truth (checked by SpectrumLens, never shown to the harness), and one thing to improve.

| Date | Harness version | Capture | Success test | Pd / Pfa vs labels | What should improve |
|---|---|---|---|---|---|
| 2026-12-04 | 0.0.8 | demo_mixed_p03 (+3 dB) | PASS | 100% / 0% | Explanations only restate SNR; they should also use spectral flatness and crest to say whether each signal looks narrowband or wideband. |
| 2026-12-04 | 0.0.8 | demo_weak_m09 (-9 dB) | PASS | 100% / 20% (1 false alarm in 5 idle channels) | On weak, near-threshold channels it should flag the call as uncertain instead of marking the channel occupied. |

Evolution note: the harness evolved from 0.0.6 to 0.0.8 through signed APM proposals on 2026-12-04. Later proposals ended failed-closed, so the server kept the working version.
