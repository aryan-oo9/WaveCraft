import { useEffect, useRef, useState } from "react";
import type { JobEvent } from "../../types/wavecraft";
import type { VinylMood } from "./VinylDock";

const MOOD_HEX: Record<VinylMood, string> = {
  original: "#10b981",
  slowed: "#6366f1",
  lofi: "#f59e0b",
  energy: "#f43f5e",
  spatial: "#06b6d4",
  custom: "#8b5cf6",
};

export interface StudioToast {
  id: string;
  kind: "error" | "success" | "info";
  text: string;
}

interface FloatingToastStackProps {
  jobId: string | null;
  mood: VinylMood;
  toasts: StudioToast[];
  onJobFinished: (event: JobEvent) => void;
  onDismissToast: (id: string) => void;
}

type JobDisplayState =
  | {
      phase: "active" | "done" | "error";
      jobId: string;
      title: string;
      subtitle: string | null;
      pct: number;
      errorText: string | null;
      exiting: boolean;
    }
  | null;

const TOAST_STYLES = `
@keyframes ft-in {
  from { opacity: 0; transform: translateY(-6px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.ft-in {
  animation: ft-in 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  .ft-in { animation: none !important; }
  .ft-transition { transition: none !important; }
}
`;

function formatJobTitle(job: JobEvent | null): string {
  if (!job) return "Connecting…";
  switch (job.job_type) {
    case "render":
      return "Rendering remix";
    case "structure":
      return "Analyzing structure";
    case "separate":
      return "Separating stems";
    case "lyrics":
      return "Transcribing lyrics";
    case "analyze":
      return "Analyzing track";
    default:
      return job.stage ? job.stage.replace(/_/g, " ") : "Processing";
  }
}

