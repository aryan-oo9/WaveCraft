# WaveCraft — Song-Adaptive AI Remix Studio

**WaveCraft** is a local-first, song-adaptive audio remix engine and studio web app built for **RTX 4070 + CPU DSP** execution. Instead of letting an LLM guess raw Hz/dB values, WaveCraft extracts each song's **Acoustic DNA** (`librosa` + `pyloudnorm`), translates natural English or Hinglish prompts via **LangGraph + `pgvector` RAG** into a structured `Intent`, and deterministically resolves that `Intent` into a tailored `RemixPlan` with transparent `rule_traces`.

---

## Why WaveCraft Stands Out

- **Song-Adaptive DSP (Zero Hardcoded Presets):** Every preset and AI prompt adapts to each track's `BPM`, `bass_energy_ratio`, `onset_density`, `spectral_centroid_hz`, and `vocal_ratio`. High-bass tracks automatically get bass-protected reverb high-passing (`250–550 Hz`); busy drum tracks get tighter wet levels.
- **English + Hinglish AI Prompt Composer (`v1.0` / `v1.1d`):** Powered by **LangGraph**, **PostgreSQL `pgvector`** (`88` curated EN + Hinglish examples embedded with `paraphrase-multilingual-MiniLM-L12-v2`), **Groq** (`openai/gpt-oss-20b`), **Redis** intent caching, and a deterministic **offline fallback** (`98.0%` eval accuracy) when offline or rate-limited.
- **13 Studio Styles + Composable Hybrid Composer:** Includes *Slowed + Reverb*, *Lo-Fi Chill*, *Instrumental Only*, *Speed Up*, *Nightcore*, *In Another Room*, *Underwater*, *Old Radio*, *Late Night Drive*, *Sad / Heartbreak*, *Gym / Bass Boost*, *Vocal Focus*, plus composable `custom` dials (`muffle`, `delay_feel`, `wobble`, `warmth_drive`, `stereo_feel`) and 1-click **Save as Preset**.
- **Studio-Grade Audio Pipeline (`ENGINE_VERSION = 0.4.0`):**
  - **Demucs `htdemucs` (`4.1.0`)** 4-stem separation & caching on a dedicated single-job CUDA `gpu` worker (`~1.1 GB` peak VRAM).
  - **Abbey Road Reverb Trick:** `pre_delay_ms` + band-pass EQ (`HPF` + `LPF`) applied strictly to the wet reverb send with padded tails.
  - **Mid/Side Stereo & Spatial Modes:** `Off | Wide | 4D | 8D` with mono sub-bass (`<120 Hz`), BPM-synced filtered delay (`1/4`, `1/8`, `Dot 1/8`, `Slapback`), chorus/tape wobble, parallel warm drive, and `pedalboard.time_stretch` layer caching.
  - **Loudness-Matched A/B Player:** Instant `Original ↔ Remix` toggling with tempo-aligned seeking (`t_remix = t_original / tempo_ratio`), LUFS trim matching, 4× oversampled `-1.5 dBTP` true-peak ceiling, and `206` HTTP Range streaming + on-the-fly MP3 export.

---

## System Architecture

```mermaid
flowchart LR
    UI["React 19 + WaveSurfer.js\n(Presets · AI Prompt · Knobs · A/B)"] -->|/api/* + SSE| API["FastAPI API\n(Zero torch imports)"]
    API -->|Intent & RAG| LG["LangGraph Parser\n(Groq + Offline Fallback)"]
    LG -->|Cosine Top-4| PG[("PostgreSQL 16\n+ pgvector (384-d)")]
    API <-->|Intent Cache · Pub/Sub| RD[("Redis 7\nQueues + Cache")]
    RD -->|cpu queue| CPU["RQ CPU Worker\n(librosa · soxr · pedalboard)"]
    RD -->|gpu queue| GPU["RQ GPU Worker\n(Demucs 4.1.0 CUDA)"]
    CPU <-->|FLAC / Layers| ST[("Local Disk Storage\n+ assets/ambience")]
    GPU <-->|24-bit FLAC Stems| ST
```

---

## Verified Hardware & AI Benchmarks

Measured on **Intel Core i9-14900HX + NVIDIA RTX 4070 Laptop GPU (8 GB VRAM)** on Windows:

