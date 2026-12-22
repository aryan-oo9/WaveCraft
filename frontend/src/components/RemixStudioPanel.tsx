import { Loader2, RotateCcw, Sliders, Sparkles, Trash2, VolumeX } from "lucide-react";
import { useEffect, useState } from "react";
import type { AmbienceItem, PlanResponse, Preset, RemixPlan } from "../types/wavecraft";

const PROMPT_STARTERS = [
  "Late night baarish vibe, awaz soft kar aur dreamy echo",
  "Gym hype speed up with punchy bass",
  "Karaoke bana de bina vocal ke",
  "Cozy lo-fi study mix with warm tone",
  "Anime nightcore fast edit",
  "Headphone 8D surround with gentle reverb",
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
    },
    spatial_8d: { enabled: false, bars_per_cycle: 4.0, depth: 0.75 },
    ambience: [],
    ambience_seed: 1234,
    mastering: { target_lufs: -14.0, true_peak_limit_db: -1.5 },
  };
}

interface RemixStudioPanelProps {
  trackReady: boolean;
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
    opts: { spatial8d: boolean; ambienceName: string; ambienceLevel: "subtle" | "medium" | "present" },
  ) => void;
  onPlanPrompt: (prompt: string) => void;
  onDeletePreset: (preset: Preset) => void;
  onSavePreset: (name: string, plan: RemixPlan) => Promise<void>;
  onRenderPlan: (
    plan: RemixPlan,
    mode: "preset" | "knobs" | "prompt",
    preview: boolean,
    promptText?: string,
  ) => void;
}

