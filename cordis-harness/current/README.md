# Cordis Student Bootstrap

This package intentionally contains no prebuilt harness. On first use, Cordis
creates a unique harness tracking ID and sends the student's natural-language
brief to `evolve.cogentive.co`. The 035a worker uses GLM 5.3 to create the first
bounded harness, validates it with APM, publishes a newly versioned TUF-signed
release, and the local APM client installs it atomically.

The default base model is DeepSeek 4.1 Flash with Dominant Inference as the
preferred provider. Students may set `CORDIS_BASE_MODEL` to another model ID
available to their scoped Gateway key. No credential is embedded in this
package.
