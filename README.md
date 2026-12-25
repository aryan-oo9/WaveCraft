# WaveCraft

**WaveCraft** is a local-first, song-adaptive AI music remix studio built for desktop web execution on consumer hardware. Instead of applying static filters, it extracts each track's **Song DNA** (BPM, key, LUFS, true peak, dynamic range, spectral centroid, bass ratio, beat grid, and structural sections) and adapts **43 DSP controls** (`37` numeric knobs + `6` categorical modes) via 15 studio presets, hardware-style rotary dials, or an English/Hinglish conversational AI assistant.

---

## Key Features

- **Song DNA & Structure Analysis:** Extracts BPM, musical key, integrated LUFS, 4× oversampled true peak dBTP, 600-point waveform peaks, embedded cover art (`mutagen`), iTunes metadata enrichment, and `intro/verse/chorus/outro` sections (`all-in-one-infer`).
- **4-Stem GPU Separation:** `HTDemucs` (`demucs 4.1.0`) with CUDA OOM segment backoff (`7s → 5s → 3s → CPU`) and cached 24-bit FLAC stems (`vocals`, `drums`, `bass`, `other`).
- **15 Adaptive Presets & 43-Control Studio Rack:** 15 system presets (*Slowed + Reverb*, *Lo-Fi Chill*, *Instrumental Only*, *Speed Up*, *Gentle Reverb*, *Nightcore*, *In Another Room*, *Underwater*, *Old Radio*, *Late Night Drive*, *Sad / Heartbreak*, *Gym / Bass Boost*, *Vocal Focus*, *Phonk / Drift*, *Club / DJ Edit*) plus a 37-knob / 6-mode `KnobsConsole` with Abbey Road wet-send reverb, BPM-synced filtered delay, chorus/wobble, 4D/8D stereo-preserving panning, DJ filter sweeps, sidechain pump, section-aware chorus boost, and `-14 LUFS` true-peak mastering.
- **Conversational AI Remix Studio (English + Hinglish):** Local **Ollama (`qwen3:4b`)** with `think: false` + streaming `ThinkFilter` emitting deterministic `recipe_ops` diffs, backed by `pgvector` RAG (`paraphrase-multilingual-MiniLM-L12-v2`), Groq fallback, thread version undo/revert, and validated **Recipe JSON Import** (`<= 64 KB`, unknown-key stripping, DSP bounds clamping).
- **Hybrid Synced Lyrics Engine:** Tier-1 `LRCLIB` official lookup + `.lrc` import/export, Tier-2 `faster-whisper` (`large-v3-turbo` / `large-v3`) vocal transcription with tempo-scaled cues, and batched Groq romanization/translation.
- **Real-Time Streaming & Storage Hygiene:** SSE job progress (`EventSource` + Redis pub/sub) with stage-by-stage `TapeReelToast` feedback, content-addressed `.flac` render caching, preview-only LRU/TTL eviction (`25` clips / `7` days), and full DB + disk cleanup on track deletion.

---

## System Architecture

```mermaid
flowchart LR
    UI["React 19 Studio UI\n(Vite + Tailwind v4)"] -->|REST + SSE| API["FastAPI API\n(Zero torch/demucs imports)"]
    API -->|SQL + pgvector| PG[("PostgreSQL 16\n+ pgvector")]
    API -->|Enqueue + Pub/Sub| RD[("Redis 7\nQueues + GPU Lease")]
    RD -->|cpu queue| CPU["RQ CPU Worker\n(librosa, pedalboard)"]
    RD -->|gpu queue| GPU["RQ GPU Worker\n(HTDemucs + Subprocesses)"]
    GPU -->|subprocess Popen| VS[".venv_struct\n(all-in-one-infer)"]
    GPU -->|subprocess Popen| VL[".venv_lyrics\n(faster-whisper)"]
    API -->|POST /api/chat| OL["Ollama Local LLM\n(qwen3:4b)"]
    API -.->|optional| EX["Groq / LRCLIB / iTunes"]
```

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React `19`, TypeScript `5.7`, Vite `6`, Tailwind CSS `4`, `lucide-react`, `wavesurfer.js` `7.8` |
| **Backend API & Workers** | FastAPI `0.168`, SQLAlchemy `2.1`, Alembic, Pydantic `2.14`, Redis `8.2`, RQ `3.1` |
| **Database** | PostgreSQL `16` + `pgvector` `0.5` (`384-d` multilingual embeddings) |
| **Audio & DSP** | `pedalboard` `0.9.26`, `librosa` `0.11`, `pyloudnorm` `0.2`, `soundfile` `0.14`, `soxr`, `mutagen` `1.48`, `ffmpeg` |
| **ML & AI** | `demucs` `4.1.0` (`torch 2.6.0+cu124`), `all-in-one-infer` `3.1.0`, `faster-whisper` `1.2.1`, Ollama `qwen3:4b`, `langgraph`, `sentence-transformers`, optional Groq |

---

## Local Quickstart

### Prerequisites
- **Python 3.11**, **Node.js 20+**, **Docker Desktop**, and **`ffmpeg`** on `PATH`
- **Ollama** installed locally with `ollama pull qwen3:4b`
- *(Optional)* NVIDIA CUDA GPU (tested on RTX 4070 Laptop 8 GB VRAM) and `GROQ_API_KEY` in `.env`

### 1. Infrastructure, Environment & Database
```powershell
copy .env.example .env
docker compose up -d --wait

py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e "backend[dev]"

$env:PYTHONUTF8 = "1"
cd backend
..\.venv\Scripts\python.exe -m alembic upgrade head
..\.venv\Scripts\python.exe -m app.ai.seed_examples
cd ..
```

*(For structure analysis and Whisper transcription, create isolated `.venv_struct` with `all-in-one-infer` and `.venv_lyrics` with `faster-whisper` + CUDA 12 cuBLAS/cuDNN.)*

### 2. Run API, Workers, Ollama & Frontend
```powershell
# Terminal 1: FastAPI API
cd backend; ..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# Terminal 2: CPU Worker (analysis + pedalboard DSP renders)
cd backend; ..\.venv\Scripts\python.exe -m app.workers.cpu_worker

# Terminal 3: GPU Worker (Demucs + structure/lyrics subprocesses)
cd backend; ..\.venv\Scripts\python.exe -m app.workers.gpu_worker

# Terminal 4: Ollama (local qwen3:4b)
ollama serve

# Terminal 5: Frontend Dev Server
cd frontend; npm ci; npm run dev
```

Open `http://localhost:5173`.

---

## Current Status & Verification

- **Verified Checks (`feat/v1.4-ui`):** `94 passed` (`pytest -q`), `0 warnings, 0 errors` (`npx oxlint src`), clean `tsc -b && vite build`.
- **Planned Next (Phase 6):** Full `Visualizer` frequency/spatial orbit canvas and `LyricsStage` matte-obsidian redesign (currently represented by the `Visualizer` placeholder view and `LyricsPanel`).

---

## License

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) (required by Spotify `pedalboard`).
