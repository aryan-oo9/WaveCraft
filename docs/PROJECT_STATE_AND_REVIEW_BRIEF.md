# WaveCraft — Detailed Project State & External Technical Review Brief (`v1.2a`)

> **Purpose:** Comprehensive, strictly factual engineering brief of **WaveCraft** at commit `3b44dc7` (`main`) for an external senior engineer / AI reviewer (Claude) to audit the current `v1.2a` architecture, DSP pipeline, AI orchestration, and proposed `v1.2b+` roadmap.

---

## 1. Executive Summary & Target Goal

- **Product:** WaveCraft is a local-first, **Song-Adaptive AI Music Remix Studio** (`GPL-3.0` due to `pedalboard`). Users upload audio files (`.mp3`, `.wav`, `.flac`, `.m4a`, `.opus`, `.ogg`), inspect extracted **Song DNA** (`librosa` + `pyloudnorm`), optionally separate 4 stems on CUDA (`demucs==4.1.0`), and generate remixes via 15 adaptive presets, natural-language English/Hinglish prompts, or manual studio knobs—with loudness-matched `Original ↔ Remix` A/B playback and multi-format export (`FLAC`, `WAV 24-bit`, `MP3 320k/192k`).
- **Portfolio & Placement Context:** Solo-engineered flagship project targeting **Full-Stack + Applied AI Engineering** roles (campus placements / SDE-1), designed to showcase clean async systems architecture, hardware-constrained GPU/CPU worker isolation, `pgvector` RAG, LangGraph state machines, and deterministic DSP rather than "LLM wrapper" CRUD.
- **Target Hardware & Local-First Constraints:**
  - **Host:** Windows laptop, Intel Core `i9-14900HX`, NVIDIA `RTX 4070 Laptop GPU (8 GB VRAM)`.
  - **Infra:** Local Docker Compose (`pgvector/pgvector:pg16` + `redis:7-alpine`), zero cloud BaaS (no Supabase, no S3, no managed queues).
  - **Encoding Hygiene:** `PYTHONUTF8=1` across all Python processes + UUID-keyed local storage (`LocalDiskStorage`) so non-ASCII Hindi/Punjabi/Devanagari/Gurmukhi track titles never touch filesystem paths directly.
- **Current Repository State:**
  - **HEAD Commit:** `3b44dc7` (`feat(v1.2a): add dj filter sweeps, sidechain pump, ultra-slowed heartbreak, phonk drift, and club dj edit`)
  - **Git Tags:** `v1.0-stable` (at `44af9a8`), `v1.1.0` (at `2eeaf00`)
  - **Verification Status:** `55 / 55` `pytest` tests passing (100% GPU-free in CI), `ruff check backend/` clean, `oxlint src` (`0 warnings, 0 errors`), `vite build` clean.

---

## 2. Full System Architecture & Tech Stack

### Exact Dependency Versions
- **Backend (`backend/pyproject.toml`, Python `>=3.11`, tested on `3.11.9`):**
  - Web & Validation: `fastapi>=0.115.0`, `uvicorn[standard]>=0.32.0`, `python-multipart>=0.0.12`, `pydantic>=2.9.0`, `pydantic-settings>=2.6.0`
  - DB & Queue: `sqlalchemy>=2.0.35`, `alembic>=1.14.0`, `psycopg[binary]>=3.2.0`, `pgvector>=0.3.6`, `redis>=5.2.0`, `rq>=2.0.0`, `httpx>=0.27.0`
  - AI & Embeddings: `langgraph>=0.2.0`, `sentence-transformers>=3.0.0` (with `paraphrase-multilingual-MiniLM-L12-v2` on `cpu`)
  - Audio & DSP: `librosa>=0.10.2`, `pedalboard>=0.9.0`, `pyloudnorm>=0.1.1`, `soundfile>=0.12.1`, `soxr>=0.5.0`, `numpy>=1.26.0`, `scipy>=1.13.0`, plus `demucs==4.1.0` & CUDA PyTorch in `.venv`.
- **Frontend (`frontend/package.json`):**
  - `react@^19.0.0`, `react-dom@^19.0.0`, `wavesurfer.js@^7.8.0`, `lucide-react@^0.468.0`, `tailwindcss@^4.0.0`, `typescript@^5.7.2`, `vite@^6.0.5`, `oxlint@^0.15.0`.
