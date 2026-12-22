# WaveCraft — Project State & External Technical Review Brief (`v1.2a`)

> **Purpose:** Factual snapshot of WaveCraft at commit `3b44dc7` (`main`) for an external senior engineer / AI reviewer to audit the current architecture, DSP/AI implementation, and proposed `v1.2b+` roadmap.

---

## 1. Executive Summary & Target Goal

- **Product:** WaveCraft is a local-first, **Song-Adaptive AI Music Remix Studio** (`GPL-3.0` due to `pedalboard`). Users upload audio, inspect extracted Acoustic DNA, and generate remixes via adaptive presets, English/Hinglish natural-language prompts, or manual studio knobs—with loudness-matched `Original ↔ Remix` A/B playback and multi-format export.
- **Goal & Audience:** Solo portfolio & campus-placement flagship project demonstrating Full-Stack + Applied AI Engineering (decoupled async queues, GPU/CPU worker isolation, `pgvector` RAG, LangGraph orchestration, deterministic DSP).
- **Hardware & Environment:**
  - **OS / CPU / GPU:** Windows laptop, Intel Core `i9-14900HX`, NVIDIA `RTX 4070 Laptop GPU (8 GB VRAM)`.
  - **Local Infra:** Docker Compose (`pgvector/pgvector:pg16` + `redis:7-alpine`), zero cloud BaaS.
- **Git & Verification State:**
  - **HEAD:** `3b44dc7` (`feat(v1.2a): add dj filter sweeps, sidechain pump, ultra-slowed heartbreak, phonk drift, and club dj edit`)
  - **Git Tags:** `v1.0-stable` (at `44af9a8`), `v1.1.0` (at `2eeaf00`)
  - **Automated Checks:** `55 / 55` `pytest` tests passing, `ruff check backend/` clean, `oxlint src` (`0 warnings, 0 errors`), `vite build` clean.

---

## 2. Full System Architecture & Tech Stack

### Package Versions (from `backend/pyproject.toml` & `frontend/package.json`)
- **Backend (Python >=3.11):** `fastapi>=0.115.0`, `uvicorn[standard]>=0.32.0`, `pydantic>=2.9.0`, `pydantic-settings>=2.6.0`, `sqlalchemy>=2.0.35`, `alembic>=1.14.0`, `psycopg[binary]>=3.2.0`, `pgvector>=0.3.6`, `redis>=5.2.0`, `rq>=2.0.0`, `httpx>=0.27.0`, `langgraph>=0.2.0`, `sentence-transformers>=3.0.0`, `librosa>=0.10.2`, `pedalboard>=0.9.0`, `pyloudnorm>=0.1.1`, `soundfile>=0.12.1`, `soxr>=0.5.0`, `numpy>=1.26.0`, `scipy>=1.13.0` (+ `demucs==4.1.0` & CUDA PyTorch in `.venv`).
- **Frontend:** `react@^19.0.0`, `react-dom@^19.0.0`, `wavesurfer.js@^7.8.0`, `lucide-react@^0.468.0`, `tailwindcss@^4.0.0`, `typescript@^5.7.2`, `vite@^6.0.5`, `oxlint@^0.15.0`.

### Process Isolation & Workers
1. **FastAPI API (`app/main.py`):** Zero top-level `torch`, `demucs`, or `sentence_transformers` imports (verified by `test_v01a.py` / `test_v02a.py`). Embedder (`SentenceTransformerEmbedder`) is lazy-loaded only on invocation.
2. **RQ `cpu` Worker (`backend/app/workers/cpu_worker.py` + `tasks.py`):** Windows-safe `SimpleWorker` subclass using `TimerDeathPenalty`. Executes `analyze_track_job` and `render_remix_job`, marks orphaned `running` jobs as `failed` on startup, and publishes progress JSON to Redis Pub/Sub `job:{job_id}:events`.
3. **RQ `gpu` Worker (`backend/app/workers/gpu_worker.py` + `separation.py`):** Single-job `SimpleWorker` listening on `gpu` queue (concurrency = 1). Publishes a 10 s Redis heartbeat (`wavecraft:worker:gpu:heartbeat` with TTL) for `/api/health`. Runs `demucs==4.1.0` (`htdemucs`) with `--segment 7` on CUDA, catching OOM and retrying smaller segments (`5 -> 3`) before falling back to CPU.
4. **SSE Streaming (`backend/app/api/routes/jobs.py`):** Subscribes to Redis Pub/Sub *before* emitting the initial DB snapshot so no intermediate events are missed, then streams live updates + `: heartbeat` every 15 s until terminal state (`completed` / `failed` / `cancelled`).

