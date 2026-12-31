import { useEffect, useRef, useState } from "react";
import type { JobEvent } from "../../types/wavecraft";
import { TapeReelToast, type TapeReelStage } from "./TapeReelToast";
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
  kind: "error" | "warning" | "success" | "info";
  text: string;
}

export interface ActiveJobRef {
  id: string;
  label?: string;
}

interface FloatingToastStackProps {
  activeJobs: ActiveJobRef[];
  mood: VinylMood;
  accentColor?: string;
  toasts: StudioToast[];
  onJobFinished: (event: JobEvent) => void;
  onDismissToast: (id: string) => void;
}

interface JobToastState {
  open: boolean;
  jobId: string;
  stage: TapeReelStage;
  progress: number;
  title: string;
  subtitle?: string;
  isRunning?: boolean;
}

const TOAST_STYLES = `
@keyframes ft-in {
  from { opacity: 0; transform: translateY(-130%) scale(0.96); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes ft-out {
  from { opacity: 1; transform: translateY(0) scale(1); }
  to { opacity: 0; transform: translateY(-130%) scale(0.96); }
}
.ft-in {
  animation: ft-in 320ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.ft-out {
  animation: ft-out 260ms cubic-bezier(0.4, 0, 1, 1) forwards;
}
@media (prefers-reduced-motion: reduce) {
  .ft-in, .ft-out { animation: none !important; }
}
`;

function NotificationToastItem({
  toast,
  onDismiss,
}: {
  toast: StudioToast;
  onDismiss: (id: string) => void;
}) {
  const durationMs = toast.kind === "error" || toast.kind === "warning" ? 5000 : 3500;
  const [hovered, setHovered] = useState(false);
  const [exiting, setExiting] = useState(false);
  const remainingRef = useRef(durationMs);
  const startedAtRef = useRef<number | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const triggerExit = () => {
    setExiting(true);
  };

  useEffect(() => {
    if (exiting) {
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const t = window.setTimeout(() => onDismissRef.current(toast.id), reduced ? 0 : 260);
      return () => window.clearTimeout(t);
    }
  }, [exiting, toast.id]);

  useEffect(() => {
    if (hovered || exiting) return;
    startedAtRef.current = performance.now();
    const wait = Math.max(0, remainingRef.current);
    const t = window.setTimeout(() => {
      remainingRef.current = 0;
      setExiting(true);
    }, wait);
    return () => {
      window.clearTimeout(t);
      if (startedAtRef.current !== null) {
        remainingRef.current = Math.max(
          0,
          remainingRef.current - (performance.now() - startedAtRef.current),
        );
        startedAtRef.current = null;
      }
    };
  }, [hovered, exiting]);

  const isError = toast.kind === "error";
  const isWarning = toast.kind === "warning";

  return (
    <div
      role={isError || isWarning ? "alert" : "status"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`${exiting ? "ft-out pointer-events-none" : "ft-in pointer-events-auto"} flex items-start justify-between gap-2.5 rounded-xl border bg-[#0d1016]/90 px-3.5 py-2.5 shadow-2xl backdrop-blur-md ${
        isError
          ? "border-rose-500/30"
          : isWarning
            ? "border-amber-500/30"
            : "border-white/[0.1]"
      }`}
    >
      <div className="flex min-w-0 items-start gap-2">
        <span
          aria-hidden="true"
          className={`mt-1.5 size-1.5 shrink-0 rounded-full ${
            isError
              ? "bg-rose-400"
              : isWarning
                ? "bg-amber-400"
                : toast.kind === "success"
                  ? "bg-emerald-400"
                  : "bg-zinc-400"
          }`}
        />
        <span
          className={`text-[12px] leading-snug ${
            isError ? "text-rose-200" : isWarning ? "text-amber-200" : "text-zinc-200"
          }`}
        >
          {toast.text}
        </span>
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={triggerExit}
        className="grid size-5 shrink-0 place-items-center rounded text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
      >
        ×
      </button>
    </div>
  );
}

function stageForProgress(progress: number): TapeReelStage {
  if (progress <= 0) return "idle";
  if (progress <= 10) return "starting";
  if (progress <= 90) return "processing";
  return "finalizing";
}