export function RemixStudioPanel({
  trackReady,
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
  onRenderPlan,
}: RemixStudioPanelProps) {
  const [tab, setTab] = useState<"presets" | "prompt" | "knobs">("presets");
  const [spatial8d, setSpatial8d] = useState(false);
  const [ambienceName, setAmbienceName] = useState("");
  const [ambienceLevel, setAmbienceLevel] = useState<"subtle" | "medium" | "present">("medium");

  const [promptInput, setPromptInput] = useState("");
  const [knobPlan, setKnobPlan] = useState<RemixPlan>(() => createDefaultKnobPlan());
  const [presetName, setPresetName] = useState("");
  const [savingPreset, setSavingPreset] = useState(false);

  const activePreset = presets.find((p) => p.id === selectedPresetId) ?? null;

  useEffect(() => {
    if (currentPlan) {
      setKnobPlan(currentPlan.remix_plan);
    }
  }, [currentPlan]);

  function triggerPreset(
    preset: Preset,
    next8d = spatial8d,
    nextAmb = ambienceName,
    nextLvl = ambienceLevel,
  ) {
    onSelectPreset(preset, {
      spatial8d: next8d,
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

  function updateStem(stem: keyof RemixPlan["stems"], val: number) {
    setKnobPlan((prev) => ({
      ...prev,
      stems: { ...prev.stems, [stem]: val },
    }));
  }

  function toggleAmbienceLayer(name: string) {
    setKnobPlan((prev) => {
      const exists = prev.ambience.some((a) => a.name === name);
      if (exists) {
        return { ...prev, ambience: prev.ambience.filter((a) => a.name !== name) };
      }
      if (prev.ambience.length >= 2) return prev;
      return { ...prev, ambience: [...prev.ambience, { name, relative_db: -18.0 }] };
    });
  }

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded border border-zinc-700 bg-zinc-950 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setTab("presets")}
            className={`rounded px-3 py-1 font-medium ${
              tab === "presets" ? "bg-zinc-100 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Presets
          </button>
          <button
            type="button"
            onClick={() => setTab("prompt")}
            className={`inline-flex items-center gap-1 rounded px-3 py-1 font-medium ${
              tab === "prompt" ? "bg-zinc-100 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Sparkles className="h-3 w-3" />
            AI Prompt
          </button>
          <button
            type="button"
            onClick={() => setTab("knobs")}
            className={`inline-flex items-center gap-1 rounded px-3 py-1 font-medium ${
              tab === "knobs" ? "bg-zinc-100 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Sliders className="h-3 w-3" />
            Knobs
          </button>
        </div>

        {tab === "presets" && (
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
        )}
      </div>

      {tab === "presets" ? (
        <>
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => {
              const isSelected = preset.id === selectedPresetId;
              return (
                <div key={preset.id} className="inline-flex items-center">
                  <button
                    type="button"
                    disabled={!trackReady || planning}
                    title={preset.description}
                    onClick={() => triggerPreset(preset)}
                    className={`border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      !preset.is_system ? "rounded-l" : "rounded"
                    } ${
                      isSelected
                        ? "border-zinc-200 bg-zinc-100 text-zinc-950"
                        : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-zinc-500"
                    }`}
                  >
                    {preset.name}
                  </button>
                  {!preset.is_system && (
                    <button
                      type="button"
                      title="Delete custom preset"
                      onClick={() => onDeletePreset(preset)}
                      className="rounded-r border border-l-0 border-zinc-700 bg-zinc-950 px-1.5 py-1.5 text-zinc-500 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {currentPlan && (
            <div className="rounded border border-zinc-800 bg-zinc-950/70 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-300">
                  Tempo {currentPlan.remix_plan.time_pitch.tempo_ratio}x · Reverb{" "}
                  {currentPlan.remix_plan.reverb.enabled
                    ? `${currentPlan.remix_plan.reverb.profile} (wet ${currentPlan.remix_plan.reverb.wet_level}, ${currentPlan.remix_plan.reverb.highpass_hz ?? 250}–${currentPlan.remix_plan.reverb.lowpass_hz ?? 9000} Hz)`
                    : "off"}
                </span>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setKnobPlan(currentPlan.remix_plan);
                      setTab("knobs");
                    }}
                    className="rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                  >
                    Tweak in Knobs
                  </button>
                  <button
                    type="button"
                    disabled={!trackReady || rendering}
                    onClick={() => onRenderPlan(currentPlan.remix_plan, "preset", true)}
                    className="rounded border border-emerald-700 bg-emerald-950/60 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-900/60 disabled:opacity-40"
                  >
                    Preview 30s
                  </button>
                  <button
                    type="button"
                    disabled={!trackReady || rendering}
                    onClick={() => onRenderPlan(currentPlan.remix_plan, "preset", false)}
                    className="rounded bg-emerald-400 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-40"
                  >
                    {rendering ? "Queuing..." : "Render Full"}
                  </button>
                </div>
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
        </>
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
                      setKnobPlan(promptPlan.remix_plan);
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
              <span className="font-semibold text-zinc-300">Stems</span>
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
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
              <span className="font-semibold text-zinc-300">Tempo & Pitch</span>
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-300">Abbey Road Reverb</span>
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
                    <span className="w-20 text-zinc-400">Wet</span>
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
                    <span className="w-20 text-zinc-400">HPF (Hz)</span>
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
                    <span className="w-20 text-zinc-400">LPF (Hz)</span>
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
                    <span className="w-20 text-zinc-400">Pre-Delay</span>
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
              <span className="block font-semibold text-zinc-300">Tone / Lo-Fi & 8D</span>
              <label className="flex items-center gap-2">
                <span className="w-20 text-zinc-400">Lowpass</span>
                <input
                  type="range"
                  min={2500}
                  max={20000}
                  step={250}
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
                <span className="w-20 text-zinc-400">Bass (dB)</span>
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
                <span className="w-20 text-zinc-400">Bitcrush</span>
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
              <div className="flex items-center justify-between pt-1">
                <label className="inline-flex items-center gap-1.5 text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={knobPlan.spatial_8d.enabled}
                    onChange={(e) =>
                      setKnobPlan((p) => ({
                        ...p,
                        spatial_8d: { ...p.spatial_8d, enabled: e.target.checked },
                      }))
                    }
                    className="accent-zinc-200"
                  />
                  8D Surround
                </label>
                {knobPlan.spatial_8d.enabled && (
                  <label className="flex items-center gap-1">
                    <span className="text-zinc-400">Bars:</span>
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
                      className="w-14 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono"
                    />
                  </label>
                )}
              </div>
            </div>
          </div>

          {/* Ambience */}
          {ambienceItems.length > 0 && (
            <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3 space-y-2">
              <span className="block font-semibold text-zinc-300">Ambience (max 2)</span>
              <div className="flex flex-wrap gap-2">
                {ambienceItems.map((item) => {
                  const active = knobPlan.ambience.some((a) => a.name === item.name);
                  return (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() => toggleAmbienceLayer(item.name)}
                      className={`rounded border px-2 py-1 ${
                        active
                          ? "border-zinc-200 bg-zinc-100 text-zinc-950"
                          : "border-zinc-700 bg-zinc-900 text-zinc-300"
                      }`}
                    >
                      {item.name}
                    </button>
                  );
                })}
              </div>
              {knobPlan.ambience.map((layer) => (
                <label key={layer.name} className="flex items-center gap-2">
                  <span className="w-28 truncate text-zinc-400">{layer.name}</span>
                  <input
                    type="range"
                    min={-36}
                    max={-6}
                    step={0.5}
                    value={layer.relative_db}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setKnobPlan((p) => ({
                        ...p,
                        ambience: p.ambience.map((a) =>
                          a.name === layer.name ? { ...a, relative_db: val } : a,
                        ),
                      }));
                    }}
                    className="flex-1 accent-zinc-200"
                  />
                  <span className="w-14 text-right font-mono">{layer.relative_db} dB</span>
                </label>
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
              <button
                type="button"
                disabled={!trackReady || rendering || needsStemsWarning}
                onClick={() => onRenderPlan(knobPlan, "knobs", true)}
                className="rounded border border-emerald-700 bg-emerald-950/60 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-900/60 disabled:opacity-40"
              >
                Preview 30s
              </button>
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
