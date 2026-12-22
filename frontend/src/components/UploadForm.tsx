import { Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, uploadTrack } from "../api/client";
import type { TrackUploadResponse } from "../types/wavecraft";

const ACCEPTED_EXT = ".mp3,.wav,.flac,.m4a,.opus,.ogg";

interface UploadFormProps {
  onUploaded: (res: TrackUploadResponse) => void;
  clearNoticeSignal: number;
}

export function UploadForm({ onUploaded, clearNoticeSignal }: UploadFormProps) {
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
    <form
      onSubmit={handleSubmit}
      className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-zinc-200">Upload Track</h2>
        <span className="text-xs text-zinc-500">MP3, WAV, FLAC, M4A, OPUS, OGG (max 12 min)</span>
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
        className={`cursor-pointer rounded border border-dashed px-4 py-5 text-center text-sm transition-colors ${
          dragging
            ? "border-zinc-400 bg-zinc-800/60 text-zinc-100"
            : "border-zinc-700 bg-zinc-950/50 text-zinc-400 hover:border-zinc-500"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_EXT}
          className="hidden"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <Upload className="mx-auto mb-1.5 h-5 w-5 text-zinc-400" />
        {file ? (
          <span className="text-zinc-200 font-medium">{file.name}</span>
        ) : (
          <span>Drop an audio file here or click to browse</span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title override (optional)"
          className="rounded border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
        />
        <input
          type="text"
          value={artist}
          onChange={(e) => setArtist(e.target.value)}
          placeholder="Artist (optional)"
          className="rounded border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <button
          type="submit"
          disabled={!file || submitting}
          className="rounded bg-zinc-100 px-4 py-1.5 text-sm font-medium text-zinc-950 hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {submitting ? "Uploading..." : "Upload & Analyze"}
        </button>
        {notice && <p className="text-xs text-emerald-400">{notice}</p>}
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>
    </form>
  );
}