- **Infrastructure (`docker-compose.yml`):**
  - `pgvector/pgvector:pg16` on `5432` with `pg_isready` healthcheck and named volume `wavecraft_pgdata`.
  - `redis:7-alpine` on `6379` with `redis-cli ping` healthcheck and named volume `wavecraft_redisdata`.

### Process Isolation & Worker Topology

```
React 19 + WaveSurfer.js (Vite :5173, /api proxy)
        │  REST + HTTP 206 Range + SSE
        ▼
FastAPI API (:8000)  ──[Zero top-level torch/demucs/sentence_transformers]
   ├──► PostgreSQL 16 + pgvector (384-d cosine RAG + relational state)
   ├──► Redis 7 (Intent cache, RQ queues `cpu` & `gpu`, Pub/Sub `job:{id}:events`)
   ├──► RQ `cpu` Worker (`WindowsSimpleWorker` + `TimerDeathPenalty`):
   │      • analyze_track_job (librosa + pyloudnorm Song DNA + waveform peaks)
   │      • render_remix_job (soxr + pedalboard + scipy DSP + FLAC encoding + SSE)
   └──► RQ `gpu` Worker (single-job `WindowsSimpleWorker`, 10s Redis heartbeat):
          • separate_stems_job (`demucs==4.1.0` `htdemucs` CUDA, OOM retry 7->5->3->CPU)
```

1. **Zero-ML FastAPI Process:** `backend/tests/test_v01a.py` and `test_v02a.py` assert `"torch" not in sys.modules` and `"demucs" not in sys.modules` after importing `app.main`. `SentenceTransformerEmbedder` lazy-imports `sentence_transformers` only inside `embed_texts`/`embed_query` when called.
2. **Windows-Safe RQ Workers (`cpu_worker.py`, `gpu_worker.py`):** Standard RQ `Worker` forks processes (`os.fork()`), which fails on Windows. WaveCraft subclasses `rq.SimpleWorker` with `death_penalty_class = TimerDeathPenalty`. Both workers mark any orphaned `running` jobs as `failed` on startup.
3. **GPU Worker Heartbeat & OOM Resilience:** `gpu_worker.py` spawns a daemon thread publishing CUDA availability, device name, `vram_total_gb`, and `vram_allocated_gb` to Redis (`wavecraft:worker:gpu:heartbeat`) every `10 s` with `30 s` TTL. `separation.py` tries `htdemucs` on CUDA at `--segment 7`, then `5`, then `3` on OOM, and falls back to `cpu` if needed.
4. **Race-Free SSE Streaming (`jobs.py`):** `GET /api/jobs/{job_id}/events` subscribes to Redis Pub/Sub `job:{job_id}:events` **before** yielding the initial DB snapshot, preventing missed transitions between snapshot read and subscription. It emits `: heartbeat\n\n` every `15 s` until terminal state (`completed` / `failed` / `cancelled`).

### 4-Layer Caching Architecture
1. **Upload Deduplication:** SHA-256 `content_hash` on raw uploaded bytes; duplicate uploads return `200 OK` (`duplicate: true`) immediately without re-analyzing.
2. **Stem Cache:** 4 separated 24-bit FLACs (`vocals`, `drums`, `bass`, `other`) stored under `storage/stems/<track_id>/htdemucs/` and indexed in `track_stems`. `POST /separate` returns `200 OK` (`already_cached: true`) if all 4 exist.
3. **Time-Stretch Layer Cache:** `pedalboard.time_stretch(high_quality=True)` outputs are cached under `storage/layers/<track_id>/<stretch_hash>.flac` keyed by bus identity, `tempo_ratio`, `pitch_semitones`, and `ENGINE_VERSION`—so tweaking reverb/delay/EQ skips re-stretching.
4. **Render Cache (`render_hash`) & Redis Intent Cache:**
   - `render_hash = SHA256(track.content_hash + canonical_json(RemixPlan) + ENGINE_VERSION + stem_model + sorted_asset_sha256s + preview_flag)`. Cache hits return `200 OK` (`cache_hit: true`) and create a new `Remix` row pointing to the existing `Render` without re-running DSP.
   - `wavecraft:prompt_intent:v1:<sha256>` caches `PromptParseResult` for `86400 s` (`groq`) or `3600 s` (`offline_fallback` when `GROQ_API_KEY` is empty), and **explicitly skips caching** when `provider == "offline_fallback"` while `GROQ_API_KEY` is configured (preventing transient 429/timeout poisoning).

