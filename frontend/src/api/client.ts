import type {
  AmbienceItem,
  IntentPayload,
  PlanResponse,
  Preset,
  RemixCreateResponse,
  RemixItem,
  RemixPlan,
  SeparateStemsResponse,
  Track,
  TrackUploadResponse,
} from "../types/wavecraft";

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as {
      error?: { detail?: string };
      detail?: string;
    };
    const detail = body.error?.detail ?? body.detail ?? res.statusText;
    return new ApiError(res.status, detail);
  } catch {
    return new ApiError(res.status, res.statusText || "Request failed");
  }
}

export async function listTracks(): Promise<Track[]> {
  const res = await fetch("/api/tracks");
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as Track[];
}

export async function getTrack(trackId: string): Promise<Track> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}`);
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as Track;
}

export async function uploadTrack(
  file: File,
  title?: string,
  artist?: string,
): Promise<TrackUploadResponse> {
  const form = new FormData();
  form.append("file", file);
  if (title?.trim()) form.append("title", title.trim());
  if (artist?.trim()) form.append("artist", artist.trim());

  const res = await fetch("/api/tracks/upload", {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as TrackUploadResponse;
}

export async function deleteTrack(trackId: string): Promise<void> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw await parseError(res);
}

export async function separateTrack(trackId: string): Promise<SeparateStemsResponse> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/separate`, {
    method: "POST",
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as SeparateStemsResponse;
}

export async function analyzeStructure(
  trackId: string,
): Promise<{ track_id: string; job_id: string }> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/structure`, {
    method: "POST",
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as { track_id: string; job_id: string };
}

export async function transcribeLyrics(
  trackId: string,
  language: import("../types/wavecraft").WhisperLanguage = "auto",
  model: import("../types/wavecraft").WhisperModel = "large-v3-turbo",
): Promise<{ track_id: string; job_id: string; status: string }> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/lyrics`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language, model }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as { track_id: string; job_id: string; status: string };
}

export async function importLrcLyrics(
  trackId: string,
  lrcText: string,
): Promise<{ source: string; lyrics: import("../types/wavecraft").TrackLyrics }> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/lyrics/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lrc_text: lrcText }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as {
    source: string;
    lyrics: import("../types/wavecraft").TrackLyrics;
  };
}

export async function romanizeLyrics(
  trackId: string,
  options: {
    force?: boolean;
    source?: import("../types/wavecraft").LyricsSourceKey;
    target?: "all" | "hinglish" | "english";
  } = {},
): Promise<{
  cached: boolean;
  status?: "ok" | "partial" | "failed";
  source?: import("../types/wavecraft").LyricsSourceKey;
  translated_count?: number;
  untranslated_count?: number;
  lyrics: import("../types/wavecraft").TrackLyrics;
}> {
  const params = new URLSearchParams();
  if (options.force) params.set("force", "true");
  if (options.source) params.set("source", options.source);
  if (options.target) params.set("target", options.target);
  const qs = params.toString();
  const res = await fetch(
    `/api/tracks/${encodeURIComponent(trackId)}/lyrics/romanize${qs ? `?${qs}` : ""}`,
    { method: "POST" },
  );
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as {
    cached: boolean;
    status?: "ok" | "partial" | "failed";
    source?: import("../types/wavecraft").LyricsSourceKey;
    translated_count?: number;
    untranslated_count?: number;
    lyrics: import("../types/wavecraft").TrackLyrics;
  };
}

export async function selectLyricsSource(
  trackId: string,
  source: import("../types/wavecraft").LyricsSourceKey,
): Promise<{
  active_source: import("../types/wavecraft").LyricsSourceKey;
  lyrics: import("../types/wavecraft").TrackLyrics | null;
  lyrics_sources: Partial<Record<import("../types/wavecraft").LyricsSourceKey, import("../types/wavecraft").TrackLyrics>>;
}> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/lyrics/source`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as {
    active_source: import("../types/wavecraft").LyricsSourceKey;
    lyrics: import("../types/wavecraft").TrackLyrics | null;
    lyrics_sources: Partial<Record<import("../types/wavecraft").LyricsSourceKey, import("../types/wavecraft").TrackLyrics>>;
  };
}

export async function fetchLrclibLyrics(
  trackId: string,
): Promise<{ source: string; lyrics: import("../types/wavecraft").TrackLyrics }> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/lyrics/fetch`, {
    method: "POST",
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as {
    source: string;
    lyrics: import("../types/wavecraft").TrackLyrics;
  };
}

