import { Activity, Maximize2, Minimize2 } from "lucide-react";
import type { SpatialMode } from "../../../types/wavecraft";
import { FrostedGlassLayer } from "../FrostedGlassSurface";
import type { AtmospherePreset, RainIntensity } from "./cafeDirector";
import type {
  CameraViewMode,
  HighwayMoodMode,
  TrafficDensity,
} from "./midnightHighwayV2Director";
import {
  VISUALIZER_SCENES,
  type HighwayCameraMode,
  type VisualizerLyricsLang,
  type VisualizerQuality,
  type VisualizerSceneId,
  type VisualizerSectionOverride,
  type VisualizerSpatialOverride,
} from "./visualizerShared";

interface VisualizerPanelProps {
  enabled: boolean;
  sceneId: VisualizerSceneId;
  cameraMode: HighwayCameraMode;
  showRearMirror: boolean;
  showSideMirror: boolean;
  highwayV2CameraMode: CameraViewMode;
  highwayV2MoodMode: HighwayMoodMode;
  highwayV2TrafficDensity: TrafficDensity;
  highwayV2ShowReflections: boolean;
  highwayV2ShowBloom: boolean;
  highwayV2ShowFog: boolean;
  cafeNextLinePreview: boolean;
  cafeRainIntensity: RainIntensity;
  cafeAtmosphere: AtmospherePreset;
  cafeShowSill: boolean;
  cafeShowTraffic: boolean;
  cafeShowReflections: boolean;
  meadowCatAnimations: boolean;
  meadowCharacterReactions: boolean;
  meadowWalkmanAnimation: boolean;
  meadowShowButterfly: boolean;
  meadowFloatingPetals: boolean;
  meadowWindAnimation: boolean;
  reducedMotion: boolean;
  sectionOverride: VisualizerSectionOverride;
  spatialOverride: VisualizerSpatialOverride;
  resolvedSpatialMode: SpatialMode;
  showLyrics: boolean;
  lyricsLang: VisualizerLyricsLang;
  hasHinglish: boolean;
  hasEnglish: boolean;
  audioReactive: boolean;
  reactivity: number;
  quality: VisualizerQuality;
  isFullscreen: boolean;
  accentColor: string;
  onToggleEnabled: (next: boolean) => void;
  onChangeScene: (sceneId: VisualizerSceneId) => void;
  onChangeCameraMode: (mode: HighwayCameraMode) => void;
  onToggleRearMirror: (next: boolean) => void;
  onToggleSideMirror: (next: boolean) => void;
  onChangeHighwayV2CameraMode: (mode: CameraViewMode) => void;
  onChangeHighwayV2MoodMode: (mode: HighwayMoodMode) => void;
  onChangeHighwayV2TrafficDensity: (density: TrafficDensity) => void;
  onToggleHighwayV2ShowReflections: (next: boolean) => void;
  onToggleHighwayV2ShowBloom: (next: boolean) => void;
  onToggleHighwayV2ShowFog: (next: boolean) => void;
  onToggleCafeNextLinePreview: (next: boolean) => void;
  onChangeCafeRainIntensity: (next: RainIntensity) => void;
  onChangeCafeAtmosphere: (next: AtmospherePreset) => void;
  onToggleCafeShowSill: (next: boolean) => void;
  onToggleCafeShowTraffic: (next: boolean) => void;
  onToggleCafeShowReflections: (next: boolean) => void;
  onToggleMeadowCatAnimations: (next: boolean) => void;
  onToggleMeadowCharacterReactions: (next: boolean) => void;
  onToggleMeadowWalkmanAnimation: (next: boolean) => void;
  onToggleMeadowShowButterfly: (next: boolean) => void;
  onToggleMeadowFloatingPetals: (next: boolean) => void;
  onToggleMeadowWindAnimation: (next: boolean) => void;
  onToggleReducedMotion: (next: boolean) => void;
  onTriggerTunnel?: () => void;
  onTriggerOvertake?: () => void;
  onChangeSectionOverride: (next: VisualizerSectionOverride) => void;
  onChangeSpatialOverride: (next: VisualizerSpatialOverride) => void;
  onToggleShowLyrics: (next: boolean) => void;
  onChangeLyricsLang: (lang: VisualizerLyricsLang) => void;
  onToggleAudioReactive: (next: boolean) => void;
  onChangeReactivity: (next: number) => void;
  onChangeQuality: (quality: VisualizerQuality) => void;
  onToggleFullscreen: () => void;
}