---

## 3. Database Schema & Migrations (`0001` → `0007`)

PostgreSQL 16 + `pgvector` (`CREATE EXTENSION IF NOT EXISTS vector`):

| Table | Columns & Constraints (`backend/app/db/models.py`) |
|---|---|
| `tracks` | `id` (UUID PK), `title` (255), `artist` (255 NULL), `source_type` (32), `status` (32: `analyzing\|ready\|failed`), `file_key` (512), `file_size_bytes` (BigInt), `sample_rate` (Int NULL), `channels` (Int NULL), `content_hash` (64 UNIQUE), `analysis_version` (32 NULL), `song_dna` (JSONB NULL), `waveform_peaks` (JSONB NULL), `stems_cached` (BOOL), `created_at` (TIMESTAMPTZ) |
| `jobs` | `id` (UUID PK), `job_type` (64: `analyze\|separate_stems\|render`), `track_id` (FK `tracks` CASCADE), `render_id` (UUID NULL), `status` (32), `stage` (Enum `job_stage`: `queued`, `analyzing`, `separating`, `dsp`, `encoding`, `completed`, `failed`), `progress_pct` (Int), `stage_timings` (JSONB NULL), `cancel_requested` (BOOL), `error_message` (Text NULL), `started_at`, `finished_at`, `created_at`, `updated_at`; **partial unique index** `ix_jobs_active_separate_stems_per_track` on `track_id` WHERE `job_type = 'separate_stems' AND status IN ('pending', 'running')` |
| `track_stems` | `id` (UUID PK), `track_id` (FK `tracks` CASCADE), `model_name` (64), `stem_name` (32), `file_key` (Text), `rms_db` (Float), `created_at`; `UNIQUE(track_id, model_name, stem_name)` |
| `renders` | `id` (UUID PK), `track_id` (FK `tracks` CASCADE), `render_hash` (64 UNIQUE), `remix_plan` (JSONB), `engine_version` (32), `status` (32: `queued\|processing\|completed\|failed`), `output_file_key` (Text NULL), `error_message` (Text NULL), `created_at` |
| `remixes` | `id` (UUID PK), `track_id` (FK `tracks` CASCADE), `render_id` (FK `renders` CASCADE), `mode` (32: `preset\|knobs\|prompt`), `prompt_text` (Text NULL), `intent` (JSONB NULL), `rule_traces` (JSONB), `created_at` |
| `presets` | `id` (UUID PK), `name` (120 UNIQUE), `description` (Text), `kind` (32: `adaptive\|fixed`), `is_system` (BOOL DEFAULT FALSE), `intent` (JSONB NULL), `remix_plan` (JSONB NULL), `created_at` |
| `prompt_examples` | `id` (UUID PK), `prompt_text` (Text UNIQUE), `intent` (JSONB), `language` (16: `en\|hinglish`), `embedding` (`Vector(384)`), `embedding_model` (128), `created_at` |

**Alembic Migration Chain (`backend/alembic/versions/`):**
1. `0001_tracks_and_jobs`: Enables `vector` extension, creates `tracks` & `jobs` + `job_stage` enum + partial unique index.
2. `0002_track_stems`: Creates `track_stems`.
3. `0003_renders_remixes_presets`: Creates `renders`, `remixes`, `presets` and seeds 5 adaptive system presets.
4. `0004_nightcore_preset`: Idempotently seeds `Nightcore` preset.
5. `0005_prompt_examples`: Creates `prompt_examples` with `Vector(384)`.
6. `0006_studio_presets`: Idempotently seeds 7 studio presets (`In Another Room`, `Underwater`, `Old Radio`, `Late Night Drive`, `Sad / Heartbreak`, `Gym / Bass Boost`, `Vocal Focus`).
7. `0007_youtube_presets`: Idempotently seeds 2 presets (`Phonk / Drift`, `Club / DJ Edit`).

---

## 4. Complete REST & SSE API Inventory

All routes under `backend/app/api/routes/`:

