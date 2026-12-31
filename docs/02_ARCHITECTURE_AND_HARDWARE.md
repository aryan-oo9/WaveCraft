# WaveCraft — 02: System Architecture, Tech Stack & Hardware Constraints (v2.0 Locked)

## 1. Local-First Philosophy & Hardware Profile
Everything runs **100% locally** during development: PostgreSQL (`pgvector/pgvector:pg16`) and Redis (`redis:7-alpine`) run in `docker-compose.yml`, while FastAPI and the Python GPU/CPU workers run natively on Windows to avoid WSL2/Docker CUDA passthrough friction.

- **CPU:** Intel Core i9-14900HX
- **GPU:** NVIDIA GeForce RTX 4070 Laptop GPU (**8 GB VRAM**)
- **Storage:** Local SSD

### Critical Windows & Hardware Constraints
1. **8 GB VRAM Ceiling (Single-Job `gpu` Worker):**
   - Pin `demucs==4.1.0` (no `torchaudio` dependency for inference) with `--segment 7` (default settings can peak ~7 GB VRAM, risking OOM when Windows display uses VRAM).
   - Wrap Demucs in CUDA OOM retry (smaller segment size) with clean CPU fallback.
   - Measure real VRAM and runtime during **`v0.0` Spike**—all timings in planning docs are targets until recorded in `docs/benchmarks.md`.
2. **Guarded Local VRAM Coordination (`wavecraft:gpu_lease`):**
   - Local Ollama (`qwen3:4b`) and CUDA audio jobs (`HTDemucs`, `all-in-one-infer`, `faster-whisper`) share the 8 GB VRAM budget via a Redis `NX` + `TTL` mutex (`wavecraft:gpu_lease`, atomic Lua release).
   - `gpu_worker_lease` waits up to `45s` for any active Chat turn to finish and only calls `OllamaProvider.unload_sync()` when the GPU worker owns the lease (or no valid lease is held).
   - If a GPU worker holds the lease during a Chat turn (`acquire_chat_llm_lease` returns `False`), `chat.py` emits a clean retryable `gpu_busy` SSE error instead of loading `qwen3:4b` on top of an active CUDA audio job.
   - Always paired with a **deterministic offline keyword-rule fallback** and optional Groq translation/romanization.
3. **Windows Encoding & Binary Hygiene:**
   - Always run Python with `PYTHONUTF8=1` (prevents `cp1252` crashes on Devanagari/Gurmukhi track titles).
   - Store files by UUID on disk; send RFC 5987 `filename*` headers for downloads.
   - Check `ffmpeg` on `PATH` and CUDA availability at startup and in `/api/health`.
   - **Never import `torch` inside the FastAPI API process**—workers publish heartbeats with GPU status to Redis, and `/api/health` reads from Redis.

---

## 2. System Architecture

```text
+-----------------------+    HTTP REST / SSE (Vite Proxy)    +------------------------+
|  React + TypeScript   | <--------------------------------> |     FastAPI Server     |
|  (WaveSurfer.js +     |                                    | (NO torch import;      |
|   Server Peaks)       |                                    |  validation, caching,  |
+-----------------------+                                    |  SSE snapshot+stream)  |
                                                             +-----------+------------+
                                                                         |
                                                +------------------------+------------------------+
                                                |                                                 |
                                                v                                                 v
                                     +---------------------+                          +-----------------------+
                                     | PostgreSQL 16       |                          | Redis 7               |
                                     | + pgvector          |                          | - RQ Queues:          |
                                     | (Alembic, 1 mig/    |                          |   `gpu` & `cpu`       |
                                     |  milestone)         |                          | - Worker Heartbeat    |
                                     +---------------------+                          | - Pub/Sub Progress    |
                                                                                      +-----------+-----------+
                                                                                                  |
                                           +------------------------------------------------------+
                                           |                                                      |
                                           v                                                      v
                             +---------------------------+                          +---------------------------+
                             | RQ `gpu` Worker (1 job)   |                          | RQ `cpu` Worker (1 job)   |
                             | SimpleWorker +            |                          | SimpleWorker +            |
                             | TimerDeathPenalty         |                          | TimerDeathPenalty         |
                             | - Demucs 4.1.0 (seg=7)    |                          | - librosa + pyloudnorm    |
                             | - Stem cache (.wav/.flac) |                          | - soxr VHQ / time_stretch |
                             | - OOM retry + CPU fallback|                          | - pedalboard + IR reverb  |
                             +---------------------------+                          | - Beat-synced 8D + mixer  |
                                                                                    +---------------------------+
```

