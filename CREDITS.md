# WaveCraft Credits & Attribution

All bundled ambience loops, impulse responses, and open-source libraries used in WaveCraft are documented below.

## Ambience Loops (`assets/ambience/`)

Generated deterministically via `backend/scripts/generate_ambience_placeholder.py` (CC0-equivalent procedural synthesis, 44.1 kHz stereo 24-bit FLAC, seamlessly crossfaded and loudness-normalized to `-23.0 LUFS`):

| File | License | Source / Method | Notes |
|---|---|---|---|
| `light_rain.flac` | CC0 (Procedural) | `generate_light_rain` | Warm pink-noise rain bed + soft droplet patter |
| `vinyl_crackle.flac` | CC0 (Procedural) | `generate_vinyl_crackle` | Warm analog turntable floor + soft dust ticks |
| `night_ambience.flac` | CC0 (Procedural) | `generate_night_ambience` | Gentle night breeze + distant stereo crickets |
| `cafe_hum.flac` | CC0 (Procedural) | `generate_cafe_hum` | Warm room murmur + subtle distant cup resonance |

> **Bring Your Own Ambience:** Drop any CC0 `.flac` or `.wav` loop into `assets/ambience/` and WaveCraft will discover it automatically via `GET /api/ambience` and crossfade-mix it at `-23 LUFS` relative to your track.

## Impulse Responses (`assets/impulse_responses/`)

| File | License | Source / Author | Notes |
|---|---|---|---|
| *(optional)* | CC0 | User-supplied `.wav`/`.flac` IRs | When present, `hall`/`cathedral` profiles use `pedalboard.Convolution`; otherwise tuned `pedalboard.Reverb` |

## Open-Source Core Libraries

- **Audio & DSP:** `demucs==4.1.0` (MIT), `pedalboard` (GPL-3.0), `soxr` (LGPL-2.1), `librosa` (ISC), `pyloudnorm` (MIT), `soundfile` (BSD-3-Clause), `ffmpeg`
- **AI & Vector Search:** `langgraph` (MIT), `sentence-transformers` / `paraphrase-multilingual-MiniLM-L12-v2` (Apache-2.0), `pgvector` (PostgreSQL License)
- **Web & Frontend:** `FastAPI` (MIT), `SQLAlchemy` (MIT), `RQ` (BSD-2-Clause), `React` (MIT), `WaveSurfer.js` (BSD-3-Clause), `Tailwind CSS` (MIT), `lucide-react` (ISC)
