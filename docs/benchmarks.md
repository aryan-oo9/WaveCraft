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

---

## `v0.3` — Studio DSP Calibration & Research Rationale

Verified across real multi-language tracks (`Jhol` bass `0.629`, `Jhotte Jaame` bass `0.649`, `Apna Apna Aasmaan` bass `0.817`):

- **Recalibrated Bass Curve:** Shifted normalization from `(bass - 0.25) / 0.30` (which saturated at `1.0` for all three tracks) to **`clamp((bass_energy_ratio - 0.45) / 0.40, 0, 1)`**, separating `0.63` (`b ≈ 0.45`), `0.65` (`b ≈ 0.50`), and `0.82` (`b ≈ 0.92`) cleanly.
- **Abbey Road Reverb Trick:** Applied `pre_delay_ms` (`20–35 ms` by profile) + band-pass EQ (`highpass_hz` scaled `250 → 550 Hz` by bass ratio, `lowpass_hz` scaled `8000–10000 Hz` by brightness) strictly to the wet reverb send so vocals stay upfront and sub-bass mud never builds up in the tail.
- **Speed-Up & Nightcore Bass Compensation:** Added `+1.0` to `+2.5 dB` low-shelf boost on fast varispeed presets (`speed_up` `1.10–1.18×`, `nightcore` `1.20–1.28×`) to offset perceived low-end thinning when fundamental kick/bass frequencies shift upward.

---

## `v1.0a` — LangGraph Prompt Parser, Hinglish `pgvector` RAG & 40-Prompt Eval

- **Curated Multilingual Few-Shot Dataset:** 52 labeled `Intent` examples (`26` English + `26` Hinglish) embedded into `PostgreSQL + pgvector` (`vector(384)`) using `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` on CPU (`0 MB` GPU VRAM).
- **40-Prompt Eval Suite (`20 EN + 20 Hinglish`):**
  - **Offline Deterministic Fallback (`parse_prompt_offline` + `validate_and_repair_intent`):** `40 / 40` (`100.0%` pass rate, `40 / 40` strict `Intent` schema validity).
  - **Groq Structured Output + RAG:** Ready when `GROQ_API_KEY` is configured in `.env` (automated CI verifies mocked Groq happy path + timeout / HTTP 429 / malformed JSON fallback transitions).

---

## `v1.1c` — Expanded 80-Example RAG Dataset & 50-Prompt Studio Eval

- **Curated Multilingual Few-Shot Dataset:** Expanded to `80` labeled `Intent` examples (`40` English + `40` Hinglish) covering all 15 `Intent` styles (`another_room`, `underwater`, `old_radio`, `late_night_drive`, `sad_heartbreak`, `gym_bass`, `vocal_focus`, plus `4d` and `stereo_wide` spatial modes), embedded into `PostgreSQL + pgvector` (`vector(384)`) with `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`.
- **50-Prompt Eval Suite (`25 EN + 25 Hinglish` approx.):**
  - **Offline Deterministic Fallback (`parse_prompt_offline` + `validate_and_repair_intent`):** `49 / 50` (`98.0%` pass rate, `50 / 50` strict `Intent` schema validity).
  - **Groq Structured Output + RAG (`openai/gpt-oss-20b`):** `49 / 50` (`98.0%` pass rate).

---

## Verification & Quality Gates

- **Backend (`pytest -q`):** `98 passed` (GPU-free CI suite including golden-audio DSP assertions, recipe import clamping, and concurrent `update_song_dna` merge safety).
- **Backend Lint (`ruff check backend`):** `All checks passed!`
- **Frontend (`npx oxlint src` & `npm run build`):** `0 warnings, 0 errors`; clean `tsc --noEmit` & `tsc -b && vite build`.

