# WaveCraft — 03: Data Contracts, Adaptive Rules, Schema & API (v2.0 Locked)

## 1. Song DNA Contract (`tracks.song_dna` JSONB)
Extracted on upload (`analysis_version` tracked for reproducibility); `vocal_ratio` stays `null` until Demucs stems finish.

```json
{
  "analysis_version": "1.0",
  "bpm": 124.5,
  "bpm_confidence": 0.87,
  "tempo_candidates": [62.25, 124.5],
  "musical_key": "F minor",
  "key_confidence": 0.72,
  "duration_sec": 218.4,
  "sample_rate": 44100,
  "channels": 2,
  "integrated_lufs": -9.2,
  "true_peak_dbtp": -0.3,
  "dynamic_range_db": 6.4,
  "spectral_centroid_hz": 2480.0,
  "bass_energy_ratio": 0.34,
  "onset_density": 4.2,
  "vocal_ratio": 0.41,
  "preview_start_sec": 68.0
}
```

### Exact Metric Definitions
- **Atomic Sub-Key Merge Contract (`update_song_dna`):** Slow workers (`analyze`, `separate_stems`, `analyze_structure`, `transcribe_lyrics`) and sync HTTP routes (`LRCLIB` fetch, `Groq` romanize, `iTunes` enrich) never hold DB locks during audio/ML/HTTP work and never overwrite the full `song_dna` column from a stale snapshot. Right before commit, `update_song_dna(db, track_id, mutator)` locks the `tracks` row via `SELECT ... FOR UPDATE` with `populate_existing=True` and merges only the caller's sub-key (`metadata`, `segments`/`beat_times`, `vocal_ratio`, `lyrics`/`lyrics_sources`).
- **`bass_energy_ratio`:** Spectral power in `20–250 Hz` divided by spectral power in `20 Hz–16 kHz`.
- **`vocal_ratio`:** Demucs `vocals` stem energy divided by total summed 4-stem energy (`null` until stems cached).
- **`dynamic_range_db`:** `95th percentile RMS (dB) - 10th percentile RMS (dB)` over 50 ms active frames.
- **`preview_start_sec`:** Start of the loudest sustained 30-second window (used in `v0.3` quick preview).
- **BPM Handling:** `librosa` can land at half/double tempo; store `bpm_confidence` + `tempo_candidates` and allow user override.

---

## 2. `Intent` Schema (All Presets & LLMs Are Allowed to Emit)
Neither one-click presets nor the LLM output raw DSP numbers.

```json
{
  "style": "slowed_reverb",
  "intensity": 0.6,
  "vocals": "softer",
  "bass": "keep",
  "reverb_feel": "headphone_light",
  "ambience": [
    { "name": "light_rain", "level": "medium" }
  ],
  "spatial_8d": false,
  "explicit_tempo_ratio": null
}
```
- `style`: `slowed_reverb | lofi | instrumental | speed_up | spatial_8d | ambient_chill | custom`
- `intensity`: `0.0` to `1.0`
- `vocals`: `keep | softer | clearer | remove`
- `bass`: `keep | more | less`
- `reverb_feel`: `none | headphone_light | room | hall | cathedral`
- `ambience`: max `2` items; `name` must exist in `assets/ambience/`; `level`: `subtle | medium | present`
- `explicit_tempo_ratio`: optional override (`0.75` to `1.35`)

---

## 3. Deterministic Song-Adaptive Rules (Pure Python, Unit-Tested)
Normalize track DNA to `[0.0, 1.0]` (starting calibration thresholds—tune on your own library):
- `b = clamp((bass_energy_ratio - 0.25) / 0.30, 0, 1)`
- `d = clamp((onset_density - 1.5) / 4.0, 0, 1)`
- `br = clamp((spectral_centroid_hz - 1500) / 2000, 0, 1)`
- `v = clamp((vocal_ratio - 0.30) / 0.25, 0, 1)` *(defaults to `0.5` if null)*

Example **`slowed_reverb`** rule equations (intensity $I \in [0, 1]$):
- $\text{tempo\_ratio} = \text{clamp}(\max(1 - 0.22 I,\ 65 / \text{BPM}),\ 0.75,\ 1.0)$
- $\text{wet\_level} = (0.15 + 0.20 I)(1 - 0.35 d)(1 - 0.25 b)(1 - 0.25 v)$
- $\text{reverb\_highpass\_hz} = 150 + 150 b$
- $\text{lowpass\_hz} = 16000 - I \cdot (16000 - (9000 - 3000 br))$
- $\text{bass\_boost\_db} = 3 I (1 - b)$
- $\text{ambience\_relative\_db} = -18 - 3 (1 - d)$ *(adjusted by `subtle`/`medium`/`present`)*