### Adaptive Planning Flow (Shared Across Presets & Prompts)
```text
[One-Click Preset (style + intensity)] ──┐
                                         ├──▶ [Intent JSON] ──▶ [Deterministic Adaptive Engine] ──┐
[Prompt → LangGraph (Groq | Rules)]   ───┘                      (Intent + SongDNA → rules fired)  ├──▶ [Validated RemixPlan] ──▶ [Render & Cache]
[Manual Knobs (exact values)]         ────────────────────────────────────────────────────────────┘
```

---

## 3. Locked Technical Decisions

### Worker Queue: **RQ** (NOT ARQ, NOT Celery)
- **Why RQ:** Actively maintained; on Windows, a `SimpleWorker` subclass with `TimerDeathPenalty` runs one job at a time in-process so Demucs stays warm in memory without multiprocessing fork errors.
- **Why NOT ARQ:** Maintenance-only; `asyncio.to_thread` timeout cancels the coroutine *without* stopping the underlying GPU thread, risking concurrent OOM crashes.
- **Why NOT Celery:** Poor Windows support and unnecessary operational overhead.
- **Reliability & Concurrency:**
  - Two dedicated single-job queues (`gpu`, `cpu`) serialize heavy CUDA and DSP workloads. On worker startup, orphaned `running` or unqueued `pending` jobs are automatically marked `failed`.
  - **Atomic `song_dna` Sub-Key Merges (`update_song_dna`):** Every background worker (`analyze_track_job`, `separate_stems_job`, `analyze_structure_job`, `transcribe_lyrics_job`) and sync metadata/lyrics route (`fetch_official_lyrics`, `romanize_track_lyrics`, `enrich_track_metadata`) acquires `SELECT ... FROM tracks WHERE id = :id FOR UPDATE` with `populate_existing=True` only for the millisecond merge-and-commit step after slow work completes, preventing stale JSONB overwrites.
  - **Multi-Job Frontend SSE Tracking:** `App.tsx` + `FloatingToastStack.tsx` maintain an `EventSource` per active job in `activeJobs`, display `"Queued…"` when `status === "pending"` / `stage === "queued"`, and show a `+N queued` badge on `TapeReelToast` so concurrent jobs never drop earlier progress streams.
- **Visualizer WebGL Lifecycle:** All 4 pure-code scenes (`Concert Stadium`, `Midnight Highway` v2, `Rainy Cafe Window`, `Sunday Meadow`) are `React.lazy()`-loaded inside `VisualizerStage`, initialized with `antialias: false`, and fully disposed on scene switch or when Visualizer is toggled off.
- **SSE Delivery:** Subscribe to Redis Pub/Sub **first**, immediately emit a PostgreSQL snapshot of the current job state, then stream live events with periodic heartbeats (prevents dropped early messages).

### Complete DSP Pipeline Order (Pure Audio Engine — Zero FastAPI Coupling)
1. **Source Selection:** Separate with Demucs only if any stem gain `!= 1.0` (if all 4 gains are `1.0`, use original file directly—cleaner and instant).
2. **Stem Gains:** Mix `vocals`, `drums`, `bass`, `other`.
3. **Tempo / Pitch Layer (Cached Separately):**
   - `mode: "varispeed"` → Resample via **`soxr` VHQ** (cleanest audio; pitch derives strictly as $12 \times \log_2(\text{tempo\_ratio})$).
   - `mode: "stretch"` (preserve pitch) → **`pedalboard.time_stretch(high_quality=True)`** once on the mixed bus (avoid `ffmpeg atempo` for music; fall back to `pyrubberband` only if listening tests fail).
