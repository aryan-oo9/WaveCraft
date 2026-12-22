import { useEffect, useState } from "react";
import type { JobEvent } from "../types/wavecraft";

interface JobStatusBarProps {
  jobId: string;
  onFinished: (event: JobEvent) => void;
}

export function JobStatusBar({ jobId, onFinished }: JobStatusBarProps) {
  const [job, setJob] = useState<JobEvent | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  useEffect(() => {
    setStreamError(null);
    const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);

    es.addEventListener("job", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as JobEvent;
        setJob(parsed);
        if (
          parsed.status === "completed" ||
          parsed.status === "failed" ||
          parsed.status === "cancelled"
        ) {
          es.close();
          onFinished(parsed);
        }
      } catch {
        setStreamError("Failed to parse job event.");
      }
    });

    es.onerror = () => {
      setStreamError("Lost SSE connection to job stream.");
      es.close();
    };

    return () => {
      es.close();
    };
  }, [jobId, onFinished]);

  if (!job && !streamError) {
    return (
      <div className="rounded border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
        Connecting to job stream...
      </div>
    );
  }

  const pct = job?.progress_pct ?? 0;
  const isFailed = job?.status === "failed" || job?.status === "cancelled";
  const currentStep =
    typeof job?.stage_timings?.current_step === "string"
      ? job.stage_timings.current_step.replace(/_/g, " ")
      : null;

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-zinc-200">
          Job: {job?.stage ?? "connecting"}
          {currentStep ? ` · ${currentStep}` : ""} ({job?.status ?? "pending"})
        </span>
        <span className="font-mono text-zinc-400">{pct}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded bg-zinc-800">
        <div
          className={`h-full transition-all duration-300 ease-out ${
            isFailed ? "bg-red-500" : "bg-emerald-400"
          }`}
          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
        />
      </div>
      {job?.error_message && <p className="text-xs text-red-400">{job.error_message}</p>}
      {streamError && <p className="text-xs text-amber-400">{streamError}</p>}
    </div>
  );
}