export function FloatingToastStack({
  jobId,
  mood,
  toasts,
  onJobFinished,
  onDismissToast,
}: FloatingToastStackProps) {
  const [jobDisplay, setJobDisplay] = useState<JobDisplayState>(null);
  const finishTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const onJobFinishedRef = useRef(onJobFinished);
  onJobFinishedRef.current = onJobFinished;

  const accent = MOOD_HEX[mood];

  useEffect(() => {
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }

    if (!jobId) {
      return;
    }

    setJobDisplay({
      phase: "active",
      jobId,
      title: "Connecting…",
      subtitle: null,
      pct: 0,
      errorText: null,
      exiting: false,
    });

    const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);

    es.addEventListener("job", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as JobEvent;
        const step =
          typeof parsed.stage_timings?.current_step === "string"
            ? parsed.stage_timings.current_step.replace(/_/g, " ")
            : null;
        const title = formatJobTitle(parsed);

        if (parsed.status === "completed") {
          es.close();
          onJobFinishedRef.current(parsed);
          setJobDisplay({
            phase: "done",
            jobId,
            title,
            subtitle: null,
            pct: 100,
            errorText: null,
            exiting: false,
          });
          finishTimerRef.current = window.setTimeout(() => {
            setJobDisplay((prev) =>
              prev && prev.jobId === jobId ? { ...prev, exiting: true } : prev,
            );
            exitTimerRef.current = window.setTimeout(() => {
              setJobDisplay((prev) => (prev && prev.jobId === jobId ? null : prev));
            }, 220);
          }, 1800);
          return;
        }

        if (parsed.status === "failed" || parsed.status === "cancelled") {
          es.close();
          onJobFinishedRef.current(parsed);
          setJobDisplay({
            phase: "error",
            jobId,
            title,
            subtitle: null,
            pct: parsed.progress_pct ?? 0,
            errorText: parsed.error_message || `Job ${parsed.status}.`,
            exiting: false,
          });
          return;
        }

        setJobDisplay({
          phase: "active",
          jobId,
          title,
          subtitle: step,
          pct: Math.min(100, Math.max(0, parsed.progress_pct ?? 0)),
          errorText: null,
          exiting: false,
        });
      } catch {
        es.close();
        setJobDisplay({
          phase: "error",
          jobId,
          title: "Job stream",
          subtitle: null,
          pct: 0,
          errorText: "Failed to parse job progress event.",
          exiting: false,
        });
      }
    });

    es.onerror = () => {
      es.close();
      setJobDisplay((prev) => {
        if (prev && prev.phase === "done") return prev;
        return {
          phase: "error",
          jobId,
          title: prev?.title || "Job stream",
          subtitle: null,
          pct: prev?.pct ?? 0,
          errorText: "Lost connection to job stream.",
          exiting: false,
        };
      });
    };

    return () => {
      es.close();
    };
  }, [jobId]);

  useEffect(() => {
    return () => {
      if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
    };
  }, []);

  if (!jobDisplay && toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-5 top-[68px] z-50 flex w-[320px] flex-col gap-2"
    >
      <style href="wavecraft-floating-toast-stack" precedence="default">
        {TOAST_STYLES}
      </style>

      {jobDisplay && (
        <div
          className={`ft-in ft-transition pointer-events-auto rounded-xl border bg-[#0d1016]/90 px-3.5 py-3 shadow-2xl backdrop-blur-md transition-all duration-200 ${
            jobDisplay.phase === "error" ? "border-rose-500/30" : "border-white/[0.1]"
          } ${jobDisplay.exiting ? "-translate-y-1 opacity-0" : "translate-y-0 opacity-100"}`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {jobDisplay.phase === "active" && (
                <span
                  aria-hidden="true"
                  className="inline-block size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-t-transparent"
                  style={{ borderColor: `${accent} transparent ${accent} ${accent}` }}
                />
              )}
              {jobDisplay.phase === "done" && (
                <span
                  aria-hidden="true"
                  className="grid size-4 shrink-0 place-items-center rounded-full text-[10px] font-bold text-[#050608]"
                  style={{ backgroundColor: accent }}
                >
                  ✓
                </span>
              )}
              {jobDisplay.phase === "error" && (
                <span
                  aria-hidden="true"
                  className="grid size-4 shrink-0 place-items-center rounded-full bg-rose-500/20 text-[10px] font-bold text-rose-400"
                >
                  !
                </span>
              )}
              <span className="truncate text-[12px] font-medium text-zinc-100">
                {jobDisplay.phase === "done" ? "Done ✓" : jobDisplay.title}
                {jobDisplay.phase === "active" && jobDisplay.subtitle
                  ? ` · ${jobDisplay.subtitle}`
                  : ""}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <span className="text-[11px] font-medium tabular-nums text-zinc-400">
                {jobDisplay.pct}%
              </span>
              {jobDisplay.phase === "error" && (
                <button
                  type="button"
                  aria-label="Dismiss job error"
                  onClick={() => setJobDisplay(null)}
                  className="grid size-5 place-items-center rounded text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
                >
                  ×
                </button>
              )}
            </div>
          </div>

          <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="ft-transition h-full rounded-full transition-all duration-300 ease-out"
              style={{
                width: `${Math.min(100, Math.max(0, jobDisplay.pct))}%`,
                backgroundColor: jobDisplay.phase === "error" ? "#f43f5e" : accent,
              }}
            />
          </div>

          {jobDisplay.errorText && (
            <p className="mt-1.5 text-[11px] leading-snug text-rose-300">{jobDisplay.errorText}</p>
          )}
        </div>
      )}

      {toasts.map((toast) => {
        const isError = toast.kind === "error";
        return (
          <div
            key={toast.id}
            role={isError ? "alert" : "status"}
            className={`ft-in pointer-events-auto flex items-start justify-between gap-2.5 rounded-xl border bg-[#0d1016]/90 px-3.5 py-2.5 shadow-2xl backdrop-blur-md ${
              isError ? "border-rose-500/30" : "border-white/[0.1]"
            }`}
          >
            <div className="flex min-w-0 items-start gap-2">
              <span
                aria-hidden="true"
                className={`mt-0.5 size-1.5 shrink-0 rounded-full ${
                  isError
                    ? "bg-rose-400"
                    : toast.kind === "success"
                      ? "bg-emerald-400"
                      : "bg-zinc-400"
                }`}
              />
              <span
                className={`text-[12px] leading-snug ${
                  isError ? "text-rose-200" : "text-zinc-200"
                }`}
              >
                {toast.text}
              </span>
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => onDismissToast(toast.id)}
              className="grid size-5 shrink-0 place-items-center rounded text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}
