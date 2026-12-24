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
  before?: number;
  after?: number;
  delta?: number;
  target?: string;
  from?: number;
  to?: number;
  action?: string;
}

export interface BackendRecipeVersion {
  id: string;
  thread_id: string;
  parent_id: string | null;
  source: string;
  preset_id: string | null;
  params: Record<string, number>;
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
  client_msg_id: string | null;
  status: "streaming" | "complete" | "error";
  created_at: string;
}

export interface ThreadResponse {
  id: string;
  track_id: string;
  active_version_id: string | null;
  active_version: BackendRecipeVersion | null;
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
    const from = typeof item.from === "number" ? item.from : (item.before ?? 0);
    const to = typeof item.to === "number" ? item.to : (item.after ?? 0);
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
    const matchedVer =
      m.role === "assistant" &&
      activeVer &&
      m.recipe_version_id === activeVer.id
        ? mapBackendRecipe(
            activeVer,
            activeVer.preset_id ? presetNamesById?.get(activeVer.preset_id) : undefined,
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

export function paramsToRemixPlan(params: Params): RemixPlan {
  const wet = params.reverb_wet ?? 0;
  const reverbEnabled = wet > 0.001;
  const reverbProfile = !reverbEnabled
    ? "none"
    : wet >= 0.38
      ? "cathedral"
      : wet >= 0.31
        ? "hall"
        : wet >= 0.25
          ? "room"
          : "headphone_light";

  const pitch = params.pitch_semitones ?? 0;
  const tempoRatio = params.tempo_ratio ?? 1.0;
  const lowpass = params.lowpass_hz ?? 20000;
  const highpass = params.highpass_hz ?? 20;
  const delayMix = params.delay_mix ?? 0;
  const chorusMix = params.chorus_mix ?? 0;
  const sidechainDepth = params.sidechain_depth ?? 0;

  return {
    schema_version: 2,
    stems: {
      vocals: params.vocals_gain ?? 1.0,
      drums: params.drums_gain ?? 1.0,
      bass: params.bass_gain ?? 1.0,
      other: params.other_gain ?? 1.0,
    },
    time_pitch:
      Math.abs(pitch) > 1e-3
        ? { mode: "stretch", tempo_ratio: tempoRatio, pitch_semitones: pitch }
        : { mode: "varispeed", tempo_ratio: tempoRatio },
    reverb: {
      enabled: reverbEnabled,
      profile: reverbProfile,
      room_size: params.reverb_room_size ?? 0.35,
      damping: params.reverb_damping ?? 0.5,
      wet_level: wet,
      highpass_hz: params.reverb_highpass_hz ?? 250,
      lowpass_hz: params.reverb_lowpass_hz ?? 9000,
      pre_delay_ms: params.reverb_pre_delay_ms ?? 20,
    },
    tone_lofi: {
      lowpass_hz: lowpass < 19999 ? lowpass : null,
      highpass_hz: highpass > 20.5 ? highpass : null,
      bass_boost_db: params.bass_boost_db ?? 0,
      bitcrush_bits: null,
      drive_db: params.drive_db ?? 0,
      mid_bump_db: params.mid_bump_db ?? 0,
    },
    stereo: {
      width: params.stereo_width ?? 1.0,
      mono_below_hz: params.mono_below_hz ?? 0.0,
    },
    delay: {
      enabled: delayMix > 0.001,
      delay_ms: params.delay_ms ?? 375,
      feedback: params.delay_feedback ?? 0.25,
      mix: delayMix,
      highpass_hz: 250,
      lowpass_hz: 4500,
    },
    modulation: {
      enabled: chorusMix > 0.001,
      rate_hz: 0.6,
      depth: 0.25,
      mix: chorusMix,
    },
    filter_sweep: {
      enabled: false,
      intro_sec: 6.0,
      outro_sec: 0.0,
      start_hz: 420.0,
    },
    sidechain_pump: {
      enabled: sidechainDepth > 0.001,
      depth: sidechainDepth,
      attack_ms: 25.0,
    },
    section_aware: {
      enabled: false,
      chorus_width_boost: 0.2,
      chorus_reverb_boost: 0.12,
      verse_trim_db: -0.5,
    },
    spatial_8d: {
      enabled: false,
      mode: "off",
      bars_per_cycle: 4.0,
      depth: 0.75,
    },
    ambience: [],
    ambience_seed: 1234,
    mastering: {
      target_lufs: -14.0,
      true_peak_limit_db: -1.5,
    },
  };
}
