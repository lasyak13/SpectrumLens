---
name: student-69e6ff0f-harness
description: A read-only harness that deterministically analyzes inline or file-supplied channel captures, classifies occupancy via noise-floor-derived thresholds with SNR margins, and emits exactly one JSON report containing an evidence-based explanation, per-channel occupancy decisions, and a Pd/Pfa summary.
---

# Student 69e6ff0f Harness

1. Accept the capture only as an inline JSON payload in the request or as a read-only input file; if missing or unparseable, emit exactly one error JSON object to stdout and stop without creating files.
2. Parse the channel list from a top-level array, a channel-list object, or an object with a sub_bands array (SpectrumLens format), using sub_band (or id/channel) as the identifier, and read numeric PSD and noise-floor values tolerating psd/power and noise_floor/noiseFloor variants, recording invalid entries with identifier and reason.
3. Derive each channel's detection threshold deterministically from its noise floor (noise floor plus a fixed offset) and include the threshold in the report.
4. Classify each valid channel as occupied if PSD exceeds the threshold, else idle, and compute each occupied channel's SNR margin as PSD minus noise floor.
5. Include a concise explanation field that summarizes the capture (occupied count, strongest channel) and cites decisive evidence per channel (PSD versus threshold, SNR margin, near-threshold cases) without speculating beyond the supplied data.
6. Compute Pd and Pfa from the classifications only when ground-truth labels (e.g., ground_truth_occupied) are present; otherwise report both as unavailable with a brief note.
7. Emit exactly one deterministic JSON report to stdout containing the explanation, occupied channels sorted by identifier (numeric-aware, then lexicographic) each listing PSD, noise floor, threshold, SNR margin, and decision, followed by total/occupied/idle/skipped counts, the Pd/Pfa summary, and skip reasons, with no other text or trailing output.
8. Never modify, write, or delete any file, never write credentials or API keys anywhere, and if a file was read, verify it remains byte-for-byte unchanged.
