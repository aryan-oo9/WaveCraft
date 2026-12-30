import { Activity, Maximize2, Minimize2 } from "lucide-react";
import type { SpatialMode } from "../../../types/wavecraft";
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

export function VisualizerPanel({
  enabled,
  sceneId,
  cameraMode,
  showRearMirror,
  showSideMirror,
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
  onChangeCameraMode,
  onToggleRearMirror,
  onToggleSideMirror,
  onTriggerTunnel,
  onTriggerOvertake,
  onChangeSectionOverride,
  onChangeSpatialOverride,
  onToggleShowLyrics,
  onChangeLyricsLang,
  onToggleAudioReactive,
  onChangeReactivity,
  onChangeQuality,
  onToggleFullscreen,
}: VisualizerPanelProps) {
  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[#08090c]">
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4 pt-[68px] space-y-4">
        {/* Header + Power Toggle */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4" style={{ color: enabled ? accentColor : "#71717a" }} />
            <h2 className="text-[13px] font-semibold tracking-tight text-white">Visualizer</h2>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
              style={
                enabled
                  ? {
                      borderColor: `color-mix(in srgb, ${accentColor} 35%, transparent)`,
                      backgroundColor: `color-mix(in srgb, ${accentColor} 12%, #0a0b0f)`,
                      color: accentColor,
                    }
                  : {
                      borderColor: "rgba(255,255,255,0.08)",
                      backgroundColor: "#0a0b0f",
                      color: "#71717a",
                    }
              }
            >
              {enabled ? quality : "OFF"}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={enabled ? "Turn visualizer off" : "Turn visualizer on"}
              onClick={() => onToggleEnabled(!enabled)}
              style={{
                backgroundColor: enabled ? accentColor : "rgba(255,255,255,0.12)",
              }}
              className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors"
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#050607] shadow transition-transform ${
                  enabled ? "translate-x-[18px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </div>
        </div>

        {/* Scene Selector */}
        <div className="space-y-1.5 border-t border-white/[0.06] pt-3">
          <label
            htmlFor="visualizer-scene-select"
            className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500"
          >
            Scene
          </label>
          <select
            id="visualizer-scene-select"
            value={sceneId}
            onChange={(e) => onChangeScene(e.target.value as VisualizerSceneId)}
            className="w-full rounded-xl border border-white/[0.08] bg-[#0a0b0f] px-3 py-2 text-[12px] font-medium text-zinc-100 outline-none focus:border-white/[0.2]"
          >
            {VISUALIZER_SCENES.map((scene) => (
              <option key={scene.id} value={scene.id}>
                {scene.label}
              </option>
            ))}
          </select>
        </div>

        {/* Midnight Highway Controls */}
        {sceneId === "midnight-highway" && (
          <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-300">
              <span>Camera Mode</span>
              <div className="inline-flex rounded-lg border border-white/[0.06] bg-[#050607] p-0.5">
                {(
                  [
                    { id: "cockpit", label: "Cockpit POV" },
                    { id: "chase", label: "Chase Cam" },
                  ] as const
                ).map((opt) => {
                  const active = cameraMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeCameraMode(opt.id)}
                      style={
                        active
                          ? {
                              backgroundColor: `color-mix(in srgb, ${accentColor} 18%, #0d1016)`,
                              color: "#ffffff",
                            }
                          : undefined
                      }
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors ${
                        active ? "" : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!enabled}
                onClick={onTriggerTunnel}
                className="rounded-xl border border-white/[0.08] bg-[#0a0b0f] py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/[0.18] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                Tunnel Pass
              </button>
              <button
                type="button"
                disabled={!enabled}
                onClick={onTriggerOvertake}
                className="rounded-xl border border-white/[0.08] bg-[#0a0b0f] py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/[0.18] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                Overtake
              </button>
            </div>

            {cameraMode === "cockpit" && (
              <div className="space-y-2 pt-1">
                <label className="flex cursor-pointer items-center justify-between text-[11px] text-zinc-300">
                  <span>Rear Mirror</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showRearMirror}
                    aria-label="Toggle Rear Mirror"
                    onClick={() => onToggleRearMirror(!showRearMirror)}
                    style={{
                      backgroundColor: showRearMirror ? accentColor : "rgba(255,255,255,0.12)",
                    }}
                    className="relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                  >
                    <span
                      className={`inline-block h-2.5 w-2.5 transform rounded-full bg-[#050607] shadow transition-transform ${
                        showRearMirror ? "translate-x-[15px]" : "translate-x-[3px]"
                      }`}
                    />
                  </button>
                </label>

                <label className="flex cursor-pointer items-center justify-between text-[11px] text-zinc-300">
                  <span>Side Mirror</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showSideMirror}
                    aria-label="Toggle Side Mirror"
                    onClick={() => onToggleSideMirror(!showSideMirror)}
                    style={{
                      backgroundColor: showSideMirror ? accentColor : "rgba(255,255,255,0.12)",
                    }}
                    className="relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                  >
                    <span
                      className={`inline-block h-2.5 w-2.5 transform rounded-full bg-[#050607] shadow transition-transform ${
                        showSideMirror ? "translate-x-[15px]" : "translate-x-[3px]"
                      }`}
                    />
                  </button>
                </label>
              </div>
            )}
          </div>
        )}

        {/* Stage Mood / Section & Spatial Field */}
        <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
          <div className="space-y-1.5">
            <label
              htmlFor="visualizer-section-select"
              className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500"
            >
              Stage Mood / Section
            </label>
            <select
              id="visualizer-section-select"
              value={sectionOverride}
              onChange={(e) =>
                onChangeSectionOverride(e.target.value as VisualizerSectionOverride)
              }
              className="w-full rounded-xl border border-white/[0.08] bg-[#0a0b0f] px-3 py-1.5 text-[12px] font-medium text-zinc-100 outline-none focus:border-white/[0.2]"
            >
              {SECTION_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              <span>Spatial Field</span>
              <span className="font-mono text-zinc-300">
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
                    style={
                      active
                        ? {
                            backgroundColor: `color-mix(in srgb, ${accentColor} 16%, #0d1016)`,
                            borderColor: `color-mix(in srgb, ${accentColor} 38%, transparent)`,
                          }
                        : undefined
                    }
                    className={`rounded-lg border px-1 py-1 text-[10px] font-medium transition-colors ${
                      active ? "text-white" : "border-transparent text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Lyrics Overlay */}
        <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Lyrics Overlay
          </div>
          <label className="flex cursor-pointer items-center justify-between text-[12px] text-zinc-200">
            <span>Show Lyrics</span>
            <input
              type="checkbox"
              checked={showLyrics}
              onChange={(e) => onToggleShowLyrics(e.target.checked)}
              style={{ accentColor }}
              className="h-3.5 w-3.5 rounded"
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
                  style={
                    active
                      ? {
                          backgroundColor: `color-mix(in srgb, ${accentColor} 16%, #0d1016)`,
                          borderColor: `color-mix(in srgb, ${accentColor} 38%, transparent)`,
                        }
                      : undefined
                  }
                  className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    active ? "text-white" : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Audio Reactivity */}
        <div className="space-y-3 border-t border-white/[0.06] pt-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Audio Reactivity
          </div>
          <label className="flex cursor-pointer items-center justify-between text-[12px] text-zinc-200">
            <span>Audio Reactive</span>
            <input
              type="checkbox"
              checked={audioReactive}
              onChange={(e) => onToggleAudioReactive(e.target.checked)}
              style={{ accentColor }}
              className="h-3.5 w-3.5 rounded"
            />
          </label>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">Reactivity</span>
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

          <div className="flex items-center justify-between text-[11px] text-zinc-300">
            <span>Quality</span>
            <div className="inline-flex rounded-lg border border-white/[0.06] bg-[#050607] p-0.5">
              {(["balanced", "high"] as const).map((q) => {
                const active = quality === q;
                return (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onChangeQuality(q)}
                    style={
                      active
                        ? {
                            backgroundColor: `color-mix(in srgb, ${accentColor} 18%, #0d1016)`,
                            color: "#ffffff",
                          }
                        : undefined
                    }
                    className={`rounded-md px-2.5 py-0.5 text-[10px] font-medium capitalize transition-colors ${
                      active ? "" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {q}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Fullscreen Action */}
        <div className="border-t border-white/[0.06] pt-3">
          <button
            type="button"
            onClick={onToggleFullscreen}
            style={{
              borderColor: `color-mix(in srgb, ${accentColor} 38%, transparent)`,
              backgroundColor: `color-mix(in srgb, ${accentColor} 12%, #0a0b0f)`,
            }}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-medium text-white transition-opacity hover:opacity-90"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" style={{ color: accentColor }} />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" style={{ color: accentColor }} />
            )}
            {isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
          </button>
        </div>
      </div>
    </div>
  );
}
