import {
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Coffee,
  Disc3,
  Droplets,
  Dumbbell,
  Flame,
  Globe,
  Headphones,
  Heart,
  Info,
  Mic,
  Moon,
  Music,
  Radio,
  Sliders,
  Sparkles,
  Trash2,
  Waves,
  Zap,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChatConflictError,
  clearThread,
  getLlmHealth,
  getStarters,
  getThread,
  mapBackendDiff,
  mapBackendRecipe,
  mapThreadMessages,
  paramsToRemixPlan,
  revertVersion,
  streamTurn,
  warmLlm,
} from "../api/chat";
import { ApiError, validateRecipe } from "../api/client";
import type {
  AmbienceItem,
  IntentPayload,
  PlanResponse,
  Preset,
  RemixPlan,
  SpatialMode,
} from "../types/wavecraft";
import {
  ChatStudio,
  type ChatMessage as StudioChatMessage,
  type LlmHealth,
  type Params as StudioParams,
  type StarterCard,
  type TurnStage,
} from "./studio/ChatStudio";
import {
  KNOBS_DEFAULTS,
  KnobsConsole,
  type AmbienceName,
  type DelayDivision,
  type KnobsState,
  type ReverbProfile,
} from "./studio/KnobsConsole";
import type { VinylMood } from "./studio/VinylDock";

const PRESET_MOOD_STYLES: Record<VinylMood, { accent: string; deep: string }> = {
  original: { accent: "#10b981", deep: "#064e3b" },
  slowed: { accent: "#6366f1", deep: "#312e81" },
  lofi: { accent: "#f59e0b", deep: "#78350f" },
  energy: { accent: "#f43f5e", deep: "#881337" },
  spatial: { accent: "#06b6d4", deep: "#164e63" },
  custom: { accent: "#8b5cf6", deep: "#4c1d95" },
};

function resolvePresetMood(preset: Preset): VinylMood {
  const style = (preset.intent?.style ?? "").toLowerCase();
  const name = preset.name.toLowerCase();
  if (style === "club_dj" || style === "vocal_focus" || name.includes("club") || name.includes("vocal")) {
    return "original";
  }
  if (
    style === "slowed_reverb" ||
    style === "sad_heartbreak" ||
    style === "ambient_chill" ||
    name.includes("slowed") ||
    name.includes("sad") ||
    name.includes("heartbreak")
  ) {
    return "slowed";
  }
  if (
    style === "lofi" ||
    style === "old_radio" ||
    style === "late_night_drive" ||
    name.includes("lo-fi") ||
    name.includes("lofi") ||
    name.includes("radio") ||
    name.includes("late night")
  ) {
    return "lofi";
  }
  if (
    style === "gym_bass" ||
    style === "phonk_drift" ||
    style === "nightcore" ||
    style === "speed_up" ||
    name.includes("gym") ||
    name.includes("phonk") ||
    name.includes("nightcore") ||
    name.includes("speed up")
  ) {
    return "energy";
  }
  if (
    style === "underwater" ||
    style === "another_room" ||
    style === "in_another_room" ||
    style === "spatial_8d" ||
    name.includes("underwater") ||
    name.includes("room") ||
    name.includes("headphone")
  ) {
    return "spatial";
  }
  return "custom";
}

const WAVE_PATHS = [
  "M0 40 C 35 16, 65 54, 110 26 C 145 4, 175 44, 210 18",
  "M0 32 C 40 52, 75 10, 120 34 C 155 50, 180 14, 210 28",
  "M0 24 C 30 44, 70 46, 105 20 C 140 2, 175 38, 210 22",
  "M0 44 C 45 26, 80 12, 125 38 C 160 54, 185 18, 210 30",
];

function PresetIcon({ preset, mood }: { preset: Preset; mood: VinylMood }) {
  const cls = "h-4 w-4 shrink-0";
  const style = (preset.intent?.style ?? "").toLowerCase();
  const name = preset.name.toLowerCase();

  if (style === "club_dj" || name.includes("club")) return <Disc3 className={cls} />;
  if (name.includes("headphone")) return <Headphones className={cls} />;
  if (style === "gym_bass" || name.includes("gym")) return <Dumbbell className={cls} />;
  if (style === "another_room" || style === "in_another_room" || name.includes("room")) {
    return <Box className={cls} />;
  }
  if (style === "instrumental" || name.includes("instrumental")) return <Music className={cls} />;
  if (style === "late_night_drive" || name.includes("late night")) return <Moon className={cls} />;
  if (style === "lofi" || name.includes("lo-fi") || name.includes("lofi")) {
    return <Coffee className={cls} />;
  }
  if (style === "nightcore" || name.includes("nightcore")) return <Sparkles className={cls} />;
  if (style === "old_radio" || name.includes("radio")) return <Radio className={cls} />;
  if (style === "phonk_drift" || name.includes("phonk")) return <Flame className={cls} />;
  if (style === "sad_heartbreak" || name.includes("sad") || name.includes("heartbreak")) {
    return <Heart className={cls} />;
  }
  if (style === "slowed_reverb" || name.includes("slowed")) return <Waves className={cls} />;
  if (style === "speed_up" || name.includes("speed up")) return <Zap className={cls} />;
  if (style === "underwater" || name.includes("underwater")) return <Droplets className={cls} />;
  if (style === "vocal_focus" || name.includes("vocal")) return <Mic className={cls} />;

  switch (mood) {
    case "original":
      return <Sparkles className={cls} />;
    case "slowed":
      return <Waves className={cls} />;
    case "lofi":
      return <Radio className={cls} />;
    case "energy":
      return <Flame className={cls} />;
    case "spatial":
      return <Headphones className={cls} />;
    case "custom":
      return <Sliders className={cls} />;
  }
}

const SPATIAL_OPTIONS: Array<{ value: SpatialMode; label: string }> = [
  { value: "off", label: "Off" },
  { value: "stereo_wide", label: "Wide" },
  { value: "4d", label: "4D" },
  { value: "8d", label: "8D" },
];

