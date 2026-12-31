import {
  Box,
  Coffee,
  Disc3,
  Droplets,
  Dumbbell,
  Flame,
  Headphones,
  Heart,
  Info,
  Layers,
  Mic,
  Moon,
  Music,
  Radio,
  Sliders,
  Sparkles,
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
  importRecipeToThread,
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
import {
  PresetsStudio,
  type AmbienceName as PresetsAmbienceName,
  type PresetItem,
  type PreviewStatus,
  type SpatialMode as PresetsSpatialMode,
} from "./studio/PresetsStudio";
import { activeGlassPillStyle, FrostedGlassLayer } from "./studio/FrostedGlassSurface";
import {
  MOOD_ACCENT,
  PRESET_DESCRIPTION_MAP,
  resolvePresetVisual,
} from "./studio/presetVisuals";
import type { VinylMood } from "./studio/VinylDock";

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

const PRESET_TAGLINES: Record<string, string> = {
  "Slowed + Reverb": "Dreamy · Deep",
  "Lo-Fi Chill": "Warm · Dusty",
  "Instrumental Only": "Vocals · Removed",
  "Speed Up": "Upbeat · Crisp",
  "Gentle Headphone Reverb": "Subtle · Clean",
  Nightcore: "Fast · Bright",
  "In Another Room": "Distant · Muffled",
  Underwater: "Submerged · Deep",
  "Old Radio": "Vintage · Lo-Fi",
  "Late Night Drive": "Wide · Nocturnal",
  "Sad / Heartbreak": "Ultra · Slowed",
  "Gym / Bass Boost": "Heavy · Punchy",
  "Vocal Focus": "Clear · Forward",
  "Phonk / Drift": "Gritty · Pump",
  "Club / DJ Edit": "Sweep · Pump",
};

const AMBIENCE_LABELS: Record<string, string> = {
  none: "None",
  light_rain: "Light Rain",
  vinyl_crackle: "Vinyl Crackle",
  cafe_hum: "Cafe Hum",
  night_ambience: "Night Ambience",
};

const SPATIAL_LABELS: Record<string, string> = {
  off: "Off",
  stereo_wide: "Wide",
  "4d": "4D",
  "8d": "8D",
};

function buildPresetSettings(
  preset: Preset,
  plan: RemixPlan | null,
  spatialMode: PresetsSpatialMode,
  ambienceName: PresetsAmbienceName,
): Array<{ label: string; value: string }> {
  if (plan) {
    const tempo = `${plan.time_pitch.tempo_ratio.toFixed(2)}×`;
    const bassDb = plan.tone_lofi.bass_boost_db ?? 0;
    const bass = `${bassDb > 0 ? "+" : ""}${bassDb.toFixed(1)} dB`;
    const reverb = plan.reverb.enabled
      ? `${Math.round((plan.reverb.wet_level ?? 0.22) * 100)}%`
      : "Off";
    const effSpatial = plan.spatial_8d.mode ?? (plan.spatial_8d.enabled ? "8d" : "off");
    const spatial = SPATIAL_LABELS[effSpatial] ?? "Off";
    const amb = plan.ambience[0]?.name ?? "none";
    const ambience = AMBIENCE_LABELS[amb] ?? amb;
    return [
      { label: "Tempo", value: tempo },
      { label: "Bass", value: bass },
      { label: "Reverb", value: reverb },
      { label: "Spatial", value: spatial },
      { label: "Ambience", value: ambience },
    ];
  }

  const intent = preset.intent;
  const fixed = preset.remix_plan;
  if (fixed) {
    return buildPresetSettings(preset, fixed, spatialMode, ambienceName);
  }
  const style = (intent?.style ?? "custom").toLowerCase();
  const tempo =
    intent?.explicit_tempo_ratio != null
      ? `${intent.explicit_tempo_ratio.toFixed(2)}×`
      : style === "sad_heartbreak"
        ? "0.78×"
        : style === "slowed_reverb" || style === "lofi" || style === "late_night_drive"
          ? "0.86×"
          : style === "nightcore"
            ? "1.22×"
            : style === "speed_up" || style === "club_dj"
              ? "1.12×"
              : "1.00×";
  const bass =
    intent?.bass === "more" || style === "gym_bass" || style === "phonk_drift"
      ? "+4.5 dB"
      : intent?.bass === "less"
        ? "-2.0 dB"
        : "0.0 dB";
  const reverbMap: Record<string, string> = {
    none: "Off",
    headphone_light: "22%",
    room: "28%",
    hall: "34%",
    cathedral: "42%",
  };
  const reverb = reverbMap[intent?.reverb_feel ?? "none"] ?? "Off";
  const spatial =
    SPATIAL_LABELS[spatialMode !== "off" ? spatialMode : (intent?.spatial_mode ?? "off")] ?? "Off";
  const ambKey =
    ambienceName !== "none" ? ambienceName : (intent?.ambience?.[0]?.name ?? "none");
  const ambience = AMBIENCE_LABELS[ambKey] ?? ambKey;
  return [
    { label: "Tempo", value: tempo },
    { label: "Bass", value: bass },
    { label: "Reverb", value: reverb },
    { label: "Spatial", value: spatial },
    { label: "Ambience", value: ambience },
  ];
}

function withAmbienceDb(plan: RemixPlan, ambienceName: PresetsAmbienceName, ambienceDb: number): RemixPlan {
  if (ambienceName === "none") {
    return { ...plan, ambience: [] };
  }
  return {
    ...plan,
    ambience: [{ name: ambienceName, relative_db: ambienceDb }],
  };
}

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
  previewStatus?: PreviewStatus;
  previewPlaying?: boolean;
  previewCurrentSec?: number;
  previewDurationSec?: number;
  onPreviewPreset?: (plan: RemixPlan) => void;
  onPreviewTogglePlay?: () => void;
  onPreviewSeek?: (sec: number) => void;
  onResetPreview?: () => void;
  mood?: VinylMood;
  accentColor?: string;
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
  selectedPresetId,
  currentPlan,
  rendering,
  onFetchInfo,
  onSeparate,
  onAnalyzeStructure,
  onUpdateBpm,
  onSelectPreset,
  onSavePreset,
  onRenderPlan,
  previewStatus = "idle",
  previewPlaying = false,
  previewCurrentSec = 0,
  previewDurationSec = 30,
  onPreviewPreset,
  onPreviewTogglePlay,
  onPreviewSeek,
  onResetPreview,
  mood = "original",
  accentColor,
  infoContent,
  requestedTab,
}: RemixStudioPanelProps) {
  const [tab, setTab] = useState<"presets" | "prompt" | "knobs" | "info">("presets");

  useEffect(() => {
    if (requestedTab) {
      setTab(requestedTab.tab);
    }
  }, [requestedTab]);
  const [spatialMode, setSpatialMode] = useState<PresetsSpatialMode>("off");
  const [ambienceName, setAmbienceName] = useState<PresetsAmbienceName>("none");
  const [ambienceDb, setAmbienceDb] = useState(-18);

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
  const [importingChatRecipe, setImportingChatRecipe] = useState(false);
  const [chatImportError, setChatImportError] = useState<string | null>(null);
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

  const handleImportChatRecipe = useCallback(
    async (file: File) => {
      if (!chatThreadId) return;
      setImportingChatRecipe(true);
      setChatImportError(null);
      try {
        const res = await importRecipeToThread(chatThreadId, file);
        const mappedVer = mapBackendRecipe(res.version, "Imported recipe");
        const assistantMsg: StudioChatMessage = {
          id: res.message.id,
          role: "assistant",
          content: res.message.content,
          status: "complete",
          recipe: mappedVer,
          created_at: res.message.created_at,
        };
        setChatMessages((prev) => [...prev, assistantMsg]);
        setChatActiveVersionId(res.active_version_id);
      } catch (err) {
        setChatImportError(err instanceof Error ? err.message : "Failed to import recipe JSON.");
      } finally {
        setImportingChatRecipe(false);
      }
    },
    [chatThreadId],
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
    nextSpatial: PresetsSpatialMode = spatialMode,
    nextAmb: PresetsAmbienceName = ambienceName,
  ) {
    onResetPreview?.();
    onSelectPreset(preset, {
      spatialMode: nextSpatial,
      ambienceName: nextAmb === "none" ? "" : nextAmb,
      ambienceLevel: ambienceDb > -12 ? "present" : ambienceDb < -26 ? "subtle" : "medium",
    });
  }

  const presetItems: PresetItem[] = useMemo(
    () =>
      presets.map((p) => {
        const pMood = resolvePresetMood(p);
        const visual = resolvePresetVisual({ name: p.name, style: p.intent?.style });
        const isSelected = p.id === selectedPresetId;
        const planForItem = isSelected && currentPlan ? currentPlan.remix_plan : null;
        return {
          id: p.id,
          name: p.name === "Gentle Headphone Reverb" ? "Gentle Reverb" : p.name,
          tagline: PRESET_TAGLINES[p.name] ?? (p.is_system ? "Studio · Preset" : "Custom · Saved"),
          description: PRESET_DESCRIPTION_MAP[p.name] ?? p.description,
          mood: pMood,
          accentColor: visual?.accentColor,
          imageUrl: visual?.imageUrl,
          icon: <PresetIcon preset={p} mood={pMood} />,
          settings: buildPresetSettings(p, planForItem, spatialMode, ambienceName),
        };
      }),
    [presets, selectedPresetId, currentPlan, spatialMode, ambienceName],
  );

  const effectiveSelectedPresetId = selectedPresetId ?? presetItems[0]?.id ?? "";

  useEffect(() => {
    if (tab === "presets" && trackReady && !selectedPresetId && presets.length > 0) {
      triggerPreset(presets[0], spatialMode, ambienceName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, trackReady, presets.length]);

  const stemsModified =
    Math.abs(knobPlan.stems.vocals - 1.0) > 1e-4 ||
    Math.abs(knobPlan.stems.drums - 1.0) > 1e-4 ||
    Math.abs(knobPlan.stems.bass - 1.0) > 1e-4 ||
    Math.abs(knobPlan.stems.other - 1.0) > 1e-4;

  const needsStemsWarning = stemsModified && !stemsCached;
  const moodAccent = accentColor ?? MOOD_ACCENT[mood];
  const activeTabStyle = activeGlassPillStyle(moodAccent);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 flex-col gap-2.5">
        <div className="relative inline-flex w-full rounded-full p-1 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.4)]">
          <FrostedGlassLayer accentColor={moodAccent} radiusClass="rounded-full" />
          {(
            [
              { id: "presets", label: "Presets", icon: <Layers className="h-3.5 w-3.5" /> },
              { id: "prompt", label: "Chat", icon: <Sparkles className="h-3.5 w-3.5" /> },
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
                className={`relative z-10 flex-1 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 font-medium transition-all duration-250 ${
                  active
                    ? "text-white"
                    : "text-white/60 hover:text-white/95"
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden rounded-[8px] border border-white/[0.08] bg-[#0a0b0f] p-3.5">
      {tab === "presets" ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <PresetsStudio
            presets={presetItems}
            selectedPresetId={effectiveSelectedPresetId}
            chromeAccentColor={moodAccent}
            onSelectPreset={(id) => {
              const found = presets.find((p) => p.id === id);
              if (found) triggerPreset(found, spatialMode, ambienceName);
            }}
            spatialMode={spatialMode}
            onSpatialModeChange={(next) => {
              setSpatialMode(next);
              const target = activePreset ?? presets[0];
              if (target) triggerPreset(target, next, ambienceName);
            }}
            ambienceName={ambienceName}
            onAmbienceNameChange={(next) => {
              setAmbienceName(next);
              const target = activePreset ?? presets[0];
              if (target) triggerPreset(target, spatialMode, next);
            }}
            ambienceDb={ambienceDb}
            onAmbienceDbChange={(db) => {
              setAmbienceDb(db);
              onResetPreview?.();
            }}
            onFetchInfo={() => onFetchInfo?.()}
            onReanalyze={() => onAnalyzeStructure?.()}
            reanalyzing={analyzingStructure}
            hasStructure={hasStructure}
            onSeparate={onSeparate}
            separating={separating}
            stemsCached={stemsCached}
            detectedBpm={trackBpm ?? undefined}
            onBpmOverride={(bpm) => onUpdateBpm?.(bpm)}
            previewStatus={previewStatus}
            previewPlaying={previewPlaying}
            previewCurrentSec={previewCurrentSec}
            previewDurationSec={previewDurationSec}
            onPreview={() => {
              if (!currentPlan) return;
              const planToRender = withAmbienceDb(currentPlan.remix_plan, ambienceName, ambienceDb);
              if (onPreviewPreset) {
                onPreviewPreset(planToRender);
              } else {
                onRenderPlan(planToRender, "preset", true);
              }
            }}
            onPreviewTogglePlay={() => onPreviewTogglePlay?.()}
            onPreviewSeek={(sec) => onPreviewSeek?.(sec)}
            onTweakInKnobs={() => {
              if (!currentPlan) return;
              const planToLoad = withAmbienceDb(currentPlan.remix_plan, ambienceName, ambienceDb);
              setKnobPlan(hydrateKnobPlan(planToLoad));
              setTab("knobs");
            }}
            onRenderFull={() => {
              if (!currentPlan) return;
              const planToRender = withAmbienceDb(currentPlan.remix_plan, ambienceName, ambienceDb);
              onRenderPlan(planToRender, "preset", false);
            }}
            renderingFull={rendering}
          />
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
            accentColor={moodAccent}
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
            onImportRecipe={(file) => void handleImportChatRecipe(file)}
            importingRecipe={importingChatRecipe}
            importError={chatImportError}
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
              accentColor={moodAccent}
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
    </div>
  );
}