| Benchmark | Result | Details |
|---|---:|---|
| **Demucs `htdemucs --segment 7`** | **3.03 – 7.88 s** | `0.82 – 1.11 GB` peak CUDA VRAM across full 2–4.5 min `.opus` songs |
| **CPU DSP Render Pass** | **2.27 – 6.25 s** | `soxr` VHQ varispeed + Abbey Road reverb + `-14.0 LUFS` / `-1.5 dBTP` FLAC |
| **50-Prompt AI Eval (Live Groq + RAG)** | **49 / 50 (98.0%)** | `openai/gpt-oss-20b` + `88` EN/Hinglish `pgvector` examples (`50/50` valid schema) |
| **50-Prompt AI Eval (Offline Fallback)** | **49 / 50 (98.0%)** | Zero-network deterministic EN/Hinglish parser (`50/50` valid schema) |
| **Blind A/B Listening Gate (`Jhol`)** | **Adaptive Won** | Preferred adaptive (`A.flac`) over static hall (`B.flac`) for vocal clarity & controlled bass |
| **Automated Test Suite** | **48 / 48 Passed** | GPU-free CI (`ruff` + `pytest` + `oxlint` + `vite build`) |

---

## Quick Start (Clone → First Remix)

### Prerequisites
- **Python 3.11**, **Node.js 20+**, **Docker Desktop**, and **`ffmpeg`** on `PATH`
- *(Optional)* NVIDIA CUDA GPU for `gpu` Demucs worker (CPU fallback works automatically)
- *(Optional)* `GROQ_API_KEY` in `.env` for live LLM parsing (works 100% offline without it)

### 1. Setup Environment & Infrastructure
```powershell
git clone <your-repo-url> WaveCraft
cd WaveCraft
copy .env.example .env

# Start PostgreSQL (pgvector) + Redis
docker compose up -d --wait

# Create Python 3.11 venv & install backend + CUDA PyTorch
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e "backend[dev]"

# Run migrations & seed 88 EN/Hinglish RAG examples
$env:PYTHONUTF8 = "1"
cd backend
..\.venv\Scripts\python.exe -m alembic upgrade head
..\.venv\Scripts\python.exe -m app.ai.seed_examples
cd ..

# Install frontend dependencies
cd frontend
npm ci
cd ..
```

### 2. Run the Stack
- **One-Click Windows Launcher:**
  ```powershell
  .\start.bat    # Starts Docker, migrations, API, CPU/GPU workers, Frontend & opens localhost:5173
  .\stop.bat     # Cleanly closes WaveCraft terminals & stops Docker (preserves volumes)
  ```
- **Or Manual Terminals:**
  1. **API:** `cd backend && $env:PYTHONUTF8="1" && ..\.venv\Scripts\uvicorn.exe app.main:app --reload --reload-dir app --port 8000`
  2. **CPU Worker:** `cd backend && $env:PYTHONUTF8="1" && ..\.venv\Scripts\python.exe -m app.workers.cpu_worker`
  3. **GPU Worker:** `cd backend && $env:PYTHONUTF8="1" && ..\.venv\Scripts\python.exe -m app.workers.gpu_worker`
  4. **Frontend:** `cd frontend && npm run dev`

---

## Key API Endpoints

| Method & Path | Purpose |
|---|---|
| `POST /api/tracks/upload` | Upload `.mp3/.wav/.flac/.m4a/.opus/.ogg`, deduplicate by SHA-256, queue Song DNA job |
| `GET /api/tracks/{id}/audio` | HTTP `206` byte-range audio streaming |
| `POST /api/tracks/{id}/separate` | Queue Demucs 4-stem separation on `gpu` worker (cached per track/model) |
| `POST /api/tracks/{id}/plans` | Resolve `preset_id`, `intent`, or natural-language `prompt` into `RemixPlan` + `rule_traces` |
| `POST /api/tracks/{id}/remixes` | Render full or `30s` preview remix (content-addressed `render_hash` cache) |
| `GET /api/jobs/{id}/events` | Live Server-Sent Events (SSE) job progress stream |
| `GET /api/presets` / `POST /api/presets` | List system + custom presets; save `adaptive` or `fixed` presets |

---

## License

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) and [CREDITS.md](CREDITS.md).