### 4-Layer Caching Architecture
1. **Upload Deduplication:** SHA-256 `content_hash` on `tracks` returns `200 OK` (`duplicate: true`) on repeat uploads.
2. **Stem Cache:** 4 separated 24-bit FLACs (`vocals`, `drums`, `bass`, `other`) cached under `storage/stems/<track_id>/htdemucs/` and tracked via `tracks.stems_cached` + `track_stems`.
3. **Stretch Layer Cache:** `pedalboard.time_stretch` outputs cached under `storage/layers/<track_id>/<stretch_hash>.flac`.
4. **Render Cache (`render_hash`) & Redis Intent Cache:**
   - `render_hash = SHA256(content_hash + canonical_json(RemixPlan) + ENGINE_VERSION + stem_model + asset_hashes + preview_flag)`.
   - Redis Intent Cache (`wavecraft:prompt_intent:v1:<sha256>`) caches Groq responses (24 h TTL) and offline-only responses (1 h TTL), while **refusing to cache** transient Groq failures (timeout/429/parse error when `GROQ_API_KEY` is set) to prevent cache poisoning.

---

## 3. Database Schema & Migrations (`0001` → `0007`)

PostgreSQL 16 with `pgvector` extension (`CREATE EXTENSION IF NOT EXISTS vector`):

| Table | Key Columns & Constraints (from `backend/app/db/models.py`) |
|---|---|
| `tracks` | `id` (UUID PK), `title`, `artist`, `source_type`, `status`, `file_key`, `file_size_bytes` (BigInt), `sample_rate`, `channels`, `content_hash` (UNIQUE), `analysis_version`, `song_dna` (JSONB), `waveform_peaks` (JSONB), `stems_cached` (BOOL), `created_at` |
| `jobs` | `id` (UUID PK), `job_type`, `track_id` (FK `tracks` CASCADE), `render_id`, `status`, `stage` (`job_stage` enum: `queued`, `analyzing`, `separating`, `dsp`, `encoding`, `completed`, `failed`), `progress_pct`, `stage_timings` (JSONB), `cancel_requested` (BOOL), `error_message`, `started_at`, `finished_at`, `created_at`, `updated_at`; **partial unique index** `ix_jobs_active_separate_stems_per_track` blocking duplicate active `separate_stems` jobs |
| `track_stems` | `id` (UUID PK), `track_id` (FK `tracks` CASCADE), `model_name`, `stem_name`, `file_key`, `rms_db`, `created_at`; `UNIQUE(track_id, model_name, stem_name)` |
| `renders` | `id` (UUID PK), `track_id` (FK `tracks` CASCADE), `render_hash` (UNIQUE), `remix_plan` (JSONB), `engine_version`, `status`, `output_file_key`, `error_message`, `created_at` |
| `remixes` | `id` (UUID PK), `track_id` (FK `tracks` CASCADE), `render_id` (FK `renders` CASCADE), `mode`, `prompt_text`, `intent` (JSONB), `rule_traces` (JSONB), `created_at` |
| `presets` | `id` (UUID PK), `name` (UNIQUE), `description`, `kind` (`adaptive` \| `fixed`), `is_system` (BOOL DEFAULT FALSE), `intent` (JSONB), `remix_plan` (JSONB), `created_at` |
| `prompt_examples` | `id` (UUID PK), `prompt_text` (UNIQUE), `intent` (JSONB), `language`, `embedding` (`Vector(384)`), `embedding_model`, `created_at` |

**Migration History:**
- `0001_tracks_and_jobs` → `0002_track_stems` → `0003_renders_remixes_presets` (5 system presets) → `0004_nightcore_preset` (+1) → `0005_prompt_examples` → `0006_studio_presets` (+7) → `0007_youtube_presets` (+2, total 15 system presets).

---

## 4. Complete REST & SSE API Inventory

