export interface SongSegment {
  start: number;
  end: number;
  label: string;
}

export interface LyricCueWord {
  start: number;
  end: number;
  word: string;
  probability?: number;
}

export interface LyricCue {
  id: number;
  start: number;
  end: number;
  text: string;
  text_romanized?: string;
  text_english?: string;
  words?: LyricCueWord[];
}

export type WhisperLanguage =
  | "auto"
  | "hi"
  | "pa"
  | "ur"
  | "mr"
  | "bn"
  | "ta"
  | "te"
  | "gu"
  | "kn"
  | "ml"
  | "as"
  | "ne"
  | "sd"
  | "en"
  | "es"
  | "fr"
  | "de"
  | "ja"
  | "ko"
  | "zh"
  | "ar"
  | "ru"
  | "pt"
  | "it"
  | "tr"
  | "id"
  | "fa";

export type WhisperModel = "large-v3-turbo" | "large-v3";

export type LyricsSourceKey = "official" | "wc";

export interface TrackLyrics {
  version: string;
  source?: "lrclib" | "whisper" | "imported_lrc" | "imported_srt" | string;
  model: string;
  requested_language: string;
  detected_language: string;
  language_probability: number;
  low_confidence: boolean;
  sync_offset_sec?: number;
  wall_time_sec?: number | null;
  cues: LyricCue[];
}

export interface TrackMetadata {
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  year?: string | null;
  genre?: string | null;
  explicit?: boolean;
  metadata_source?: string | null;
  itunes_track_id?: number | null;
  cover_version?: number | null;
  has_cover?: boolean;
  cover_mime?: string | null;
}

export interface ItunesCandidate {
  itunes_track_id: number;
  title: string;
  artist: string | null;
  album: string | null;
  year: string | null;
  genre: string | null;
  explicit: boolean;
  duration_sec: number | null;
  artwork_url: string | null;
  score: number;
}

export interface SongDNA {
  analysis_version: string;
  bpm: number;
  bpm_confidence: number;
  tempo_candidates: number[];
  musical_key: string;
  key_confidence: number;
  duration_sec: number;
  sample_rate: number;
  channels: number;
  integrated_lufs: number;
  true_peak_dbtp: number;
  dynamic_range_db: number;
  spectral_centroid_hz: number;
  bass_energy_ratio: number;
  onset_density: number;
  vocal_ratio: number | null;
  preview_start_sec: number;
  structure_version?: string;
  segments?: SongSegment[];
  downbeats?: number[];
  lyrics?: TrackLyrics;
  lyrics_sources?: Partial<Record<LyricsSourceKey, TrackLyrics>>;
  lyrics_active_source?: LyricsSourceKey;
  metadata?: TrackMetadata;
}

export interface WaveformPeaks {
  peaks: number[];
  count: number;
}

export interface TrackStem {
  stem_name: string;
  model_name: string;
  rms_db: number;
}

export interface Track {
  id: string;
  title: string;
  artist: string | null;
  source_type: string;
  status: "analyzing" | "ready" | "failed" | string;
  file_size_bytes: number;
  sample_rate: number | null;
  channels: number | null;
  content_hash: string;
  analysis_version: string | null;
  song_dna: SongDNA | null;
  waveform_peaks: WaveformPeaks | null;
  stems_cached: boolean;
  stems: TrackStem[];
  created_at: string;
}

export interface TrackUploadResponse {
  track_id: string;
  job_id: string | null;
  duplicate: boolean;
  track: Track;
}

export interface SeparateStemsResponse {
  track_id: string;
  job_id: string | null;
  already_cached: boolean;
}

export interface JobEvent {
  job_id: string;
  track_id: string;
  job_type: string;
  status: "pending" | "running" | "completed" | "failed" | "cancelled" | string;
  stage: string;
  progress_pct: number;
  stage_timings: Record<string, number | string> | null;
  error_message: string | null;
}

export interface AmbienceItem {
  name: string;
  filename: string;
  size_bytes: number;
}