| Method & Path | Request / Query | Response & Behavior |
|---|---|---|
| `GET /api/health` | — | `200` / `503` JSON with `postgres`, `pgvector`, `redis`, `ffmpeg`, and Redis `gpu_worker` heartbeat |
| `GET /api/ambience` | — | `{ items: [{ name, filename, size_bytes }] }` from `assets/ambience/` |
| `GET /api/presets` | — | List of `PresetRead` (`is_system DESC, name ASC`) |
| `POST /api/presets` | `{ name, description, kind, intent?, remix_plan? }` | `201 Created` custom preset (`is_system=False`); `409` on duplicate name |
| `DELETE /api/presets/{preset_id}` | — | `200` deleted; `403` if `is_system=True` |
| `POST /api/tracks/upload` | Multipart `file`, optional `title`, `artist` | Validates ext + `<=100 MB` + `<=12 min` (`ffprobe`); `200` on SHA-256 dupe or `202` `{ track_id, job_id }` on `cpu` queue |
| `GET /api/tracks` | — | List of `TrackRead` with `stems` |
| `GET /api/tracks/{track_id}` | — | `TrackRead` with `song_dna`, `waveform_peaks`, `stems` |
| `PATCH /api/tracks/{track_id}/bpm` | `{ bpm }` (`30..300`) | Updates `song_dna["bpm"]` in place (`200`) |
| `POST /api/tracks/{track_id}/separate` | — | `200` if cached; `409` if active `separate_stems` job exists; `202` `{ track_id, job_id }` on `gpu` queue |
| `GET /api/tracks/{track_id}/audio` | `Range` header, `download` | `200` / `206 Partial Content` streaming with RFC 5987 `filename*` |
| `DELETE /api/tracks/{track_id}` | — | `409` if any job is `pending`/`running`; otherwise deletes DB rows + files |
| `POST /api/tracks/{track_id}/plans` | `{ preset_id, spatial_mode?, spatial_8d? }` \| `{ intent }` \| `{ prompt }` | Pure planning (no render): resolves adaptive/AI plan → `{ remix_plan, intent, rule_traces, provider, cached, fallback_reason, rag_examples, warnings, latency_ms }` |
| `POST /api/tracks/{track_id}/remixes` | `{ remix_plan, mode, prompt_text?, intent?, rule_traces?, preview? }` | `200` (`cache_hit: true`) on `render_hash` hit; `202` `{ remix_id, render_id, job_id }` on `cpu` queue (`preview=true` slices 30 s loudest window) |
| `GET /api/tracks/{track_id}/remixes` | — | List of `RemixRead` with nested `RenderSummary` |
| `GET /api/remixes/{remix_id}` | — | Single `RemixRead` |
| `DELETE /api/remixes/{remix_id}` | — | Deletes remix (and unreferenced `Render` + FLAC; `409` if active job) |
| `GET /api/remixes/{remix_id}/audio` | `Range`, `format=flac\|wav\|mp3`, `bitrate=192k\|320k`, `download` | `206` FLAC stream or on-the-fly `ffmpeg` transcode (`WAV 24-bit` / `MP3 192k\|320k`) with `BackgroundTask` cleanup |
| `GET /api/jobs/{job_id}` | — | `JobRead` snapshot |
| `POST /api/jobs/{job_id}/cancel` | — | Sets `cancel_requested=True` |
| `GET /api/jobs/{job_id}/events` | — | SSE stream (`event: job` + `: heartbeat`) |

---

## 5. Audio DSP Engine (`ENGINE_VERSION = "0.5.0"`) & 15 System Presets

