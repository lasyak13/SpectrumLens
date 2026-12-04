# SpectrumLens acceptance evidence

**Result: PASS**. Held-out test split, both detectors calibrated on the train split to a target Pfa of 5.0%.

Signal window: `hann`, window_size 256, hop_size 128.

![Pd and Pfa by SNR slice](pd_pfa_by_snr.svg)

## Detection and false-alarm rate per labelled SNR slice

| SNR (dB) | Occupied / idle channels | Energy Pd (95% CI) | Learned Pd (95% CI) | Energy Pfa | Learned Pfa | Energy AUC | Learned AUC |
|---:|---:|---:|---:|---:|---:|---:|---:|
| -15 | 83 / 77 | 9.6% (5-18%) | 21.7% (14-32%) | 6.5% | 10.4% | 0.611 | 0.627 |
| -12 | 81 / 79 | 44.4% (34-55%) | 61.7% (51-72%) | 7.6% | 6.3% | 0.805 | 0.871 |
| -9 | 81 / 79 | 84.0% (74-90%) | 95.1% (88-98%) | 5.1% | 2.5% | 0.966 | 0.990 |
| -6 | 81 / 79 | 100.0% (95-100%) | 100.0% (95-100%) | 2.5% | 5.1% | 0.999 | 0.999 |
| -3 | 82 / 78 | 100.0% (96-100%) | 100.0% (96-100%) | 2.6% | 2.6% | 1.000 | 1.000 |
| 0 | 84 / 76 | 100.0% (96-100%) | 100.0% (96-100%) | 3.9% | 5.3% | 1.000 | 1.000 |
| 3 | 80 / 80 | 100.0% (95-100%) | 100.0% (95-100%) | 1.3% | 1.3% | 1.000 | 1.000 |
| 6 | 82 / 78 | 100.0% (96-100%) | 100.0% (96-100%) | 5.1% | 1.3% | 1.000 | 1.000 |
| **all** | | 79.7% | 84.7% | 4.3% (27/626) | 4.3% (27/626) | 0.942 | 0.949 |

## Graduate extension: learned detector vs energy detection

Mean Pd across slices: energy 79.8%, learned 84.8%.

| Signal type | Channels | Energy Pd | Learned Pd |
|---|---:|---:|---:|
| cw | 161 | 75.8% | 89.4% |
| fsk | 161 | 78.9% | 83.9% |
| noise_like | 167 | 82.0% | 83.2% |
| qpsk | 165 | 81.8% | 82.4% |

## Acceptance checks

- PASS: Every fixture file matches its SHA-256 in fixtures/manifest.json (968 files verified)
- PASS: energy detector: pooled test Pfa <= 2 x target (0.1) (Pfa = 0.0431 (27/626))
- PASS: energy detector: Pd >= 0.9 on every slice with SNR >= 0 dB (all slices pass)
- PASS: learned detector: pooled test Pfa <= 2 x target (0.1) (Pfa = 0.0431 (27/626))
- PASS: learned detector: Pd >= 0.9 on every slice with SNR >= 0 dB (all slices pass)

## Provenance

- Fixtures SHA-256: `59815681561fadfeeb84e27621c2c7b3d396a96c427ab8439479586da66599c4`
- Code SHA-256: `3804396490689adc7cb75eb1003cbc9eb79ab198c4e858789e1a3f04e64aaa09`
- Signal window SHA-256: `aaa0acaa74d7f8ffd5e453a67e68f9d8b8575e5b36f7aeaabf8c7f304b995935`
- Thresholds: energy 0.6056 dB over noise floor; learned logit -0.5356
- Generator 1.0.0, Node v26.14.0
- Catalog provenance: Wireless emso and catalog extension
