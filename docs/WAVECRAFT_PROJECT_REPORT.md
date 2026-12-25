# WaveCraft — Technical Architecture & Engineering Report

> **Branch:** `feat/v1.4-ui` · **Head Commit:** `3dd6cde` (`113` total commits) · **Tags:** `v1.0-stable`, `v1.1.0`, `v1.3-stable`  
> **DSP Engine:** `ENGINE_VERSION = "0.6.0"` · **License:** `GPL-3.0` (required by Spotify `pedalboard`)

---

## 1. Project Overview & Problem Statement

WaveCraft is a **local-first, song-adaptive AI music remix studio** built as a desktop-focused web application with zero cloud Backend-as-a-Service (BaaS) dependencies. Instead of applying static, one-size-fits-all audio filters, WaveCraft extracts each song's **Song DNA** (BPM, musical key, integrated LUFS, true peak dBTP, dynamic range, spectral centroid, bass energy ratio, beat/downbeat grid, and structural sections) and adapts DSP parameters—such as tempo, Abbey Road reverb EQ/wetness, BPM-synced delay, sidechain pump, and section-aware chorus expansion—to the track's actual musical characteristics.

### Target Problem & Scope
- **Local-First Privacy & Zero Cloud Lock-in:** All audio decoding, Demucs stem separation, structure inference, Whisper transcription, DSP rendering, and conversational AI planning run locally on consumer laptop hardware.
- **Multilingual & Hinglish Support:** Supports English, Hindi, Urdu, Punjabi, Haryanvi, Tamil, and 20+ global languages in Whisper lyric transcription, plus **English and Hinglish** natural-language remix prompts (e.g., *"thoda slowed aur dreamy reverb kar de"*, *"bass aur heavy"*).
- **Hardware Envelope:** Designed and tuned for a Windows laptop with an Intel `i9-14900HX` CPU and an **NVIDIA RTX 4070 Laptop GPU (8 GB VRAM)**, with local Docker Compose backing **PostgreSQL 16 (`pgvector`)** and **Redis 7**.

---

## 2. Exact Tech Stack & Versions

### Frontend (`frontend/package.json`)
| Layer | Package / Tool | Version |
| --- | --- | --- |
| UI Framework | `react`, `react-dom` | `^19.0.0` |
| Language | `typescript` | `^5.7.2` |
| Build Tool | `vite`, `@vitejs/plugin-react` | `^6.0.5` / `^4.3.4` |
| Styling | `tailwindcss`, `@tailwindcss/vite` | `^4.0.0` |
| Icons & Audio | `lucide-react`, `wavesurfer.js` | `^0.468.0` / `^7.8.0` |
| Linter | `oxlint` | `^0.15.0` |

### Backend & Audio DSP (`.venv`, Python `3.11.9`)
| Layer | Package | Installed Version |
| --- | --- | --- |
| API & Validation | `fastapi`, `pydantic`, `uvicorn` | `0.168.4`, `2.14.4` (`>=0.32.0`) |
| Persistence | `SQLAlchemy`, `alembic`, `psycopg`, `pgvector` | `2.1.10`, `>=1.14.0`, `>=3.2.0`, `0.5.1` |
| Queue & Cache | `redis`, `rq` | `8.2.1`, `3.1.0` |
| Audio & DSP | `pedalboard`, `librosa`, `pyloudnorm`, `soundfile`, `soxr`, `mutagen` | `0.9.26`, `0.11.0`, `0.2.0`, `0.14.0`, `>=0.5.0`, `1.48.1` |
| AI / RAG | `langgraph`, `sentence-transformers` (`paraphrase-multilingual-MiniLM-L12-v2`), `httpx` | `1.3.5`, `6.3.0`, `>=0.27.0` |