const SECTION_OPTIONS: ReadonlyArray<{ id: VisualizerSectionOverride; label: string }> = [
  { id: "auto", label: "Auto (Song DNA / RMS)" },
  { id: "intro", label: "Intro" },
  { id: "verse", label: "Verse" },
  { id: "bridge", label: "Bridge (Phone Wave)" },
  { id: "build", label: "Build (Converge)" },
  { id: "chorus", label: "Chorus" },
  { id: "drop", label: "Drop" },
  { id: "outro", label: "Outro" },
];

const SPATIAL_OPTIONS: ReadonlyArray<{ id: VisualizerSpatialOverride; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "off", label: "Off" },
  { id: "stereo_wide", label: "Wide" },
  { id: "4d", label: "4D" },
  { id: "8d", label: "8D" },
];

function ToggleSwitch({
  checked,
  onToggle,
  accentColor,
  ariaLabel,
}: {
  checked: boolean;
  onToggle: (next: boolean) => void;
  accentColor: string;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onToggle(!checked)}
      style={{
        backgroundColor: checked ? accentColor : "rgba(255,255,255,0.14)",
      }}
      className="relative inline-flex h-5 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors"
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#050607] shadow transition-transform ${
          checked ? "translate-x-[31px]" : "translate-x-[3px]"
        }`}
      />
    </button>
  );
}

export function VisualizerPanel({
  enabled,
  sceneId,
  cameraMode: _cameraMode,
  showRearMirror: _showRearMirror,
  showSideMirror: _showSideMirror,
  highwayV2CameraMode,
  highwayV2MoodMode,
  highwayV2TrafficDensity,
  highwayV2ShowReflections,
  highwayV2ShowBloom,
  highwayV2ShowFog,
  cafeNextLinePreview,
  cafeRainIntensity,
  cafeAtmosphere,
  cafeShowSill,
  cafeShowTraffic,
  cafeShowReflections,
  meadowCatAnimations,
  meadowCharacterReactions,
  meadowWalkmanAnimation,
  meadowShowButterfly,
  meadowFloatingPetals,
  meadowWindAnimation,
  reducedMotion,
  sectionOverride,
  spatialOverride,
  resolvedSpatialMode,
  showLyrics,
  lyricsLang,
  hasHinglish,
  hasEnglish,
  audioReactive,
  reactivity,
  quality,
  isFullscreen,
  accentColor,
  onToggleEnabled,
  onChangeScene,
  onChangeCameraMode: _onChangeCameraMode,
  onToggleRearMirror: _onToggleRearMirror,
  onToggleSideMirror: _onToggleSideMirror,
  onChangeHighwayV2CameraMode,
  onChangeHighwayV2MoodMode,
  onChangeHighwayV2TrafficDensity,
  onToggleHighwayV2ShowReflections,
  onToggleHighwayV2ShowBloom,
  onToggleHighwayV2ShowFog,
  onToggleCafeNextLinePreview,
  onChangeCafeRainIntensity,
  onChangeCafeAtmosphere,
  onToggleCafeShowSill,
  onToggleCafeShowTraffic,
  onToggleCafeShowReflections,
  onToggleMeadowCatAnimations,
  onToggleMeadowCharacterReactions,
  onToggleMeadowWalkmanAnimation,
  onToggleMeadowShowButterfly,
  onToggleMeadowFloatingPetals,
  onToggleMeadowWindAnimation,
  onToggleReducedMotion,
  onTriggerTunnel: _onTriggerTunnel,
  onTriggerOvertake: _onTriggerOvertake,
  onChangeSectionOverride,
  onChangeSpatialOverride,
  onToggleShowLyrics,
  onChangeLyricsLang,
  onToggleAudioReactive,
  onChangeReactivity,
  onChangeQuality,
  onToggleFullscreen,
}: VisualizerPanelProps) {
  const sectionHeaderCls = "text-[13.5px] font-semibold uppercase tracking-wider";
  const selectStyle = { color: accentColor, borderColor: accentColor };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[#08090c]">
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4 pt-[68px] space-y-4">
        {/* Header + Power Toggle */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4" style={{ color: enabled ? accentColor : "#71717a" }} />
            <h2 className="text-[14px] font-semibold tracking-tight text-white">Visualizer</h2>
          </div>
          <div className="flex items-center gap-2.5">
            <span
              className="font-mono text-[12.5px] font-semibold italic uppercase tracking-wide"
              style={{ color: enabled ? accentColor : "#71717a" }}
            >
              {enabled ? quality : "OFF"}
            </span>
            <ToggleSwitch
              checked={enabled}
              onToggle={onToggleEnabled}
              accentColor={accentColor}
              ariaLabel={enabled ? "Turn visualizer off" : "Turn visualizer on"}
            />
          </div>
        </div>

        {/* 2. Scene Selector */}
        <div className="space-y-1.5 border-t border-white/[0.06] pt-3">
          <label
            htmlFor="visualizer-scene-select"
            className={`block ${sectionHeaderCls}`}
            style={{ color: accentColor }}
          >
            Scene
          </label>
          <select
            id="visualizer-scene-select"
            value={sceneId}
            onChange={(e) => onChangeScene(e.target.value as VisualizerSceneId)}
            style={selectStyle}
            className="w-full rounded-xl border bg-[#0a0b0f] px-3 py-2 text-[13px] font-medium outline-none"
          >
            {VISUALIZER_SCENES.map((scene) => (
              <option key={scene.id} value={scene.id}>
                {scene.label}
              </option>
            ))}
          </select>
        </div>

        {/* 3. Quality */}
        <div className="flex items-center justify-between border-t border-white/[0.06] pt-3 text-[13px] text-zinc-200">
          <span>Quality</span>
          <div className="inline-flex rounded-lg border border-white/[0.06] bg-[#050607] p-0.5">
            {(["balanced", "high"] as const).map((q) => {
              const active = quality === q;
              return (
                <button
                  key={q}
                  type="button"
                  onClick={() => onChangeQuality(q)}
                  style={active ? { backgroundColor: accentColor } : undefined}
                  className={`rounded-md px-3 py-0.5 text-[13px] capitalize transition-colors ${
                    active
                      ? "font-semibold text-[#050608]"
                      : "font-medium text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {q}
                </button>
              );
            })}
          </div>
        </div>

        {/* 4. Lyrics Overlay */}
        <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
          <div className={sectionHeaderCls} style={{ color: accentColor }}>
            Lyrics Overlay
          </div>
          <label className="flex cursor-pointer items-center justify-between text-[13px] text-zinc-200">
            <span>Show Lyrics</span>
            <ToggleSwitch
              checked={showLyrics}
              onToggle={onToggleShowLyrics}
              accentColor={accentColor}
              ariaLabel="Toggle Show Lyrics"
            />
          </label>

          <div className="grid grid-cols-3 rounded-xl border border-white/[0.06] bg-[#050607] p-1">
            {(
              [
                { key: "original", label: "Original", available: true },
                { key: "hinglish", label: "Hinglish", available: hasHinglish },
                { key: "english", label: "English", available: hasEnglish },
              ] as const
            ).map((tab) => {
              const active = lyricsLang === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  disabled={!showLyrics || !tab.available}
                  onClick={() => onChangeLyricsLang(tab.key)}
                  title={
                    !tab.available
                      ? `No cached ${tab.label} translation yet`
                      : `Show ${tab.label} lyrics`
                  }
                  style={active ? { backgroundColor: accentColor } : undefined}
                  className={`rounded-lg px-2 py-1 text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    active
                      ? "font-semibold text-[#050608]"
                      : "font-medium text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 5. Fullscreen Action */}
        <div className="border-t border-white/[0.06] pt-3">
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="relative inline-flex w-full cursor-pointer items-center justify-center gap-2 overflow-hidden rounded-lg px-3 py-2 text-[13px] font-medium text-zinc-100 transition duration-150 hover:brightness-115 active:scale-[0.98]"
          >
            <FrostedGlassLayer accentColor={accentColor} radiusClass="rounded-lg" />
            <span className="relative z-10 inline-flex items-center gap-2">
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" style={{ color: accentColor }} />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" style={{ color: accentColor }} />
              )}
              {isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
            </span>
          </button>
        </div>

        {/* 6. Reduced Motion (Shared Global Toggle) */}
        <div className="border-t border-white/[0.06] pt-3">
          <label className="flex cursor-pointer items-center justify-between text-[13px] text-zinc-200">
            <span>Reduced Motion</span>
            <ToggleSwitch
              checked={reducedMotion}
              onToggle={onToggleReducedMotion}
              accentColor={accentColor}
              ariaLabel="Toggle Reduced Motion"
            />
          </label>
        </div>

        {/* 7. Audio Reactivity */}
        <div className="space-y-3 border-t border-white/[0.06] pt-3">
          <div className={sectionHeaderCls} style={{ color: accentColor }}>
            Audio Reactivity
          </div>
          <label className="flex cursor-pointer items-center justify-between text-[13px] text-zinc-200">
            <span>Audio Reactive</span>
            <ToggleSwitch
              checked={audioReactive}
              onToggle={onToggleAudioReactive}
              accentColor={accentColor}
              ariaLabel="Toggle Audio Reactive"
            />
          </label>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="text-zinc-300">Reactivity</span>
              <span className="font-mono tabular-nums text-zinc-200">
                {reactivity.toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              disabled={!audioReactive}
              value={reactivity}
              onChange={(e) => onChangeReactivity(Number(e.target.value))}
              aria-label="Reactivity"
              style={{ accentColor }}
              className="w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
            />
          </div>
        </div>

        {/* Scene-Specific Controls */}
        {sceneId === "spectrum-orbit" && (
          <div className="space-y-3 border-t border-white/[0.08] pt-3">
            <div className="space-y-1.5">
              <label
                htmlFor="visualizer-section-select"
                className={`block ${sectionHeaderCls}`}
                style={{ color: accentColor }}
              >
                Stage Mood / Section
              </label>
              <select
                id="visualizer-section-select"
                value={sectionOverride}
                onChange={(e) =>
                  onChangeSectionOverride(e.target.value as VisualizerSectionOverride)
                }
                style={selectStyle}
                className="w-full rounded-xl border bg-[#0a0b0f] px-3 py-1.5 text-[13px] font-medium outline-none"
              >
                {SECTION_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className={sectionHeaderCls} style={{ color: accentColor }}>
                  Spatial Field
                </span>
                <span className="font-mono text-[12px] font-medium text-zinc-300">
                  {resolvedSpatialMode === "stereo_wide" ? "WIDE" : resolvedSpatialMode.toUpperCase()}
                </span>
              </div>
              <div className="grid grid-cols-5 rounded-xl border border-white/[0.06] bg-[#050607] p-1">
                {SPATIAL_OPTIONS.map((opt) => {
                  const active = spatialOverride === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeSpatialOverride(opt.id)}
                      style={active ? { backgroundColor: accentColor } : undefined}
                      className={`rounded-lg px-1 py-1 text-[13px] transition-colors ${
                        active
                          ? "font-semibold text-[#050608]"
                          : "font-medium text-zinc-400 hover:text-zinc-100"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Midnight Highway Controls */}
        {sceneId === "midnight-highway" && (
          <div className="space-y-3 border-t border-white/[0.08] pt-3">
            <div className="space-y-1.5">
              <div className={sectionHeaderCls} style={{ color: accentColor }}>
                Camera
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.06] bg-[#050607] p-1">
                {(
                  [
                    { id: "auto", label: "Auto" },
                    { id: "rear_chase", label: "Rear Chase" },
                    { id: "low_rear", label: "Low Rear" },
                    { id: "elevated_chase", label: "Elevated" },
                  ] as const
                ).map((opt) => {
                  const active = highwayV2CameraMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeHighwayV2CameraMode(opt.id)}
                      style={active ? { backgroundColor: accentColor } : undefined}
                      className={`rounded-lg px-2 py-1 text-[13px] transition-colors ${
                        active
                          ? "font-semibold text-[#050608]"
                          : "font-medium text-zinc-400 hover:text-zinc-100"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="highway-v2-mood-select"
                className={`block ${sectionHeaderCls}`}
                style={{ color: accentColor }}
              >
                Mood
              </label>
              <select
                id="highway-v2-mood-select"
                value={highwayV2MoodMode}
                onChange={(e) => onChangeHighwayV2MoodMode(e.target.value as HighwayMoodMode)}
                style={selectStyle}
                className="w-full rounded-xl border bg-[#0a0b0f] px-3 py-1.5 text-[13px] font-medium outline-none"
              >
                <option value="auto">Auto</option>
                <option value="midnight">Midnight</option>
                <option value="golden_hour">Golden Hour</option>
                <option value="blue_hour">Blue Hour</option>
                <option value="noir">Noir</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <div className={sectionHeaderCls} style={{ color: accentColor }}>
                Traffic Density
              </div>
              <div className="grid grid-cols-3 rounded-xl border border-white/[0.06] bg-[#050607] p-1">
                {(
                  [
                    { id: "sparse", label: "Sparse" },
                    { id: "balanced", label: "Balanced" },
                    { id: "dense", label: "Dense" },
                  ] as const
                ).map((opt) => {
                  const active = highwayV2TrafficDensity === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeHighwayV2TrafficDensity(opt.id)}
                      style={active ? { backgroundColor: accentColor } : undefined}
                      className={`rounded-lg px-1.5 py-1 text-[13px] transition-colors ${
                        active
                          ? "font-semibold text-[#050608]"
                          : "font-medium text-zinc-400 hover:text-zinc-100"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 pt-0.5">
              {(
                [
                  {
                    label: "Reflections",
                    checked: highwayV2ShowReflections,
                    onToggle: onToggleHighwayV2ShowReflections,
                  },
                  {
                    label: "Bloom",
                    checked: highwayV2ShowBloom,
                    onToggle: onToggleHighwayV2ShowBloom,
                  },
                  {
                    label: "Fog",
                    checked: highwayV2ShowFog,
                    onToggle: onToggleHighwayV2ShowFog,
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.label}
                  className="flex cursor-pointer items-center justify-between text-[13px] text-zinc-200"
                >
                  <span>{item.label}</span>
                  <ToggleSwitch
                    checked={item.checked}
                    onToggle={item.onToggle}
                    accentColor={accentColor}
                    ariaLabel={`Toggle ${item.label}`}
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Rainy Cafe Window Controls */}
        {sceneId === "rainy-cafe" && (
          <div className="space-y-3 border-t border-white/[0.08] pt-3">
            <div className="space-y-1.5">
              <div className={sectionHeaderCls} style={{ color: accentColor }}>
                Rain Intensity
              </div>
              <div className="grid grid-cols-3 rounded-xl border border-white/[0.06] bg-[#050607] p-1">
                {(
                  [
                    { id: "light", label: "Light" },
                    { id: "steady", label: "Steady" },
                    { id: "heavy", label: "Heavy" },
                  ] as const
                ).map((opt) => {
                  const active = cafeRainIntensity === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeCafeRainIntensity(opt.id)}
                      style={active ? { backgroundColor: accentColor } : undefined}
                      className={`rounded-lg px-1.5 py-1 text-[13px] transition-colors ${
                        active
                          ? "font-semibold text-[#050608]"
                          : "font-medium text-zinc-400 hover:text-zinc-100"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className={sectionHeaderCls} style={{ color: accentColor }}>
                Atmosphere
              </div>
              <div className="grid grid-cols-3 rounded-xl border border-white/[0.06] bg-[#050607] p-1">
                {(
                  [
                    { id: "auto", label: "Auto" },
                    { id: "soft", label: "Soft" },
                    { id: "dense", label: "Dense" },
                  ] as const
                ).map((opt) => {
                  const active = cafeAtmosphere === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeCafeAtmosphere(opt.id)}
                      style={active ? { backgroundColor: accentColor } : undefined}
                      className={`rounded-lg px-1.5 py-1 text-[13px] transition-colors ${
                        active
                          ? "font-semibold text-[#050608]"
                          : "font-medium text-zinc-400 hover:text-zinc-100"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 pt-0.5">
              {(
                [
                  {
                    label: "Next Line Preview",
                    checked: cafeNextLinePreview,
                    onToggle: onToggleCafeNextLinePreview,
                  },
                  {
                    label: "Cafe Sill",
                    checked: cafeShowSill,
                    onToggle: onToggleCafeShowSill,
                  },
                  {
                    label: "Outside Traffic",
                    checked: cafeShowTraffic,
                    onToggle: onToggleCafeShowTraffic,
                  },
                  {
                    label: "Interior Reflections",
                    checked: cafeShowReflections,
                    onToggle: onToggleCafeShowReflections,
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.label}
                  className="flex cursor-pointer items-center justify-between text-[13px] text-zinc-200"
                >
                  <span>{item.label}</span>
                  <ToggleSwitch
                    checked={item.checked}
                    onToggle={item.onToggle}
                    accentColor={accentColor}
                    ariaLabel={`Toggle ${item.label}`}
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Sunday Meadow Controls */}
        {sceneId === "sunday-meadow" && (
          <div className="space-y-2.5 border-t border-white/[0.08] pt-3">
            <div className={`pb-0.5 ${sectionHeaderCls}`} style={{ color: accentColor }}>
              Sunday Meadow
            </div>
            {(
              [
                {
                  label: "Cat Animations",
                  checked: meadowCatAnimations,
                  onToggle: onToggleMeadowCatAnimations,
                },
                {
                  label: "Character Reactions",
                  checked: meadowCharacterReactions,
                  onToggle: onToggleMeadowCharacterReactions,
                },
                {
                  label: "Walkman Animation",
                  checked: meadowWalkmanAnimation,
                  onToggle: onToggleMeadowWalkmanAnimation,
                },
                {
                  label: "Butterfly",
                  checked: meadowShowButterfly,
                  onToggle: onToggleMeadowShowButterfly,
                },
                {
                  label: "Floating Petals",
                  checked: meadowFloatingPetals,
                  onToggle: onToggleMeadowFloatingPetals,
                },
                {
                  label: "Wind Animation",
                  checked: meadowWindAnimation,
                  onToggle: onToggleMeadowWindAnimation,
                },
              ] as const
            ).map((item) => (
              <label
                key={item.label}
                className="flex cursor-pointer items-center justify-between text-[13px] text-zinc-200"
              >
                <span>{item.label}</span>
                <ToggleSwitch
                  checked={item.checked}
                  onToggle={item.onToggle}
                  accentColor={accentColor}
                  ariaLabel={`Toggle ${item.label}`}
                />
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
