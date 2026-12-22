# WaveCraft Benchmarks

Hardware profile:
- **CPU:** Intel Core i9-14900HX
- **GPU:** NVIDIA GeForce RTX 4070 Laptop GPU (8 GB VRAM)
- **OS:** Windows

---

## `v0.0` — Audio Hardware & DSP Spike (`htdemucs --segment 7` + `soxr` + `pedalboard`)

| Track | Duration (s) | Demucs Time (s) | Peak VRAM (GB) | DSP Time (s) | Final LUFS | True Peak (dBTP) | Listening Notes |
|---|---:|---:|---:|---:|---:|---:|---|
| synthetic_test_नाद_ਟੈਸਟ.wav | 15.00 | 0.73 | 0.57 | 0.26 | -14.00 | -5.12 | |
| Jhol (128kbit_Opus).opus | 265.83 | 7.88 | 1.11 | 5.41 | -14.17 | -1.50 | Laptop speakers & earphones: clean vocals.flac, no bleed in other.flac, *_slowed.flac sounds great |
| Tera Nasha (128kbit_Opus).opus | 248.37 | 5.48 | 1.07 | 6.25 | -14.00 | -1.94 | Laptop speakers & earphones: clean vocals.flac, no bleed in other.flac, *_slowed.flac sounds great |
| what is life without you (128kbit_Opus).opus | 132.11 | 3.03 | 0.82 | 2.27 | -14.00 | -2.99 | Laptop speakers & earphones: clean vocals.flac, no bleed in other.flac, *_slowed.flac sounds great |