### Signal Chain (`backend/app/audio/render.py`)
`render_audio(...)` emits real monotonic `on_progress(stage, pct)` callbacks wired to DB + Redis SSE in `tasks.py`:
1. **`10% loading`:** **Unity Stem Bypass** — if all 4 stem gains equal `1.0` and spatial mode is not `4D`/`8D` with cached stems, loads original file directly (skipping stem I/O). When `4D`/`8D` + stems are cached, splits `vocals+other` (`pan_bus`) from `drums+bass` (`center_bus`).
2. **`25% tempo_pitch`:** `soxr` VHQ varispeed (`mode="varispeed"`) or `pedalboard.time_stretch(high_quality=True)` (`mode="stretch"`, cached to `storage/layers/`).
3. **`45% tone_stereo`:** `pedalboard` `HighpassFilter` (`20–1000 Hz`), `LowpassFilter` (`400–20000 Hz`), `LowShelfFilter` (`bass_boost_db` at `100 Hz`), `PeakFilter` (`mid_bump_db` at `1500 Hz`, `Q=1.5`), parallel `Distortion` (`drive_db` blended ~30% wet), optional `Bitcrush`.
4. **`60% modulation_delay`:** High-passed (`>150 Hz`) `pedalboard.Chorus` (`rate_hz`, `depth`, `mix`), followed by parallel band-passed (`250–4500 Hz`) `pedalboard.Delay` with padded tail.
5. **`72% reverb_spatial`:**
   - **Abbey Road Wet Send:** `pre_delay_ms` (`0–80 ms`) → `HighpassFilter` → `LowpassFilter` → `pedalboard.Reverb` (or `Convolution` if IR exists in `assets/impulse_responses/`) with padded tail; dry signal stays untouched.
   - **4D / 8D Spatial Pan:** Bar-locked equal-power L/R orbit (`f = bpm / (240 * bars_per_cycle)`) with subtle behind-the-head darkening/dip.
   - **Mid/Side Stereo (`_apply_stereo_width`):** `mid = 0.5*(L+R)`, `side = 0.5*(L-R)`, 4th-order Butterworth high-pass on `side` only at `mono_below_hz` (`40–250 Hz`), `side *= width` (`0.0–1.6`).
   - **DJ Motion (`_apply_filter_sweep` & `_apply_sidechain_pump`):** Smoothstep 4th-order Butterworth low-pass intro/outro sweep (`start_hz`, clamped safely for short clips), plus BPM-synced beat-ducking envelope (`depth`, `attack_ms`).
6. **`82% ambience`:** Seamless `2–4 s` equal-power crossfaded `-23 LUFS` loops (`light_rain`, `vinyl_crackle`, `night_ambience`, `cafe_hum`) mixed at `relative_db` from deterministic `ambience_seed` offset.
7. **`90% mastering`:** `pyloudnorm` loudness gain toward `target_lufs` (`-14.0 LUFS`), followed by **4× oversampled true-peak ceiling** pulling gain down if peak exceeds `-1.5 dBTP` (deliberately avoids `pedalboard.Limiter` pumping).
8. **`96% saving`:** Lossless 24-bit FLAC output via `soundfile`.

### Song-Adaptive Rules & 15 Built-in Presets (`backend/app/audio/adaptive.py`)
`song_dna` metrics (`analysis_version="1.0"`): `bpm`, `bpm_confidence`, `tempo_candidates`, `musical_key`, `key_confidence`, `duration_sec`, `sample_rate`, `channels`, `integrated_lufs`, `true_peak_dbtp`, `dynamic_range_db`, `spectral_centroid_hz`, `bass_energy_ratio`, `onset_density`, `vocal_ratio`, `preview_start_sec`.
Normalized DNA factors:
- `b = clamp((bass_energy_ratio - 0.45) / 0.40, 0, 1)` (recalibrated in `v0.3` after real-track tests on `0.63`, `0.65`, `0.82`)
- `d = clamp((onset_density - 1.5) / 3.5, 0, 1)`
- `br = clamp((spectral_centroid_hz - 1200) / 2300, 0, 1)`
- `v = clamp((vocal_ratio - 0.25) / 0.40, 0, 1)` (defaults to `0.5` when stems not yet separated)

