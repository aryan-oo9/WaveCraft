import { Download, Play, Trash2 } from "lucide-react";
import { remixAudioUrl } from "../api/client";
import type { RemixItem } from "../types/wavecraft";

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
        <ul className="space-y-2">
          {remixes.map((remix) => {
            const isActive = remix.id === activeRemixId;
            const ready = remix.render.status === "completed";
            const styleLabel = remix.intent?.style ?? remix.mode;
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
                        <a
                          href={remixAudioUrl(remix.id, { format: "mp3", download: true })}
                          className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                        >
                          <Download className="h-3 w-3" />
                          MP3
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