function createDefaultKnobPlan(): RemixPlan {
  return {
    schema_version: 2,
    stems: { vocals: 1.0, drums: 1.0, bass: 1.0, other: 1.0 },
    time_pitch: { mode: "varispeed", tempo_ratio: 1.0 },
    reverb: {
      enabled: true,
      profile: "headphone_light",
      room_size: 0.35,
      damping: 0.55,
      wet_level: 0.0,
      highpass_hz: 320,
      lowpass_hz: 9000,
      pre_delay_ms: 20,
    },
    tone_lofi: {
      lowpass_hz: null,
      highpass_hz: 35,
      bass_boost_db: 0.0,
      bitcrush_bits: null,
      drive_db: 0.0,
      mid_bump_db: 0.0,
    },
    stereo: { width: 1.0, mono_below_hz: 0.0 },
    delay: {
      enabled: false,
      delay_ms: 375.0,
      feedback: 0.25,
      mix: 0.18,
      highpass_hz: 250.0,
      lowpass_hz: 4500.0,
    },
    modulation: { enabled: false, rate_hz: 0.6, depth: 0.25, mix: 0.22 },
    filter_sweep: { enabled: false, intro_sec: 6.0, outro_sec: 0.0, start_hz: 420.0 },
    sidechain_pump: { enabled: false, depth: 0.28, attack_ms: 25.0 },
    section_aware: {
      enabled: false,
      chorus_width_boost: 0.2,
      chorus_reverb_boost: 0.12,
      verse_trim_db: -0.5,
    },
    spatial_8d: { enabled: false, mode: "off", bars_per_cycle: 4.0, depth: 0.75 },
    ambience: [],
    ambience_seed: 1234,
    mastering: { target_lufs: -14.0, true_peak_limit_db: -1.5 },
  };
}

function hydrateKnobPlan(plan: RemixPlan): RemixPlan {
  const defaults = createDefaultKnobPlan();
  const spatialMode: SpatialMode =
    plan.spatial_8d.mode ?? (plan.spatial_8d.enabled ? "8d" : "off");
  return {
    ...defaults,
    ...plan,
    tone_lofi: {
      ...defaults.tone_lofi,
      ...plan.tone_lofi,
    },
    stereo: {
      ...defaults.stereo!,
      ...plan.stereo,
    },
    delay: {
      ...defaults.delay!,
      ...plan.delay,
    },
    modulation: {
      ...defaults.modulation!,
      ...plan.modulation,
    },
    filter_sweep: {
      ...defaults.filter_sweep!,
      ...plan.filter_sweep,
    },
    sidechain_pump: {
      ...defaults.sidechain_pump!,
      ...plan.sidechain_pump,
    },
    section_aware: {
      ...defaults.section_aware!,
      ...plan.section_aware,
    },
    spatial_8d: {
      ...defaults.spatial_8d,
      ...plan.spatial_8d,
      mode: spatialMode,
    },
  };
}

function remixPlanToKnobsState(plan: RemixPlan, delayDivision: DelayDivision): KnobsState {
  const spatialMode = plan.spatial_8d.mode ?? (plan.spatial_8d.enabled ? "8d" : "off");
  const ambName = (plan.ambience[0]?.name ?? "none") as AmbienceName;
  const validAmb: AmbienceName =
    ambName === "light_rain" ||
    ambName === "vinyl_crackle" ||
    ambName === "cafe_hum" ||
    ambName === "night_ambience"
      ? ambName
      : "none";

  return {
    vocals_gain: plan.stems.vocals,
    drums_gain: plan.stems.drums,
    bass_gain: plan.stems.bass,
    other_gain: plan.stems.other,
    vocals_muted: plan.stems.vocals <= 0.001,
    drums_muted: plan.stems.drums <= 0.001,
    bass_muted: plan.stems.bass <= 0.001,
    other_muted: plan.stems.other <= 0.001,
    time_mode: plan.time_pitch.mode,
    tempo_ratio: plan.time_pitch.tempo_ratio,
    pitch_semitones:
      plan.time_pitch.mode === "stretch" ? (plan.time_pitch.pitch_semitones ?? 0) : 0,
    reverb_profile: (plan.reverb.enabled ? plan.reverb.profile : "none") as ReverbProfile,
    reverb_wet: plan.reverb.enabled ? (plan.reverb.wet_level ?? 0.22) : 0,
    reverb_room_size: plan.reverb.room_size ?? 0.35,
    reverb_damping: plan.reverb.damping ?? 0.5,
    reverb_highpass_hz: plan.reverb.highpass_hz ?? 250,
    reverb_lowpass_hz: plan.reverb.lowpass_hz ?? 9000,
    reverb_pre_delay_ms: plan.reverb.pre_delay_ms ?? 20,
    lowpass_hz: plan.tone_lofi.lowpass_hz ?? 20000,
    highpass_hz: plan.tone_lofi.highpass_hz ?? 20,
    bass_boost_db: plan.tone_lofi.bass_boost_db ?? 0,
    drive_db: plan.tone_lofi.drive_db ?? 0,
    mid_bump_db: plan.tone_lofi.mid_bump_db ?? 0,
    bitcrush_bits: plan.tone_lofi.bitcrush_bits ?? 24,
    spatial_mode: spatialMode,
    stereo_width: plan.stereo?.width ?? 1.0,
    mono_below_hz: plan.stereo?.mono_below_hz ?? 0,
    spatial_bars: plan.spatial_8d.bars_per_cycle ?? 4,
    spatial_depth: plan.spatial_8d.depth ?? 0.75,
    ambience_name: validAmb,
    ambience_db: plan.ambience[0]?.relative_db ?? -18,
    delay_enabled: plan.delay?.enabled ?? false,
    delay_division: delayDivision,
    delay_ms: plan.delay?.delay_ms ?? 375,
    delay_feedback: plan.delay?.feedback ?? 0.35,
    delay_mix: plan.delay?.mix ?? 0.2,
    delay_highpass_hz: plan.delay?.highpass_hz ?? 250,
    delay_lowpass_hz: plan.delay?.lowpass_hz ?? 4500,
    chorus_enabled: plan.modulation?.enabled ?? false,
    chorus_rate_hz: plan.modulation?.rate_hz ?? 1.2,
    chorus_depth: plan.modulation?.depth ?? 0.4,
    chorus_mix: plan.modulation?.mix ?? 0.25,
    filter_sweep_enabled: plan.filter_sweep?.enabled ?? false,
    filter_sweep_intro_sec: plan.filter_sweep?.intro_sec ?? 4,
    filter_sweep_outro_sec: plan.filter_sweep?.outro_sec ?? 4,
    filter_sweep_start_hz: plan.filter_sweep?.start_hz ?? 420,
    sidechain_enabled: plan.sidechain_pump?.enabled ?? false,
    sidechain_depth: plan.sidechain_pump?.depth ?? 0.3,
    sidechain_attack_ms: plan.sidechain_pump?.attack_ms ?? 25,
    section_aware: plan.section_aware?.enabled ?? false,
    target_lufs: plan.mastering?.target_lufs ?? -14,
  };
}

