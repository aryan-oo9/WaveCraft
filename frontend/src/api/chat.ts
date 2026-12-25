import type {
  ChatMessage,
  DiffChange,
  LlmHealth,
  Params,
  RecipeVersion,
  StarterCard,
  TurnStage,
  VinylMood,
} from "../components/studio/ChatStudio";
import type { RemixPlan } from "../types/wavecraft";

export interface BackendOpOrDiff {
  param?: string;
  before?: number | string;
  after?: number | string;
  delta?: number;
  target?: string;
  from?: number | string;
  to?: number | string;
  action?: string;
}

export interface BackendRecipeVersion {
  id: string;
  thread_id: string;
  parent_id: string | null;
  source: string;
  preset_id: string | null;
  params: Record<string, number | string>;
  ops: BackendOpOrDiff[];
  engine_version: string;
  created_at: string;
}

export interface BackendChatMessage {
  id: string;
  thread_id: string;
  role: "user" | "assistant";
  content: string;
  recipe_version_id: string | null;
  recipe?: BackendRecipeVersion | null;
  client_msg_id: string | null;
  status: "streaming" | "complete" | "error";
  created_at: string;
}

export interface ThreadResponse {
  id: string;
  track_id: string;
  active_version_id: string | null;
  active_version: BackendRecipeVersion | null;
  versions?: Record<string, BackendRecipeVersion>;
  messages: BackendChatMessage[];
}

export interface TurnPayload {
  client_msg_id: string;
  expected_version_id: string | null;
  message?: string;
  starter_id?: string;
}

export type ChatSseEvent =
  | { event: "status"; data: { stage: TurnStage } }
  | { event: "recipe"; data: BackendRecipeVersion }
  | { event: "diff"; data: BackendOpOrDiff[] }
  | { event: "token"; data: { text: string } }
  | { event: "error"; data: { detail?: string } }
  | { event: "done"; data: { ok?: boolean; version_id?: string; replayed?: boolean } };

export class ChatConflictError extends Error {
  activeVersionId: string | null;
  constructor(message: string, activeVersionId: string | null) {
    super(message);
    this.name = "ChatConflictError";
    this.activeVersionId = activeVersionId;
  }
}

export function mapBackendDiff(
  ops: BackendOpOrDiff[] | undefined,
  source?: string,
): DiffChange[] {
  if (!ops || ops.length === 0) return [];
  const reason: DiffChange["reason"] = source === "starter" ? "preset" : "request";
  const mapped: DiffChange[] = [];
  for (const item of ops) {
    if (!item) continue;
    const param = item.param ?? item.target;
    if (typeof param !== "string" || !param) continue;
    const from = item.from ?? item.before ?? 0;
    const to = item.to ?? item.after ?? 0;
    mapped.push({ param, from, to, reason });
  }
  return mapped;
}

export function mapBackendRecipe(
  v: BackendRecipeVersion,
  presetLabel?: string,
): RecipeVersion {
  const mappedSource: RecipeVersion["source"] =
    v.source === "starter" ? "starter" : v.source === "manual" ? "knobs" : "llm";
  return {
    version_id: v.id,
    parent_id: v.parent_id,
    preset_id: v.preset_id,
    preset_label: presetLabel,
    source: mappedSource,
    params: v.params,
    diff: mapBackendDiff(v.ops, v.source),
    created_at: v.created_at,
  };
}

export function mapThreadMessages(
  thread: ThreadResponse,
  presetNamesById?: Map<string, string>,
): ChatMessage[] {
  const activeVer = thread.active_version;
  return thread.messages.map((m) => {
    const rawVer =
      m.role === "assistant"
        ? (m.recipe ??
          (m.recipe_version_id ? thread.versions?.[m.recipe_version_id] : null) ??
          (activeVer && m.recipe_version_id === activeVer.id ? activeVer : null))
        : null;
    const matchedVer = rawVer
      ? mapBackendRecipe(
          rawVer,
          rawVer.preset_id ? presetNamesById?.get(rawVer.preset_id) : undefined,
        )
      : null;
    return {
      id: m.id,
      role: m.role,
      content: m.content,
      status: m.status === "error" ? "error" : "complete",
      recipe: matchedVer,
      created_at: m.created_at,
    };
  });
}

function inferStarterMood(title: string, id: string): VinylMood {
  const s = `${id} ${title}`.toLowerCase();
  if (s.includes("slowed") || s.includes("dreamy")) return "slowed";
  if (s.includes("lofi") || s.includes("lo-fi")) return "lofi";
  if (s.includes("bass") || s.includes("gym") || s.includes("energy")) return "energy";
  if (s.includes("wide") || s.includes("spatial") || s.includes("headphone")) return "spatial";
  return "custom";
}

export async function getThread(trackId: string): Promise<ThreadResponse> {
  const res = await fetch(`/api/tracks/${trackId}/thread`);
  if (!res.ok) throw new Error(`Failed to load chat thread (${res.status})`);
  return (await res.json()) as ThreadResponse;
}