From `backend/app/api/routes/`:

| Method & Path | Purpose |
|---|---|
| `GET /api/health` | Checks Postgres, `pgvector`, Redis, `ffmpeg`, and Redis `gpu_worker` heartbeat |
| `GET /api/ambience` | Lists `.flac`/`.wav` ambience loops in `assets/ambience/` |
| `GET /api/presets` | Lists system + custom presets (`is_system DESC, name ASC`) |
| `POST /api/presets` | Creates custom `adaptive` (`intent`) or `fixed` (`remix_plan`) preset (`201`) |
| `DELETE /api/presets/{preset_id}` | Deletes custom preset (`403` for `is_system=True`) |
| `POST /api/tracks/upload` | Multipart upload (`.mp3/.wav/.flac/.m4a/.opus/.ogg`, max 100 MB / 12 min), SHA-256 dedupe (`200`), or enqueue `analyze` (`202`) |
| `GET /api/tracks` | Lists all tracks with stems |
| `GET /api/tracks/{track_id}` | Track metadata + `song_dna` + `waveform_peaks` + `stems` |
| `PATCH /api/tracks/{track_id}/bpm` | Updates `song_dna["bpm"]` (`30–300`) |
| `POST /api/tracks/{track_id}/separate` | Returns `200` if cached, `409` if active job exists, or `202` on `gpu` queue |
| `GET /api/tracks/{track_id}/audio` | HTTP `206` byte-range audio streaming |
| `DELETE /api/tracks/{track_id}` | Deletes track + files (`409` if job active) |
| `POST /api/tracks/{track_id}/plans` | Resolves `preset_id` (with optional `spatial_mode`/`spatial_8d`), `intent`, or `prompt` into `{ remix_plan, intent, rule_traces, ... }` without rendering |
| `POST /api/tracks/{track_id}/remixes` | Returns `200` on `render_hash` hit or enqueues `render_remix_job` (`202`), supports `preview=true` (30 s loudest window) |
| `GET /api/tracks/{track_id}/remixes` | Lists remixes for a track |
| `GET /api/remixes/{remix_id}` | Returns remix + render details |
| `DELETE /api/remixes/{remix_id}` | Deletes remix (and unreferenced render/file; `409` if job active) |
| `GET /api/remixes/{remix_id}/audio` | HTTP `206` FLAC streaming or `?format=flac\|wav\|mp3&bitrate=192k\|320k&download=1` |
| `GET /api/jobs/{job_id}` | Job snapshot (`status`, `stage`, `progress_pct`, `stage_timings`) |
| `POST /api/jobs/{job_id}/cancel` | Sets `cancel_requested=true` |
| `GET /api/jobs/{job_id}/events` | SSE live job stream |

---

## 5. Audio DSP Engine (`ENGINE_VERSION = "0.5.0"`) & 15 System Presets

### Signal Chain (`backend/app/audio/render.py`)
`on_progress` emits monotonic updates: `10% loading` → `25% tempo_pitch` → `45% tone_stereo` → `60% modulation_delay` → `72% reverb_spatial` → `82% ambience` → `90% mastering` → `96% saving`:
1. **Source / Stem Bus Split:** Unity stem gains bypass Demucs stems completely; non-unity or `4D`/`8D` with cached stems splits `vocals+other` (panned) from `drums+bass` (centered).
2. **Time & Pitch:** `soxr` VHQ varispeed or `pedalboard.time_stretch(high_quality=True)` with `storage/layers/` FLAC cache.
3. **Tone / Lo-Fi / Drive:** `pedalboard` HPF, LPF (`400–20000 Hz`), low-shelf bass boost, 1.5 kHz `PeakFilter` mid bump, parallel `Distortion` (`drive_db` blended ~30% wet), optional `Bitcrush`.
4. **Modulation & Delay:** High-passed (`>150 Hz`) `pedalboard.Chorus`, then parallel band-passed (`250–4500 Hz`) `pedalboard.Delay` with padded tail.
5. **Abbey Road Reverb:** Wet-only send (`pre_delay_ms` → HPF → LPF → `pedalboard.Reverb` or `Convolution` when IR exists) with padded tail.
6. **Spatial & Mid/Side Stereo:** `Off | Wide | 4D | 8D` bar-locked equal-power panning + behind-the-head darkening, followed by Mid/Side width (`0.0–1.6`) and 4th-order Butterworth high-pass on the Side channel (`mono_below_hz`).
7. **DJ Motion:** `_apply_filter_sweep` (smoothstep 4th-order Butterworth low-pass intro/outro fade) and `_apply_sidechain_pump` (BPM-synced periodic beat-ducking envelope).
8. **Ambience Mixer:** Crossfaded (`2–4 s` equal-power) `-23 LUFS` loops (`light_rain`, `vinyl_crackle`, `night_ambience`, `cafe_hum`) mixed at `relative_db`.
9. **Mastering & Export:** `pyloudnorm` gain toward `-14.0 LUFS` + 4× oversampled `-1.5 dBTP` true-peak ceiling (no `pedalboard.Limiter`), written as 24-bit FLAC (on-demand `ffmpeg` export to `WAV 24-bit`, `MP3 320k/192k`).

