import { useState } from "react";
import type { AmbienceItem, PlanResponse, Preset } from "../types/wavecraft";

interface AdaptivePresetsPanelProps {
  trackReady: boolean;
  presets: Preset[];
  ambienceItems: AmbienceItem[];
  selectedPresetId: string | null;
  currentPlan: PlanResponse | null;
  planning: boolean;
  rendering: boolean;
  onSelectPreset: (
    preset: Preset,
    opts: { spatial8d: boolean; ambienceName: string; ambienceLevel: "subtle" | "medium" | "present" },
  ) => void;
  onRenderPlan: () => void;
}

export function AdaptivePresetsPanel({
  trackReady,
  presets,
  ambienceItems,
  selectedPresetId,
  currentPlan,
  planning,
  rendering,
  onSelectPreset,
  onRenderPlan,
}: AdaptivePresetsPanelProps) {
  const [spatial8d, setSpatial8d] = useState(false);
  const [ambienceName, setAmbienceName] = useState("");
  const [ambienceLevel, setAmbienceLevel] = useState<"subtle" | "medium" | "present">("medium");

  const activePreset = presets.find((p) => p.id === selectedPresetId) ?? null;

  function triggerPreset(preset: Preset, next8d = spatial8d, nextAmb = ambienceName, nextLvl = ambienceLevel) {
    onSelectPreset(preset, {
      spatial8d: next8d,
      ambienceName: nextAmb,
      ambienceLevel: nextLvl,
    });
  }

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-zinc-200">Adaptive Presets</h3>
          <p className="text-xs text-zinc-500">
            Select a preset to compute Song-Adaptive parameters, then render.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={spatial8d}
              onChange={(e) => {
                const next = e.target.checked;
                setSpatial8d(next);
                if (activePreset) triggerPreset(activePreset, next, ambienceName, ambienceLevel);
              }}
              className="accent-zinc-200"
            />
            8D Surround
          </label>

          {ambienceItems.length > 0 && (
            <div className="flex items-center gap-1">
              <select
                value={ambienceName}
                onChange={(e) => {
                  const next = e.target.value;
                  setAmbienceName(next);
                  if (activePreset) triggerPreset(activePreset, spatial8d, next, ambienceLevel);
                }}
                className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
              >
                <option value="">No ambience</option>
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
                    if (activePreset) triggerPreset(activePreset, spatial8d, ambienceName, next);
                  }}
                  className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
                >
                  <option value="subtle">subtle</option>
                  <option value="medium">medium</option>
                  <option value="present">present</option>
                </select>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {presets.map((preset) => {
          const isSelected = preset.id === selectedPresetId;
          return (
            <button
              key={preset.id}
              type="button"
              disabled={!trackReady || planning}
              title={preset.description}
              onClick={() => triggerPreset(preset)}
              className={`rounded border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                isSelected
                  ? "border-zinc-200 bg-zinc-100 text-zinc-950"
                  : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-zinc-500"
              }`}
            >
              {preset.name}
            </button>
          );
        })}
      </div>

      {currentPlan && (
        <div className="rounded border border-zinc-800 bg-zinc-950/70 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-300">
              Resolved Plan · tempo {currentPlan.remix_plan.time_pitch.tempo_ratio}x · reverb{" "}
              {currentPlan.remix_plan.reverb.enabled
                ? `${currentPlan.remix_plan.reverb.profile} (wet ${currentPlan.remix_plan.reverb.wet_level}, HP ${currentPlan.remix_plan.reverb.highpass_hz} Hz)`
                : "off"}
            </span>
            <button
              type="button"
              disabled={!trackReady || rendering}
              onClick={onRenderPlan}
              className="rounded bg-emerald-400 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {rendering ? "Queuing..." : "Render Remix"}
            </button>
          </div>

          {currentPlan.rule_traces.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {currentPlan.rule_traces.map((chip, idx) => (
                <span
                  key={`${chip}-${idx}`}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-300"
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
}