const REVERB_PROFILE_WET: Record<ReverbProfile, number> = {
  none: 0,
  headphone_light: 0.22,
  room: 0.28,
  hall: 0.34,
  cathedral: 0.42,
};

function applyKnobsPatch(prev: RemixPlan, patch: Partial<KnobsState>): RemixPlan {
  const next = hydrateKnobPlan(prev);

  if (patch.vocals_gain !== undefined) next.stems.vocals = patch.vocals_gain;
  if (patch.drums_gain !== undefined) next.stems.drums = patch.drums_gain;
  if (patch.bass_gain !== undefined) next.stems.bass = patch.bass_gain;
  if (patch.other_gain !== undefined) next.stems.other = patch.other_gain;

  if (patch.vocals_muted !== undefined) {
    next.stems.vocals = patch.vocals_muted ? 0 : (next.stems.vocals <= 0.001 ? 1.0 : next.stems.vocals);
  }
  if (patch.drums_muted !== undefined) {
    next.stems.drums = patch.drums_muted ? 0 : (next.stems.drums <= 0.001 ? 1.0 : next.stems.drums);
  }
  if (patch.bass_muted !== undefined) {
    next.stems.bass = patch.bass_muted ? 0 : (next.stems.bass <= 0.001 ? 1.0 : next.stems.bass);
  }
  if (patch.other_muted !== undefined) {
    next.stems.other = patch.other_muted ? 0 : (next.stems.other <= 0.001 ? 1.0 : next.stems.other);
  }

  if (
    patch.time_mode !== undefined ||
    patch.tempo_ratio !== undefined ||
    patch.pitch_semitones !== undefined
  ) {
    const mode = patch.time_mode ?? next.time_pitch.mode;
    const tempo = patch.tempo_ratio ?? next.time_pitch.tempo_ratio;
    const pitch =
      patch.pitch_semitones ??
      (next.time_pitch.mode === "stretch" ? (next.time_pitch.pitch_semitones ?? 0) : 0);
    next.time_pitch =
      mode === "stretch"
        ? { mode: "stretch", tempo_ratio: tempo, pitch_semitones: pitch }
        : { mode: "varispeed", tempo_ratio: tempo };
  }

  if (patch.reverb_profile !== undefined) {
    const prof = patch.reverb_profile;
    next.reverb.profile = prof;
    next.reverb.enabled = prof !== "none";
    if (prof === "none") {
      next.reverb.wet_level = 0;
    } else if ((next.reverb.wet_level ?? 0) <= 0.001 && patch.reverb_wet === undefined) {
      next.reverb.wet_level = REVERB_PROFILE_WET[prof];
    }
  }
  if (patch.reverb_wet !== undefined) {
    next.reverb.wet_level = patch.reverb_wet;
    next.reverb.enabled = patch.reverb_wet > 0.001 && next.reverb.profile !== "none";
  }
  if (patch.reverb_room_size !== undefined) next.reverb.room_size = patch.reverb_room_size;
  if (patch.reverb_damping !== undefined) next.reverb.damping = patch.reverb_damping;
  if (patch.reverb_highpass_hz !== undefined) next.reverb.highpass_hz = patch.reverb_highpass_hz;
  if (patch.reverb_lowpass_hz !== undefined) next.reverb.lowpass_hz = patch.reverb_lowpass_hz;
  if (patch.reverb_pre_delay_ms !== undefined) next.reverb.pre_delay_ms = patch.reverb_pre_delay_ms;

  if (patch.lowpass_hz !== undefined) {
    next.tone_lofi.lowpass_hz = patch.lowpass_hz >= 19999 ? null : patch.lowpass_hz;
  }
  if (patch.highpass_hz !== undefined) {
    next.tone_lofi.highpass_hz = patch.highpass_hz <= 20.5 ? null : patch.highpass_hz;
  }
  if (patch.bass_boost_db !== undefined) next.tone_lofi.bass_boost_db = patch.bass_boost_db;
  if (patch.drive_db !== undefined) next.tone_lofi.drive_db = patch.drive_db;
  if (patch.mid_bump_db !== undefined) next.tone_lofi.mid_bump_db = patch.mid_bump_db;
  if (patch.bitcrush_bits !== undefined) {
    next.tone_lofi.bitcrush_bits = patch.bitcrush_bits >= 23.5 ? null : patch.bitcrush_bits;
  }

  if (patch.spatial_mode !== undefined) {
    next.spatial_8d.mode = patch.spatial_mode;
    next.spatial_8d.enabled = patch.spatial_mode === "4d" || patch.spatial_mode === "8d";
  }
  if (patch.spatial_bars !== undefined) next.spatial_8d.bars_per_cycle = patch.spatial_bars;
  if (patch.spatial_depth !== undefined) next.spatial_8d.depth = patch.spatial_depth;
  if (patch.stereo_width !== undefined) next.stereo!.width = patch.stereo_width;
  if (patch.mono_below_hz !== undefined) next.stereo!.mono_below_hz = patch.mono_below_hz;

  if (patch.ambience_name !== undefined) {
    if (patch.ambience_name === "none") {
      next.ambience = [];
    } else {
      next.ambience = [
        { name: patch.ambience_name, relative_db: next.ambience[0]?.relative_db ?? -18 },
      ];
    }
  }
  if (patch.ambience_db !== undefined && next.ambience.length > 0) {
    next.ambience = [{ ...next.ambience[0], relative_db: patch.ambience_db }];
  }

  if (patch.delay_enabled !== undefined) next.delay!.enabled = patch.delay_enabled;
  if (patch.delay_ms !== undefined) next.delay!.delay_ms = patch.delay_ms;
  if (patch.delay_feedback !== undefined) next.delay!.feedback = patch.delay_feedback;
  if (patch.delay_mix !== undefined) next.delay!.mix = patch.delay_mix;
  if (patch.delay_highpass_hz !== undefined) next.delay!.highpass_hz = patch.delay_highpass_hz;
  if (patch.delay_lowpass_hz !== undefined) next.delay!.lowpass_hz = patch.delay_lowpass_hz;

  if (patch.chorus_enabled !== undefined) next.modulation!.enabled = patch.chorus_enabled;
  if (patch.chorus_rate_hz !== undefined) next.modulation!.rate_hz = patch.chorus_rate_hz;
  if (patch.chorus_depth !== undefined) next.modulation!.depth = patch.chorus_depth;
  if (patch.chorus_mix !== undefined) next.modulation!.mix = patch.chorus_mix;

  if (patch.filter_sweep_enabled !== undefined) {
    next.filter_sweep!.enabled = patch.filter_sweep_enabled;
  }
  if (patch.filter_sweep_intro_sec !== undefined) {
    next.filter_sweep!.intro_sec = patch.filter_sweep_intro_sec;
  }
  if (patch.filter_sweep_outro_sec !== undefined) {
    next.filter_sweep!.outro_sec = patch.filter_sweep_outro_sec;
  }
  if (patch.filter_sweep_start_hz !== undefined) {
    next.filter_sweep!.start_hz = patch.filter_sweep_start_hz;
  }

  if (patch.sidechain_enabled !== undefined) {
    next.sidechain_pump!.enabled = patch.sidechain_enabled;
  }
  if (patch.sidechain_depth !== undefined) {
    next.sidechain_pump!.depth = patch.sidechain_depth;
  }
  if (patch.sidechain_attack_ms !== undefined) {
    next.sidechain_pump!.attack_ms = patch.sidechain_attack_ms;
  }

  if (patch.section_aware !== undefined) {
    next.section_aware!.enabled = patch.section_aware;
  }
  if (patch.target_lufs !== undefined) {
    next.mastering.target_lufs = patch.target_lufs;
  }

  return next;
}