export async function getStarters(trackId: string): Promise<StarterCard[]> {
  const res = await fetch(`/api/tracks/${trackId}/starters`);
  if (!res.ok) throw new Error(`Failed to load starters (${res.status})`);
  const data = (await res.json()) as {
    track_id: string;
    starters: Array<{ id: string; title: string; subtitle: string; preset_id: string }>;
  };
  return data.starters.map((s) => ({
    id: s.id,
    title: s.title,
    subtitle: s.subtitle,
    preset_id: s.preset_id,
    mood: inferStarterMood(s.title, s.id),
  }));
}

export async function getLlmHealth(): Promise<LlmHealth> {
  const res = await fetch("/api/llm/health");
  if (!res.ok) throw new Error(`LLM health check failed (${res.status})`);
  return (await res.json()) as LlmHealth;
}

export async function warmLlm(): Promise<{ warmed: boolean; gpu_busy: boolean }> {
  const res = await fetch("/api/llm/warm", { method: "POST" });
  if (!res.ok) return { warmed: false, gpu_busy: false };
  return (await res.json()) as { warmed: boolean; gpu_busy: boolean };
}

export async function revertVersion(
  threadId: string,
  versionId: string,
): Promise<{ thread_id: string; active_version_id: string; active_version: BackendRecipeVersion }> {
  const res = await fetch(`/api/chat/threads/${threadId}/revert`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version_id: versionId }),
  });
  if (!res.ok) throw new Error(`Failed to revert version (${res.status})`);
  return (await res.json()) as {
    thread_id: string;
    active_version_id: string;
    active_version: BackendRecipeVersion;
  };
}

export async function clearThread(threadId: string): Promise<void> {
  const res = await fetch(`/api/chat/threads/${threadId}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Failed to clear thread (${res.status})`);
}

export interface ImportRecipeResult {
  thread_id: string;
  active_version_id: string;
  version: BackendRecipeVersion;
  message: {
    id: string;
    thread_id: string;
    role: "assistant";
    content: string;
    recipe_version_id: string | null;
    recipe?: BackendRecipeVersion | null;
    status: string;
    created_at: string;
  };
  summary: string;
  warnings: string[];
}

export async function importRecipeToThread(
  threadId: string,
  file: File,
): Promise<ImportRecipeResult> {
  if (file.size > 64 * 1024) {
    throw new Error("Recipe JSON exceeds 64 KB limit.");
  }
  const rawText = await file.text();
  try {
    JSON.parse(rawText);
  } catch {
    throw new Error("Invalid JSON file.");
  }

  const res = await fetch(`/api/chat/threads/${threadId}/import-recipe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rawText,
  });
  if (!res.ok) {
    let detail = `Failed to import recipe (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { detail?: string }; detail?: string };
      detail = errBody.error?.detail || errBody.detail || detail;
    } catch {
      // ignore parse error
    }
    throw new Error(detail);
  }
  return (await res.json()) as ImportRecipeResult;
}