### 15 Built-in System Presets (`backend/app/audio/adaptive.py`)
| # | Preset (`style`) | Key Adaptive Behavior |
|---|---|---|
| 1 | `Slowed + Reverb` (`slowed_reverb`) | `~0.85x` varispeed (65 BPM floor), Abbey Road reverb (`250–550 Hz` HPF scaled by `b`), drum/bass/vocal-attenuated wet, warm LPF (`7.8–10.5 kHz`) |
| 2 | `Lo-Fi Chill` (`lofi`) | Warm LPF (`4.5–6.2 kHz`), tape wobble chorus, `+3.5 dB` drive, `20–26%` room reverb |
| 3 | `Instrumental Only` (`instrumental`) | `stems.vocals = 0.0` |
| 4 | `Speed Up` (`speed_up`) | `1.08–1.18x` (165 BPM cap), `+1.5..+2.5 dB` bass compensation, minimal reverb |
| 5 | `Gentle Headphone Reverb` (`custom`) | Original `1.0x` tempo, `headphone_light` Abbey Road reverb |
| 6 | `Nightcore` (`nightcore`) | `1.15–1.28x` (175 BPM cap), short `4–8%` reverb, `+1.0..+2.0 dB` bass compensation |
| 7 | `In Another Room` (`another_room`) | `800–950 Hz` LPF, narrow `0.50` width, short room reverb, `+2.5..+3.5 dB` bass |
| 8 | `Underwater` (`underwater`) | `480–540 Hz` LPF, `0.95x` drift, dark hall reverb, modulation swirl |
| 9 | `Old Radio` (`old_radio`) | `300–3400 Hz` bandpass, `+4.5 dB` 1.5 kHz bump, `+6 dB` drive, pure mono |
| 10 | `Late Night Drive` (`late_night_drive`) | `0.86–0.88x`, `6s` intro DJ sweep (`450 Hz`), `1.25` wide stereo, hall reverb, `1/4` delay, `light_rain` |
| 11 | `Sad / Heartbreak` (`sad_heartbreak`) | Ultra-slowed `0.78–0.82x`, cathedral/hall tail, dotted `1/8` delay |
| 12 | `Gym / Bass Boost` (`gym_bass`) | `1.04–1.14x`, `+2.5..+4.5 dB` bass, `+4 dB` drive, mono sub-bass (`<120 Hz`) |
| 13 | `Vocal Focus` (`vocal_focus`) | `vocals=1.18`, `drums=0.72`, `bass=0.85`, slapback delay (`95 ms`), light reverb |
| 14 | `Phonk / Drift` (`phonk_drift`) | `0.92x` slowdown, `+7.0..+8.5 dB` bass, `+9 dB` drive, mono sub-bass, tight dark room |
| 15 | `Club / DJ Edit` (`club_dj`) | `1.04x` lift, intro/outro DJ sweeps (`6s/5s`), `28%` BPM sidechain pump, `1.18` wide stereo |

---

## 6. AI Orchestration, Hinglish RAG & Evaluation