4. **EQ & Tone:** High-pass / low-pass / bass boost / optional bitcrush.
5. **Reverb:** `pedalboard.Reverb` for `headphone_light` and `room`; **`pedalboard.Convolution`** with openly licensed impulse responses (IR) for `hall` and `cathedral`. Always set `dry_level` explicitly, high-pass the reverb send (`150–300 Hz`), and pad tail samples so reverb never truncates abruptly.
6. **8D Spatial Surround:** Equal-power panning applied to `vocals` + `other` while keeping `drums` + `bass` centered; subtle darkening/level dip "behind" the head; cycle locked to musical bars: $f = \text{BPM} / (240 \times \text{bars})$.
7. **Ambience Layering:** Pre-normalized to `−23 LUFS`, scaled to `song_LUFS + relative_db`, random seeded start offset, added **after** tempo/reverb/8D.
8. **Loudness & True-Peak Ceiling (NO `pedalboard.Limiter`):**
   - Apply `pyloudnorm` loudness gain to `target_lufs`.
   - Measure **4× oversampled true peak** and pull gain down if peak exceeds **`−1.5 dBTP`** (prevents post-encode MP3 clipping).
9. **Storage Format:** Store all internal masters, stems, and cached renders as **FLAC** (zero MP3 padding drift, ~50% smaller than WAV); encode MP3 only on user download.

### Tech Stack Summary
| Layer | Pinned Stack |
|---|---|
| **Backend API** | Python 3.11, FastAPI, Uvicorn, Pydantic v2, SQLAlchemy 2.0, Alembic |
| **Database** | PostgreSQL 16 (`pgvector/pgvector:pg16`) |
| **Queue & Real-Time** | Redis 7 (`redis:7-alpine`), `rq`, Server-Sent Events (SSE) |
| **Audio / ML** | PyTorch (CUDA wheel index), `demucs==4.1.0`, `librosa`, `pyloudnorm`, `soxr`, `pedalboard`, `soundfile`, `ffmpeg` |
| **AI & Retrieval** | `LangGraph` (with real invalid/timeout → keyword fallback branch), `Groq` API (env-configured model), local CPU `paraphrase-multilingual-MiniLM-L12-v2` (`vector(384)`) for Hinglish few-shot prompt retrieval |
| **Frontend** | React 19, TypeScript, Vite (with dev proxy to FastAPI), Tailwind CSS v4, `WaveSurfer.js` (server peaks + duration) |
| **Testing & CI** | `pytest`, `httpx`, `ruff`, `oxlint`, GitHub Actions (GPU-free CI using synthetic golden-audio tests + recorded LLM fixtures) |
| **CLI** | `wavecraft render song.mp3 --style slowed` (shares exact render core as worker) |

---

## 4. Scalability & Performance Mechanisms
1. **One-Time Stem Cache:** `track_stems` keyed by `(track_id, model_name, stem_name)`. Skips Demucs on all subsequent remixes of that song.
2. **Layer Cache (Stretched Bus):** Cache time-stretched audio separately so tweaking reverb, EQ, or rain does not re-run `time_stretch`.
3. **Content-Addressable Render Cache:** `render_hash` hashes track content + canonical `RemixPlan` + `ENGINE_VERSION` + `stem_model` + SHA-256 of ambience & IR files used. Duplicate renders return `HTTP 200` immediately.
4. **Preview Window Support:** Core engine implements `render(plan, window=None)` from `v0.2b`, enabling fast 30-second loudest-section previews in `v0.3`.
5. **Storage Abstraction:** `StorageBackend` ABC (`LocalDiskStorage` now; drop-in S3/MinIO later).