export type SpatialMode = "off" | "stereo_wide" | "4d" | "8d";

export interface IntentPayload {
  style: string;
  intensity: number;
  vocals: string;
  bass: string;
  reverb_feel: string;
  ambience: Array<{ name: string; level: "subtle" | "medium" | "present" }>;
  spatial_8d: boolean;
  spatial_mode?: SpatialMode | null;
  explicit_tempo_ratio: number | null;
  muffle?: string | null;
  delay_feel?: string | null;
  wobble?: string | null;
  warmth_drive?: string | null;
  stereo_feel?: string | null;
  custom_name?: string | null;
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  kind: "adaptive" | "fixed" | string;
  is_system: boolean;
  intent: IntentPayload | null;
  remix_plan: RemixPlan | null;
  created_at: string;
}

export interface StereoPlan {
  width: number;
  mono_below_hz: number;
}

export interface DelayPlan {
  enabled: boolean;
  delay_ms: number;
  feedback: number;
  mix: number;
  highpass_hz: number;
  lowpass_hz: number;
}

export interface ModulationPlan {
  enabled: boolean;
  rate_hz: number;
  depth: number;
  mix: number;
}

export interface FilterSweepPlan {
  enabled: boolean;
  intro_sec: number;
  outro_sec: number;
  start_hz: number;
}

export interface SidechainPumpPlan {
  enabled: boolean;
  depth: number;
  attack_ms: number;
}

export interface SectionAwarePlan {
  enabled: boolean;
  chorus_width_boost: number;
  chorus_reverb_boost: number;
  verse_trim_db: number;
}

export interface RemixPlan {
  schema_version: number;
  stems: { vocals: number; drums: number; bass: number; other: number };
  time_pitch: { mode: "varispeed" | "stretch"; tempo_ratio: number; pitch_semitones?: number | null };
  reverb: {
    enabled: boolean;
    profile: string;
    room_size: number | null;
    damping: number | null;
    wet_level: number | null;
    highpass_hz: number | null;
    lowpass_hz: number | null;
    pre_delay_ms: number | null;
  };
  tone_lofi: {
    lowpass_hz: number | null;
    highpass_hz: number | null;
    bass_boost_db: number;
    bitcrush_bits: number | null;
    drive_db?: number;
    mid_bump_db?: number;
  };
  stereo?: StereoPlan;
  delay?: DelayPlan;
  modulation?: ModulationPlan;
  filter_sweep?: FilterSweepPlan;
  sidechain_pump?: SidechainPumpPlan;
  section_aware?: SectionAwarePlan;
  spatial_8d: { enabled: boolean; mode?: SpatialMode; bars_per_cycle: number; depth: number };
  ambience: Array<{ name: string; relative_db: number }>;
  ambience_seed: number;
  mastering: { target_lufs: number; true_peak_limit_db: number };
}

export interface RagExample {
  prompt_text: string;
  language: string;
  similarity: number;
}

export interface PlanResponse {
  remix_plan: RemixPlan;
  intent: IntentPayload | null;
  rule_traces: string[];
  provider?: "groq" | "offline_fallback" | null;
  cached?: boolean;
  fallback_reason?: string | null;
  rag_examples?: RagExample[];
  warnings?: string[];
  latency_ms?: number | null;
}

export interface RemixCreateResponse {
  remix_id: string;
  render_id: string;
  job_id: string | null;
  cache_hit: boolean;
  status: string;
  render_hash: string;
  preview: boolean;
}

export interface RenderSummary {
  id: string;
  render_hash: string;
  engine_version: string;
  status: "queued" | "processing" | "completed" | "failed" | string;
  output_file_key: string | null;
  error_message: string | null;
  remix_plan: RemixPlan;
}

export interface RemixItem {
  id: string;
  track_id: string;
  render_id: string;
  mode: string;
  prompt_text: string | null;
  intent: IntentPayload | null;
  rule_traces: string[];
  created_at: string;
  render: RenderSummary;
}
