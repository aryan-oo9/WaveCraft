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
| **One-Click Adaptive Presets** | *Slowed + Reverb*, *Lo-Fi*, *Instrumental Only*, *Speed Up*, *8D Surround* (plus intensity) | Stores **`Intent`** (`style` + `intensity`), NOT fixed DSP numbers → runs through the **Adaptive Engine** using the track's Song DNA. |
| **Basic / Knob Mode** | Direct sliders & toggles (`Vocals`/`Drums`/`Bass`/`Other` stems, Reverb profile: `None`/`Headphone Light`/`Room`/`Hall`/`Cathedral`, Tempo/Pitch mode, Lo-Fi warmth, 8D pan, Ambience + level) | Supplies exact user values → bypasses the adaptive math → validated directly as a `RemixPlan` (`422` on out-of-range values). |
| **Advanced / Prompt Mode** | Natural-language request (English or Hinglish), e.g., *"night study vibe, light rain + distant thunder, subtle headphone reverb, softer vocals"* | **LangGraph + Groq** (with offline keyword-rule fallback) parses words into **`Intent`** → runs through the **Adaptive Engine** using Song DNA. |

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

## 4. UI Philosophy (Function First, Polish Last)
- **Desktop Web First:** Wide screen cleanly displays Track Library, Waveform Player (server-computed peaks), Basic Knobs / Adaptive Presets, Prompt Mode, Rule Trace Chips, and Original ↔ Remix A/B toggle (loudness-matched with timeline mapping `t_remix = t_original / tempo_ratio`).
- **Wireframe Only (`v0.1`–`v1.0`):** Keep UI minimal and purely functional until the audio engine, adaptive math, and tests pass all release gates.
- **Visual Polish (`v1.1`):** Dark studio design pass, responsive refinements, demo seed tracks, and final portfolio packaging.

---

## 5. Explicit Non-Goals (Scope Guard)
- No cloud BaaS (no Supabase, no S3, no hosted auth during development).
- No neural audio model training from scratch.
- No hosted/commercial distribution of third-party model weights.
- No user taste memory, accounts, or playlists until `v1.2+`.
- No mobile app until desktop web `v1.1` is complete.
