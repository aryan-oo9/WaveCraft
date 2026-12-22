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

export interface SeparateStemsResponse {
  track_id: string;
  job_id: string | null;
  already_cached: boolean;
}

export interface TrackUploadResponse {
  track_id: string;
  job_id: string | null;
  duplicate: boolean;
  track: Track;
}

export interface JobEvent {
  job_id: string;
  track_id: string;
  job_type: string;
  status: "pending" | "running" | "completed" | "failed" | "cancelled" | string;
  stage: string;
  progress_pct: number;
  stage_timings: Record<string, number> | null;
  error_message: string | null;
}
