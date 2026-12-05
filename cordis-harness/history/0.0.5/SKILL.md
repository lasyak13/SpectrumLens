---
name: student-69e6ff0f-harness
description: A read-only harness that deterministically parses a JSON channel capture, classifies occupied channels using explicit noise-floor-derived thresholds with SNR margins, and emits exactly one structured JSON report with occupancy counts and a Pd/Pfa summary while leaving the input file unchanged.
---

# Student 69e6ff0f Harness

1. Open the input JSON file (such as sample_capture.json) in read-only mode; if it is missing or unparseable, emit exactly one error JSON object to stdout and stop without creating any files.
2. Parse the JSON, accepting either a top-level array of channel entries or an object containing a channel list, and treat each sub-band entry as a channel.
3. For each channel, read its numeric PSD value and noise-floor estimate, tolerating common field-name variants such as psd/power and noise_floor/noiseFloor; treat missing, non-numeric, or non-finite values as invalid and record the channel identifier and reason.
4. Derive each channel's detection threshold deterministically from its noise-floor estimate (for example, noise floor plus a fixed offset) and include the threshold value in the report.
5. Classify each valid channel as occupied if its PSD exceeds its threshold, otherwise idle, and compute each occupied channel's SNR margin as PSD minus noise floor.
6. Compute Pd and Pfa from the occupancy classifications only when ground-truth labels are present in the input; otherwise report both metrics as unavailable with a brief note.
7. Emit exactly one JSON report to stdout with occupied channels sorted by channel identifier (numeric-aware, then lexicographic for ties), each listing PSD, noise floor, threshold, and SNR margin, followed by counts of total, occupied, idle, and skipped channels, the Pd/Pfa summary, and skipped-entry reasons, with no other text or trailing output.
8. Never modify, delete, or write any file, never write credentials or API keys anywhere, and after processing verify the input file is byte-for-byte unchanged.
