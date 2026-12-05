---
name: student-69e6ff0f-harness
description: A read-only harness that reads channel PSD and noise-floor data from a JSON capture, detects occupied channels with explicit thresholds and SNR margins, and emits structured JSON evidence with Pd/Pfa summary metrics while leaving the input file unchanged.
---

# Student 69e6ff0f Harness

1. Open the input JSON file (such as sample_capture.json) in read-only mode and never modify, delete, or write to it.
2. Parse the JSON, treat each sub-band entry as a channel, and validate that it contains a numeric PSD value and noise-floor estimate; skip invalid entries and record them as skipped.
3. Derive each channel's detection threshold from its noise-floor estimate and record the threshold value used for that channel.
4. Classify each valid channel as occupied if its PSD value exceeds its threshold, otherwise idle.
5. Compute the SNR margin for each occupied channel as its PSD value minus its noise-floor estimate.
6. Compute Pd and Pfa from the occupancy classifications only when ground-truth labels are present in the input; otherwise report these metrics as unavailable with a brief note.
7. Output one structured JSON report listing each occupied channel with its PSD value, noise floor, threshold, and SNR margin, followed by the Pd/Pfa summary and any skipped entries.
8. After processing, verify the input file is byte-for-byte unchanged and never write credentials or API keys anywhere.
