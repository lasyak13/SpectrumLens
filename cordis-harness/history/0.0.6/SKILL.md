---
name: student-69e6ff0f-harness
description: A read-only harness that deterministically analyzes channel captures supplied inline or from a file, classifies occupancy via noise-floor-derived thresholds with SNR margins, and emits exactly one JSON report including a Pd/Pfa summary.
---

# Student 69e6ff0f Harness

1. Accept the capture as an inline JSON payload in the request or as a read-only input file (e.g., sample_capture.json); if missing or unparseable, emit exactly one error JSON object to stdout and stop without creating files.
2. Parse the JSON, treating a top-level array, a channel-list object, or an object with a sub_bands array (SpectrumLens format) as the channel list, and use sub_band (or id/channel) as the channel identifier.
3. For each channel, read numeric PSD and noise-floor values, tolerating variants such as psd/power and noise_floor/noiseFloor; record invalid entries with identifier and reason.
4. Derive each channel's detection threshold deterministically from its noise floor (e.g., noise floor plus a fixed offset) and include the threshold in the report.
5. Classify valid channels as occupied if PSD exceeds the threshold, else idle, and compute each occupied channel's SNR margin as PSD minus noise floor.
6. Compute Pd and Pfa from the classifications only when ground-truth labels (e.g., ground_truth_occupied) are present; otherwise report both as unavailable with a brief note.
7. Emit exactly one deterministic JSON report to stdout: occupied channels sorted by identifier (numeric-aware, then lexicographic), each listing PSD, noise floor, threshold, and SNR margin, followed by total/occupied/idle/skipped counts, the Pd/Pfa summary, and skip reasons, with no other text or trailing output.
8. Never modify, write, or delete any file, never write credentials or API keys anywhere, and if a file was read, verify it remains byte-for-byte unchanged.
