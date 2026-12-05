# SpectrumLens acceptance evidence

**Result: PASS**. Held-out test split, both detectors calibrated on the train split to a target Pfa of 5.0%.

Signal window: `rectangular`, window_size 256, hop_size 64.

![Pd and Pfa by SNR slice](pd_pfa_by_snr.svg)

## Detection and false-alarm rate per labelled SNR slice

| SNR (dB) | Occupied / idle channels | Energy Pd (95% CI) | Learned Pd (95% CI) | Energy Pfa | Learned Pfa | Energy AUC | Learned AUC |
|---:|---:|---:|---:|---:|---:|---:|---:|
| -15 | 83 / 77 | 16.9% (10-26%) | 25.3% (17-36%) | 9.1% | 14.3% | 0.612 | 0.682 |
| -12 | 81 / 79 | 50.6% (40-61%) | 71.6% (61-80%) | 3.8% | 8.9% | 0.824 | 0.876 |
| -9 | 81 / 79 | 88.9% (80-94%) | 95.1% (88-98%) | 5.1% | 3.8% | 0.964 | 0.990 |
| -6 | 81 / 79 | 100.0% (95-100%) | 100.0% (95-100%) | 3.8% | 8.9% | 0.998 | 1.000 |
| -3 | 82 / 78 | 100.0% (96-100%) | 100.0% (96-100%) | 1.3% | 1.3% | 1.000 | 1.000 |
| 0 | 84 / 76 | 100.0% (96-100%) | 100.0% (96-100%) | 3.9% | 6.6% | 1.000 | 1.000 |
| 3 | 80 / 80 | 100.0% (95-100%) | 100.0% (95-100%) | 0.0% | 5.0% | 1.000 | 1.000 |
| 6 | 82 / 78 | 100.0% (96-100%) | 100.0% (96-100%) | 3.8% | 6.4% | 1.000 | 1.000 |
| **all** | | 82.0% | 86.4% | 3.8% (24/626) | 6.9% (43/626) | 0.949 | 0.959 |

## Graduate extension: learned detector vs energy detection

Mean Pd across slices: energy 82.0%, learned 86.5%.

| Signal type | Channels | Energy Pd | Learned Pd |
|---|---:|---:|---:|
| cw | 161 | 77.6% | 90.1% |
| fsk | 161 | 80.1% | 82.6% |
| noise_like | 167 | 84.4% | 86.2% |
| qpsk | 165 | 85.5% | 86.7% |

## Acceptance checks

- PASS: Every fixture file matches its SHA-256 in fixtures/manifest.json (968 files verified)
- PASS: energy detector: pooled test Pfa <= 2 x target (0.1) (Pfa = 0.0383 (24/626))
- PASS: energy detector: Pd >= 0.9 on every slice with SNR >= 0 dB (all slices pass)
- PASS: learned detector: pooled test Pfa <= 2 x target (0.1) (Pfa = 0.0687 (43/626))
- PASS: learned detector: Pd >= 0.9 on every slice with SNR >= 0 dB (all slices pass)

## Provenance

- Fixtures SHA-256: `59815681561fadfeeb84e27621c2c7b3d396a96c427ab8439479586da66599c4`
- Code SHA-256: `64d3bfcf45a69df3b93642daa385a05fe951298c3a29127e6c02853eaf92c27e`
- Signal window SHA-256: `619ee9e2ecdad20de25e6b88c62044edceb47419597900de88ff2b64da44eebf`
- Thresholds: energy 0.6503 dB over noise floor; learned logit -0.5953
- Generator 1.0.0, Node v26.14.0
- Catalog provenance: Wireless emso and catalog extension