function formatStepLabel(rawStep: unknown): string | null {
  if (typeof rawStep !== "string" || !rawStep.trim()) return null;
  const trimmed = rawStep.trim();
  return trimmed.includes("_") && !trimmed.includes(" ")
    ? trimmed.replace(/_/g, " ")
    : trimmed;
}

function describeJob(
  job: JobEvent,
  phase: "active" | "completed" | "error",
  step: string | null,
): { title: string; subtitle?: string } {
  const isPreview = job.stage === "preview";
  switch (job.job_type) {
    case "separate":
      if (phase === "completed") {
        return { title: "Stems Extracted", subtitle: "4 stems ready · Vocals, Drums, Bass, Other" };
      }
      if (phase === "error") {
        return { title: "Extraction Failed", subtitle: job.error_message || "Stem separation failed." };
      }
      return {
        title: "Extracting Stems",
        subtitle: step ?? "Working…",
      };

    case "render":
      if (phase === "completed") {
        return {
          title: isPreview ? "Preview Ready" : "Remix Ready",
          subtitle: isPreview ? "30s preview ready to play" : "Mastered at -14 LUFS",
        };
      }
      if (phase === "error") {
        return {
          title: isPreview ? "Preview Failed" : "Render Failed",
          subtitle: job.error_message || "Audio render failed.",
        };
      }
      return {
        title: isPreview ? "Generating Preview" : "Rendering Remix",
        subtitle: step ?? "Working…",
      };

    case "structure":
    case "analyze_structure":
      if (phase === "completed") {
        return { title: "Structure Ready", subtitle: "Sections & beat grid saved" };
      }
      if (phase === "error") {
        return { title: "Analysis Failed", subtitle: job.error_message || "Structure analysis failed." };
      }
      return {
        title: "Analyzing Structure",
        subtitle: step ?? "Working…",
      };

    case "lyrics":
    case "transcribe_lyrics":
      if (phase === "completed") {
        return { title: "Lyrics Ready", subtitle: "Synced lyric cues saved" };
      }
      if (phase === "error") {
        return { title: "Transcription Failed", subtitle: job.error_message || "Lyrics job failed." };
      }
      return {
        title: "Transcribing Lyrics",
        subtitle: step ?? "Working…",
      };

    case "analyze":
      if (phase === "completed") {
        return { title: "Track Ready", subtitle: "BPM, key & loudness extracted" };
      }
      if (phase === "error") {
        return { title: "Analysis Failed", subtitle: job.error_message || "Track analysis failed." };
      }
      return {
        title: "Analyzing Track",
        subtitle: step ?? "Working…",
      };

    default:
      if (phase === "completed") {
        return { title: "Job Completed", subtitle: "Ready" };
      }
      if (phase === "error") {
        return { title: "Job Failed", subtitle: job.error_message || "Processing failed." };
      }
      return {
        title: job.stage ? job.stage.replace(/_/g, " ") : "Processing",
        subtitle: step ?? "Working…",
      };
  }
}