export async function updateLyricsOffset(
  trackId: string,
  syncOffsetSec: number,
  source?: import("../types/wavecraft").LyricsSourceKey,
): Promise<{ sync_offset_sec: number; lyrics: import("../types/wavecraft").TrackLyrics }> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/lyrics/offset`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sync_offset_sec: syncOffsetSec, source }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as {
    sync_offset_sec: number;
    lyrics: import("../types/wavecraft").TrackLyrics;
  };
}

export function lyricsExportUrl(
  trackId: string,
  format: "lrc" | "srt",
  tempoRatio = 1.0,
  mode: "original" | "romanized" | "english" = "original",
  source?: import("../types/wavecraft").LyricsSourceKey,
): string {
  const params = new URLSearchParams({
    format,
    tempo_ratio: tempoRatio.toFixed(4),
    mode,
  });
  if (source) params.set("source", source);
  return `/api/tracks/${encodeURIComponent(trackId)}/lyrics/export?${params.toString()}`;
}

export async function updateTrackBpm(trackId: string, bpm: number): Promise<Track> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/bpm`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bpm }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as Track;
}

export async function listPresets(): Promise<Preset[]> {
  const res = await fetch("/api/presets");
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as Preset[];
}

export async function createPreset(payload: {
  name: string;
  description?: string;
  kind: "adaptive" | "fixed";
  intent?: IntentPayload;
  remix_plan?: RemixPlan;
}): Promise<Preset> {
  const res = await fetch("/api/presets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as Preset;
}

export async function deletePreset(presetId: string): Promise<void> {
  const res = await fetch(`/api/presets/${encodeURIComponent(presetId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw await parseError(res);
}

export async function listAmbience(): Promise<AmbienceItem[]> {
  const res = await fetch("/api/ambience");
  if (!res.ok) throw await parseError(res);
  const data = (await res.json()) as { items: AmbienceItem[] };
  return data.items;
}

export async function createPlan(
  trackId: string,
  payload:
    | { preset_id: string; spatial_mode?: import("../types/wavecraft").SpatialMode; spatial_8d?: boolean }
    | { intent: IntentPayload }
    | { prompt: string },
): Promise<PlanResponse> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/plans`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as PlanResponse;
}

export async function planFromPreset(
  trackId: string,
  presetId: string,
  spatialMode?: import("../types/wavecraft").SpatialMode,
): Promise<PlanResponse> {
  return createPlan(trackId, {
    preset_id: presetId,
    ...(spatialMode && spatialMode !== "off" ? { spatial_mode: spatialMode } : {}),
  });
}

export async function planFromPrompt(trackId: string, prompt: string): Promise<PlanResponse> {
  return createPlan(trackId, { prompt });
}

export async function createRemix(
  trackId: string,
  payload: {
    remix_plan: RemixPlan;
    mode: "preset" | "knobs" | "prompt";
    prompt_text?: string | null;
    intent?: IntentPayload | null;
    rule_traces?: string[];
    preview?: boolean;
  },
): Promise<RemixCreateResponse> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/remixes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as RemixCreateResponse;
}

export async function listTrackRemixes(trackId: string): Promise<RemixItem[]> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/remixes`);
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as RemixItem[];
}

export async function deleteRemix(remixId: string): Promise<void> {
  const res = await fetch(`/api/remixes/${encodeURIComponent(remixId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw await parseError(res);
}

export async function renameRemix(remixId: string, name: string): Promise<RemixItem> {
  const res = await fetch(`/api/remixes/${encodeURIComponent(remixId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as RemixItem;
}

export function trackCoverUrl(trackId: string, version?: number | null): string {
  const base = `/api/tracks/${encodeURIComponent(trackId)}/cover`;
  return version ? `${base}?v=${encodeURIComponent(String(version))}` : base;
}

export async function getItunesCandidates(
  trackId: string,
  q?: string,
): Promise<{
  query: string;
  candidates: import("../types/wavecraft").ItunesCandidate[];
}> {
  const qs = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/itunes-candidates${qs}`);
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as {
    query: string;
    candidates: import("../types/wavecraft").ItunesCandidate[];
  };
}

export async function enrichTrack(
  trackId: string,
  body?: { force?: boolean; query?: string; itunes_track_id?: number },
): Promise<{ track: Track; matched: boolean; message: string }> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/enrich`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as { track: Track; matched: boolean; message: string };
}

export function remixRecipeUrl(remixId: string): string {
  return `/api/remixes/${encodeURIComponent(remixId)}/recipe`;
}

export async function validateRecipe(recipe: unknown): Promise<{
  valid: boolean;
  plan: import("../types/wavecraft").RemixPlan;
  warnings: string[];
}> {
  const res = await fetch("/api/recipes/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(recipe),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as {
    valid: boolean;
    plan: import("../types/wavecraft").RemixPlan;
    warnings: string[];
  };
}

export function trackAudioUrl(trackId: string): string {
  return `/api/tracks/${encodeURIComponent(trackId)}/audio`;
}

export function remixAudioUrl(
  remixId: string,
  opts?: { format?: "flac" | "wav" | "mp3"; bitrate?: "192k" | "320k"; download?: boolean },
): string {
  const params = new URLSearchParams();
  if (opts?.format) params.set("format", opts.format);
  if (opts?.bitrate) params.set("bitrate", opts.bitrate);
  if (opts?.download) params.set("download", "1");
  const qs = params.toString();
  return `/api/remixes/${encodeURIComponent(remixId)}/audio${qs ? `?${qs}` : ""}`;
}
