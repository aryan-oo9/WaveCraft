import type {
  SeparateStemsResponse,
  Track,
  TrackUploadResponse,
} from "../types/wavecraft";

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as {
      error?: { detail?: string };
      detail?: string;
    };
    const detail = body.error?.detail ?? body.detail ?? res.statusText;
    return new ApiError(res.status, detail);
  } catch {
    return new ApiError(res.status, res.statusText || "Request failed");
  }
}

export async function listTracks(): Promise<Track[]> {
  const res = await fetch("/api/tracks");
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as Track[];
}

export async function getTrack(trackId: string): Promise<Track> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}`);
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as Track;
}

export async function uploadTrack(
  file: File,
  title?: string,
  artist?: string,
): Promise<TrackUploadResponse> {
  const form = new FormData();
  form.append("file", file);
  if (title?.trim()) form.append("title", title.trim());
  if (artist?.trim()) form.append("artist", artist.trim());

  const res = await fetch("/api/tracks/upload", {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as TrackUploadResponse;
}

export async function deleteTrack(trackId: string): Promise<void> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw await parseError(res);
}

export async function separateTrack(trackId: string): Promise<SeparateStemsResponse> {
  const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/separate`, {
    method: "POST",
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as SeparateStemsResponse;
}

export function trackAudioUrl(trackId: string): string {
  return `/api/tracks/${encodeURIComponent(trackId)}/audio`;
}