Every rule that meaningfully alters a value appends a **Rule Trace Chip** (e.g., `"tempo floored at 65 BPM"`, `"reverb high-passed at 300 Hz: heavy bass"`, `"reverb −35%: busy drums"`).

---

## 4. Unified `RemixPlan` Contract (`schema_version: 2`)
Basic Knob Mode validates strictly (**HTTP 422** on out-of-range input). Only LLM `Intent` is clamped/repaired.

```json
{
  "schema_version": 2,
  "stems": { "vocals": 0.85, "drums": 0.90, "bass": 1.00, "other": 1.00 },
  "time_pitch": { "mode": "varispeed", "tempo_ratio": 0.88 },
  "reverb": {
    "enabled": true,
    "profile": "headphone_light",
    "room_size": 0.35,
    "damping": 0.55,
    "wet_level": 0.22,
    "highpass_hz": 215
  },
  "tone_lofi": {
    "lowpass_hz": 11000,
    "highpass_hz": 35,
    "bass_boost_db": 1.0,
    "bitcrush_bits": null
  },
  "spatial_8d": { "enabled": false, "bars_per_cycle": 4, "depth": 0.75 },
  "ambience": [
    { "name": "light_rain", "relative_db": -19.4 }
  ],
  "ambience_seed": 1234,
  "mastering": { "target_lufs": -14.0, "true_peak_limit_db": -1.5 }
}
```
- When `time_pitch.mode == "varispeed"`, `pitch_semitones` is **not accepted** (derived strictly as $12 \times \log_2(\text{tempo\_ratio})$).
- When `time_pitch.mode == "stretch"`, optional `pitch_semitones` (`−6.0` to `+6.0`) is accepted.
- Explicit reverb numbers override profile defaults; the engine always computes `dry_level` explicitly.

---

## 5. Content-Addressable Cache Key (`render_hash`)
```text
render_hash = SHA256(
  track.content_hash
  + canonical_json(plan)       # floats rounded to 3 dp, disabled blocks omitted, ambience sorted
  + ENGINE_VERSION
  + stem_model                 # e.g. "htdemucs" (or "none" if all gains == 1.0)
  + sha256(each ambience & impulse response file used)
)
```

---

## 6. PostgreSQL Schema (6 Tables — One Alembic Migration per Milestone)
`CREATE EXTENSION IF NOT EXISTS vector;` enabled when `prompt_examples` is added in `v1.0` (or `v0.1a`).

| Table | Added In | Key Columns & Constraints |
|---|---|---|
| **`tracks`** | `v0.1a` | `id` UUID PK, `title`, `artist`, `source_type` (`demo`\|`upload`), `status` (`analyzing`\|`ready`\|`failed`), `file_key`, `file_size_bytes`, `sample_rate`, `channels`, `content_hash` UNIQUE, `analysis_version`, `song_dna` JSONB, `waveform_peaks` JSONB, `stems_cached` BOOL, `created_at` |
| **`jobs`** | `v0.1a` | `id` UUID PK, `job_type`, `track_id` FK, `render_id` FK NULL, `status` (`pending`\|`running`\|`completed`\|`failed`\|`cancelled`), `stage` ENUM, `progress_pct`, `stage_timings` JSONB, `cancel_requested` BOOL, `error_message`, `started_at`, `finished_at`, `created_at`, `updated_at`; **partial unique index** preventing duplicate active `separate_stems` jobs per `track_id` |
| **`track_stems`** | `v0.2a` | `id` UUID PK, `track_id` FK (`CASCADE`), `model_name`, `stem_name` (`vocals`\|`drums`\|`bass`\|`other`), `file_key`, `rms_db`, UNIQUE(`track_id`, `model_name`, `stem_name`) |
| **`renders`** | `v0.2c` | `id` UUID PK, `track_id` FK (`CASCADE`), `render_hash` UNIQUE, `remix_plan` JSONB, `engine_version`, `status` (`queued`\|`processing`\|`completed`\|`failed`), `output_file_key`, `error_message`, `created_at` *(failed rows are reset on retry)* |
| **`remixes`** | `v0.2c` | `id` UUID PK, `track_id` FK (`CASCADE`), `render_id` FK (`renders`), `mode` (`preset`\|`knobs`\|`prompt`), `prompt_text` NULL, `intent` JSONB NULL, `rule_traces` JSONB, `created_at` *(multiple prompts can share one cached `render_id`)* |
| **`presets`** | `v0.2c` | `id` UUID PK, `name` UNIQUE, `description`, `kind` (`adaptive`\|`fixed`), `is_system` BOOL **DEFAULT FALSE**, `intent` JSONB NULL, `remix_plan` JSONB NULL, `created_at` |
| **`prompt_examples`** | `v1.0a` | `id` UUID PK, `prompt_text`, `intent` JSONB, `language` (`en`\|`hinglish`), `embedding` `vector(384)`, `embedding_model` *(40–60 labelled few-shot examples for `pgvector` retrieval)* |

