---
name: student-69e6ff0f-harness
description: A read-only harness that robustly parses a JSON channel capture, detects occupied channels with explicit thresholds and SNR margins, and emits a deterministic JSON report with occupancy counts and Pd/Pfa summary while leaving the input file unchanged.
---

# Student 69e6ff0f Harness

1. Open the input JSON file (such as sample_capture.json) in read-only mode; if it is missing or unparseable, emit one error report to stdout without creating any files.
2. Parse the JSON, accepting either a top-level array of channel entries or an object containing a channel list, and treat each sub-band entry as a channel.
3. For each channel, read its numeric PSD value and noise-floor estimate, tolerating common field-name variants such as psd/power and noise_floor/noiseFloor; skip invalid entries and record each with its channel identifier and reason.
4. Derive each channel's detection threshold deterministically from its noise-floor estimate (for example, noise floor plus a fixed offset) and record the threshold value used.
5. Classify each valid channel as occupied if its PSD exceeds its threshold, otherwise idle, and compute each occupied channel's SNR margin as PSD minus noise floor.
6. Compute Pd and Pfa from the occupancy classifications only when ground-truth labels are present in the input; otherwise report these metrics as unavailable with a brief note.
7. Emit one structured JSON report to stdout listing occupied channels sorted by channel identifier with PSD, noise floor, threshold, and SNR margin, followed by counts of total, occupied, idle, and skipped channels, the Pd/Pfa summary, and skipped-entry reasons.
8. Never modify, delete, or write any file, never write credentials or API keys anywhere, and after processing verify the input file is byte-for-byte unchanged.