export async function streamTurn(
  threadId: string,
  payload: TurnPayload,
  onEvent: (ev: ChatSseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/chat/threads/${threadId}/turns`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (res.status === 409) {
    let activeId: string | null = null;
    try {
      const body = (await res.json()) as {
        error?: { detail?: { active_version_id?: string | null } };
      };
      activeId = body.error?.detail?.active_version_id ?? null;
    } catch {
      // ignore parse failure
    }
    throw new ChatConflictError("Thread version changed; refreshed latest state.", activeId);
  }

  if (!res.ok || !res.body) {
    throw new Error(`Chat turn request failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const processBlock = (block: string) => {
    const trimmed = block.trim();
    if (!trimmed) return;
    let eventName = "";
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (!eventName || dataLines.length === 0) return;
    try {
      const parsed = JSON.parse(dataLines.join("\n")) as unknown;
      onEvent({ event: eventName, data: parsed } as ChatSseEvent);
    } catch {
      // ignore malformed SSE JSON block
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx = buffer.indexOf("\n\n");
    while (sepIdx !== -1) {
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      processBlock(block);
      sepIdx = buffer.indexOf("\n\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    processBlock(buffer);
  }
}

function num(params: Params, key: string, fallback: number): number {
  const v = params[key];
  return typeof v === "number" ? v : fallback;
}

function str(params: Params, key: string, fallback: string): string {
  const v = params[key];
  return typeof v === "string" ? v : fallback;
}

export function paramsToRemixPlan(params: Params): RemixPlan {
  const wet = num(params, "reverb_wet", 0);
  const reverbMode = str(params, "reverb_profile", "none");
  const reverbEnabled = wet > 0.001 || (reverbMode !== "none" && reverbMode !== "off");
  const reverbProfile = !reverbEnabled
    ? "none"
    : reverbMode === "headphone_light" ||
        reverbMode === "room" ||
        reverbMode === "hall" ||
        reverbMode === "cathedral"
      ? reverbMode
      : wet >= 0.38
        ? "cathedral"
        : wet >= 0.31
          ? "hall"
          : wet >= 0.25
            ? "room"
            : "headphone_light";

  const pitch = num(params, "pitch_semitones", 0);
  const tempoRatio = num(params, "tempo_ratio", 1.0);
  const timeMode = str(params, "time_mode", Math.abs(pitch) > 1e-3 ? "stretch" : "varispeed");
  const lowpass = num(params, "lowpass_hz", 20000);
  const highpass = num(params, "highpass_hz", 20);
  const bitcrush = num(params, "bitcrush_bits", 24);
  const delayMix = num(params, "delay_mix", 0);
  const chorusMix = num(params, "chorus_mix", 0);
  const sidechainDepth = num(params, "sidechain_depth", 0);
  const sweepIntro = num(params, "filter_sweep_intro_sec", 0);
  const sweepOutro = num(params, "filter_sweep_outro_sec", 0);
  const sweepEnabled =
    str(params, "filter_sweep", "off") === "on" || sweepIntro > 0.05 || sweepOutro > 0.05;
  const sectionAwareEnabled = str(params, "section_aware", "off") === "on";
  const rawSpatial = str(params, "spatial_mode", "off");
  const spatialMode =
    rawSpatial === "stereo_wide" || rawSpatial === "4d" || rawSpatial === "8d"
      ? rawSpatial
      : "off";
  const ambienceName = str(params, "ambience_name", "none");

  return {
    schema_version: 2,
    stems: {
      vocals: num(params, "vocals_gain", 1.0),
      drums: num(params, "drums_gain", 1.0),
      bass: num(params, "bass_gain", 1.0),
      other: num(params, "other_gain", 1.0),
    },
    time_pitch:
      timeMode === "stretch"
        ? { mode: "stretch", tempo_ratio: tempoRatio, pitch_semitones: pitch }
        : { mode: "varispeed", tempo_ratio: tempoRatio },
    reverb: {
      enabled: reverbEnabled,
      profile: reverbProfile,
      room_size: num(params, "reverb_room_size", 0.35),
      damping: num(params, "reverb_damping", 0.5),
      wet_level: wet,
      highpass_hz: num(params, "reverb_highpass_hz", 250),
      lowpass_hz: num(params, "reverb_lowpass_hz", 9000),
      pre_delay_ms: num(params, "reverb_pre_delay_ms", 20),
    },
    tone_lofi: {
      lowpass_hz: lowpass < 19999 ? lowpass : null,
      highpass_hz: highpass > 20.5 ? highpass : null,
      bass_boost_db: num(params, "bass_boost_db", 0),
      bitcrush_bits: bitcrush < 23.5 ? bitcrush : null,
      drive_db: num(params, "drive_db", 0),
      mid_bump_db: num(params, "mid_bump_db", 0),
    },
    stereo: {
      width: num(params, "stereo_width", 1.0),
      mono_below_hz: num(params, "mono_below_hz", 0.0),
    },
    delay: {
      enabled: delayMix > 0.001,
      delay_ms: num(params, "delay_ms", 375),
      feedback: num(params, "delay_feedback", 0.25),
      mix: delayMix,
      highpass_hz: num(params, "delay_highpass_hz", 250),
      lowpass_hz: num(params, "delay_lowpass_hz", 4500),
    },
    modulation: {
      enabled: chorusMix > 0.001,
      rate_hz: num(params, "chorus_rate_hz", 0.6),
      depth: num(params, "chorus_depth", 0.25),
      mix: chorusMix,
    },
    filter_sweep: {
      enabled: sweepEnabled,
      intro_sec: sweepEnabled ? (sweepIntro > 0 ? sweepIntro : 6.0) : 0.0,
      outro_sec: sweepEnabled ? sweepOutro : 0.0,
      start_hz: num(params, "filter_sweep_start_hz", 420.0),
    },
    sidechain_pump: {
      enabled: sidechainDepth > 0.001,
      depth: sidechainDepth,
      attack_ms: num(params, "sidechain_attack_ms", 25.0),
    },
    section_aware: {
      enabled: sectionAwareEnabled,
      chorus_width_boost: 0.2,
      chorus_reverb_boost: 0.12,
      verse_trim_db: -0.5,
    },
    spatial_8d: {
      enabled: spatialMode === "8d" || spatialMode === "4d",
      mode: spatialMode,
      bars_per_cycle: num(params, "spatial_bars", 4.0),
      depth: num(params, "spatial_depth", 0.75),
    },
    ambience:
      ambienceName && ambienceName !== "none"
        ? [{ name: ambienceName, relative_db: num(params, "ambience_db", -18.0) }]
        : [],
    ambience_seed: 1234,
    mastering: {
      target_lufs: num(params, "target_lufs", -14.0),
      true_peak_limit_db: -1.5,
    },
  };
}
