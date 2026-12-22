# WaveCraft — 04: Company-Style Release Roadmap & Workflow (v2.0 Locked)

## 1. Anti-Spaghetti Development Rules
1. **Docs Are the Single Source of Truth:** Keep `01`–`04` in `docs/` inside the repository. Every coding prompt references them explicitly.
2. **One Sub-Milestone Per Session:** Build one milestone at a time, pass its gate, run tests, and commit cleanly before starting the next.
3. **One Alembic Migration per Milestone:** Create tables only when a milestone actually needs them—never dump all tables into `V1`.
4. **Listen Before Merging Any DSP Change:** Automated checks prove no clipping or length bugs, **your ears** prove it sounds good.
5. **Benchmark Everything Real:** Record actual RTX 4070 timings, VRAM peaks, BPM accuracy, and eval scores in `docs/benchmarks.md`—those become your verified resume metrics.

---

## 2. Versioned Release Plan & Gates (`v0.0` → `v1.1`)

| Release | What You Build | Mandatory Gate (Must Pass Before Moving On) |
|---|---|---|
| **`v0.0` — Hardware & Audio Spike** | Standalone script verifying CUDA PyTorch, `demucs==4.1.0` (`--segment 7`), `soxr`, `pedalboard`, and `ffmpeg` on 3 local songs (English, Hindi, Punjabi). | All 3 songs separated & slowed cleanly; VRAM peak, render times, and listening notes recorded in `docs/benchmarks.md`. |
| **`v0.1a` — Foundation & CI** | Repo init, GPL-3.0 licence, `.gitignore`, `.env.example`, `docker-compose.yml` (`pgvector` + `redis`), FastAPI skeleton (no `torch` import), `StorageBackend` ABC, Alembic migration (`tracks`, `jobs`), `/api/health`, GitHub Actions CI. | Clean clone starts on Windows; `docker compose up -d` healthy; CI green **without a GPU**. |
| **`v0.1b` — Upload, Queue, Song DNA & Streaming** | `POST /api/tracks/upload` (202/200), RQ `cpu` worker (`SimpleWorker` + `TimerDeathPenalty`), `librosa` + `pyloudnorm` Song DNA, server waveform peaks, HTTP `Range` audio streaming, SSE snapshot + stream + heartbeat. | Hand-tapped BPM accuracy checked across **12 songs in 4 languages** (English, Hindi, Punjabi, Haryanvi). |
| **`v0.1c` — Wireframe Player** | Minimal React + TS + `WaveSurfer.js` (Vite dev proxy, consuming server peaks + duration): upload, track list, seek playback, Song DNA readout. | Upload, analyze, play, and seek work smoothly end-to-end with zero console errors. |
| **`v0.2a` — GPU Worker & Stem Cache** | RQ `gpu` worker (1 job at a time), Demucs `4.1.0` (`--segment 7`), OOM retry + CPU fallback, `track_stems` migration, worker heartbeat to Redis, stage timings logged per job. | **10 songs in a row** complete without CUDA OOM; second request skips Demucs instantly. |
| **`v0.2b` — Render Core CLI** | Standalone `wavecraft render song.mp3 --style slowed` sharing worker code: stem bypass when all gains = `1.0`, `soxr` VHQ varispeed, EQ, `pedalboard.Reverb` + Convolution IR, `−1.5 dBTP` true-peak check, FLAC output. | **Golden-audio tests** pass on synthetic signals in CI (duration, pitch, loudness, peak, reverb tail). |
| **`v0.2c` — Adaptive Engine & Remix API** | Pure `Intent + SongDNA → RemixPlan + rule_traces` module, `renders`, `remixes`, `presets` migrations, `render_hash` cache, `POST /plans` + `POST /remixes`, retryable failed renders, **blind Adaptive-vs-Static test page**. | Blind listening test recorded: verify how often **adaptive beats static presets** across your test library. |
| **`v0.2d` — Ambience, 8D & Wireframe Presets** | 6 CC0 FLAC ambience loops (`−23 LUFS`, crossfaded), beat-synced 8D (`BPM / (240 × bars)`), adaptive preset buttons, Rule Trace Chips, live SSE progress, loudness-matched **A/B toggle** (`t_remix = t_orig / tempo_ratio`), MP3 download. | Zero audible loop seams; loudness-matched A/B works smoothly; true peak ≤ `−1.5 dBTP`. |
| **`v0.3` — Knobs, 30s Preview & Stretch Mode** | Basic Knob Mode UI (4 stems, reverb profiles, mode switch), `time_pitch.mode: "stretch"` (`pedalboard.time_stretch` + stretch-layer cache), 30-second loudest-section preview (`render(..., window=...)`), `POST/DELETE /api/presets`. | Hand-crafted custom mix saves, reloads, previews fast, and re-renders identically. |
| **`v1.0` — LangGraph Prompt Mode & Hinglish RAG** | `prompt_examples` migration (`vector(384)` + `paraphrase-multilingual-MiniLM-L12-v2`, 40–60 labelled EN/Hinglish examples), **LangGraph** parser with real branch (`Groq structured output` → fallback to offline keyword rules on timeout/error), prompt caching, Prompt UI + "Tweak in Knobs". | **40-prompt eval set** (incl. Hinglish) passes; identical prompt produces traceable DNA-driven differences across songs; works offline with no API key. |
| **`v1.1` — Visual Polish & Portfolio Launch** | Dark studio UI redesign, 3–5 royalty-free demo tracks, `CREDITS.md`, `README.md` with architecture diagram, `docs/benchmarks.md` resume stats, 60-second demo GIF. | A stranger can clone the repo and reach their first remix using only the README. |

### Deferred Backlog (`v1.2+` — Strictly Untouched Until `v1.1` Ships)
- Quick feedback nudge buttons (*"muddy"*, *"vocals buried"*, *"too slow"*) + **User Taste Memory**.
- Shareable JSON **Recipe Export** (plan + seed + engine version).
- Section-aware effects (open filter on chorus).
- Live Web Audio stem/filter preview before render.
- RoFormer-family separator swap behind the same stem interface.
- User accounts (JWT + bcrypt), playlists, Flutter local-Wi-Fi streaming app, cloud deployment.

---

## 3. Verified Resume Metrics You Will Earn Naturally
Record these real measurements inside `docs/benchmarks.md` as you pass each gate:
- **GPU & Caching Performance:** RTX 4070 Demucs separation time vs. cached-stem DSP render time vs. `render_hash` instant cache hit latency.
- **Audio Analysis Accuracy:** BPM detection accuracy against hand-tapped values across your 12-song EN/HI/PA/HR test set.
- **Song-Adaptive Proof:** Blind listener preference % (adaptive vs. static presets) from `v0.2c`.
- **Prompt/RAG Reliability:** Pass rate on your 40-prompt English + Hinglish eval set (both Groq and offline fallback).