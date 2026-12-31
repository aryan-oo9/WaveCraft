<div align="center">
  <img src="frontend/public/brand/wavecraft-ribbon.png" alt="WaveCraft" height="44" />
  <h1>WaveCraft</h1>
  <p><strong>Studio-grade remixes without learning a DAW — local-first, song-adaptive, and built for how you actually listen.</strong></p>
  <p>
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.7" />
    <img src="https://img.shields.io/badge/FastAPI-0.168-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
    <img src="https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL pgvector" />
    <img src="https://img.shields.io/badge/Redis-RQ-DC382D?style=flat-square&logo=redis&logoColor=white" alt="Redis RQ" />
    <img src="https://img.shields.io/badge/Ollama-qwen3%3A4b-111827?style=flat-square" alt="Ollama qwen3:4b" />
    <img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" alt="GPL-3.0 License" />
  </p>
</div>

---

## Why WaveCraft Exists

Millions of listeners on YouTube and Instagram Reels gravitate toward alternate versions of tracks—*Slowed + Reverb, Sped Up, Lo-Fi Chill, Phonk, Nightcore, In Another Room*—because changing tempo, space, and tone completely reshapes a song's mood.

Full DAWs like FL Studio or Ableton have a steep learning curve for casual listeners, while free web converters apply blind one-size-fits-all filters, compress audio quality, clutter the screen with ads, and force you to upload private tracks to third-party clouds—with poor support for multilingual music or natural Hinglish requests. **WaveCraft** bridges that gap: it analyzes each track's real **Song DNA** first, separates its stems locally, and gives you 1-click adaptive presets, an offline English/Hinglish AI remix chat, and a full 43-control studio rack running privately on your own hardware.

---

## What You Can Do

- **Studio Workspace & Remix Collection:** Floating 4-tab layout (`Presets`, `Chat`, `Knobs`, `Info`), Song DNA & stem diagnostics, anchored `Upload Track` popover, safe delete on `Now Playing`, `Custom Remix` auto-numbering with `Rename` / `Delete`, flush `Loaded` / `Completed` edition strips, and a floating transport dock with `Original ↔ Remix` toggling and 3-state Loop (`Off` / `Once` / `Continue`).
- **15 Song-Adaptive Presets:** *Slowed + Reverb*, *Lo-Fi Chill*, *Instrumental Only*, *Speed Up*, *Gentle Reverb*, *Nightcore*, *In Another Room*, *Underwater*, *Old Radio*, *Late Night Drive*, *Sad / Heartbreak*, *Gym / Bass Boost*, *Vocal Focus*, *Phonk / Drift*, and *Club / DJ Edit*—each resolving dynamically to the track's BPM, bass ratio, and drum density.
- **Offline AI Remix Chat (`qwen3:4b`, English & Hinglish):** Ask for tweaks in plain English or Hinglish (*"thoda slowed aur dreamy reverb kar de"*, *"bass aur heavy"*). Changes apply as atomic, reversible recipe diffs with full thread history and undo/revert.
- **43-Control Hardware-Style DSP Rack & Recipe JSON:** Fine-tune **37 numeric knobs + 6 categorical modes** (Abbey Road wet-send reverb, BPM-synced filtered delay, chorus/wobble, 4D/8D stereo-preserving panning, DJ filter sweeps, sidechain pump, section-aware chorus boost, `-14 LUFS` true-peak mastering), or export/import validated Recipe JSON files (`<= 64 KB` cap + bounds clamping).
- **Demucs 4-Stem Separation & Structure Detection:** Extract cached 24-bit FLAC stems (`vocals`, `drums`, `bass`, `other`) with `HTDemucs` (`demucs 4.1.0`) and detect beats, downbeats, and `intro/verse/chorus/outro` sections via `all-in-one-infer`.
- **Multilingual Synced Lyrics (6 Kinetic Styles + Fullscreen):** `LRCLIB` official lyrics fetch, `faster-whisper` (`large-v3-turbo` / `large-v3`) vocal transcription across 25+ languages, batched Groq Hinglish/English translation, LRC/SRT import & export, and **6 visual styles** (`List`, `Focus`, `Bold Block`, `Typewriter`, `Karaoke Wipe`, `Dual Script`) with **Fullscreen mode** and scaled typography.
- **4 Pure-Code WebGL Visualizer Scenes:**
  - **Concert Stadium:** Reactive 3D liquid orb, 64-bar spectrum, spatial audio modes (`Off` / `Wide` / `4D` / `8D`), and stage moods.
  - **Midnight Highway v2:** Procedural metallic GT coupe, ruby LED light bar, 3 chase cameras + Auto, 4 moods, pooled traffic, underpasses/tunnels, and speed synced to tempo, energy, and playback rate.
  - **Rainy Cafe Window:** Pure GLSL procedural night street, 3-layer rain, and finger-traced glass lyrics with Devanagari support.
  - **Sunday Meadow:** Procedural plush cat, headphones, Walkman reel animation synced to playback rate, swaying grass tufts, daisies, butterflies, and ladybug.
  - Shared global controls (`Quality: Balanced/High`, `Lyrics Overlay`, `Fullscreen`, `Reduced Motion`, `Audio Reactivity`).