- **RAG Dataset:** `94` curated examples (`48` English + `46` Hinglish) in `prompt_examples`, embedded via `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` on CPU (`Vector(384)`).
- **LangGraph `StateGraph` (`backend/app/ai/graph.py`):** `normalize_node -> retrieve_rag_node -> groq_parse_node -> (conditional) offline_fallback_node`.
- **Composable `custom` Composer & Repair:** Supports `muffle`, `delay_feel`, `wobble`, `warmth_drive`, and `stereo_feel` dials (`repair.py` clamps/sanitizes invalid values and silently drops placeholder ambience like `"none"`). Users can save any AI-generated `Intent` as a reusable `adaptive` preset in 1 click.
- **Verified Benchmarks (`docs/benchmarks.md`):**
  - **RTX 4070 Demucs `htdemucs --segment 7`:** `3.03 – 7.88 s` wall-clock, `0.82 – 1.11 GB` peak VRAM on full 2–4.5 min `.opus` songs.
  - **CPU DSP Pass:** `2.27 – 6.25 s` per full track.
  - **50-Prompt Eval:** `49 / 50 (98.0%)` Live Groq + RAG (`openai/gpt-oss-20b`), `49 / 50 (98.0%)` Offline Fallback (`50/50` strict schema valid).
  - **Blind A/B Gate (`Jhol`):** Listener blindly preferred adaptive (`A.flac`) over static hall (`B.flac`).

---

## 7. Frontend Capabilities & Current Limitations

- **Components (`frontend/src/components/`):** `UploadForm`, `TrackList`, `WaveformPlayer` (LUFS-matched `Original ↔ Remix` A/B with tempo-aligned seeking), `RemixStudioPanel` (`Presets` with `Off|Wide|4D|8D` selector, `AI Prompt` with RAG matches + `Save as Preset`, `Knobs` with ~20 controls + `Reset` + `<InfoTip />`), `RemixHistoryList` (1-line active FX summary + `FLAC / WAV / MP3 320k / MP3 192k` dropdown), `SongDnaPanel` (1-click BPM candidate override + `<InfoTip />`), `JobStatusBar` (smooth per-stage SSE progress).
- **Honest UI Limitation:** Despite `v1.1e` dark-studio polish, the layout is still close to a dense developer wireframe (~20 open sliders in the `Knobs` tab) and needs a dedicated studio UI redesign once features are frozen.

---

## 8. Proposed Next Features (`v1.2b+` — For Reviewer Critique & Prioritization)

1. **Section-Aware Effects via `all-in-one-infer`:** Reuse cached Demucs stems on RTX 4070 to extract improved BPM/beats/downbeats + structural segments (`intro/verse/chorus/outro`) → display waveform region markers and automate dry-verse-to-wide-chorus transitions (vs. simpler energy-following automation).
2. **Synced Lyrics / CC via `faster-whisper` (`large-v3-turbo`):** Run on cached `vocals.flac` stem (English/Hindi/Urdu/Punjabi), scale timestamps to remixes via `t_remix = t_orig / tempo_ratio`, with optional Groq Romanized Hinglish pass.
3. **Live Web Audio Preview:** Real-time browser Web Audio API preview (EQ/filter/tempo) while dragging Knobs before triggering Python FLAC render.
4. **Feedback Nudge Buttons + User Taste Memory:** `Too muddy`, `Too slow`, `Vocals buried` buttons that auto-adjust the `RemixPlan` and persist user preference biases in Postgres.
5. **Recipe JSON Export / Import:** Shareable remix recipe JSON (`RemixPlan` + `seed` + `engine_version`, no copyrighted audio).
6. **Full Studio UI Redesign:** Hero waveform player, 15 presets grouped into 4 visual mood categories, collapsible Knobs accordions, and synced lyrics panel.

---

## 9. Specific Review Questions for Claude

1. Which of the 6 proposed `v1.2b+` items add genuine engineering/resume value vs. scope creep or Windows maintenance traps?
2. What architectural smells, hidden bugs, or scalability/reliability gaps do you see in the current `v1.2a` implementation?
3. For `all-in-one-infer` and `faster-whisper` on an **8 GB RTX 4070** alongside `demucs==4.1.0`, what VRAM, CUDA/cuDNN, or dependency-conflict pitfalls should we watch out for?
4. When is the right feature-freeze point to wrap WaveCraft and start **Product #1 (`SeatLock`: Java 21 + Spring Boot 3 + Postgres + Redis high-concurrency reservation engine)**?
