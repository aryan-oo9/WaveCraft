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
  Headphones,
  Heart,
  Info,
  Loader2,
  Mic,
  Moon,
  Music,
  Radio,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  VolumeX,
  Waves,
  Zap,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ApiError, validateRecipe } from "../api/client";
import type {
  AmbienceItem,
  IntentPayload,
  PlanResponse,
  Preset,
  RemixPlan,
  SpatialMode,
} from "../types/wavecraft";
import { InfoTip } from "./InfoTip";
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

const PROMPT_STARTERS = [
  "Late night baarish vibe, awaz soft kar aur dreamy echo",
  "Party next door, doosre kamre wala muffled feel",
  "Purana vintage radio effect",
  "Gym hype speed up with punchy bass",
  "Karaoke bana de bina vocal ke",
  "Cozy lo-fi study mix with warm tone",
  "Anime nightcore fast edit",
  "Headphone 8D surround with gentle reverb",
];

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

interface RemixStudioPanelProps {
  trackReady: boolean;
  trackBpm: number | null;
  stemsCached: boolean;
  separating: boolean;
  presets: Preset[];
  ambienceItems: AmbienceItem[];
  selectedPresetId: string | null;
  currentPlan: PlanResponse | null;
  promptPlan: PlanResponse | null;
  planning: boolean;
  promptPlanning: boolean;
  rendering: boolean;
  onSeparate: () => void;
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
  trackReady,
  trackBpm,
  stemsCached,
  separating,
  presets,
  ambienceItems,
  selectedPresetId,
  currentPlan,
  promptPlan,
  planning,
  promptPlanning,
  rendering,
  onSeparate,
  onSelectPreset,
  onPlanPrompt,
  onDeletePreset,
  onSavePreset,
  onSaveAdaptivePreset,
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

  const [promptInput, setPromptInput] = useState("");
  const [promptPresetName, setPromptPresetName] = useState("");
  const [savingPromptPreset, setSavingPromptPreset] = useState(false);
  const [promptPresetSaved, setPromptPresetSaved] = useState(false);
  const [knobPlan, setKnobPlan] = useState<RemixPlan>(() => createDefaultKnobPlan());
  const [presetName, setPresetName] = useState("");
  const [savingPreset, setSavingPreset] = useState(false);
  const [recipeWarnings, setRecipeWarnings] = useState<string[]>([]);
  const [recipeError, setRecipeError] = useState<string | null>(null);
  const recipeInputRef = useRef<HTMLInputElement | null>(null);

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

  useEffect(() => {
    if (promptPlan) {
      const raw = promptInput.trim();
      const suggested = raw
        ? raw.slice(0, 32).trim()
        : (promptPlan.intent?.style ?? "custom").replace(/_/g, " ");
      setPromptPresetName(suggested);
      setPromptPresetSaved(false);
    }
  }, [promptPlan, promptInput]);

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

  const promptPlanNeedsStems =
    promptPlan !== null &&
    !stemsCached &&
    (Math.abs(promptPlan.remix_plan.stems.vocals - 1.0) > 1e-4 ||
      Math.abs(promptPlan.remix_plan.stems.drums - 1.0) > 1e-4 ||
      Math.abs(promptPlan.remix_plan.stems.bass - 1.0) > 1e-4 ||
      Math.abs(promptPlan.remix_plan.stems.other - 1.0) > 1e-4);

  function submitPrompt(text = promptInput) {
    const trimmed = text.trim();
    if (!trimmed || !trackReady || promptPlanning) return;
    onPlanPrompt(trimmed);
  }

  async function handleSaveCustomPreset(e: React.FormEvent) {
    e.preventDefault();
    if (!presetName.trim() || savingPreset) return;
    setSavingPreset(true);
    try {
      await onSavePreset(presetName.trim(), knobPlan);
      setPresetName("");
    } finally {
      setSavingPreset(false);
    }
  }

  async function handleSavePromptAdaptivePreset(e: React.FormEvent) {
    e.preventDefault();
    if (!promptPlan?.intent || !promptPresetName.trim() || savingPromptPreset) return;
    setSavingPromptPreset(true);
    setPromptPresetSaved(false);
    try {
      await onSaveAdaptivePreset(
        promptPresetName.trim(),
        promptPlan.intent,
        promptInput.trim() || `AI preset (${promptPlan.intent.style})`,
      );
      setPromptPresetSaved(true);
    } finally {
      setSavingPromptPreset(false);
    }
  }

  function updateStem(stem: keyof RemixPlan["stems"], val: number) {
    setKnobPlan((prev) => ({
      ...prev,
      stems: { ...prev.stems, [stem]: val },
    }));
  }