### Isolated ML Environments & External Services
WaveCraft isolates conflicting PyTorch/CUDA/CTranslate2 dependency trees into **3 separate Python virtual environments**:
1. **`.venv` (API + CPU/GPU Workers + Demucs):** `torch 2.6.0+cu124`, `demucs 4.1.0` (HTDemucs 4-stem separation).
2. **`.venv_struct` (Structure Analysis Subprocess):** `torch 2.6.0+cu124`, `all-in-one-infer 3.1.0` (beats, downbeats, BPM, and `intro/verse/chorus/outro` segmentation).
3. **`.venv_lyrics` (Lyrics Transcription Subprocess):** `faster-whisper 1.2.1`, `nvidia-cublas-cu12 12.9.2.10`, `nvidia-cudnn-cu12 9.29.0.40` (`large-v3-turbo` / `large-v3`, `float16` / `int8_float16`).
4. **Local LLM:** **Ollama** native `/api/chat` running **`qwen3:4b`** (`OLLAMA_NUM_CTX=4096`, `OLLAMA_KEEP_ALIVE=2m`, `think: false`).
5. **Optional Cloud & Public Metadata:** **Groq** (`openai/gpt-oss-20b` fallback/romanization), **LRCLIB** (`lrclib.net/api/search`, no key required), and **iTunes Search API** (cover art & album/year/genre enrichment).

---

## 3. System Architecture & Data Flow

```mermaid
flowchart LR
    UI["React 19 Studio UI\n(Vite + Tailwind v4)"] -->|REST + SSE| API["FastAPI API\n(No torch/demucs)"]
    API -->|SQL + pgvector| PG[("PostgreSQL 16\n+ pgvector")]
    API -->|Enqueue + Pub/Sub| RD[("Redis 7\nQueues + GPU Lease")]
    RD -->|cpu queue| CPU["RQ CPU Worker\n(librosa, pedalboard)"]
    RD -->|gpu queue| GPU["RQ GPU Worker\n(HTDemucs + Subprocesses)"]
    GPU -->|subprocess Popen| VS[".venv_struct\n(all-in-one-infer)"]
    GPU -->|subprocess Popen| VL[".venv_lyrics\n(faster-whisper)"]
    API -->|POST /api/chat| OL["Ollama Local LLM\n(qwen3:4b)"]
    API -.->|optional| EX["Groq / LRCLIB / iTunes"]
```

### Redis GPU Lease & 8 GB VRAM Protection (`backend/app/services/gpu_lease.py`)
Running `qwen3:4b` alongside CUDA audio models (`HTDemucs`, `all-in-one-infer`, `faster-whisper`) on an 8 GB VRAM laptop GPU risks CUDA Out-Of-Memory crashes if both run concurrently. WaveCraft coordinates GPU access using a distributed Redis mutex (`GPU_LEASE_KEY = "wavecraft:gpu_lease"`):
- **Workers (`gpu_worker_lease`, TTL `600s`):** Acquired around `separate_track_stems`, `analyze_structure_from_stems`, and `transcribe_vocals_from_stems`.
- **Chat LLM (`acquire_chat_llm_lease`, TTL `45s`):** Non-blocking acquire (`wait_sec=0.0`); if a GPU audio job holds the lease, `/api/llm/health` reports `gpu_busy: true` and chat turns return a structured `gpu_busy` status instead of crashing VRAM.
- **Atomic Release:** Uses a Redis Lua script (`_RELEASE_LUA`) checking `GET == owner` before `DEL`, and `separation.py` explicitly moves the Demucs model to CPU, deletes tensors, runs `gc.collect()`, and calls `torch.cuda.empty_cache()`.

### Database Schema Summary (`backend/app/db/models.py`, Alembic `0001`–`0008`)
12 PostgreSQL tables managed via 8 Alembic migrations:
- **Core Audio:** `tracks`, `jobs`, `track_stems`, `renders`, `remixes`, `presets`.
- **AI & RAG:** `prompt_examples` (`pgvector` 384-dim embeddings), `chat_threads`, `recipe_versions`, `chat_messages`.
- **Taste Memory:** `taste_events`, `taste_preferences`.
- **Cascade Integrity:** `jobs`, `track_stems`, `renders`, `remixes`, `chat_threads`, and `taste_preferences` all enforce `ForeignKey("tracks.id", ondelete="CASCADE")`.

---

## 4. Core Subsystems (Implemented & Working)

### Audio Analysis Pipeline (`analyze`, `backend/app/audio/analysis.py`)
Decodes uploaded audio (via `soundfile` or `ffmpeg` fallback), extracts BPM/tempo candidates/onset density/beat grid (`librosa`), musical key, integrated LUFS (`pyloudnorm`), oversampled `4×` true peak dBTP (`soxr`), spectral centroid, bass energy ratio, dynamic range, 30s highest-energy `preview_start_sec`, 600-point waveform peaks, and embedded cover/ID3 tags (`mutagen`). Emits real checkpoints (`10%`, `28%`, `52%`, `72%`, `88%` iTunes cover enrichment, `100%`).