export function FloatingToastStack({
  activeJobs,
  mood,
  accentColor,
  toasts,
  onJobFinished,
  onDismissToast,
}: FloatingToastStackProps) {
  const [jobStates, setJobStates] = useState<Record<string, JobToastState>>({});
  const [terminalToast, setTerminalToast] = useState<JobToastState | null>(null);
  const esMapRef = useRef<Map<string, EventSource>>(new Map());
  const onJobFinishedRef = useRef(onJobFinished);
  onJobFinishedRef.current = onJobFinished;

  const accent = accentColor ?? MOOD_HEX[mood];

  useEffect(() => {
    const activeIds = new Set(activeJobs.map((j) => j.id));
    const map = esMapRef.current;

    // Close streams for jobs removed from activeJobs
    for (const [id, es] of map.entries()) {
      if (!activeIds.has(id)) {
        es.close();
        map.delete(id);
      }
    }

    setJobStates((prev) => {
      let changed = false;
      const next: Record<string, JobToastState> = {};
      for (const id of Object.keys(prev)) {
        if (activeIds.has(id)) {
          next[id] = prev[id];
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    // Open an EventSource for each newly added job
    for (const job of activeJobs) {
      const id = job.id;
      if (map.has(id)) continue;

      setJobStates((prev) => ({
        ...prev,
        [id]: {
          open: true,
          jobId: id,
          stage: "idle",
          progress: 0,
          title: job.label || "Connecting",
          subtitle: "Queued…",
          isRunning: false,
        },
      }));

      const es = new EventSource(`/api/jobs/${encodeURIComponent(id)}/events`);
      map.set(id, es);

      es.addEventListener("job", (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent<string>).data) as JobEvent;
          const step = formatStepLabel(parsed.stage_timings?.current_step);
          const pct = Math.min(100, Math.max(0, parsed.progress_pct ?? 0));

          if (parsed.status === "completed") {
            es.close();
            map.delete(id);
            const copy = describeJob(parsed, "completed", step);
            setTerminalToast({
              open: true,
              jobId: id,
              stage: "completed",
              progress: 100,
              title: copy.title,
              subtitle: copy.subtitle,
            });
            onJobFinishedRef.current(parsed);
            return;
          }

          if (parsed.status === "failed" || parsed.status === "cancelled") {
            es.close();
            map.delete(id);
            const copy = describeJob(parsed, "error", step);
            setTerminalToast({
              open: true,
              jobId: id,
              stage: "error",
              progress: pct,
              title: copy.title,
              subtitle: copy.subtitle,
            });
            onJobFinishedRef.current(parsed);
            return;
          }

          const isQueued = parsed.status === "pending" || parsed.stage === "queued";
          const copy = describeJob(parsed, "active", isQueued ? (step ?? "Queued…") : step);
          setJobStates((prev) => ({
            ...prev,
            [id]: {
              open: true,
              jobId: id,
              stage: isQueued ? "idle" : stageForProgress(pct),
              progress: pct,
              title: copy.title,
              subtitle: copy.subtitle,
              isRunning: !isQueued,
            },
          }));
        } catch {
          es.close();
          map.delete(id);
          setTerminalToast({
            open: true,
            jobId: id,
            stage: "error",
            progress: 0,
            title: "Job Stream Error",
            subtitle: "Failed to parse job progress event.",
          });
        }
      });

      es.onerror = () => {
        es.close();
        map.delete(id);
        setJobStates((prev) => {
          const cur = prev[id];
          if (!cur || cur.stage === "completed") return prev;
          return {
            ...prev,
            [id]: {
              ...cur,
              open: true,
              stage: "error",
              title: "Connection Lost",
              subtitle: "Lost connection to job stream.",
              isRunning: false,
            },
          };
        });
      };
    }
  }, [activeJobs]);

  useEffect(() => {
    const map = esMapRef.current;
    return () => {
      for (const es of map.values()) {
        es.close();
      }
      map.clear();
    };
  }, []);

  const activeList = activeJobs
    .map((j) => jobStates[j.id])
    .filter((s): s is JobToastState => Boolean(s));
  const displayedJob: JobToastState | null =
    activeList.find((s) => s.isRunning) ?? activeList[0] ?? terminalToast;
  const queuedCount = activeJobs.length > 1 ? activeJobs.length - 1 : 0;
  const toastOpen = Boolean(displayedJob?.open);

  return (
    <>
      <TapeReelToast
        open={toastOpen}
        stage={displayedJob?.stage ?? "idle"}
        progress={displayedJob?.progress ?? 0}
        title={displayedJob?.title ?? "Starting"}
        subtitle={displayedJob?.subtitle}
        accentColor={accent}
        autoDismissMs={1800}
        queuedCount={queuedCount}
        onDismiss={() => {
          if (activeJobs.length === 0) {
            setTerminalToast((prev) => (prev ? { ...prev, open: false } : null));
          }
        }}
      />

      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className={`pointer-events-none fixed left-1/2 z-50 flex w-[392px] max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col gap-2 transition-[top] duration-200 ${
            toastOpen ? "top-[148px]" : "top-[68px]"
          }`}
        >
          <style href="wavecraft-floating-toast-stack" precedence="default">
            {TOAST_STYLES}
          </style>

          {toasts.map((toast) => (
            <NotificationToastItem
              key={toast.id}
              toast={toast}
              onDismiss={onDismissToast}
            />
          ))}
        </div>
      )}
    </>
  );
}