- **Live A/B Player & Multi-Job Queue Progress:** Instant `Original ↔ Remix` toggling with tempo-aligned seeking, real-time SSE `TapeReelToast` progress with `+N queued` multi-job tracking, lossless FLAC/WAV/MP3 (`320k`/`192k`) export, and content-addressed `.flac` caching with preview-only LRU/TTL eviction.

---

## How It Works Under the Hood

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

### Hard Engineering Problems Solved
- **3 Isolated Python Environments:** `all-in-one-infer` and `faster-whisper` (`ctranslate2` / cuDNN 9) have conflicting pins with `demucs 4.1.0`. Isolating them in `.venv_struct` and `.venv_lyrics` via `subprocess.Popen` keeps the main `.venv` API and workers dependency-clean.
- **8 GB VRAM Contention (`wavecraft:gpu_lease`):** A Redis `NX` + `TTL` mutex with atomic Lua release coordinates `qwen3:4b` chat turns and CUDA audio jobs so both never fight for VRAM on an 8 GB laptop GPU.
- **Zero Reasoning Leakage (`ThinkFilter`):** Native Ollama `/api/chat` (`think: false`) paired with a streaming `<think>...</think>` chunk filter keeps Qwen3 chain-of-thought out of user-facing chat replies.
- **Truthful Streamed Progress:** Rate-limited Demucs `tqdm` stderr capture (`>=2%` / `0.5s`) and `PROGRESS <pct> <step>` stdout parsing from `Popen` subprocesses replace coarse `20% → 100%` jumps with live SSE checkpoints.
- **43/43 DSP Parity & Safe Imports:** Shared `PARAMS`/`MODES` registries keep all 37 knobs and 6 modes aligned across `RemixPlan`, `recipe_ops.py`, `ChatStudio`, and `KnobsConsole`, while `import-recipe` strips unknown keys and clamps values to safe bounds.
- **Reliability & Concurrency:** Serialized `cpu` and `gpu` RQ workers, atomic `SELECT ... FOR UPDATE` `song_dna` sub-key merges (`update_song_dna`), guarded Redis GPU lease coordination between Demucs/Whisper/Structure and Ollama Chat, and multi-job frontend SSE tracking (`+N queued` tape-reel toast).
- **Cache Deduplication Without Disk Bloat:** Content-addressed `.flac` caching enables instant `Preview 30s` hits while preview-only LRU/TTL eviction and `DELETE /api/tracks/{id}` directory cleanup prevent unbounded storage growth.

### Tech Stack

| Layer | Technologies & Versions |
| --- | --- |
| **Frontend** | React `19.0`, TypeScript `5.7`, Vite `6.0`, Tailwind CSS `4.0`, `three` `0.188.0`, `lucide-react`, `wavesurfer.js` `7.8` |
| **Backend API & Workers** | FastAPI `0.168.4`, SQLAlchemy `2.1.10`, Alembic, Pydantic `2.14.4`, Redis `8.2.1`, RQ `3.1.0` |
| **Database** | PostgreSQL `16` + `pgvector` `0.5.1` (`384-d` multilingual embeddings) |
| **Audio & DSP** | `pedalboard` `0.9.26`, `librosa` `0.11.0`, `pyloudnorm` `0.2.0`, `soundfile` `0.14.0`, `soxr`, `mutagen` `1.48.1`, `ffmpeg` |
| **ML & AI** | `demucs` `4.1.0` (`torch 2.6.0+cu124`), `all-in-one-infer` `3.1.0`, `faster-whisper` `1.2.1`, Ollama `qwen3:4b`, `langgraph` `1.3.5`, `sentence-transformers` `6.3.0`, optional Groq |

---

## Local Quickstart

### Prerequisites
- **Python 3.11**, **Node.js 20+**, **Docker Desktop**, and **`ffmpeg`** on `PATH`
- **Ollama** installed locally (`ollama pull qwen3:4b`)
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

*(To enable structure detection and Whisper transcription, create isolated `.venv_struct` with `all-in-one-infer` and `.venv_lyrics` with `faster-whisper` + CUDA 12 cuBLAS/cuDNN.)*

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

## Verification

`98 passed` in `pytest -q`, `0 warnings, 0 errors` in `npx oxlint src`, clean `npx tsc --noEmit` & `tsc -b && vite build`.

---

## License

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) (required by Spotify `pedalboard`).