### Stem Separation (`separate`, `backend/app/audio/separation.py`)
Runs `HTDemucs` (`demucs 4.1.0`) on CUDA with automatic segment-size OOM backoff (`7s → 5s → 3s → CPU`), writing 4 24-bit FLAC stems (`vocals`, `drums`, `bass`, `other`). Captures Demucs `tqdm` stderr via `_DemucsTqdmCapture`, rate-limiting Redis progress emits to `20→82%`, followed by per-stem FLAC save checkpoints (`85%`, `89%`, `93%`, `97%`, `100%`).

### Structure Analysis (`analyze_structure`, `backend/app/audio/structure.py`)
Invokes `.venv_struct` (`spike/verify_structure.py`) via `subprocess.Popen` on the 4 cached stems, streaming `PROGRESS <pct> <step>` lines (`12%` model load, `25%` stem WAV prep, `40%` All-In-One inference, `85%` finalizing, `92%` saving beats/sections, `100%`) into Postgres + Redis pub/sub.

### Lyrics Engine (`backend/app/audio/lyrics.py`)
- **Tier 1 (LRCLIB):** Cleans filename junk (`clean_track_title`), queries `lrclib.net/api/search` (with title-only fallback) enforcing `±5.0s` duration matching, and parses `[mm:ss.xx]` timestamps.
- **Tier 2 (`faster-whisper`):** Runs `.venv_lyrics` (`spike/verify_lyrics.py`) via `subprocess.Popen` on `vocals.flac`, detecting language on the loudest 30s vocal window, streaming real per-segment progress (`25 + 60 * (seg.end / duration)` → `25→85%`, `88%` cue alignment, `100%`), and chunking word timestamps into readable cues (`chunk_segments_to_cues`).
- **Additional Features:** `.lrc` paste/import, `.lrc`/`.srt` export, sync offset adjustment (`PATCH /api/tracks/{id}/lyrics/offset`), remix tempo-ratio timeline scaling, and batched Groq romanization/English translation.

### DSP & Preset Engine (`backend/app/audio/render.py`, `adaptive.py`, `remix.py`)
- **15 System Presets:** `Slowed + Reverb`, `Lo-Fi Chill`, `Instrumental Only`, `Speed Up`, `Gentle Reverb` (`Gentle Headphone Reverb`), `Nightcore`, `In Another Room`, `Underwater`, `Old Radio`, `Late Night Drive`, `Sad / Heartbreak`, `Gym / Bass Boost`, `Vocal Focus`, `Phonk / Drift`, and `Club / DJ Edit`.
- **Full 43-Control DSP Parity:** **37 numeric knobs + 6 categorical modes** (`time_mode`, `reverb_profile`, `spatial_mode`, `ambience_name`, `filter_sweep`, `section_aware`) verified in exact parity across `RemixPlan`, `recipe_ops.py`, `chat_service.py`, `ChatStudio.tsx`, and `KnobsConsole.tsx`.
- **DSP Chain:** Stem mixing, varispeed or pitch-locked time-stretching, tone/EQ + warm drive + bitcrush, mid/side stereo width + mono sub-bass, chorus/wobble, BPM-synced filtered delay, Abbey Road reverb + 4D/8D stereo-preserving panner, DJ intro/outro filter sweeps, BPM sidechain pump, section-aware chorus boost, seamless ambience mixing, and `-14 LUFS` true-peak loudness normalization. Exports to FLAC, WAV, MP3 `320k`, or MP3 `192k`.

### AI Remix Studio, RAG & Recipe Import (`chat.py`, `chat_service.py`, `recipe_ops.py`)
- **Conversational Planning:** Uses Ollama `qwen3:4b` with top-level `think: false` + streaming `ThinkFilter` (`<think>...</think>` stripper) to emit atomic `Op` / `ModeOp` JSON edits applied deterministically by `recipe_ops.py`, keeping full `RecipeVersion` undo/revert history and thread message persistence.
- **RAG & Offline Fallback:** `pgvector` `prompt_examples` with `sentence-transformers` multilingual embeddings + LangGraph/Groq/offline deterministic fallback for single-shot planning.
- **Validated Recipe JSON Import (`POST /api/chat/threads/{thread_id}/import-recipe`):** Accepts JSON or multipart `.json` (`<= 64 KB`), strips unknown keys, clamps numeric DSP values to `RemixPlan` bounds, defaults missing keys for older schema exports, and persists a new `RecipeVersion` (`source="import"`) directly into the chat thread.