interface RemixStudioPanelProps {
  trackId?: string | null;
  trackTitle?: string;
  trackArtist?: string;
  trackKey?: string | null;
  trackReady: boolean;
  trackBpm: number | null;
  stemsCached: boolean;
  hasStructure?: boolean;
  separating: boolean;
  analyzingStructure?: boolean;
  presets: Preset[];
  ambienceItems: AmbienceItem[];
  selectedPresetId: string | null;
  currentPlan: PlanResponse | null;
  promptPlan: PlanResponse | null;
  planning: boolean;
  promptPlanning: boolean;
  rendering: boolean;
  onFetchInfo?: () => void;
  onSeparate: () => void;
  onAnalyzeStructure?: () => void;
  onUpdateBpm?: (bpm: number) => void;
  onSelectPreset: (
    preset: Preset,
    opts: { spatialMode: SpatialMode; ambienceName: string; ambienceLevel: "subtle" | "medium" | "present" },
  ) => void;
  onPlanPrompt: (prompt: string) => void;
  onDeletePreset: (preset: Preset) => void;
  onSavePreset: (name: string, plan: RemixPlan) => Promise<void>;
  onSaveAdaptivePreset: (name: string, intent: IntentPayload, description: string) => Promise<void>;
  onRenderPlan: (
    plan: RemixPlan,
    mode: "preset" | "knobs" | "prompt",
    preview: boolean,
    promptText?: string,
  ) => void;
  mood?: VinylMood;
  infoContent?: ReactNode;
  requestedTab?: { tab: "presets" | "prompt" | "knobs" | "info"; seq: number } | null;
}