| # | System Preset | `style` | Adaptive & DSP Profile |
|---|---|---|---|
| 1 | Slowed + Reverb | `slowed_reverb` | `~0.85x` (65 BPM floor), Abbey Road HPF `250–550 Hz` by `b`, LPF `8–10 kHz` by `br`, wet scaled down by `d`/`b`/`v`, warm LPF `7.8–10.5 kHz`, bass boost skipped if `b >= 0.6` |
| 2 | Lo-Fi Chill | `lofi` | `0.86–1.0x`, LPF `4.5–6.2 kHz`, tape wobble chorus (`mix 0.18`), `+3.5 dB` drive, `20–26%` room reverb |
| 3 | Instrumental Only | `instrumental` | `stems.vocals = 0.0` (requires Demucs stems) |
| 4 | Speed Up | `speed_up` | `1.08–1.18x` (165 BPM cap), `+1.5..+2.5 dB` bass compensation, minimal reverb (`0–5%`) |
| 5 | Gentle Headphone Reverb | `custom` | `1.0x` original tempo, `headphone_light` Abbey Road reverb |
| 6 | Nightcore | `nightcore` | `1.15–1.28x` (175 BPM cap), `+1.0..+2.0 dB` bass compensation, short `4–8%` reverb |
| 7 | In Another Room | `another_room` | `800–950 Hz` LPF, narrow `0.50` width, `+2.5..+3.5 dB` bass, tight room reverb (`wet 0.36–0.42`) |
| 8 | Underwater | `underwater` | `480–540 Hz` LPF, `0.95x` drift, dark hall reverb (`wet 0.42–0.48`), chorus swirl (`mix 0.32`) |
| 9 | Old Radio | `old_radio` | `300–3400 Hz` bandpass, `+4.5 dB` 1.5 kHz mid bump, `+6 dB` drive, mono (`width 0.0`), no reverb |
| 10 | Late Night Drive | `late_night_drive` | `0.86–0.88x`, `6s` intro DJ sweep (`450 Hz`), `1.25` wide stereo, hall reverb, BPM `1/4` delay, auto `light_rain` |
| 11 | Sad / Heartbreak | `sad_heartbreak` | Ultra-slowed `0.78–0.82x`, cathedral/hall tail, BPM dotted `1/8` delay |
| 12 | Gym / Bass Boost | `gym_bass` | `1.04–1.14x` (165 BPM cap), `+2.5..+4.5 dB` bass, `+4 dB` drive, mono sub-bass (`<120 Hz`), no reverb |
| 13 | Vocal Focus | `vocal_focus` | `vocals=1.18`, `drums=0.72`, `bass=0.85`, slapback delay (`95 ms`), light headphone reverb |
| 14 | Phonk / Drift | `phonk_drift` | `0.92x` slowdown, `+7.0..+8.5 dB` bass, `+9 dB` drive, mono sub-bass, tight dark room (`LPF 5200 Hz`) |
| 15 | Club / DJ Edit | `club_dj` | `1.04x` lift, `6s/5s` intro/outro DJ sweeps (`420 Hz`), `28%` BPM sidechain pump, `1.18` wide stereo, bright room |

---

## 6. AI Orchestration, Hinglish RAG & Evaluation

- **RAG Dataset (`backend/app/ai/examples_data.py`):** `94` curated examples (`48` English + `46` Hinglish/Romanized Hindi) embedded via `paraphrase-multilingual-MiniLM-L12-v2` on CPU (`Vector(384)`).
- **LangGraph `StateGraph` (`backend/app/ai/graph.py`):**
  1. `normalize_node` (whitespace cleanup)
  2. `retrieve_rag_node` (pgvector cosine distance top-4 matches; gracefully empty if DB unavailable)
  3. `groq_parse_node` (`httpx` POST to `https://api.groq.com/openai/v1/chat/completions`, `openai/gpt-oss-20b`, `8.0 s` timeout, JSON schema output)
  4. Conditional edge → `offline_fallback_node` (`parse_prompt_offline` deterministic EN/Hinglish keyword + regex parser) on missing key, timeout, HTTP 429, or JSON parse error.
- **Composable `custom` Composer & Repair (`repair.py`):** Supports 5 optional hybrid dials (`muffle`, `delay_feel`, `wobble`, `warmth_drive`, `stereo_feel`), clamps out-of-range values, silently drops placeholder ambience (`"none"`, `"off"`, `""`), and warns on real unknown ambience names. Users can save any AI `Intent` as a reusable `adaptive` preset in 1 click.
- **Verified Benchmarks (`docs/benchmarks.md`):**
  - **RTX 4070 Demucs `htdemucs --segment 7`:** `3.03 – 7.88 s` separation, `0.82 – 1.11 GB` peak VRAM on full 2–4.5 min `.opus` songs (`Jhol`, `Tera Nasha`, `what is life without you`).
  - **CPU DSP Render:** `2.27 – 6.25 s` per full track.
  - **50-Prompt Eval (`v1.1c`):** `49 / 50 (98.0%)` Live Groq + RAG (`openai/gpt-oss-20b`), `49 / 50 (98.0%)` Offline Fallback (`50/50` strict schema valid).
  - **Blind A/B Gate (`Jhol`):** Listener blindly preferred adaptive (`A.flac`) over static hall (`B.flac`) for vocal clarity and controlled bass.

