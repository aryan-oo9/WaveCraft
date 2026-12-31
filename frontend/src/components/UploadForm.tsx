import { Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, uploadTrack } from "../api/client";
import type { TrackUploadResponse } from "../types/wavecraft";

const ACCEPTED_EXT = ".mp3,.wav,.flac,.m4a,.opus,.ogg";

interface UploadFormProps {
  onUploaded: (res: TrackUploadResponse) => void;
  clearNoticeSignal: number;
  accentColor?: string;
  onClose?: () => void;
}

export function UploadForm({
  onUploaded,
  clearNoticeSignal,
  accentColor = "#10b981",
  onClose,
}: UploadFormProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (clearNoticeSignal > 0) {
      setNotice(null);
    }
  }, [clearNoticeSignal]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file || submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await uploadTrack(file, title, artist);
      if (res.duplicate) {
        setNotice(`Duplicate track detected — loaded existing "${res.track.title}".`);
      } else {
        setNotice(`Uploaded "${res.track.title}" — analyzing audio...`);
      }
      setFile(null);
      setTitle("");
      setArtist("");
      if (inputRef.current) inputRef.current.value = "";
      onUploaded(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.detail);
      } else {
        setError("Upload failed.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[13.5px] font-semibold tracking-tight text-white">Upload Track</h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload popover"
            className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const dropped = e.dataTransfer.files[0];
          if (dropped) setFile(dropped);
        }}
        onClick={() => inputRef.current?.click()}
        style={
          dragging
            ? {
                borderColor: `color-mix(in srgb, ${accentColor} 65%, transparent)`,
                backgroundColor: `color-mix(in srgb, ${accentColor} 10%, #08090c)`,
              }
            : undefined
        }
        className="group cursor-pointer rounded-xl border border-dashed border-white/[0.12] bg-[#08090c] px-3 py-4 text-center transition-colors hover:border-white/[0.24] hover:bg-[#0b0d12]"
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_EXT}
          className="hidden"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <Upload
          className="mx-auto mb-1.5 h-4 w-4 transition-transform duration-150 group-hover:-translate-y-0.5"
          style={{ color: accentColor }}
        />
        {file ? (
          <p className="truncate text-[12.5px] font-medium text-white">{file.name}</p>
        ) : (
          <p className="text-[12.5px] font-medium text-zinc-300">
            Drop an audio file here or click to browse
          </p>
        )}
        <p className="mt-1 text-[11px] text-zinc-500">
          MP3, WAV, FLAC, M4A, OPUS, OGG (max 12 min)
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title override (optional)"
          className="min-w-0 rounded-lg border border-white/[0.08] bg-[#08090c] px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/[0.22] focus:outline-none"
        />
        <input
          type="text"
          value={artist}
          onChange={(e) => setArtist(e.target.value)}
          placeholder="Artist (optional)"
          className="min-w-0 rounded-lg border border-white/[0.08] bg-[#08090c] px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/[0.22] focus:outline-none"
        />
      </div>

      <div className="flex items-center justify-between gap-2.5 pt-0.5">
        <button
          type="submit"
          disabled={!file || submitting}
          style={{ backgroundColor: accentColor }}
          className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg px-3.5 text-[12px] font-semibold text-[#050608] transition duration-150 hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-35"
        >
          {submitting ? "Uploading..." : "Upload & Analyze"}
        </button>
        {notice && <p className="truncate text-[11px] text-emerald-400">{notice}</p>}
        {error && <p className="truncate text-[11px] text-rose-400">{error}</p>}
      </div>
    </form>
  );
}