export function RemixStudioPanel({
  trackId = null,
  trackTitle = "Untitled Track",
  trackArtist,
  trackKey = null,
  trackReady,
  trackBpm,
  stemsCached,
  hasStructure = false,
  separating,
  analyzingStructure = false,
  presets,
  ambienceItems,
  selectedPresetId,
  currentPlan,
  planning,
  rendering,
  onFetchInfo,
  onSeparate,
  onAnalyzeStructure,
  onUpdateBpm,
  onSelectPreset,
  onDeletePreset,
  onSavePreset,
  onRenderPlan,
  mood = "original",
  infoContent,
  requestedTab,
}: RemixStudioPanelProps) {
  const moodAccent = PRESET_MOOD_STYLES[mood].accent;
  const [tab, setTab] = useState<"presets" | "prompt" | "knobs" | "info">("presets");
  const [rationaleOpen, setRationaleOpen] = useState(false);

  useEffect(() => {
    if (requestedTab) {
      setTab(requestedTab.tab);
    }
  }, [requestedTab]);
  const [spatialMode, setSpatialMode] = useState<SpatialMode>("off");
  const [ambienceName, setAmbienceName] = useState("");
  const [ambienceLevel, setAmbienceLevel] = useState<"subtle" | "medium" | "present">("medium");
  const [customBpm, setCustomBpm] = useState("");

  const [knobPlan, setKnobPlan] = useState<RemixPlan>(() => createDefaultKnobPlan());
  const [delayDivision, setDelayDivision] = useState<DelayDivision>("1/4");
  const [recipeWarnings, setRecipeWarnings] = useState<string[]>([]);
  const [recipeError, setRecipeError] = useState<string | null>(null);
  const recipeInputRef = useRef<HTMLInputElement | null>(null);

  const knobsState = useMemo(
    () => remixPlanToKnobsState(knobPlan, delayDivision),
    [knobPlan, delayDivision],
  );
  const isKnobsDirty = useMemo(
    () =>
      (Object.keys(KNOBS_DEFAULTS) as (keyof KnobsState)[]).some(
        (k) => knobsState[k] !== KNOBS_DEFAULTS[k],
      ),
    [knobsState],
  );

  // Conversational AI Chat state
  const [chatThreadId, setChatThreadId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<StudioChatMessage[]>([]);
  const [chatActiveVersionId, setChatActiveVersionId] = useState<string | null>(null);
  const [chatStarters, setChatStarters] = useState<StarterCard[]>([]);
  const [llmHealth, setLlmHealth] = useState<LlmHealth | null>(null);
  const [turnStage, setTurnStage] = useState<TurnStage>("idle");
  const chatAbortRef = useRef<AbortController | null>(null);
  const warmedOnceRef = useRef(false);
  const lastFailedPromptRef = useRef<string | null>(null);

  const presetNamesById = useMemo(
    () => new Map(presets.map((p) => [p.id, p.name])),
    [presets],
  );

  const loadChatContext = useCallback(
    async (tid: string, cancelled: { current: boolean }) => {
      try {
        const [threadRes, startersRes, healthRes] = await Promise.all([
          getThread(tid),
          getStarters(tid),
          getLlmHealth(),
        ]);
        if (cancelled.current) return;
        setChatThreadId(threadRes.id);
        setChatActiveVersionId(threadRes.active_version_id);
        setChatMessages(mapThreadMessages(threadRes, presetNamesById));
        setChatStarters(startersRes);
        setLlmHealth(healthRes);

        if (
          !warmedOnceRef.current &&
          healthRes.reachable &&
          !healthRes.gpu_busy &&
          !healthRes.model_loaded
        ) {
          warmedOnceRef.current = true;
          void warmLlm().then((w) => {
            if (!cancelled.current && w.warmed) {
              setLlmHealth((prev) => (prev ? { ...prev, model_loaded: true } : prev));
            }
          });
        }
      } catch {
        // fail gracefully; ChatStudio still renders offline/empty state
      }
    },
    [presetNamesById],
  );

  useEffect(() => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setTurnStage("idle");

    if (tab !== "prompt" || !trackId) return;
    const cancelled = { current: false };
    void loadChatContext(trackId, cancelled);
    return () => {
      cancelled.current = true;
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
    };
  }, [tab, trackId, loadChatContext]);

  const sendChatTurn = useCallback(
    async (opts: { text?: string; starter?: StarterCard }) => {
      if (!chatThreadId || !trackId) return;
      chatAbortRef.current?.abort();
      const controller = new AbortController();
      chatAbortRef.current = controller;

      const userLabel =
        opts.text ?? (opts.starter ? `${opts.starter.title}: ${opts.starter.subtitle}` : "");
      const clientMsgId = crypto.randomUUID();
      const userId = `u-${clientMsgId}`;
      const assistantId = `a-${clientMsgId}`;
      let activeSource = opts.starter ? "starter" : "llm";

      setChatMessages((prev) => [
        ...prev,
        { id: userId, role: "user", content: userLabel },
        { id: assistantId, role: "assistant", content: "", status: "streaming" },
      ]);
      setTurnStage(opts.starter ? "planning" : "loading_model");

      try {
        await streamTurn(
          chatThreadId,
          {
            client_msg_id: clientMsgId,
            expected_version_id: chatActiveVersionId,
            message: opts.text,
            starter_id: opts.starter?.id,
          },
          (ev) => {
            if (ev.event === "status") {
              setTurnStage(ev.data.stage);
            } else if (ev.event === "recipe") {
              activeSource = ev.data.source;
              const pLabel = ev.data.preset_id
                ? presetNamesById.get(ev.data.preset_id)
                : opts.starter?.title;
              const mapped = mapBackendRecipe(ev.data, pLabel);
              setChatActiveVersionId(ev.data.id);
              setChatMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, recipe: mapped } : m)),
              );
            } else if (ev.event === "diff") {
              const mappedDiff = mapBackendDiff(ev.data, activeSource);
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId && m.recipe
                    ? { ...m, recipe: { ...m.recipe, diff: mappedDiff } }
                    : m,
                ),
              );
            } else if (ev.event === "token") {
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + ev.data.text } : m,
                ),
              );
            } else if (ev.event === "error") {
              lastFailedPromptRef.current = userLabel;
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        status: "error",
                        error: {
                          code: "internal",
                          message: ev.data.detail || "Something went wrong.",
                          retryable: true,
                        },
                      }
                    : m,
                ),
              );
            } else if (ev.event === "done") {
              setTurnStage("idle");
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, status: m.status === "error" ? "error" : "complete" }
                    : m,
                ),
              );
              void getLlmHealth().then(setLlmHealth).catch(() => {});
            }
          },
          controller.signal,
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          setTurnStage("idle");
          setChatMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, status: "complete", content: m.content || "Stopped." }
                : m,
            ),
          );
          return;
        }
        setTurnStage("idle");
        if (err instanceof ChatConflictError) {
          await loadChatContext(trackId, { current: false });
          return;
        }
        lastFailedPromptRef.current = userLabel;
        const msg = err instanceof Error ? err.message : "Failed to run turn.";
        setChatMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  status: "error",
                  error: { code: "llm_unavailable", message: msg, retryable: true },
                }
              : m,
          ),
        );
      } finally {
        if (chatAbortRef.current === controller) {
          chatAbortRef.current = null;
        }
      }
    },
    [chatThreadId, trackId, chatActiveVersionId, presetNamesById, loadChatContext],
  );

  const handleCancelChatStream = useCallback(() => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setTurnStage("idle");
  }, []);

  const handleRevertChatVersion = useCallback(
    async (versionId: string) => {
      if (!chatThreadId) return;
      try {
        const res = await revertVersion(chatThreadId, versionId);
        setChatActiveVersionId(res.active_version_id);
      } catch {
        // ignore revert failure
      }
    },
    [chatThreadId],
  );

  const handleUndoChat = useCallback(async () => {
    const activeRecipe = chatMessages.find(
      (m) => m.recipe?.version_id === chatActiveVersionId,
    )?.recipe;
    if (activeRecipe?.parent_id) {
      await handleRevertChatVersion(activeRecipe.parent_id);
    }
  }, [chatMessages, chatActiveVersionId, handleRevertChatVersion]);

  const handleClearChat = useCallback(async () => {
    if (!chatThreadId) return;
    chatAbortRef.current?.abort();
    await clearThread(chatThreadId);
    setChatMessages([]);
    setChatActiveVersionId(null);
    setTurnStage("idle");
  }, [chatThreadId]);

  const findVersionParams = useCallback(
    (versionId: string): StudioParams | null => {
      const msg = chatMessages.find((m) => m.recipe?.version_id === versionId);
      return msg?.recipe?.params ?? null;
    },
    [chatMessages],
  );

  const handleChatPreview30s = useCallback(
    (versionId: string) => {
      const params = findVersionParams(versionId);
      if (!params) return;
      onRenderPlan(paramsToRemixPlan(params), "prompt", true);
    },
    [findVersionParams, onRenderPlan],
  );

  const handleChatRenderFull = useCallback(
    (versionId: string) => {
      const params = findVersionParams(versionId);
      if (!params) return;
      onRenderPlan(paramsToRemixPlan(params), "prompt", false);
    },
    [findVersionParams, onRenderPlan],
  );

  const handleChatTweakInKnobs = useCallback(
    (_versionId: string, params: StudioParams) => {
      setKnobPlan(hydrateKnobPlan(paramsToRemixPlan(params)));
      setTab("knobs");
    },
    [],
  );

  const activePreset = presets.find((p) => p.id === selectedPresetId) ?? null;

  async function handleImportRecipe(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setRecipeError(null);
    setRecipeWarnings([]);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const res = await validateRecipe(parsed);
      setKnobPlan(hydrateKnobPlan(res.plan));
      setRecipeWarnings(res.warnings);
    } catch (err) {
      setRecipeError(
        err instanceof ApiError ? err.detail : "Invalid recipe JSON file.",
      );
    }
  }

  useEffect(() => {
    if (currentPlan) {
      setKnobPlan(hydrateKnobPlan(currentPlan.remix_plan));
    }
  }, [currentPlan]);

  function triggerPreset(
    preset: Preset,
    nextSpatial = spatialMode,
    nextAmb = ambienceName,
    nextLvl = ambienceLevel,
  ) {
    onSelectPreset(preset, {
      spatialMode: nextSpatial,
      ambienceName: nextAmb,
      ambienceLevel: nextLvl,
    });
  }

  const stemsModified =
    Math.abs(knobPlan.stems.vocals - 1.0) > 1e-4 ||
    Math.abs(knobPlan.stems.drums - 1.0) > 1e-4 ||
    Math.abs(knobPlan.stems.bass - 1.0) > 1e-4 ||
    Math.abs(knobPlan.stems.other - 1.0) > 1e-4;

  const needsStemsWarning = stemsModified && !stemsCached;

  const activeTabStyle = {
    backgroundColor: `${moodAccent}30`,
    borderColor: `${moodAccent}80`,
    boxShadow: `0 0 16px ${moodAccent}2e`,
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 flex-col gap-2.5">
        <div className="inline-flex w-full rounded-xl border border-white/[0.06] bg-[#0a0b0f] p-1 text-xs">
          {(
            [
              { id: "presets", label: "Presets", icon: null },
              { id: "prompt", label: "AI", icon: <Sparkles className="h-3.5 w-3.5" /> },
              { id: "knobs", label: "Knobs", icon: <Sliders className="h-3.5 w-3.5" /> },
              { id: "info", label: "Info", icon: <Info className="h-3.5 w-3.5" /> },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                style={active ? activeTabStyle : undefined}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium transition-all duration-250 ${
                  active
                    ? "text-white"
                    : "border-transparent text-white/55 hover:text-white/90"
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </div>

        {tab === "presets" && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs w-full">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-white/50">Spatial</span>
              <div className="inline-flex items-center rounded-full border border-white/10 bg-black/30 p-0.5">
                {SPATIAL_OPTIONS.map((opt) => {
                  const active = spatialMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setSpatialMode(opt.value);
                        if (activePreset) {
                          triggerPreset(activePreset, opt.value, ambienceName, ambienceLevel);
                        }
                      }}
                      style={
                        active
                          ? {
                              backgroundColor: `${moodAccent}30`,
                              borderColor: `${moodAccent}80`,
                            }
                          : undefined
                      }
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all duration-200 ${
                        active
                          ? "text-white"
                          : "border-transparent text-white/55 hover:text-white/90"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {ambienceItems.length > 0 && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-white/50">Ambience</span>
                <select
                  value={ambienceName}
                  onChange={(e) => {
                    const next = e.target.value;
                    setAmbienceName(next);
                    if (activePreset) triggerPreset(activePreset, spatialMode, next, ambienceLevel);
                  }}
                  className="rounded-full border border-white/10 bg-black/30 px-2.5 py-1 text-[11px] text-zinc-200 outline-none focus:border-white/25"
                >
                  <option value="">None</option>
                  {ambienceItems.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.name}
                    </option>
                  ))}
                </select>
                {ambienceName && (
                  <select
                    value={ambienceLevel}
                    onChange={(e) => {
                      const next = e.target.value as "subtle" | "medium" | "present";
                      setAmbienceLevel(next);
                      if (activePreset) triggerPreset(activePreset, spatialMode, ambienceName, next);
                    }}
                    className="rounded-full border border-white/10 bg-black/30 px-2.5 py-1 text-[11px] text-zinc-200 outline-none focus:border-white/25"
                  >
                    <option value="subtle">subtle</option>
                    <option value="medium">medium</option>
                    <option value="present">present</option>
                  </select>
                )}
              </div>
            )}

            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {onFetchInfo && (
                <button
                  type="button"
                  onClick={onFetchInfo}
                  className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0f1117] px-2 py-1 text-[11px] font-medium text-zinc-200 hover:border-white/20 hover:bg-[#151821]"
                >
                  <Globe className="h-3 w-3 text-zinc-400" />
                  Fetch Info
                </button>
              )}

              {stemsCached ? (
                <span className="rounded-md border border-sky-700/60 bg-sky-950/50 px-2 py-1 text-[11px] font-medium text-sky-300">
                  Stems Cached
                </span>
              ) : (
                <button
                  type="button"
                  disabled={!trackReady || separating}
                  onClick={onSeparate}
                  className="rounded-md border border-white/15 bg-white/10 px-2 py-1 text-[11px] font-medium text-zinc-100 hover:bg-white/15 disabled:opacity-40"
                >
                  {separating ? "Starting..." : "Separate Stems"}
                </button>
              )}

              {onAnalyzeStructure && stemsCached && (
                <button
                  type="button"
                  disabled={!trackReady || analyzingStructure}
                  onClick={onAnalyzeStructure}
                  className="inline-flex items-center gap-1 rounded-md border border-sky-700/60 bg-sky-950/40 px-2 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-900/50 disabled:opacity-40"
                >
                  <Sparkles className="h-3 w-3" />
                  {analyzingStructure
                    ? "Queuing..."
                    : hasStructure
                      ? "Re-analyze Structure"
                      : "Analyze Structure"}
                </button>
              )}

              {onUpdateBpm && typeof trackBpm === "number" && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onUpdateBpm(Math.max(30, Number((trackBpm * 0.5).toFixed(1))))}
                    className="rounded border border-white/10 bg-[#0f1117] px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300 hover:border-white/25 hover:text-white"
                    title="Half-time BPM"
                  >
                    ½×
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateBpm(Math.min(300, Number((trackBpm * 2.0).toFixed(1))))}
                    className="rounded border border-white/10 bg-[#0f1117] px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300 hover:border-white/25 hover:text-white"
                    title="Double-time BPM"
                  >
                    2×
                  </button>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const parsed = Number(customBpm);
                      if (Number.isFinite(parsed) && parsed >= 30 && parsed <= 300) {
                        onUpdateBpm(parsed);
                        setCustomBpm("");
                      }
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="number"
                      min={30}
                      max={300}
                      step="0.1"
                      value={customBpm}
                      onChange={(e) => setCustomBpm(e.target.value)}
                      placeholder={`${trackBpm}`}
                      className="w-14 rounded border border-white/10 bg-[#0f1117] px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded border border-white/10 bg-[#0f1117] px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-200 hover:border-white/25"
                    >
                      Set
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {tab === "presets" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
          <div className="min-h-0 flex-1 overflow-y-auto pr-1 [scrollbar-width:thin]">
            <div className="grid grid-cols-2 min-[1100px]:grid-cols-3 gap-2.5">
            {presets.map((preset, idx) => {
              const isSelected = preset.id === selectedPresetId;
              const pMood = resolvePresetMood(preset);
              const { accent } = PRESET_MOOD_STYLES[pMood];
              const wavePath = WAVE_PATHS[idx % WAVE_PATHS.length];
              return (
                <div key={preset.id} className="group relative">
                  <button
                    type="button"
                    disabled={!trackReady || planning}
                    title={preset.description}
                    onClick={() => triggerPreset(preset)}
                    style={{
                      backgroundImage: `radial-gradient(85% 95% at 88% 55%, ${accent}${
                        isSelected ? "42" : "2e"
                      }, transparent 70%)`,
                      borderColor: isSelected ? `${accent}cc` : undefined,
                      boxShadow: isSelected ? `0 0 18px ${accent}38` : undefined,
                    }}
                    className={`relative flex min-h-[54px] w-full items-center gap-2.5 overflow-hidden rounded-xl border bg-[#0d1118]/80 px-3 py-2.5 text-left text-xs font-medium text-zinc-100 transition-all duration-200 hover:-translate-y-px disabled:cursor-not-allowed disabled:opacity-40 ${
                      isSelected ? "" : "border-white/[0.08] hover:border-white/20"
                    }`}
                  >
                    {/* Flowing SVG silk wave across the right half */}
                    <svg
                      aria-hidden
                      viewBox="0 0 210 56"
                      preserveAspectRatio="none"
                      className="pointer-events-none absolute inset-y-0 right-0 h-full w-3/4 opacity-45"
                      fill="none"
                    >
                      <path
                        d={wavePath}
                        stroke={accent}
                        strokeOpacity={isSelected ? "0.85" : "0.55"}
                        strokeWidth="1.5"
                      />
                    </svg>

                    <span className="relative z-10 shrink-0" style={{ color: accent }}>
                      <PresetIcon preset={preset} mood={pMood} />
                    </span>
                    <span className="relative z-10 min-w-0 flex-1 leading-snug text-zinc-100">
                      {preset.name}
                    </span>
                    {isSelected && (
                      <span
                        className="relative z-10 grid size-4 shrink-0 place-items-center rounded-full text-[#05070a]"
                        style={{ backgroundColor: accent }}
                      >
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    )}
                  </button>
                  {!preset.is_system && (
                    <button
                      type="button"
                      title="Delete custom preset"
                      onClick={() => onDeletePreset(preset)}
                      className="absolute right-1.5 top-1.5 z-20 rounded-md bg-black/70 p-1 text-zinc-400 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-rose-400 transition-opacity"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          </div>

          {/* Selected Preset Action Dock + Collapsible DSP Rationale */}
          {(() => {
            const dockMood = activePreset ? resolvePresetMood(activePreset) : mood;
            const dockAccent = PRESET_MOOD_STYLES[dockMood].accent;

            if (!currentPlan) {
              return (
                <div className="shrink-0 flex min-h-[54px] items-center justify-between rounded-xl border border-white/[0.08] bg-black/30 px-3.5 py-2.5 text-xs text-white/45">
                  <span>Select a preset above to preview or render</span>
                </div>
              );
            }

            return (
              <div className="shrink-0 rounded-xl border border-white/10 bg-black/30 overflow-hidden">
                <div className="flex min-h-[54px] flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                    {activePreset && (
                      <span
                        className="grid size-6 shrink-0 place-items-center rounded-lg"
                        style={{ backgroundColor: `${dockAccent}22`, color: dockAccent }}
                      >
                        <PresetIcon preset={activePreset} mood={dockMood} />
                      </span>
                    )}
                    <span className="font-semibold text-white truncate">
                      {activePreset?.name ?? "Selected Preset"}
                    </span>
                    <span className="font-mono text-[11px] text-white/55">
                      Tempo {currentPlan.remix_plan.time_pitch.tempo_ratio.toFixed(2)}× · Reverb{" "}
                      {currentPlan.remix_plan.reverb.enabled
                        ? `${currentPlan.remix_plan.reverb.profile} ${Math.round(
                            (currentPlan.remix_plan.reverb.wet_level ?? 0) * 100,
                          )}%`
                        : "off"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setKnobPlan(hydrateKnobPlan(currentPlan.remix_plan));
                        setTab("knobs");
                      }}
                      className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/10 transition-colors"
                    >
                      Tweak in Knobs
                    </button>
                    <button
                      type="button"
                      disabled={!trackReady || rendering}
                      onClick={() => onRenderPlan(currentPlan.remix_plan, "preset", true)}
                      className="rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-white/10 disabled:opacity-40 transition-colors"
                    >
                      Preview 30s
                    </button>
                    <button
                      type="button"
                      disabled={!trackReady || rendering}
                      onClick={() => onRenderPlan(currentPlan.remix_plan, "preset", false)}
                      style={{
                        backgroundColor: dockAccent,
                        boxShadow: `0 0 16px ${dockAccent}44`,
                      }}
                      className="rounded-lg px-3.5 py-1 text-xs font-semibold text-[#05070a] hover:brightness-110 disabled:opacity-40 transition-all"
                    >
                      {rendering ? "Queuing..." : "Render Full"}
                    </button>
                  </div>
                </div>

                {currentPlan.rule_traces.length > 0 && (
                  <div className="border-t border-white/[0.07]">
                    <button
                      type="button"
                      onClick={() => setRationaleOpen((prev) => !prev)}
                      aria-expanded={rationaleOpen}
                      className="flex w-full items-center justify-between gap-2 px-3.5 py-1.5 text-[11px] text-white/60 hover:bg-white/[0.03] hover:text-white/85 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="size-1.5 rounded-full"
                          style={{ backgroundColor: dockAccent }}
                        />
                        <span className="font-medium">DSP Rationale</span>
                        <span className="rounded-full bg-white/10 px-1.5 py-0.2 font-mono text-[10px] text-white/65">
                          {currentPlan.rule_traces.length}
                        </span>
                      </span>
                      {rationaleOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 text-white/50" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-white/50" />
                      )}
                    </button>

                    {rationaleOpen && (
                      <div className="flex flex-wrap gap-1.5 px-3.5 pb-2.5 pt-1">
                        {currentPlan.rule_traces.map((chip, idx) => (
                          <span
                            key={`${chip}-${idx}`}
                            className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-zinc-300"
                          >
                            {chip}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      ) : tab === "info" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 [scrollbar-width:thin]">{infoContent}</div>
      ) : tab === "prompt" ? (
        <div className="min-h-0 flex-1 flex flex-col overflow-hidden">
          <ChatStudio
            trackTitle={trackTitle}
            trackArtist={trackArtist}
            trackBpm={trackBpm}
            trackKey={trackKey}
            mood={mood}
            health={llmHealth}
            starters={chatStarters}
            messages={chatMessages}
            activeVersionId={chatActiveVersionId}
            turnStage={turnStage}
            isStreaming={turnStage !== "idle"}
            onSendMessage={(text) => void sendChatTurn({ text })}
            onSelectStarter={(starter) => void sendChatTurn({ starter })}
            onCancelStream={handleCancelChatStream}
            onRetryLast={() => {
              const last = lastFailedPromptRef.current;
              if (last) void sendChatTurn({ text: last });
            }}
            onUndo={() => void handleUndoChat()}
            onClearChat={() => void handleClearChat()}
            onRevertToVersion={(vid) => void handleRevertChatVersion(vid)}
            onPreview30s={handleChatPreview30s}
            onRenderFull={handleChatRenderFull}
            onTweakInKnobs={handleChatTweakInKnobs}
            onWarmModel={() => {
              void warmLlm().then((w) => {
                if (w.warmed) {
                  setLlmHealth((prev) => (prev ? { ...prev, model_loaded: true } : prev));
                }
              });
            }}
            bottomInset={10}
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 flex flex-col gap-2 overflow-hidden">
          <input
            ref={recipeInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => void handleImportRecipe(e)}
          />
          {needsStemsWarning && (
            <div className="shrink-0 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-950/40 px-3 py-1.5 text-[11px] text-amber-200">
              <span>Stem gains were adjusted — separate stems first to render.</span>
              <button
                type="button"
                disabled={!trackReady || separating}
                onClick={onSeparate}
                className="shrink-0 rounded border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-500/30 disabled:opacity-40"
              >
                {separating ? "Starting..." : "Separate Stems"}
              </button>
            </div>
          )}
          {recipeError && (
            <div className="shrink-0 rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-1.5 text-[11px] text-rose-200">
              {recipeError}
            </div>
          )}
          {recipeWarnings.length > 0 && (
            <div className="shrink-0 rounded-lg border border-amber-500/30 bg-amber-950/40 px-3 py-1.5 text-[11px] text-amber-200">
              {recipeWarnings.join(" · ")}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-hidden">
            <KnobsConsole
              mood={mood}
              value={knobsState}
              isDirty={isKnobsDirty}
              isBusy={!trackReady || rendering || needsStemsWarning}
              trackBpm={trackBpm}
              bottomInset={10}
              onChange={(patch) => {
                if (patch.delay_division !== undefined) {
                  setDelayDivision(patch.delay_division);
                }
                setKnobPlan((prev) => applyKnobsPatch(prev, patch));
              }}
              onReset={() => {
                setKnobPlan(createDefaultKnobPlan());
                setDelayDivision("1/4");
                setRecipeError(null);
                setRecipeWarnings([]);
              }}
              onPreview30s={() => onRenderPlan(knobPlan, "knobs", true)}
              onRenderFull={() => onRenderPlan(knobPlan, "knobs", false)}
              onSavePreset={(name) => void onSavePreset(name, knobPlan)}
              onImportRecipe={() => recipeInputRef.current?.click()}
            />
          </div>
        </div>
      )}
    </div>
  );
}