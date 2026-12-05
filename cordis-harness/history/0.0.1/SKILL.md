---
name: student-69e6ff0f-harness
description: A read-only SpectrumLens harness that reads sub-band PSD and noise-floor data from a JSON file, detects occupied channels, and reports SNR margins with Pd/Pfa summary metrics while leaving the input file unchanged.
---

# Student 69e6ff0f Harness

1. Read the input JSON file in read-only mode and never modify, delete, or write to it.
2. Parse the JSON and validate that each sub-band entry contains a PSD value and a noise-floor estimate.
3. Classify each sub-band as occupied or idle by comparing its PSD value to a threshold derived from its noise-floor estimate.
4. Compute the SNR margin for each occupied sub-band as its PSD value minus its noise-floor estimate.
5. Compute Pd and Pfa summary metrics from the occupancy classifications.
6. Output structured signal evidence listing each occupied sub-band with its SNR margin and the Pd/Pfa summary.
7. Verify the input file remains completely unchanged after processing and never write API keys or credentials to disk.