### Real-Time Job Streaming & Caching/Storage (`jobs.py`, `cache.py`, `preview_cache.py`)
- **SSE Progress:** `/api/jobs/{job_id}/events` subscribes to Redis pub/sub (`job:{job_id}:events`) before reading the initial DB snapshot so zero events are dropped, with a `15s` DB fallback heartbeat.
- **Content-Addressed Renders + Preview Eviction:** `compute_render_hash` deduplicates identical renders into `remixes/<track_id>/<render_hash>.flac`. `preview_cache.py` enforces `MAX_PREVIEW_CLIPS = 25` and `PREVIEW_TTL_DAYS = 7` on `preview=True` renders only (on API startup and post-preview completion), leaving full remixes untouched.
- **Full Track Delete Cleanup:** `DELETE /api/tracks/{track_id}` cascades all DB rows and removes `file_key`, `cover_key`, `stem_keys`, plus `tracks/<id>/`, `stems/<id>/`, `layers/<id>/`, and `remixes/<id>/` directories from disk.

---

## 5. Frontend & UI Architecture

WaveCraft's UI (`frontend/src/`) uses a locked `h-dvh overflow-hidden` desktop studio shell combining a **matte obsidian** (`#050607` / `#08090c` / `#0a0b0f`) workspace with **shared frosted-glass floating chrome** (`FrostedGlassSurface.tsx`) and **single-source 15-preset dynamic theming** (`presetVisuals.ts`):

- **Top Floating Nav Pill (`App.tsx`):** Fixed viewport-centered pill (`WaveCraftLogo` + `WaveCraftWordmark` with accent-synced SVG triangles + `Studio | Lyrics | Visualizer` switcher) that stays locked in position when the left sidebar collapses.
- **`LibrarySidebar.tsx`:** Collapsible left rail (`256px` / `68px`) with S-curve edge morph, live search, `ALL SONGS` list, popout Play/Pause button, and portal-rendered `⋮` → `Delete track?` confirmation popover.
- **`PresetsStudio.tsx`:** 2-page `4×2` `.webp` poster carousel (floating SVG chevrons, pagination dots, non-passive wheel & keyboard paging), frosted Row-1 state-aware actions (`Fetch Info`, `Analyze / Re-analyze Structure`, `Separate Stems / Stems Cached ✓`), Row-2 overrides (`Spatial`, `Ambience`, `BPM`), and hero `object-top` Right Inspector with ephemeral inline `Preview 30s` player.
- **`ChatStudio.tsx`:** Matte-obsidian conversational AI studio with solid `+` Recipe JSON import and solid `↑` Send buttons (`strokeWidth={2.75}`), streaming assistant replies, and interactive `RecipeCard` diffs.
- **`KnobsConsole.tsx`:** Hardware-style rotary dial rack (`RotaryKnob` with 3D bevel crescents, self-lit diamond pointers, horizontal drag, double-click reset) exposing all 37 numeric knobs + 6 modes.
- **`SongDnaPanel.tsx` (`Info`):** Editorial matte-obsidian Song DNA dashboard with stem RMS bars and contour-wave metric tiles.
- **`RemixSleeveDeck.tsx`:** Flush full-height right sidebar with fanned `3:4` remix sleeves (reusing preset `.webp` posters or mood silk-wave for custom mixes), 3D flip Recipe back-face, scrollable `All Editions` with mini thumbnails, and anchored speech-bubble delete popover.
- **`FloatingTransportDock.tsx` & `TapeReelToast.tsx`:** Frosted bottom player bar with protruding `MiniDiscProgress`, `SectionProgressBar`, and `WaveVolumeBar`, paired with a reel-to-reel `TapeReelToast` displaying live stage steps and tweened `%` progress.
- **`LyricsPanel.tsx`:** Dedicated `Lyrics` view with LRCLIB fetch, Whisper language/model selector, `.lrc` import/export, sync offset controls, and tempo-scaled auto-scrolling cues.