  const activeTabStyle = {
    backgroundColor: `${moodAccent}30`,
    borderColor: `${moodAccent}80`,
    boxShadow: `0 0 16px ${moodAccent}2e`,
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col gap-2.5">
        <div className="inline-flex w-full rounded-xl border border-white/10 bg-black/30 p-1 text-xs">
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
          </div>
        )}
      </div>

      {tab === "presets" ? (
        <>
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

          {/* Selected Preset Action Dock + Collapsible DSP Rationale */}
          {(() => {
            const dockMood = activePreset ? resolvePresetMood(activePreset) : mood;
            const dockAccent = PRESET_MOOD_STYLES[dockMood].accent;

            if (!currentPlan) {
              return (
                <div className="flex min-h-[54px] items-center justify-between rounded-xl border border-white/[0.08] bg-black/30 px-3.5 py-2.5 text-xs text-white/45">
                  <span>Select a preset above to preview or render</span>
                </div>
              );
            }

            return (
              <div className="rounded-xl border border-white/10 bg-black/30 overflow-hidden">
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
        </>
      ) : tab === "info" ? (
        <div className="space-y-4">{infoContent}</div>
      ) : tab === "prompt" ? (
        <div className="space-y-3 text-xs">
          <div className="space-y-2">
            <textarea
              rows={2}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  submitPrompt();
                }
              }}
              placeholder='Describe your remix in English or Hinglish (e.g. "Late night baarish vibe, awaz soft kar aur dreamy echo")'
              className="w-full rounded border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-zinc-500">Ctrl+Enter to plan</span>
              <button
                type="button"
                disabled={!trackReady || !promptInput.trim() || promptPlanning}
                onClick={() => submitPrompt()}
                className="inline-flex items-center gap-1.5 rounded bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {promptPlanning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {promptPlanning ? "Thinking..." : "Plan Remix"}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PROMPT_STARTERS.map((starter) => (
              <button
                key={starter}
                type="button"
                disabled={!trackReady || promptPlanning}
                onClick={() => {
                  setPromptInput(starter);
                  submitPrompt(starter);
                }}
                className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-zinc-600 hover:text-zinc-100 disabled:opacity-40"
              >
                {starter}
              </button>
            ))}
          </div>

          {promptPlan && (
            <div className="rounded border border-zinc-800 bg-zinc-950/70 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                      promptPlan.provider === "groq"
                        ? "border-violet-700 bg-violet-950/60 text-violet-300"
                        : "border-amber-700 bg-amber-950/60 text-amber-300"
                    }`}
                  >
                    {promptPlan.provider === "groq" ? "Groq AI" : "Offline Fallback"}
                  </span>
                  {promptPlan.cached && (
                    <span className="rounded border border-sky-700 bg-sky-950/60 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                      Cached
                    </span>
                  )}
                  {promptPlan.latency_ms !== undefined && promptPlan.latency_ms !== null && (
                    <span className="font-mono text-[10px] text-zinc-500">
                      {promptPlan.latency_ms} ms
                    </span>
                  )}
                  {promptPlan.fallback_reason && (
                    <span className="font-mono text-[10px] text-zinc-500">
                      ({promptPlan.fallback_reason})
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {promptPlanNeedsStems && (
                    <button
                      type="button"
                      disabled={!trackReady || separating}
                      onClick={onSeparate}
                      className="rounded border border-amber-700 bg-amber-950/60 px-2 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-900/60 disabled:opacity-40"
                    >
                      {separating ? "Starting..." : "Separate Stems First"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setKnobPlan(hydrateKnobPlan(promptPlan.remix_plan));
                      setTab("knobs");
                    }}
                    className="rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                  >
                    Tweak in Knobs
                  </button>
                  <button
                    type="button"
                    disabled={!trackReady || rendering || promptPlanNeedsStems}
                    onClick={() =>
                      onRenderPlan(promptPlan.remix_plan, "prompt", true, promptInput.trim())
                    }
                    className="rounded border border-emerald-700 bg-emerald-950/60 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-900/60 disabled:opacity-40"
                  >
                    Preview 30s
                  </button>
                  <button
                    type="button"
                    disabled={!trackReady || rendering || promptPlanNeedsStems}
                    onClick={() =>
                      onRenderPlan(promptPlan.remix_plan, "prompt", false, promptInput.trim())
                    }
                    className="rounded bg-emerald-400 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-40"
                  >
                    {rendering ? "Queuing..." : "Render Full"}
                  </button>
                </div>
              </div>

              <div className="font-mono text-[11px] text-zinc-300">
                Tempo {promptPlan.remix_plan.time_pitch.tempo_ratio}x · Reverb{" "}
                {promptPlan.remix_plan.reverb.enabled
                  ? `${promptPlan.remix_plan.reverb.profile} (wet ${promptPlan.remix_plan.reverb.wet_level})`
                  : "off"}
                {promptPlan.remix_plan.spatial_8d.enabled ? " · 8D on" : ""}
                {promptPlan.remix_plan.ambience.length > 0
                  ? ` · Ambience: ${promptPlan.remix_plan.ambience.map((a) => a.name).join(", ")}`
                  : ""}
              </div>

              {promptPlan.rule_traces.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {promptPlan.rule_traces.map((chip, idx) => (
                    <span
                      key={`prompt-trace-${idx}`}
                      className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                    >
                      {chip}
                    </span>
                  ))}
                </div>
              )}

              {promptPlan.warnings && promptPlan.warnings.length > 0 && (
                <div className="space-y-0.5 text-[11px] text-amber-400">
                  {promptPlan.warnings.map((w, idx) => (
                    <p key={`warn-${idx}`}>Warning: {w}</p>
                  ))}
                </div>
              )}

              {promptPlan.intent && (
                <form
                  onSubmit={handleSavePromptAdaptivePreset}
                  className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800/80 pt-2"
                >
                  <input
                    type="text"
                    value={promptPresetName}
                    onChange={(e) => {
                      setPromptPresetName(e.target.value);
                      setPromptPresetSaved(false);
                    }}
                    placeholder="Preset name..."
                    className="w-48 rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-100"
                  />
                  <button
                    type="submit"
                    disabled={!promptPresetName.trim() || savingPromptPreset}
                    className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
                  >
                    {savingPromptPreset ? "Saving..." : "Save as Preset"}
                  </button>
                  {promptPresetSaved && (
                    <span className="text-[11px] font-medium text-emerald-400">Saved!</span>
                  )}
                </form>
              )}

              {promptPlan.rag_examples && promptPlan.rag_examples.length > 0 && (
                <div className="border-t border-zinc-800/80 pt-2">
                  <p className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">
                    RAG Matches
                  </p>
                  <ul className="space-y-1">
                    {promptPlan.rag_examples.map((ex, idx) => (
                      <li
                        key={`rag-${idx}`}
                        className="flex items-center justify-between gap-2 text-[11px] text-zinc-400"
                      >
                        <span className="truncate">
                          [{ex.language}] {ex.prompt_text}
                        </span>
                        <span className="shrink-0 font-mono text-zinc-500">
                          {(ex.similarity * 100).toFixed(0)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4 text-xs">
          {/* Stems */}
          <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-semibold text-zinc-300">
                Stems
                <InfoTip
                  text="Adjust Vocals, Drums, Bass, and Other levels independently using cached Demucs stems."
                  label="Stems info"
                />
              </span>
              {needsStemsWarning && (
                <button
                  type="button"
                  disabled={!trackReady || separating}
                  onClick={onSeparate}
                  className="rounded border border-amber-700 bg-amber-950/60 px-2 py-0.5 text-[11px] font-medium text-amber-300 hover:bg-amber-900/60 disabled:opacity-40"
                >
                  {separating ? "Starting..." : "Separate Stems First"}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2">
              {(["vocals", "drums", "bass", "other"] as const).map((stem) => (
                <div key={stem} className="flex items-center gap-2">
                  <span className="w-14 capitalize text-zinc-400">{stem}</span>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={knobPlan.stems[stem]}
                    onChange={(e) => updateStem(stem, Number(e.target.value))}
                    className="flex-1 accent-zinc-200"
                  />
                  <span className="w-10 text-right font-mono text-zinc-300">
                    {knobPlan.stems[stem].toFixed(2)}
                  </span>
                  <button
                    type="button"
                    title={`Mute ${stem}`}
                    onClick={() => updateStem(stem, knobPlan.stems[stem] === 0 ? 1.0 : 0.0)}
                    className={`rounded border p-1 ${
                      knobPlan.stems[stem] === 0
                        ? "border-red-700 bg-red-950/60 text-red-300"
                        : "border-zinc-700 bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    <VolumeX className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Time & Pitch */}
          <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-semibold text-zinc-300">
                Tempo & Pitch
                <InfoTip
                  text="Varispeed links speed and pitch like vinyl; Stretch changes tempo without shifting pitch."
                  label="Tempo & Pitch info"
                />
              </span>
              <div className="inline-flex rounded border border-zinc-700 bg-zinc-900 p-0.5">
                {(["varispeed", "stretch"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() =>
                      setKnobPlan((prev) => ({
                        ...prev,
                        time_pitch:
                          mode === "varispeed"
                            ? { mode: "varispeed", tempo_ratio: prev.time_pitch.tempo_ratio }
                            : {
                                mode: "stretch",
                                tempo_ratio: prev.time_pitch.tempo_ratio,
                                pitch_semitones: prev.time_pitch.pitch_semitones ?? 0.0,
                              },
                      }))
                    }
                    className={`rounded px-2 py-0.5 capitalize ${
                      knobPlan.time_pitch.mode === mode
                        ? "bg-zinc-100 text-zinc-950 font-medium"
                        : "text-zinc-400"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-24 text-zinc-400">Tempo Ratio</span>
              <input
                type="range"
                min={0.65}
                max={1.35}
                step={0.01}
                value={knobPlan.time_pitch.tempo_ratio}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setKnobPlan((prev) => ({
                    ...prev,
                    time_pitch: { ...prev.time_pitch, tempo_ratio: val },
                  }));
                }}
                className="flex-1 accent-zinc-200"
              />
              <span className="w-12 text-right font-mono text-zinc-300">
                {knobPlan.time_pitch.tempo_ratio.toFixed(2)}x
              </span>
            </div>

            {knobPlan.time_pitch.mode === "stretch" && (
              <div className="flex items-center gap-2">
                <span className="w-24 text-zinc-400">Pitch (st)</span>
                <input
                  type="range"
                  min={-6}
                  max={6}
                  step={0.5}
                  value={knobPlan.time_pitch.pitch_semitones ?? 0}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setKnobPlan((prev) => ({
                      ...prev,
                      time_pitch: { ...prev.time_pitch, mode: "stretch", pitch_semitones: val },
                    }));
                  }}
                  className="flex-1 accent-zinc-200"
                />
                <span className="w-12 text-right font-mono text-zinc-300">
                  {(knobPlan.time_pitch.pitch_semitones ?? 0).toFixed(1)}
                </span>
              </div>
            )}
          </div>

          {/* Abbey Road Reverb + Tone */}
          <div className="grid grid-cols-1 gap-3">
            <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 font-semibold text-zinc-300">
                  Abbey Road Reverb
                  <InfoTip
                    text="Band-passes and pre-delays only the reverb tail so vocals stay upfront and bass stays clean."
                    label="Abbey Road Reverb info"
                  />
                </span>
                <select
                  value={knobPlan.reverb.enabled ? knobPlan.reverb.profile : "none"}
                  onChange={(e) => {
                    const profile = e.target.value;
                    setKnobPlan((prev) => ({
                      ...prev,
                      reverb: {
                        ...prev.reverb,
                        enabled: profile !== "none",
                        profile,
                      },
                    }));
                  }}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200"
                >
                  <option value="none">none</option>
                  <option value="headphone_light">headphone_light</option>
                  <option value="room">room</option>
                  <option value="hall">hall</option>
                  <option value="cathedral">cathedral</option>
                </select>
              </div>
              {knobPlan.reverb.enabled && knobPlan.reverb.profile !== "none" && (
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2">
                    <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                      Wet
                      <InfoTip text="Amount of reverb tail blended into the mix." label="Wet info" />
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={0.8}
                      step={0.01}
                      value={knobPlan.reverb.wet_level ?? 0.22}
                      onChange={(e) =>
                        setKnobPlan((p) => ({
                          ...p,
                          reverb: { ...p.reverb, wet_level: Number(e.target.value) },
                        }))
                      }
                      className="flex-1 accent-zinc-200"
                    />
                    <span className="w-10 text-right font-mono">
                      {(knobPlan.reverb.wet_level ?? 0.22).toFixed(2)}
                    </span>
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                      HPF (Hz)
                      <InfoTip text="Cuts low frequencies from the reverb tail to avoid muddy sub-bass." label="Reverb HPF info" />
                    </span>
                    <input
                      type="range"
                      min={100}
                      max={800}
                      step={10}
                      value={knobPlan.reverb.highpass_hz ?? 250}
                      onChange={(e) =>
                        setKnobPlan((p) => ({
                          ...p,
                          reverb: { ...p.reverb, highpass_hz: Number(e.target.value) },
                        }))
                      }
                      className="flex-1 accent-zinc-200"
                    />
                    <span className="w-10 text-right font-mono">
                      {Math.round(knobPlan.reverb.highpass_hz ?? 250)}
                    </span>
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                      LPF (Hz)
                      <InfoTip text="Rolls off harsh high frequencies on the reverb tail for warmer space." label="Reverb LPF info" />
                    </span>
                    <input
                      type="range"
                      min={3000}
                      max={16000}
                      step={200}
                      value={knobPlan.reverb.lowpass_hz ?? 9000}
                      onChange={(e) =>
                        setKnobPlan((p) => ({
                          ...p,
                          reverb: { ...p.reverb, lowpass_hz: Number(e.target.value) },
                        }))
                      }
                      className="flex-1 accent-zinc-200"
                    />
                    <span className="w-10 text-right font-mono">
                      {Math.round(knobPlan.reverb.lowpass_hz ?? 9000)}
                    </span>
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                      Pre-Delay
                      <InfoTip text="Short gap (ms) before reverb starts, keeping vocals clear and distinct." label="Pre-Delay info" />
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={80}
                      step={1}
                      value={knobPlan.reverb.pre_delay_ms ?? 25}
                      onChange={(e) =>
                        setKnobPlan((p) => ({
                          ...p,
                          reverb: { ...p.reverb, pre_delay_ms: Number(e.target.value) },
                        }))
                      }
                      className="flex-1 accent-zinc-200"
                    />
                    <span className="w-10 text-right font-mono">
                      {Math.round(knobPlan.reverb.pre_delay_ms ?? 25)}ms
                    </span>
                  </label>
                </div>
              )}
            </div>

            <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
              <span className="inline-flex items-center gap-1 font-semibold text-zinc-300">
                Tone / Lo-Fi & Drive
                <InfoTip
                  text="Shape brightness, low-end punch, analog warmth, and vintage speaker color."
                  label="Tone / Lo-Fi & Drive info"
                />
              </span>
              <label className="flex items-center gap-2">
                <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                  Lowpass
                  <InfoTip text="Cuts high frequencies above this cutoff (lower = more muffled/underwater)." label="Lowpass info" />
                </span>
                <input
                  type="range"
                  min={400}
                  max={20000}
                  step={100}
                  value={knobPlan.tone_lofi.lowpass_hz ?? 20000}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setKnobPlan((p) => ({
                      ...p,
                      tone_lofi: { ...p.tone_lofi, lowpass_hz: v >= 19900 ? null : v },
                    }));
                  }}
                  className="flex-1 accent-zinc-200"
                />
                <span className="w-12 text-right font-mono">
                  {knobPlan.tone_lofi.lowpass_hz ? `${Math.round(knobPlan.tone_lofi.lowpass_hz)}` : "off"}
                </span>
              </label>
              <label className="flex items-center gap-2">
                <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                  Highpass
                  <InfoTip text="Cuts sub-bass below this frequency (300 Hz gives a vintage radio feel)." label="Highpass info" />
                </span>
                <input
                  type="range"
                  min={20}
                  max={600}
                  step={5}
                  value={knobPlan.tone_lofi.highpass_hz ?? 35}
                  onChange={(e) =>
                    setKnobPlan((p) => ({
                      ...p,
                      tone_lofi: { ...p.tone_lofi, highpass_hz: Number(e.target.value) },
                    }))
                  }
                  className="flex-1 accent-zinc-200"
                />
                <span className="w-12 text-right font-mono">
                  {Math.round(knobPlan.tone_lofi.highpass_hz ?? 35)}Hz
                </span>
              </label>
              <label className="flex items-center gap-2">
                <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                  Bass (dB)
                  <InfoTip text="Low-shelf boost or cut for sub-bass and kick punch." label="Bass info" />
                </span>
                <input
                  type="range"
                  min={-6}
                  max={6}
                  step={0.5}
                  value={knobPlan.tone_lofi.bass_boost_db}
                  onChange={(e) =>
                    setKnobPlan((p) => ({
                      ...p,
                      tone_lofi: { ...p.tone_lofi, bass_boost_db: Number(e.target.value) },
                    }))
                  }
                  className="flex-1 accent-zinc-200"
                />
                <span className="w-12 text-right font-mono">
                  {knobPlan.tone_lofi.bass_boost_db.toFixed(1)}
                </span>
              </label>
              <label className="flex items-center gap-2">
                <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                  Warm Drive
                  <InfoTip text="Blends subtle parallel tape saturation for warmth and harmonic richness." label="Warm Drive info" />
                </span>
                <input
                  type="range"
                  min={0}
                  max={18}
                  step={0.5}
                  value={knobPlan.tone_lofi.drive_db ?? 0}
                  onChange={(e) =>
                    setKnobPlan((p) => ({
                      ...p,
                      tone_lofi: { ...p.tone_lofi, drive_db: Number(e.target.value) },
                    }))
                  }
                  className="flex-1 accent-zinc-200"
                />
                <span className="w-12 text-right font-mono">
                  {(knobPlan.tone_lofi.drive_db ?? 0).toFixed(1)}dB
                </span>
              </label>
              <label className="flex items-center gap-2">
                <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                  Mid Bump
                  <InfoTip text="Boosts 1.5 kHz midrange for retro radio or telephone character." label="Mid Bump info" />
                </span>
                <input
                  type="range"
                  min={0}
                  max={8}
                  step={0.5}
                  value={knobPlan.tone_lofi.mid_bump_db ?? 0}
                  onChange={(e) =>
                    setKnobPlan((p) => ({
                      ...p,
                      tone_lofi: { ...p.tone_lofi, mid_bump_db: Number(e.target.value) },
                    }))
                  }
                  className="flex-1 accent-zinc-200"
                />
                <span className="w-12 text-right font-mono">
                  {(knobPlan.tone_lofi.mid_bump_db ?? 0).toFixed(1)}dB
                </span>
              </label>
              <label className="flex items-center gap-2">
                <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                  Bitcrush
                  <InfoTip text="Reduces bit depth for gritty retro digital lo-fi texture." label="Bitcrush info" />
                </span>
                <input
                  type="range"
                  min={6}
                  max={24}
                  step={1}
                  value={knobPlan.tone_lofi.bitcrush_bits ?? 24}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setKnobPlan((p) => ({
                      ...p,
                      tone_lofi: { ...p.tone_lofi, bitcrush_bits: v >= 24 ? null : v },
                    }));
                  }}
                  className="flex-1 accent-zinc-200"
                />
                <span className="w-12 text-right font-mono">
                  {knobPlan.tone_lofi.bitcrush_bits ? `${knobPlan.tone_lofi.bitcrush_bits}b` : "off"}
                </span>
              </label>
            </div>
          </div>

          {/* Stereo & Spatial + BPM Delay & Chorus */}
          <div className="grid grid-cols-1 gap-3">
            <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 font-semibold text-zinc-300">
                  Stereo & Spatial
                  <InfoTip
                    text="Off = normal stereo; Wide = expanded stage; 4D = calm sway; 8D = full head orbit."
                    label="Stereo & Spatial info"
                  />
                </span>
                <div className="inline-flex rounded border border-zinc-700 bg-zinc-900 p-0.5">
                  {SPATIAL_OPTIONS.map((opt) => {
                    const activeMode =
                      knobPlan.spatial_8d.mode ?? (knobPlan.spatial_8d.enabled ? "8d" : "off");
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setKnobPlan((p) => ({
                            ...p,
                            spatial_8d: {
                              ...p.spatial_8d,
                              mode: opt.value,
                              enabled: opt.value !== "off",
                            },
                          }))
                        }
                        className={`rounded px-2 py-0.5 text-[11px] ${
                          activeMode === opt.value
                            ? "bg-zinc-100 text-zinc-950 font-medium"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="flex items-center gap-2">
                <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                  Width
                  <InfoTip text="Mid/Side stereo width: 0% is mono, 100% is original, >100% widens the stage." label="Stereo Width info" />
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.6}
                  step={0.05}
                  value={knobPlan.stereo?.width ?? 1.0}
                  onChange={(e) =>
                    setKnobPlan((p) => ({
                      ...p,
                      stereo: {
                        width: Number(e.target.value),
                        mono_below_hz: p.stereo?.mono_below_hz ?? 0,
                      },
                    }))
                  }
                  className="flex-1 accent-zinc-200"
                />
                <span className="w-12 text-right font-mono">
                  {Math.round((knobPlan.stereo?.width ?? 1.0) * 100)}%
                </span>
              </label>
              <label className="flex items-center gap-2">
                <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                  Mono Bass
                  <InfoTip text="Keeps low frequencies centered in mono below this cutoff for tight punch." label="Mono Bass info" />
                </span>
                <input
                  type="range"
                  min={0}
                  max={200}
                  step={10}
                  value={knobPlan.stereo?.mono_below_hz ?? 0}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setKnobPlan((p) => ({
                      ...p,
                      stereo: {
                        width: p.stereo?.width ?? 1.0,
                        mono_below_hz: v < 40 ? 0 : v,
                      },
                    }));
                  }}
                  className="flex-1 accent-zinc-200"
                />
                <span className="w-12 text-right font-mono">
                  {(knobPlan.stereo?.mono_below_hz ?? 0) >= 40
                    ? `${Math.round(knobPlan.stereo?.mono_below_hz ?? 0)}Hz`
                    : "off"}
                </span>
              </label>
              {(knobPlan.spatial_8d.mode === "4d" || knobPlan.spatial_8d.mode === "8d") && (
                <label className="flex items-center gap-2">
                  <span className="inline-flex w-20 items-center gap-1 text-zinc-400">
                    Orbit Bars
                    <InfoTip text="Musical bars per full left-right spatial orbit (higher = slower, calmer sweep)." label="Orbit Bars info" />
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={16}
                    step={0.5}
                    value={knobPlan.spatial_8d.bars_per_cycle}
                    onChange={(e) =>
                      setKnobPlan((p) => ({
                        ...p,
                        spatial_8d: { ...p.spatial_8d, bars_per_cycle: Number(e.target.value) },
                      }))
                    }
                    className="w-16 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono"
                  />
                </label>
              )}
            </div>

            <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-1.5 font-semibold text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={knobPlan.delay?.enabled ?? false}
                    onChange={(e) =>
                      setKnobPlan((p) => ({
                        ...p,
                        delay: {
                          ...(p.delay ?? createDefaultKnobPlan().delay!),
                          enabled: e.target.checked,
                        },
                      }))
                    }
                    className="accent-zinc-200"
                  />
                  BPM Delay
                  <InfoTip
                    text="Adds rhythmic filtered echoes synced to the track's BPM (1/4, 1/8, dotted 1/8, or slapback)."
                    label="BPM Delay info"
                  />
                </label>
                <div className="flex items-center gap-1">
                  {([
                    { label: "1/4", mult: 1.0 },
                    { label: "1/8", mult: 0.5 },
                    { label: "Dot 1/8", mult: 0.75 },
                    { label: "Slap", fixedMs: 95 },
                  ] as const).map((chip) => {
                    const baseBpm = trackBpm && trackBpm > 0 ? trackBpm : 100;
                    const ms =
                      "fixedMs" in chip
                        ? chip.fixedMs
                        : Math.round(Math.min(1200, Math.max(50, (60000 / baseBpm) * chip.mult)));
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() =>
                          setKnobPlan((p) => ({
                            ...p,
                            delay: {
                              ...(p.delay ?? createDefaultKnobPlan().delay!),
                              enabled: true,
                              delay_ms: ms,
                            },
                          }))
                        }
                        className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-zinc-500"
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {(knobPlan.delay?.enabled ?? false) && (
                <div className="space-y-1">
                  <label className="flex items-center gap-2">
                    <span className="w-16 text-zinc-400">Time</span>
                    <input
                      type="range"
                      min={50}
                      max={1200}
                      step={5}
                      value={knobPlan.delay?.delay_ms ?? 375}
                      onChange={(e) =>
                        setKnobPlan((p) => ({
                          ...p,
                          delay: {
                            ...(p.delay ?? createDefaultKnobPlan().delay!),
                            delay_ms: Number(e.target.value),
                          },
                        }))
                      }
                      className="flex-1 accent-zinc-200"
                    />
                    <span className="w-12 text-right font-mono">
                      {Math.round(knobPlan.delay?.delay_ms ?? 375)}ms
                    </span>
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="w-16 text-zinc-400">Feedback</span>
                    <input
                      type="range"
                      min={0}
                      max={0.65}
                      step={0.05}
                      value={knobPlan.delay?.feedback ?? 0.25}
                      onChange={(e) =>
                        setKnobPlan((p) => ({
                          ...p,
                          delay: {
                            ...(p.delay ?? createDefaultKnobPlan().delay!),
                            feedback: Number(e.target.value),
                          },
                        }))
                      }
                      className="flex-1 accent-zinc-200"
                    />
                    <span className="w-12 text-right font-mono">
                      {Math.round((knobPlan.delay?.feedback ?? 0.25) * 100)}%
                    </span>
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="w-16 text-zinc-400">Mix</span>
                    <input
                      type="range"
                      min={0}
                      max={0.55}
                      step={0.02}
                      value={knobPlan.delay?.mix ?? 0.18}
                      onChange={(e) =>
                        setKnobPlan((p) => ({
                          ...p,
                          delay: {
                            ...(p.delay ?? createDefaultKnobPlan().delay!),
                            mix: Number(e.target.value),
                          },
                        }))
                      }
                      className="flex-1 accent-zinc-200"
                    />
                    <span className="w-12 text-right font-mono">
                      {Math.round((knobPlan.delay?.mix ?? 0.18) * 100)}%
                    </span>
                  </label>
                </div>
              )}

              <div className="border-t border-zinc-800/80 pt-2 space-y-1">
                <label className="inline-flex items-center gap-1.5 font-semibold text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={knobPlan.modulation?.enabled ?? false}
                    onChange={(e) =>
                      setKnobPlan((p) => ({
                        ...p,
                        modulation: {
                          ...(p.modulation ?? createDefaultKnobPlan().modulation!),
                          enabled: e.target.checked,
                        },
                      }))
                    }
                    className="accent-zinc-200"
                  />
                  Chorus / Wobble
                  <InfoTip
                    text="Adds gentle pitch-shimmer and stereo tape movement above 150 Hz."
                    label="Chorus / Wobble info"
                  />
                </label>
                {(knobPlan.modulation?.enabled ?? false) && (
                  <div className="space-y-1">
                    <label className="flex items-center gap-2">
                      <span className="w-16 text-zinc-400">Rate</span>
                      <input
                        type="range"
                        min={0.1}
                        max={5.0}
                        step={0.1}
                        value={knobPlan.modulation?.rate_hz ?? 0.6}
                        onChange={(e) =>
                          setKnobPlan((p) => ({
                            ...p,
                            modulation: {
                              ...(p.modulation ?? createDefaultKnobPlan().modulation!),
                              rate_hz: Number(e.target.value),
                            },
                          }))
                        }
                        className="flex-1 accent-zinc-200"
                      />
                      <span className="w-12 text-right font-mono">
                        {(knobPlan.modulation?.rate_hz ?? 0.6).toFixed(1)}Hz
                      </span>
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-16 text-zinc-400">Depth</span>
                      <input
                        type="range"
                        min={0}
                        max={1.0}
                        step={0.05}
                        value={knobPlan.modulation?.depth ?? 0.25}
                        onChange={(e) =>
                          setKnobPlan((p) => ({
                            ...p,
                            modulation: {
                              ...(p.modulation ?? createDefaultKnobPlan().modulation!),
                              depth: Number(e.target.value),
                            },
                          }))
                        }
                        className="flex-1 accent-zinc-200"
                      />
                      <span className="w-12 text-right font-mono">
                        {Math.round((knobPlan.modulation?.depth ?? 0.25) * 100)}%
                      </span>
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-16 text-zinc-400">Mix</span>
                      <input
                        type="range"
                        min={0}
                        max={0.65}
                        step={0.02}
                        value={knobPlan.modulation?.mix ?? 0.22}
                        onChange={(e) =>
                          setKnobPlan((p) => ({
                            ...p,
                            modulation: {
                              ...(p.modulation ?? createDefaultKnobPlan().modulation!),
                              mix: Number(e.target.value),
                            },
                          }))
                        }
                        className="flex-1 accent-zinc-200"
                      />
                      <span className="w-12 text-right font-mono">
                        {Math.round((knobPlan.modulation?.mix ?? 0.22) * 100)}%
                      </span>
                    </label>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* DJ Motion (Sweep & Pump) */}
          <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2.5">
            <div className="grid grid-cols-1 gap-3">
              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-1.5 font-semibold text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={knobPlan.filter_sweep?.enabled ?? false}
                    onChange={(e) =>
                      setKnobPlan((p) => ({
                        ...p,
                        filter_sweep: {
                          ...(p.filter_sweep ?? createDefaultKnobPlan().filter_sweep!),
                          enabled: e.target.checked,
                        },
                      }))
                    }
                    className="accent-zinc-200"
                  />
                  DJ Filter Sweep
                  <InfoTip
                    text="Smoothly opens a muffled low-pass filter into full clarity on the intro and/or fades back down on the outro."
                    label="DJ Filter Sweep info"
                  />
                </label>
                {(knobPlan.filter_sweep?.enabled ?? false) && (
                  <div className="space-y-1">
                    <label className="flex items-center gap-2">
                      <span className="w-16 text-zinc-400">Intro (s)</span>
                      <input
                        type="range"
                        min={0}
                        max={15}
                        step={0.5}
                        value={knobPlan.filter_sweep?.intro_sec ?? 6.0}
                        onChange={(e) =>
                          setKnobPlan((p) => ({
                            ...p,
                            filter_sweep: {
                              ...(p.filter_sweep ?? createDefaultKnobPlan().filter_sweep!),
                              intro_sec: Number(e.target.value),
                            },
                          }))
                        }
                        className="flex-1 accent-zinc-200"
                      />
                      <span className="w-12 text-right font-mono">
                        {(knobPlan.filter_sweep?.intro_sec ?? 6.0).toFixed(1)}s
                      </span>
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-16 text-zinc-400">Outro (s)</span>
                      <input
                        type="range"
                        min={0}
                        max={15}
                        step={0.5}
                        value={knobPlan.filter_sweep?.outro_sec ?? 0.0}
                        onChange={(e) =>
                          setKnobPlan((p) => ({
                            ...p,
                            filter_sweep: {
                              ...(p.filter_sweep ?? createDefaultKnobPlan().filter_sweep!),
                              outro_sec: Number(e.target.value),
                            },
                          }))
                        }
                        className="flex-1 accent-zinc-200"
                      />
                      <span className="w-12 text-right font-mono">
                        {(knobPlan.filter_sweep?.outro_sec ?? 0.0).toFixed(1)}s
                      </span>
                    </label>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-1.5 font-semibold text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={knobPlan.sidechain_pump?.enabled ?? false}
                    onChange={(e) =>
                      setKnobPlan((p) => ({
                        ...p,
                        sidechain_pump: {
                          ...(p.sidechain_pump ?? createDefaultKnobPlan().sidechain_pump!),
                          enabled: e.target.checked,
                        },
                      }))
                    }
                    className="accent-zinc-200"
                  />
                  Sidechain Pump
                  <InfoTip
                    text="Ducks and swells volume rhythmically on every beat (synced to BPM) for classic club bounce."
                    label="Sidechain Pump info"
                  />
                </label>
                {(knobPlan.sidechain_pump?.enabled ?? false) && (
                  <label className="flex items-center gap-2">
                    <span className="w-16 text-zinc-400">Depth</span>
                    <input
                      type="range"
                      min={0}
                      max={0.65}
                      step={0.02}
                      value={knobPlan.sidechain_pump?.depth ?? 0.28}
                      onChange={(e) =>
                        setKnobPlan((p) => ({
                          ...p,
                          sidechain_pump: {
                            ...(p.sidechain_pump ?? createDefaultKnobPlan().sidechain_pump!),
                            depth: Number(e.target.value),
                          },
                        }))
                      }
                      className="flex-1 accent-zinc-200"
                    />
                    <span className="w-12 text-right font-mono">
                      {Math.round((knobPlan.sidechain_pump?.depth ?? 0.28) * 100)}%
                    </span>
                  </label>
                )}
              </div>
            </div>
            <div className="border-t border-zinc-800/80 pt-2">
              <label className="inline-flex items-center gap-1.5 font-semibold text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={knobPlan.section_aware?.enabled ?? false}
                  onChange={(e) =>
                    setKnobPlan((p) => ({
                      ...p,
                      section_aware: {
                        ...(p.section_aware ?? createDefaultKnobPlan().section_aware!),
                        enabled: e.target.checked,
                      },
                    }))
                  }
                  className="accent-zinc-200"
                />
                Section-Aware (Dry Verse → Wide Chorus)
                <InfoTip
                  text="Uses detected song sections to keep verses focused and smoothly widen stereo & reverb during choruses."
                  label="Section-Aware info"
                />
              </label>
            </div>
          </div>

          {/* Ambience */}
          {ambienceItems.length > 0 && (
            <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-semibold text-zinc-300">
                  Ambience
                  <InfoTip
                    text="Layer a seamless -23 LUFS background atmosphere loop (rain, vinyl, night, cafe) behind the remix."
                    label="Ambience info"
                  />
                </span>
                <select
                  value={knobPlan.ambience[0]?.name ?? ""}
                  onChange={(e) => {
                    const name = e.target.value;
                    setKnobPlan((p) => ({
                      ...p,
                      ambience: name
                        ? [
                            {
                              name,
                              relative_db: p.ambience[0]?.relative_db ?? -13.0,
                            },
                          ]
                        : [],
                    }));
                  }}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
                >
                  <option value="">None</option>
                  {ambienceItems.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
              {knobPlan.ambience[0] && (
                <label className="flex items-center gap-2">
                  <span className="w-20 text-zinc-400">Level (dB)</span>
                  <input
                    type="range"
                    min={-26}
                    max={-6}
                    step={0.5}
                    value={knobPlan.ambience[0].relative_db}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setKnobPlan((p) => ({
                        ...p,
                        ambience: p.ambience.map((a, idx) =>
                          idx === 0 ? { ...a, relative_db: val } : a,
                        ),
                      }));
                    }}
                    className="flex-1 accent-zinc-200"
                  />
                  <span className="w-16 text-right font-mono">
                    {knobPlan.ambience[0].relative_db.toFixed(1)} dB
                  </span>
                </label>
              )}
            </div>
          )}

          {/* Recipe Import bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950/60 px-3 py-2">
            <span className="text-zinc-400">
              Shareable Recipe JSON
            </span>

            <div className="flex items-center gap-2">
              <input
                ref={recipeInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportRecipe(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => recipeInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
              >
                <Upload className="h-3 w-3" />
                Import Recipe (.json)
              </button>
            </div>
          </div>

          {recipeError && (
            <div className="rounded border border-red-900 bg-red-950/50 px-3 py-1.5 text-[11px] text-red-300">
              {recipeError}
            </div>
          )}
          {recipeWarnings.length > 0 && (
            <div className="rounded border border-amber-800/70 bg-amber-950/40 px-3 py-1.5 text-[11px] text-amber-300 space-y-0.5">
              {recipeWarnings.map((w, idx) => (
                <p key={`rec-warn-${idx}`}>{w}</p>
              ))}
            </div>
          )}

          {/* Render + Save Preset bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <form onSubmit={handleSaveCustomPreset} className="flex items-center gap-1.5">
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="Save preset name..."
                className="w-40 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100"
              />
              <button
                type="submit"
                disabled={!presetName.trim() || savingPreset}
                className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
              >
                Save Preset
              </button>
            </form>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setKnobPlan(createDefaultKnobPlan());
                  setPresetName("");
                }}
                className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={!trackReady || rendering || needsStemsWarning}
                  onClick={() => onRenderPlan(knobPlan, "knobs", true)}
                  className="rounded border border-emerald-700 bg-emerald-950/60 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-900/60 disabled:opacity-40"
                >
                  Preview 30s
                </button>
                <InfoTip
                  text="Renders only the loudest 30-second section so you can audition changes fast."
                  label="Preview 30s info"
                />
              </span>
              <button
                type="button"
                disabled={!trackReady || rendering || needsStemsWarning}
                onClick={() => onRenderPlan(knobPlan, "knobs", false)}
                className="rounded bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-40"
              >
                {rendering ? "Queuing..." : "Render Full"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