---

## 7. Frontend Capabilities & Current Limitations

- **Components (`frontend/src/components/`):**
  - `UploadForm.tsx`: Drag-and-drop / picker with duplicate notice and auto-clear after analysis.
  - `TrackList.tsx`: Status badges, cached-stems pill, DNA summary, 409-safe delete.
  - `WaveformPlayer.tsx`: Renders server-computed `waveform_peaks` without downloading full audio; LUFS-matched `Original ↔ Remix` A/B toggle with tempo-aligned seeking (`t_remix = t_original / tempo_ratio`).
  - `RemixStudioPanel.tsx`: 3 tabs (`Presets` with `Off|Wide|4D|8D` + ambience selector; `AI Prompt` with starter chips, RAG match inspector, `Save as Preset`; `Knobs` with ~20 open controls, live BPM delay chips, `Preview 30s`, `Render Full`, `Reset`, `<InfoTip />`).
  - `RemixHistoryList.tsx`: 1-line active FX summary (`formatFxSummary`), `rule_traces` chips, `Load A/B`, and `Download ▾` (`FLAC`, `WAV 24-bit`, `MP3 320k`, `MP3 192k`).
  - `SongDnaPanel.tsx`: Full Song DNA readout + 1-click BPM candidate override + `<InfoTip />`.
  - `JobStatusBar.tsx`: Smooth `duration-300` SSE progress bar showing live `current_step`.
- **Honest UI Limitation:** Despite `v1.1e` dark-studio polish, the layout is still close to a dense developer wireframe (~20 open sliders in `Knobs` and a flat list of 15 presets) and needs a dedicated studio UI redesign once features are frozen.

---

## 8. Proposed Next Features (`v1.2b+` — For Reviewer Critique & Prioritization)

1. **Section-Aware Effects via `all-in-one-infer`:** Reuse cached Demucs stems on RTX 4070 to extract improved BPM/beats/downbeats + structural segments (`intro`, `verse`, `chorus`, `outro`) → display waveform region markers and automate dry-verse-to-wide-chorus transitions (vs. simpler energy-following RMS automation).
2. **Synced Lyrics / CC via `faster-whisper` (`large-v3-turbo`):** Run on cached `vocals.flac` stem (supporting English/Hindi/Urdu/Punjabi), scale timestamps to remixes via `t_remix = t_orig / tempo_ratio`, with optional Groq Romanized Hinglish pass.
3. **Live Web Audio Preview:** Real-time browser Web Audio API preview (biquad EQ/filter/playbackRate) while dragging Knobs before triggering Python FLAC render.
4. **Feedback Nudge Buttons + User Taste Memory:** `Too muddy`, `Too slow`, `Vocals buried` buttons that auto-adjust the `RemixPlan` and persist user preference biases in Postgres.
5. **Recipe JSON Export / Import:** Shareable remix recipe JSON (`RemixPlan` + `seed` + `engine_version`, zero copyrighted audio).
6. **Full Studio UI Redesign:** Hero waveform player, 15 presets grouped into 4 visual mood categories, collapsible Knobs accordions, and synced lyrics panel.

---

## 9. Specific Review Questions for Claude

1. **Prioritization:** Which of the 6 proposed `v1.2b+` items add genuine engineering/resume value vs. scope creep or Windows maintenance traps?
2. **Architecture Audit:** What architectural smells, hidden bugs, race conditions, or scalability/reliability gaps exist in the current `v1.2a` design?
3. **GPU / Dependency Risk:** For `all-in-one-infer` and `faster-whisper` on an **8 GB RTX 4070** alongside `demucs==4.1.0` on Windows, what VRAM fragmentation, CUDA/cuDNN/CTranslate2, or dependency-conflict pitfalls should we watch out for?
4. **Feature Freeze Timing:** When is the optimal point to freeze WaveCraft and pivot to **Product #1 (`SeatLock`: Java 21 + Spring Boot 3 + Postgres + Redis high-concurrency reservation engine)**?