---

## 6. Engineering Challenges, Solutions & Trade-offs

1. **Three Isolated Python Venvs via `Popen` Subprocesses:** `all-in-one-infer` (`natten`/dependency pins) and `faster-whisper` (`ctranslate2`/cuDNN 9) conflicted with `demucs 4.1.0`. Isolating them in `.venv_struct` and `.venv_lyrics` and invoking them over `subprocess.Popen` kept the main API/worker environment stable at the cost of a small cold-start subprocess overhead.
2. **8 GB VRAM Contention Between Ollama & CUDA Audio Models:** Running `qwen3:4b` concurrently with `HTDemucs` or `Whisper` risks OOM. A Redis NX+TTL mutex (`wavecraft:gpu_lease`) with Lua atomic release + explicit Demucs CPU offload guarantees mutually exclusive GPU ownership.
3. **Preventing Qwen3 Reasoning Leaks in Chat Replies:** `qwen3:4b` occasionally emitted chain-of-thought text even with `think: false`. Pairing native `/api/chat` (`think: false`) with a streaming chunk-boundary `ThinkFilter` prevented `<think>` leakage without switching to a larger model.
4. **Replacing `20% → 100%` Job Jumps with Real Streamed Progress:** Coarse ML steps made `TapeReelToast` stall at `20%`. Capturing Demucs `tqdm` stderr (rate-limited to `>=2%` / `0.5s`) and streaming `PROGRESS <pct> <step>` from `Popen` subprocesses gave truthful progress across all 5 background job types.
5. **Content-Addressed Caching vs. Ephemeral Preview Bloat:** Hashing `preview=True` into `compute_render_hash` enabled instant `Preview 30s` cache hits, but accumulated orphaned `.flac` previews. Adding `preview_cache.py` (`MAX_PREVIEW_CLIPS = 25`, `PREVIEW_TTL_DAYS = 7`) and `remixes/<id>/` folder cleanup in `delete_track` eliminated unbounded disk growth while preserving all full remixes.
6. **43/43 DSP Parity Without Drift:** Keeping 37 numeric knobs and 6 modes aligned across Python DSP, LLM prompts, API schemas, `ChatStudio`, and `KnobsConsole` required explicit `PARAMS`/`MODES` registries and deterministic `apply_ops` validation rather than free-form LLM JSON.
7. **Overflow-Safe Portal Popovers & Non-Passive Wheel Paging:** Scrollable sidebars clipped nested menus, and passive React `onWheel` listeners triggered browser overscroll/back-navigation. Using `createPortal(..., document.body)` with `getBoundingClientRect()` auto-flipping and a native `{ passive: false }` wheel listener with accumulator + `320ms` cooldown solved both cleanly.

---

## 7. Verified Metrics & Current Limitations

### Latest Verified Checks (`feat/v1.4-ui`)
- **Backend Test Suite (`pytest -q`):** **`94 passed, 3 warnings`** in `14.62s` (0 failed, 0 skipped).
- **Frontend Linter (`npx oxlint src`):** **`0 warnings, 0 errors`** across `38` files.
- **Frontend Build (`npm run build` / `tsc -b && vite build`):** Passed cleanly (`dist/assets/index-DMza0KMU.js`, `552.12 kB`).

### Honest Current Limitations (Not Yet Finished)
- **Phase 6 `Visualizer` Tab:** Currently a placeholder card in `frontend/src/App.tsx` (`"Visualizer & Spatial Orbit — coming next"`).
- **`LyricsStage` Redesign:** Uses the existing `frontend/src/components/LyricsPanel.tsx` wireframe styling rather than a redesigned full-stage matte-obsidian lyrics canvas.
- **Formal AI Eval Benchmarks:** The `v1.0a` 40-prompt eval harness exists for single-shot planning, while multi-turn `qwen3:4b` Hinglish conversational accuracy has been manually verified rather than scored by an automated multi-turn benchmark suite.
- **Taste Memory SQL Promotion:** `taste_events` and `taste_preferences` tables exist in Postgres, but cross-session automatic taste promotion into system prompts is not yet surfaced in the UI.
- **Frontend Bundle Splitting:** Vite build emits a standard chunk-size notice (`> 500 kB` single JS bundle) that has not yet been code-split with dynamic imports.
