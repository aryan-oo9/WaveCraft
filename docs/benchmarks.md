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

---

## `v0.2c` — Blind Song-Adaptive vs. Static Listening Test

Tested blindly via `python -m app.cli render ... --compare-static` on signature stereo earphones:

| Track | Blind Winner | Adaptive LUFS / Peak | Static LUFS / Peak | Exact `rule_traces` Fired | Listener Notes |
|---|---|---:|---:|---|---|
| Jhol (128kbit_Opus).opus | **Adaptive** (`A.flac`) | -14.65 / -1.50 dBTP | -14.49 / -1.50 dBTP | `varispeed 0.87x (-2.45 st)`, `reverb -26%: busy drums`, `reverb high-passed at 300 Hz: heavy bass (0.63)`, `warm low-pass 10905 Hz: bright mix (2494 Hz)`, `bass boost skipped: track already bass-heavy` | Adaptive (`A.flac`) sounded controlled with vocal-tight reverb and cleaner bass; static (`B.flac`) sounded washed-out with hall-like echo. |
