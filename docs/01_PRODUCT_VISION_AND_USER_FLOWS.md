# WaveCraft — 01: Product Vision, User Flows & Scope (v2.0 Locked)

## 1. Core Product Thesis
**WaveCraft** is a local-first desktop web music player and **Song-Adaptive AI Remix Studio**. Unlike conventional audio tools that apply blind, static presets (identical tempo/reverb numbers for every song), WaveCraft computes **song-specific parameters**:

1. It analyzes each track's acoustic profile (**Song DNA**: BPM + confidence, key + confidence, loudness, dynamic range, brightness, bass energy ratio, rhythm density, and vocal energy ratio).
2. **Presets and prompts express intent—never raw DSP numbers.** A single, deterministic, unit-tested **Song-Adaptive Engine** combines `Intent + SongDNA` into a validated `RemixPlan`.
3. It surfaces truthful **Rule Trace Chips** (e.g., *"reverb −35%: busy drums"*, *"tempo floored at 65 BPM"*, *"reverb high-passed at 300 Hz: heavy bass"*) directly from the rules that actually fired—zero hallucinated explanations.

### Language-Agnostic Across Popular Tracks
Because `Demucs`, `librosa`, `soxr`, and `pedalboard` operate purely on waveforms, WaveCraft works seamlessly across **English, Hindi, Punjabi, and Haryanvi** tracks:
- **Heavy Punjabi / Haryanvi** (strong dhol/808 sub-bass, dense percussion): Protects the low end with higher reverb high-pass cutoffs and drier reverb wet levels.
- **Acoustic Hindi ballads** (lower BPM, prominent vocals): Respects the 65 BPM floor and applies gentler tempo reduction with airy headphone reverb.
- **Synth-heavy English pop/R&B** (bright spectral centroid): Smoothly absorbs deeper varispeed slowdowns, warm low-pass filtering, and lush reverb.

---

## 2. Three Input Paths → One Unified Engine

| Path | User Experience | How It Resolves |
|---|---|---|
| **One-Click Adaptive Presets (`Presets`)** | 15 adaptive presets (*Slowed + Reverb*, *Lo-Fi Chill*, *Instrumental Only*, *Speed Up*, *Gentle Reverb*, *Nightcore*, *In Another Room*, *Underwater*, *Old Radio*, *Late Night Drive*, *Sad / Heartbreak*, *Gym / Bass Boost*, *Vocal Focus*, *Phonk / Drift*, *Club / DJ Edit*) | Stores **`Intent`** (`style` + `intensity`), NOT fixed DSP numbers → runs through the **Adaptive Engine** using the track's Song DNA. |
| **Manual Rack (`Knobs`)** | Direct sliders & toggles (`Vocals`/`Drums`/`Bass`/`Other` stems, 43 total DSP controls: 37 numeric knobs + 6 categorical modes, reverb profiles, tempo/pitch mode, Lo-Fi warmth, spatial modes, DJ filter, sidechain pump, Ambience + level) | Supplies exact user values → bypasses the adaptive math → validated directly as a `RemixPlan` (`422` on out-of-range values). |
| **AI Remix Chat (`Chat`)** | Conversational English & Hinglish studio assistant powered by local Ollama (`qwen3:4b`) + `pgvector` RAG + offline deterministic fallback | Parses requests into atomic, reversible `RecipeVersion` diffs (`apply_plan_to_params`) with thread history, undo/revert, and Recipe JSON import/export. |

---

## 3. Audio Library, Ambience & Licensing
- **Track Sources (Zero Scraping / Zero Copyrighted Audio in Git):**
  - **Local Upload (Primary):** User uploads local `.mp3`, `.wav`, or `.flac` files on their own machine (stored inside gitignored `storage/`, named internally by UUID to avoid Windows UTF-8/Devanagari/Gurmukhi path crashes).
  - **Demo Seed (`v1.1`):** 3–5 openly licensed royalty-free tracks for zero-friction first launch.
- **Curated Ambience Soundscapes (`assets/ambience/`, committed as FLAC):**
  - All loops are **CC0 / openly licensed**, documented in `CREDITS.md`, normalized to **−23 LUFS at ingest**, and baked with **2–5 s equal-power crossfades** (seeded random start offset per render so loops never feel repetitive):
    - **60–120 s loops:** `light_rain.flac`, `night_crickets.flac`, `vinyl_crackle.flac`
    - **2–4 min loops:** `rain_thunder.flac`, `city_traffic.flac`, `cafe_ambience.flac`
  - Mixed using `relative_db` against the song's integrated loudness (LUFS) **after** tempo, reverb, and 8D processing.
- **Licensing Hygiene:**
  - `pedalboard` is **GPLv3** → license the WaveCraft repository under **GPL-3.0**.
  - Do **not** distribute Demucs pretrained weights in the repository or commercially (users download weights automatically on first local run).

---

## 4. Studio, Lyrics & Visualizer Experience
- **Studio Workspace & Remix Collection:** Floating 4-tab layout (`Presets`, `Chat`, `Knobs`, `Info`), anchored `Upload Track` popover, safe delete on the `Now Playing` track, `Custom Remix` auto-numbering (`Custom Remix 1`, `Custom Remix 2`, ...) with `Rename` / `Delete` actions, flush `Loaded` / `Completed` edition strips, and a floating transport dock with loudness-matched `Original ↔ Remix` toggling (`t_remix = t_original / tempo_ratio`) and a 3-state Loop (`Off` / `Once` / `Continue`).
- **Multilingual Synced Lyrics:** `LRCLIB` official lyrics fetch, `faster-whisper` vocal transcription (`large-v3-turbo` / `large-v3`) on isolated `vocals.flac`, batched Groq Hinglish/English translation, LRC/SRT import & export, and **6 kinetic visual styles** (`List`, `Focus`, `Bold Block`, `Typewriter`, `Karaoke Wipe`, `Dual Script`) with **Fullscreen mode**.
- **4 Pure-Code WebGL Visualizer Scenes:**
  - **Concert Stadium:** Reactive 3D liquid orb, 64-bar spectrum, spatial audio modes (`Off` / `Wide` / `4D` / `8D`), and stage moods.
  - **Midnight Highway v2:** Procedural metallic GT coupe, ruby LED light bar, 3 chase cameras + Auto, 4 moods, pooled traffic, underpasses/tunnels, and speed synced to tempo, energy, and playback rate.
  - **Rainy Cafe Window:** Pure GLSL procedural night street, 3-layer rain, and finger-traced glass lyrics with Devanagari support.
  - **Sunday Meadow:** Procedural plush cat, headphones, Walkman reel animation synced to playback rate, swaying grass tufts, daisies, butterflies, and ladybug.
  - Shared global controls (`Quality: Balanced/High`, `Lyrics Overlay`, `Fullscreen`, `Reduced Motion`, `Audio Reactivity`).

---

## 5. Explicit Non-Goals (Scope Guard)
- No cloud BaaS (no Supabase, no S3, no hosted auth).
- No neural audio model training from scratch.
- No hosted/commercial distribution of third-party model weights.