---

## 7. Local Disk Layout (`StorageBackend` ABC)
```text
storage/                                    # Gitignored local media root
├── tracks/<track_id>/original.<ext>
├── stems/<track_id>/<model_name>/{vocals,drums,bass,other}.flac
├── layers/<track_id>/<stretch_hash>.flac   # Cached time-stretched bus
└── remixes/<track_id>/<render_hash>.flac   # Lossless playback cache (MP3 encoded on download)

assets/
├── ambience/                               # CC0 60–240s FLAC loops (-23 LUFS, crossfaded)
└── impulse_responses/                      # Openly licensed IR FLACs for hall/cathedral
```

---

## 8. REST & SSE API Contract (18 Endpoints)

### System & Reference
- `GET /api/health` — Postgres, `pgvector`, Redis, `ffmpeg`, and worker GPU heartbeat from Redis.
- `GET /api/ambience` — Lists ambience FLAC loops discovered in `assets/ambience/`.
- `GET /api/presets` / `POST /api/presets` / `DELETE /api/presets/{preset_id}`

### Tracks
- `POST /api/tracks/upload` — Validates size/duration (cap e.g. 12 min) by decoding; returns `200` on duplicate `content_hash` or `202 Accepted` `{ track_id, job_id }`.
- `GET /api/tracks` / `GET /api/tracks/{track_id}`
- `GET /api/tracks/{track_id}/audio` — HTTP `Range` byte-range streaming.
- `DELETE /api/tracks/{track_id}` — Rejects (`409`) if a job is actively running on this track.

### Remixes & Editions
- `POST /api/tracks/{track_id}/plans` — Input: `{ preset_id } | { prompt } | { intent }`. Output: `{ remix_plan, intent, rule_traces }` (no render triggered).
- `POST /api/tracks/{track_id}/remixes` — Input: `{ remix_plan, mode, prompt_text?, intent?, rule_traces?, preview? }`. Output: `200 OK` (cache hit) or `202 Accepted` `{ remix_id, render_id, job_id }`.
- `GET /api/tracks/{track_id}/remixes`
- `GET /api/remixes/{remix_id}` / `PATCH /api/remixes/{remix_id}` (`RemixRenameRequest` to rename custom/named editions) / `DELETE /api/remixes/{remix_id}`
- `GET /api/remixes/{remix_id}/audio` — HTTP `Range` streaming (FLAC) or `?format=mp3&download=1` (RFC 5987 `filename*`).

### Visualizer Scene Contract (`VisualizerStage` → Scenes)
- **Scene IDs (`VisualizerSceneId`):** `'spectrum-orbit'` (`Concert Stadium`), `'midnight-highway'` (`Midnight Highway` v2), `'rainy-cafe'` (`Rainy Cafe Window`), `'sunday-meadow'` (`Sunday Meadow`).
- **Shared Live Props:**
  - `energyRef`: in-place-mutated `AudioEnergyFrame` (`subBass`, `bass`, `mid`, `high`, `overall`, `beat`, `stereoPan`, `bins`) unscaled by `reactivity`.
  - `trackContext`: `{ bpm, playbackRate, reverbMix, bassBoost, recipeMood, progress, reactivity, timeSinceLyric, vocalDensity }`.
  - `lyricCue`: `{ currentLine, nextLine, progress, currentTime, upcomingLines }` (respecting `showLyrics` and `Original` / `Hinglish` / `English`).
  - `spatialMode`: live `SpatialMode` (`'off' | 'wide' | '4d' | '8d'`) for `Concert Stadium`; `'off'` for the other 3 scenes (which also resolve `section` internally via `Auto (Song DNA / RMS)`).
  - `quality` (`'balanced' | 'high'`), `reducedMotion` (shared `wavecraft.visualizer.reducedMotion`), `isPlaying`, `accentColor`.

### Jobs & Real-Time Progress
- `GET /api/jobs/{job_id}` — Snapshot of status, stage, `progress_pct`, `stage_timings`.
- `GET /api/jobs/{job_id}/events` — SSE: subscribe first → emit DB snapshot → stream Pub/Sub + heartbeat.
- `POST /api/jobs/{job_id}/cancel` — Flags `cancel_requested = true`.
