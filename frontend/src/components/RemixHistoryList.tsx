import { ChevronDown, Download, FileJson, Play, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { remixAudioUrl, remixRecipeUrl } from "../api/client";
import type { RemixItem, RemixPlan } from "../types/wavecraft";

function formatFxSummary(plan: RemixPlan): string {
  const parts: string[] = [];
  if (plan.reverb.enabled && plan.reverb.profile !== "none") {
    const pct = Math.round((plan.reverb.wet_level ?? 0) * 100);
    parts.push(`Reverb ${plan.reverb.profile} ${pct}%`);
  }
  const spatialMode = plan.spatial_8d.mode ?? (plan.spatial_8d.enabled ? "8d" : "off");
  if (spatialMode === "4d") {
    parts.push("4D");
  } else if (spatialMode === "8d") {
    parts.push("8D");
  }
  if (plan.stereo && Math.abs(plan.stereo.width - 1.0) > 0.02) {
    if (plan.stereo.width === 0) {
      parts.push("Mono");
    } else if (plan.stereo.width > 1.0) {
      parts.push(`Wide ${plan.stereo.width.toFixed(2)}x`);
    } else {
      parts.push(`Width ${plan.stereo.width.toFixed(2)}x`);
    }
  } else if (spatialMode === "stereo_wide") {
    parts.push("Wide");
  }
  if (plan.delay?.enabled) {
    parts.push(`Delay ${Math.round(plan.delay.delay_ms)}ms`);
  }
  if (plan.modulation?.enabled) {
    parts.push(`Chorus ${Math.round(plan.modulation.mix * 100)}%`);
  }
  if (plan.filter_sweep?.enabled) {
    parts.push("Sweep");
  }
  if (plan.sidechain_pump?.enabled) {
    parts.push(`Pump ${Math.round(plan.sidechain_pump.depth * 100)}%`);
  }
  if ((plan.tone_lofi.drive_db ?? 0) > 0) {
    parts.push(`Drive +${(plan.tone_lofi.drive_db ?? 0).toFixed(0)}dB`);
  }
  if ((plan.tone_lofi.mid_bump_db ?? 0) > 0) {
    parts.push(`Mid +${(plan.tone_lofi.mid_bump_db ?? 0).toFixed(0)}dB`);
  }
  if (Math.abs(plan.tone_lofi.bass_boost_db) >= 0.5) {
    const sign = plan.tone_lofi.bass_boost_db > 0 ? "+" : "";
    parts.push(`Bass ${sign}${plan.tone_lofi.bass_boost_db.toFixed(1)}dB`);
  }
  if (plan.tone_lofi.lowpass_hz) {
    parts.push(`LPF ${Math.round(plan.tone_lofi.lowpass_hz)}Hz`);
  }
  if (plan.tone_lofi.highpass_hz && plan.tone_lofi.highpass_hz > 50) {
    parts.push(`HPF ${Math.round(plan.tone_lofi.highpass_hz)}Hz`);
  }
  if (plan.ambience.length > 0) {
    parts.push(`Ambience: ${plan.ambience.map((a) => a.name).join(", ")}`);
  }
  return parts.join(" · ");
}

interface RemixHistoryListProps {
  remixes: RemixItem[];
  activeRemixId: string | null;
  deletingId: string | null;
  onSelectRemix: (remix: RemixItem) => void;
  onDeleteRemix: (remix: RemixItem) => void;
}

export function RemixHistoryList({
  remixes,
  activeRemixId,
  deletingId,
  onSelectRemix,
  onDeleteRemix,
}: RemixHistoryListProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    if (!openMenuId) return;
    function handlePointerDown(e: MouseEvent) {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpenMenuId(null);
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenuId]);

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-zinc-200">Remixes</h3>
        <span className="text-xs text-zinc-500">{remixes.length} saved</span>
      </div>

      {remixes.length === 0 ? (
        <p className="py-3 text-center text-xs text-zinc-500">
          Pick an adaptive preset above to generate a remix.
        </p>
      ) : (
        <ul ref={menuContainerRef} className="space-y-2">
          {remixes.map((remix) => {
            const isActive = remix.id === activeRemixId;
            const ready = remix.render.status === "completed";
            const styleLabel = remix.intent?.style ?? remix.mode;
            const fxSummary = formatFxSummary(remix.render.remix_plan);
            return (
              <li
                key={remix.id}
                className={`rounded border p-3 text-xs space-y-2 ${
                  isActive
                    ? "border-zinc-500 bg-zinc-800/70"
                    : "border-zinc-800 bg-zinc-950/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-zinc-100">{styleLabel}</span>
                      <span className="font-mono text-[11px] text-zinc-400">
                        {remix.render.remix_plan.time_pitch.tempo_ratio}x
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                          ready
                            ? "border-emerald-800 bg-emerald-950/60 text-emerald-300"
                            : remix.render.status === "failed"
                              ? "border-red-800 bg-red-950/60 text-red-300"
                              : "border-amber-800 bg-amber-950/60 text-amber-300"
                        }`}
                      >
                        {remix.render.status}
                      </span>
                    </div>
                    {fxSummary && (
                      <p className="mt-1 truncate font-mono text-[10px] text-zinc-400">
                        {fxSummary}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {ready && (
                      <>
                        <button
                          type="button"
                          onClick={() => onSelectRemix(remix)}
                          className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                            isActive
                              ? "border-zinc-200 bg-zinc-100 text-zinc-950"
                              : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                          }`}
                        >
                          <Play className="h-3 w-3" />
                          {isActive ? "Loaded A/B" : "Load A/B"}
                        </button>
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenMenuId((prev) => (prev === remix.id ? null : remix.id))
                            }
                            className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                          >
                            <Download className="h-3 w-3" />
                            Download
                            <ChevronDown className="h-3 w-3 text-zinc-400" />
                          </button>
                          {openMenuId === remix.id && (
                            <div className="absolute right-0 mt-1 z-40 w-40 rounded border border-zinc-700 bg-zinc-950 py-1 shadow-xl">
                              {[
                                {
                                  label: "FLAC (Lossless)",
                                  href: remixAudioUrl(remix.id, { format: "flac", download: true }),
                                },
                                {
                                  label: "WAV (24-bit)",
                                  href: remixAudioUrl(remix.id, { format: "wav", download: true }),
                                },
                                {
                                  label: "MP3 (320 kbps)",
                                  href: remixAudioUrl(remix.id, {
                                    format: "mp3",
                                    bitrate: "320k",
                                    download: true,
                                  }),
                                },
                                {
                                  label: "MP3 (192 kbps)",
                                  href: remixAudioUrl(remix.id, {
                                    format: "mp3",
                                    bitrate: "192k",
                                    download: true,
                                  }),
                                },
                              ].map((opt) => (
                                <a
                                  key={opt.label}
                                  href={opt.href}
                                  onClick={() => setOpenMenuId(null)}
                                  className="block px-3 py-1.5 text-[11px] text-zinc-200 hover:bg-zinc-800"
                                >
                                  {opt.label}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                        <a
                          href={remixRecipeUrl(remix.id)}
                          title="Export shareable Recipe JSON"
                          className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                        >
                          <FileJson className="h-3 w-3" />
                          Recipe
                        </a>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={deletingId === remix.id}
                      onClick={() => onDeleteRemix(remix)}
                      title="Delete remix"
                      className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-red-400 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {remix.mode === "prompt" && remix.prompt_text && (
                  <p className="rounded border border-zinc-800/80 bg-zinc-900/70 px-2 py-1 text-[11px] italic text-zinc-300">
                    "{remix.prompt_text}"
                  </p>
                )}

                {remix.rule_traces.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {remix.rule_traces.map((chip, idx) => (
                      <span
                        key={`${remix.id}-${idx}`}
                        className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400"
                      >
                        {chip}
                      </span>
                    ))}
                  </div>
                )}

                {remix.render.error_message && (
                  <p className="text-[11px] text-red-400">{remix.render.error_message}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
